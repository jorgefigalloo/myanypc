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

- **Archivo:** `downloads/anypc-laptop.zip` (Contiene únicamente `AnyPC.exe` standalone v3.10.0)
- **Tamaño:** 206 KB
- **Hash SHA-256:** `62A65B03C8C4B2D15C7CC86BEDDCE20B33538C972EC74667C0E99A90D53FB41C`
- **Ejecutable Directo:** `downloads/AnyPC.exe` (`456 KB`, SHA-256: `9B785AD0DACFBB9E225C68CDA032D03B49CBED99D2858AF7B33DF9F0C4A97FFD`)
- **Servicio Windows Pre-Login:** `downloads/AnyPC-Servicio-Windows.zip` (`421 KB`, SHA-256: `D34AC935D6FEA63283C0DDEF0BDBBC090B72B3F3DEE5539F26366405C8C9CF04`)
- **App Android APK:** `downloads/AnyPC.apk` (`901 KB`, SHA-256: `397FBBEEDD094B75AECCCD79F0B5EE85B9B6FBFC570E8A065BBEB98075EF5C75`)
