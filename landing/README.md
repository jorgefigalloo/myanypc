# 🚀 AnyPC Enterprise — Portal Oficial de Descargas y Landing Page

Página web moderna, ultraligera y responsiva diseñada para alojar y distribuir **AnyPC Enterprise v2.9.4** a través de **GitHub** y **Vercel**.

---

## 📁 Estructura del Proyecto

```
landing/
├── downloads/
│   ├── anypc-laptop.zip    # Archivo portable principal (684 KB)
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

- **Archivo:** `downloads/anypc-laptop.zip` (Contiene únicamente `AnyPC.exe` standalone v3.3.4)
- **Tamaño:** 192 KB
- **Hash SHA-256:** `F63035554CEF8551FA686773248DE28F95C61FE7DC78D43A7A3BD1768745DCF3`
