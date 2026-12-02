# 🚀 AnyPC Enterprise — Portal Oficial de Descargas y Landing Page

Página web moderna, ultraligera y responsiva diseñada para alojar y distribuir **AnyPC Enterprise v2.9.4** a través de **GitHub** y **Vercel**.

---

## 📁 Estructura del Proyecto

```
landing/
├── downloads/
│   ├── anypc-laptop.zip    # Archivo portable principal (77 KB)
│   └── AnyPC.exe           # Ejecutable de escritorio independiente
├── app-icon.png            # Icono corporativo en alta resolución
├── favicon.ico             # Favicon para el navegador
├── index.html              # Landing Page con Obsidian Glass Design
├── style.css               # Sistema de diseño moderno, responsive y sin dependencias
├── app.js                  # Lógica interactiva (Tabs, copia de hash SHA-256, micro-animaciones)
├── vercel.json             # Configuración de cabeceras de descarga y URLs limpias
└── package.json            # Metadatos del proyecto
```

---

## ⚡ Cómo subir este portal a GitHub y Vercel en 3 Pasos

### Paso 1: Inicializar repositorio Git en esta carpeta

Abre una terminal en la carpeta `landing`:

```bash
cd C:\xampp\htdocs\anypc\landing
git init
git add .
git commit -m "feat: AnyPC Enterprise v2.9.4 Landing & Download Portal"
```

### Paso 2: Crear el repositorio en GitHub y subir el código

1. Ve a [GitHub](https://github.com) y crea un nuevo repositorio (por ejemplo: `anypc-portal`).
2. Ejecuta los comandos que te proporciona GitHub:

```bash
git branch -M main
git remote add origin https://github.com/TU-USUARIO/anypc-portal.git
git push -u origin main
```

### Paso 3: Conectar a Vercel con 1 Clic

1. Ve a [Vercel](https://vercel.com) e inicia sesión con tu cuenta de GitHub.
2. Haz clic en **"Add New..."** > **"Project"**.
3. Selecciona tu repositorio `anypc-portal` y haz clic en **"Import"**.
4. Deja la configuración por defecto (Framework Preset: **Other**) y pulsa **"Deploy"**.
5. ¡Listo! En menos de 20 segundos tendrás tu enlace público permanente con SSL gratuito:  
   👉 `https://anypc-portal.vercel.app` (o tu dominio personalizado).

---

## 🔒 Verificación de Integridad

- **Archivo:** `downloads/anypc-laptop.zip` (Contiene únicamente `AnyPC.exe` standalone v3.11.0)
- **Tamaño:** 206 KB
- **Hash SHA-256:** `739B167CDD229CD507708D6626CF68DE205A3125A0A8B383B374D8A6F7C11EF8`
- **Ejecutable Directo:** `downloads/AnyPC.exe` (`456 KB`, SHA-256: `1FE6C655F07A221F1F67CE58BA5A73B888F37EE40A28DC720A7B6708462E12B1`)
- **Servicio Windows Pre-Login:** `downloads/AnyPC-Servicio-Windows.zip` (`421 KB`, SHA-256: `6DF11F41C648C3E7581E460ADC202A58DF67A535336681EB00F53641DF2F151E`)
- **App Android APK:** `downloads/AnyPC.apk` (`901 KB`, SHA-256: `5EDCC2CD1CB2998260FDC41BD4E6002247FD221A12A29BDAC2753058B6B2646E`)
