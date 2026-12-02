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

- **Archivo:** `downloads/anypc-laptop.zip` (Contiene únicamente `AnyPC.exe` standalone v3.9.0)
- **Tamaño:** 204 KB
- **Hash SHA-256:** `84BD47252B7C4515549890456BC92673F7FB219D9632A78C5F41CEA85C528878`
- **Ejecutable Directo:** `downloads/AnyPC.exe` (`444 KB`, SHA-256: `40474F69C57F1EA6563F07EADCDD714516914ED9711E2ADD3C0CAC7E8A8103BC`)
- **Servicio Windows Pre-Login:** `downloads/AnyPC-Servicio-Windows.zip` (`416 KB`, SHA-256: `391A7E3FC999717251E9E877C4A9080B6CE0584916A2E95A35EDE8E23FA1945C`)
- **App Android APK:** `downloads/AnyPC.apk` (`901 KB`, SHA-256: `090886FF38675CD238F7B9F65F130BEF3C90C99CB484BAE23395AA98557C072F`)
