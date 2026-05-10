# 🎼 Notas Musicales

App para aprender las notas musicales en notación española e inglesa, con piano, guitarra real y micrófono.

---

## 🚀 Cómo desplegarla en tu tablet (paso a paso desde Windows)

### 1. Instalar lo que necesitas en el portátil (una vez)

1. **Node.js** (incluye npm). Descarga el instalador "LTS" para Windows desde https://nodejs.org y sigue el asistente. Para verificar abre PowerShell y escribe:
   ```
   node --version
   npm --version
   ```
   Ambos deben responder con un número de versión.

2. **Git**. Descárgalo desde https://git-scm.com/download/win e instálalo dejando todas las opciones por defecto.

3. **Cuenta gratuita** en https://github.com (si no tienes) y en https://vercel.com (puedes registrarte usando tu cuenta de GitHub).

### 2. Probar la app en local primero

Abre PowerShell en la carpeta del proyecto y ejecuta:

```powershell
npm install
npm run dev
```

La consola te dirá algo como:
```
  ➜  Local:   http://localhost:5173/
  ➜  Network: http://192.168.1.45:5173/
```

- Abre `http://localhost:5173` en el navegador del portátil para verificarlo.
- Para probarlo desde la tablet **conectada a la misma WiFi**: abre la dirección `Network` (la que empieza por 192.168...) en Chrome de la tablet. **Importante:** en `localhost` o IPs locales sin HTTPS el micrófono **no funcionará**. Para probar el mic en local hay un truco: Chrome trata como seguros los hosts en `127.0.0.1`, pero no IPs LAN. Por eso preferimos publicar la app y probarla con HTTPS de Vercel directamente.

### 3. Subir el código a GitHub

```powershell
git init
git add .
git commit -m "Notas Musicales: primer despliegue"
```

Luego ve a github.com → New repository → ponle un nombre (ej. `notas-musicales`) → Create. GitHub te mostrará unos comandos. Copia y pega los que dicen "push an existing repository":

```powershell
git remote add origin https://github.com/TU-USUARIO/notas-musicales.git
git branch -M main
git push -u origin main
```

(Te pedirá usuario y contraseña/token. Si no sabes cómo generar el token: GitHub → Settings → Developer settings → Personal access tokens → Generate new token → marca el permiso `repo` → copia el token y úsalo como contraseña.)

### 4. Desplegar en Vercel

1. Ve a https://vercel.com/new
2. Pulsa **Import Git Repository** y elige tu repo `notas-musicales`
3. Vercel detectará que es Vite automáticamente. Pulsa **Deploy**
4. En 1-2 minutos tendrás una URL pública del tipo `notas-musicales.vercel.app` (o similar)

### 5. Instalarla como app en tu tablet Android

1. En tu tablet, abre **Chrome**
2. Visita la URL de Vercel
3. Cuando la app cargue, te aparecerá un banner con "Instalar Notas Musicales" o "Add to Home screen". Acéptalo.
   - Si no aparece automáticamente: pulsa el menú de Chrome (⋮ arriba a la derecha) → **Instalar app** o **Añadir a pantalla de inicio**
4. La app aparecerá como un icono en la pantalla de inicio. Al abrirla:
   - Pantalla completa (sin barra del navegador)
   - El sistema te pedirá permiso para el micrófono la primera vez que lo uses → **Permitir**

¡Listo! Ya tienes la app funcionando como una app nativa.

### 6. Cómo actualizarla en el futuro

Cuando edites `src/App.jsx` o cualquier archivo:

```powershell
git add .
git commit -m "lo que has cambiado"
git push
```

Vercel detecta el push automáticamente, hace `npm run build`, y publica la versión nueva. La PWA se actualiza sola la próxima vez que abras la app en la tablet (puede que tengas que cerrarla y abrirla otra vez).

---

## 🎯 Características técnicas de esta PWA

- **Service worker** que cachea los samples de audio: la primera vez tarda en descargarlos, las siguientes funciona offline (excepto el mic)
- **Manifest** configurado para Android: icono propio, pantalla completa (`standalone`), color de tema
- **`apple-touch-icon`** incluido por si en algún momento la abres en iOS
- **Iconos `maskable`** para que Android los recorte correctamente
- **Caché de fuentes Google** para que la tipografía Cormorant funcione offline

---

## 📂 Estructura del proyecto

```
notas-musicales/
├─ public/
│  ├─ favicon.svg
│  ├─ icon-192.png
│  ├─ icon-512.png
│  ├─ icon-512-maskable.png
│  └─ apple-touch-icon.png
├─ src/
│  ├─ main.jsx          # Punto de entrada de React
│  └─ App.jsx           # ← Toda la lógica del juego
├─ index.html           # HTML base con meta tags PWA
├─ vite.config.js       # Configuración + plugin PWA
├─ package.json
└─ .gitignore
```

Si quieres modificar algo del juego (añadir modos, cambiar sonidos, etc.), todo está en `src/App.jsx`.

## 🐛 Si algo falla

- **El mic no pide permiso en la tablet:** asegúrate de estar en la URL `https://...` de Vercel, no en una IP local. Y comprueba en Ajustes Android → Apps → Chrome → Permisos que el mic está habilitado para Chrome.
- **`npm install` da errores:** prueba con `npm install --legacy-peer-deps`.
- **No se ve el icono cuando instalas la app:** espera 30 segundos, cierra Chrome del todo y vuelve a abrir la URL. A veces Chrome cachea iconos antiguos.
- **El service worker no actualiza:** en la app instalada, ve a Chrome → ⋮ → Información de la app → Borrar datos → vuelve a abrir.
