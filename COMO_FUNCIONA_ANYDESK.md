# 📖 Cómo Funciona AnyDesk: Arquitectura, Protocolos y Seguridad

> **Guía Técnica de Referencia**  
> Elaborada desde la perspectiva de ingeniería de redes y desarrollo de software de acceso remoto.  
> *Versión orientada al análisis y mejora del proyecto AnyPC.*

---

## 1. ¿Qué es AnyDesk y para qué se usa?

**AnyDesk** es una solución de escritorio remoto (*Remote Desktop Software*) diseñada para permitir el control interactivo, visualización y gestión bidireccional de una computadora a través de redes locales o Internet, con una experiencia en tiempo real casi indistinguible de estar físicamente frente al monitor.

Se utiliza primordialmente para:
- **Soporte y Mesa de Ayuda TI:** Diagnóstico y resolución de incidencias en puestos remotos.
- **Teletrabajo y Acceso no Presencial:** Conexión a computadoras de oficina desde laptops o dispositivos móviles.
- **Administración de Sistemas:** Mantenimiento de servidores sin necesidad de interfaz gráfica KVM física.
- **Colaboración y Transferencia de Archivos:** Sesiones compartidas de trabajo y copiado rápido de información.

---

## 2. Arquitectura de AnyDesk

La topología de AnyDesk no es puramente cliente-servidor ni puramente P2P; es una **arquitectura híbrida orientada a malla con descubrimiento centralizado**:

```
 [Cliente A (Laptop)]                        [Cliente B (Desktop)]
          \                                         /
           \--- (1. Registro de ID y Balizas) ----/
                               |
                   [Servidores de Directorio]
                    (AnyDesk Discovery Mesh)
                               |
           /--- (2. Coordinación / STUN / ICE) ---\
          /                                         \
 [Cliente A] <====== (3. Conexión Directa P2P) =====> [Cliente B]
          \                                         /
           \== (4. Fallback Relay si hay Simétrico) =/
                               |
                     [Servidores Relay]
```

1. **Cliente / Agente Unificado:** Cada instalación de AnyDesk contiene tanto el componente transmisor (*Host/Server*) como el receptor (*Client/Viewer*).
2. **Servidores de Directorio / Señalización (Discovery & Rendezvous):** Mantienen el registro de qué IDs están en línea, sus direcciones IP públicas/privadas y puertos mapeados. No tocan el tráfico de video.
3. **Servidores Relay (Repetidores):** Nodos distribuidos globalmente que actúan como pasarelas intermedias solo cuando los cortafuegos corporativos o routers con NAT Simétrico estricto impiden el paso directo entre pares.
4. **Túnel Directo P2P (Peer-to-Peer):** La ruta preferida de datos; una vez establecido el contacto, el flujo de audio/video y periféricos viaja directamente entre ambas máquinas con latencia mínima.

---

## 3. Paso a Paso: ¿Cómo se Establece una Conexión?

```mermaid
sequenceDiagram
    autonumber
    actor U1 as Usuario Laptop (Cliente)
    participant DA as AnyDesk Local
    participant CS as Servidor Central (Cloud)
    participant DB as AnyDesk Remoto (Host)
    actor U2 as Usuario Desktop (Anfitrión)

    DB->>CS: 1. Registro inicial: "Estoy online con ID 557-384-111"
    U1->>DA: 2. Ingresa ID destino 557-384-111 y pulsa Conectar
    DA->>CS: 3. Consulta: "¿Dónde está 557-384-111?"
    CS->>DB: 4. Notifica solicitud entrante desde Cliente
    CS-->>DA: 5. Envía candidatos de red (IPs locales y públicas de B)
    
    alt Flujo Interactivo (Por defecto / Sin Contraseña)
        DB->>U2: 6a. Muestra Diálogo: "Laptop desea conectarse [Aceptar] [Rechazar]"
        U2->>DB: 7a. Clic en ACEPTAR
        DB->>DA: 8a. Confirmación de sesión autorizada
    else Acceso No Presencial (Con Contraseña)
        DA->>DB: 6b. Envía hash de contraseña cifrada
        DB->>DB: 7b. Valida hash localmente
        DB->>DA: 8b. Autorización directa automática
    end

    Note over DA,DB: 9. Negociación NAT Traversal (UDP Hole Punching / STUN)
    alt P2P Exitoso
        DA<<->>DB: 10. Flujo directo de DeskRT Video y Periféricos
    else Router Bloqueado (NAT Simétrico)
        DA<<->>CS: 11. Flujo retransmitido por Servidor Relay
        CS<<->>DB: Tráfico cifrado de extremo a extremo
    end
```

### Detalle de las Etapas:
1. **Identificación:** Al arrancar el programa, la máquina genera una huella criptográfica y contacta al clúster de AnyDesk, recibiendo su **AnyDesk ID** (número único de 9 o 10 dígitos).
2. **Localización:** El cliente ingresa el ID destino. El servidor de directorio busca en su tabla de estados la IP pública, IP local y puertos asignados al host anfitrión.
3. **Petición y Autorización:**
   - **Modo interactivo (por defecto):** El anfitrión recibe una ventana emergente con el nombre del equipo y los permisos solicitados. La sesión queda congelada hasta que el anfitrión pulsa **Aceptar**.
   - **Modo desatendido:** Si el anfitrión configuró una contraseña previamente, el cliente puede ingresarla para validar la sesión sin intervención humana.
4. **NAT Traversal (Perforación de Cortafuegos):** Ambas máquinas intentan conectarse usando técnicas de *UDP Hole Punching* e *ICE/STUN*. Si se logra, la conexión es directa y punto a punto.
5. **Sesión Activa:** El anfitrión captura el búfer de pantalla, lo comprime a 60 FPS con su códec y lo envía; el cliente decodifica los cuadros y transmite las pulsaciones de teclado y coordenadas del ratón.

---

## 4. El Códec DeskRT y la Ultra Baja Latencia

La gran innovación técnica de AnyDesk frente a protocolos antiguos (como VNC) fue el desarrollo de **DeskRT** (*Desktop Real-Time*):

- **Compresión Diferencial Inteligente ("Dirty Rectangles"):** DeskRT no envía imágenes completas a cada instante; detecta exactamente qué rectángulos de píxeles cambiaron en la pantalla (por ejemplo, el cursor parpadeando o una ventana moviéndose) y solo comprime esas regiones.
- **Espacio de Color Optimizado para Interfaces Gráficas:** A diferencia de H.264 o H.265 (diseñados para cine y gradientes suaves), DeskRT está optimizado para bordes nítidos de texto, líneas de ventanas e iconos planos, comprimiendo hasta 10 veces más rápido que los códecs de video convencionales.
- **Renderizado Adaptativo:** Ajusta dinámicamente la tasa de cuadros (de 10 a 60 FPS) y la profundidad de color según el ancho de banda disponible y la fluctuación de latencia (*jitter*).

---

## 5. Seguridad: Cifrado y Mitigación de Riesgos

| Capa | Implementación en AnyDesk |
| :--- | :--- |
| **Cifrado de Canal** | **TLS 1.2 / TLS 1.3** estándar de grado bancario. |
| **Intercambio de Claves** | **RSA asimétrico de 2048 bits** para verificar la autenticidad de cada nodo y prevenir ataques *Man-in-the-Middle* (MitM). |
| **Cifrado de Sesión** | **AES-256** simétrico por hardware (instrucciones AES-NI del CPU). |
| **Control de Acceso** | **Lista Blanca (Access Control List):** Solo permite conexiones desde IDs de confianza específicos. |
| **2FA:** | Código temporal de 6 dígitos (TOTP) al usar acceso desatendido. |

> [!WARNING]
> ### Riesgo de Ingeniería Social
> El mayor riesgo en el uso de herramientas de acceso remoto no es criptográfico, sino humano: estafadores fingiendo ser "Soporte Técnico de Microsoft o Bancos" solicitan a la víctima instalar el software y compartir su ID. Por ello, **la confirmación interactiva manual en pantalla debe ser siempre la opción predeterminada**.

---

## 6. Comparativa Rápida: AnyDesk vs TeamViewer vs RDP

| Característica | AnyDesk | TeamViewer | Microsoft RDP |
| :--- | :--- | :--- | :--- |
| **Protocolo de Video** | DeskRT (Nativo propietario) | Compresión adaptativa H.264/WebRTC | RDP (Virtualización de primitivas GDI) |
| **Tamaño de Binario** | Ultraligero (~4 MB) | Pesado (+35 MB) | Integrado en Windows |
| **Sesión de Pantalla** | Comparte la pantalla visible actual | Comparte la pantalla actual | Crea una sesión de usuario aislada (bloquea pantalla local) |
| **NAT Traversal** | Automático (STUN / Relay) | Automático (Relay central) | Requiere VPN o redirección de puertos (Port Forwarding 3389) |
| **Modelo de Licencia** | Gratuito personal / Pago comercial | Estricto (corta conexiones de más de 5 min) | Incluido en Windows Pro/Enterprise |

---

## 7. Diagrama de Flujo del Ciclo de Conexión

```mermaid
flowchart TD
    Start([Inicio de AnyDesk]) --> GenID[Registrar en Servidor de Nombres y Obtener ID]
    GenID --> Ready{¿Qué rol asume el usuario?}
    
    Ready -->|Quiere ser controlado| WaitConn[Mostrar ID en Pantalla y Esperar Petición]
    Ready -->|Quiere controlar| InputID[Ingresar ID de PC Remota]
    
    InputID --> Resolve[Consultar Servidor de Directorio por la IP del ID]
    Resolve --> CheckRoute{¿Se logra perforar NAT P2P?}
    
    CheckRoute -->|Sí| DirectLink[Conexión Directa UDP P2P]
    CheckRoute -->|No| RelayLink[Conexión a través de Servidor Relay]
    
    DirectLink --> AuthCheck{¿Tiene clave no presencial?}
    RelayLink --> AuthCheck
    
    AuthCheck -->|No| PromptHost[Aparece diálogo en Anfitrión: ¿Aceptar o Rechazar?]
    AuthCheck -->|Sí y enviada| VerifyPass[Validar Hash PBKDF2 / AES localmente]
    
    PromptHost -->|Anfitrión hace clic en Rechazar| Reject([Sesión Cancelada])
    PromptHost -->|Anfitrión hace clic en Aceptar| ActiveSession([SESIÓN ACTIVA])
    VerifyPass -->|Contraseña correcta| ActiveSession
    VerifyPass -->|Contraseña incorrecta| Reject
    
    ActiveSession --> StreamLoop[Captura Pantalla + DeskRT + Inyección Periféricos + Chat]
    StreamLoop --> Terminate{¿Clic en Finalizar?}
    Terminate -->|Sí| EndSession([Sesión Terminada y Desconexión])
    Terminate -->|No| StreamLoop
```

---

## 🚀 ¿Qué podemos aprender y aplicar en AnyPC?

A partir del análisis de la arquitectura de AnyDesk, las mejores oportunidades para llevar **AnyPC** al siguiente nivel son:

1. **Servidor Central de Señalización Ligero (Cloud Registry):**
   - Actualmente AnyPC descubre equipos locales mediante balizas UDP (`5055`), y por Internet usa enlaces de túnel Cloudflare.
   - Si montamos un pequeño registro de IDs en Vercel o Supabase, dos AnyPC en cualquier parte del mundo podrán conectarse escribiendo únicamente el ID de 9 dígitos.
2. **Detección Automática de Estado En Línea / Fuera de Línea:**
   - La lista de sesiones recientes consulta en segundo plano si los IDs favoritos tienen baliza activa, pintando el punto 🟢 verde o 🔴 rojo en tiempo real.
3. **Flujo de Acceso Predeterminado Limpio:**
   - Cero contraseñas por defecto: el 100% de las conexiones de soporte deben solicitar permiso interactivo en la pantalla del anfitrión.
4. **Panel Flotante de Anfitrión con Botón "Finalizar" Inmediato:**
   - Brindar al anfitrión control absoluto para ver quién está conectado, chatear y cortar la sesión en un clic con un botón rojo prominente.

---

## 🧠 Preguntas de Repaso

1. **¿Por qué AnyDesk puede conectar dos computadoras situadas detrás de routers domésticos sin necesidad de abrir puertos manualmente en el router?**
   *Respuesta:* Mediante la técnica de *NAT Traversal* (perforación de puertos UDP / STUN) coordinada por los servidores de directorio, y si ambos routers tienen cortafuegos estrictos con NAT Simétrico, redirige el tráfico cifrado a través de un servidor *Relay* intermediario.

2. **¿Cuál es la diferencia fundamental entre el códec DeskRT y los códecs de video tradicionales como H.264 al transmitir interfaces gráficas?**
   *Respuesta:* DeskRT está optimizado para compresión diferencial de "rectángulos sucios" (*dirty rectangles*) y bordes de texto nítidos, requiriendo menos CPU y ancho de banda que un códec de video continuo convencional.

3. **¿Por qué la confirmación interactiva en pantalla es la medida más importante contra los ataques de ingeniería social en soporte remoto?**
   *Respuesta:* Porque garantiza que el usuario físicamente presente frente a la máquina debe autorizar explícitamente el acceso y verificar la identidad del solicitante antes de que se inyecte cualquier comando de control.
