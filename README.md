# Conector de imágenes con Gemini para Claude

Servidor MCP para generar y editar imágenes con Gemini desde claude.ai. Se aloja en Netlify.

## Herramientas

| Herramienta | Qué hace |
| --- | --- |
| `generar_imagen` | Crea una imagen a partir de una descripción |
| `editar_imagen` | Modifica o combina imágenes generadas aquí o URL https públicas |
| `ver_imagen` | Comprueba si está lista y devuelve una miniatura y el enlace |

Opciones: proporción, resolución (1K, 2K o 4K) y fondo transparente (solo 1K y 2K).

## Publicar

Necesitas Node 20 o posterior, una cuenta de Netlify y una clave de Gemini con facturación activa
(<https://aistudio.google.com/apikey>). Ejecuta los comandos en PowerShell, dentro de esta carpeta.

1. Inicia sesión y crea el sitio:

   ```powershell
   npm install
   npx netlify-cli login
   npx netlify-cli sites:create
   ```

2. Genera la clave del conector y guárdala en un gestor de contraseñas:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

3. En la web de Netlify, abre el sitio y ve a **Project configuration > Environment variables**. Crea:

   - `GEMINI_API_KEY`: tu clave de Gemini. Créala siempre: si falta, Netlify puede poner la suya, que aquí no sirve.
   - `CONNECTOR_KEY`: la clave del paso anterior.

4. Publica:

   ```powershell
   npx netlify-cli deploy --prod
   ```

Los cambios en las variables solo se aplican al volver a publicar.

## Añadirlo a Claude

1. En claude.ai, abre los ajustes de conectores y añade un conector personalizado.
2. URL: `https://TU-SITIO.netlify.app/mcp`
3. Autenticación: **API key**, con el valor de `CONNECTOR_KEY`, enviada como `x-api-key` o `Authorization`.
   Si no aparece esa opción, elige **No sign-in** y añade la cabecera `x-api-key` en **Request headers**.
4. Activa el conector en un chat y pide una imagen.

## Desarrollo

```powershell
npm test          # pruebas con Gemini simulado, sin coste
$env:CONNECTOR_KEY = 'local'; npx netlify-cli dev   # servidor local; aquí sí se cobran las imágenes
```

`GEMINI_IMAGE_MODEL` permite cambiar el modelo (por defecto, `gemini-nano-banana-3`).

## Ten en cuenta

- Cualquiera que tenga el enlace de una imagen puede verla. Los enlaces son aleatorios y no caducan.
- Las imágenes y sus descripciones se guardan en Netlify Blobs (almacenes `imagenes` y `trabajos`) hasta que las borres.
- Quien tenga `CONNECTOR_KEY` puede gastar tu saldo de Gemini. Para cambiarla, actualiza la variable, publica de nuevo y vuelve a añadir el conector.
