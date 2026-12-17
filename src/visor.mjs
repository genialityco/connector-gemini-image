// Visor que Claude muestra en el chat (MCP App). Espera a que la imagen esté lista y la enseña.
export const VISOR_URI = 'ui://gemini-imagenes/visor-v1';

export const visorHtml = (origen) => `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="color-scheme" content="light dark">
<title>Imagen generada</title>
<style>
  body { font: 14px/1.4 system-ui, sans-serif; margin: 0; padding: 8px; background: transparent; }
  #estado { padding: 24px 8px; text-align: center; opacity: .75; }
  #imagen { display: block; max-width: 100%; max-height: 640px; margin: 0 auto; border-radius: 10px; }
  #acciones { display: flex; gap: 8px; justify-content: center; margin-top: 10px; }
  button { font: inherit; padding: 6px 14px; border: 1px solid currentColor; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<div id="estado" role="status">Preparando la imagen…</div>
<img id="imagen" alt="Imagen generada con Gemini" hidden>
<div id="acciones" hidden>
  <button id="abrir">Abrir</button>
  <button id="descargar" hidden>Descargar</button>
</div>
<script type="module">
  import { App } from ${JSON.stringify(`${origen}/vendor/mcp-app.js`)};
  const ORIGEN = ${JSON.stringify(origen)};
  const ESPERA_MAXIMA = 6.5 * 60000;
  const $ = (id) => document.getElementById(id);
  const app = new App({ name: 'Visor de imágenes', version: '1.0.0' });
  let turno = 0;

  const avisar = (texto) => { $('estado').textContent = texto; $('estado').hidden = false; };

  async function seguir(id) {
    const mio = ++turno;
    const inicio = Date.now();
    const url = ORIGEN + '/img/' + id;
    avisar('Generando la imagen…');
    while (mio === turno) {
      let datos = { estado: 'generando' };
      try {
        datos = await (await fetch(ORIGEN + '/estado/' + id, { cache: 'no-store' })).json();
      } catch { /* fallo de red pasajero: se vuelve a intentar */ }
      if (mio !== turno) return;
      if (datos.estado === 'lista') return mostrar(url, id, datos.mime);
      if (datos.estado === 'error') return avisar('No se pudo generar: ' + datos.error);
      if (Date.now() - inicio > ESPERA_MAXIMA) return avisar('La imagen está tardando demasiado.');
      await new Promise((r) => setTimeout(r, 2500));
    }
  }

  function mostrar(url, id, mime) {
    const imagen = $('imagen');
    imagen.onload = () => { $('estado').hidden = true; imagen.hidden = false; $('acciones').hidden = false; };
    imagen.onerror = () => { avisar('La imagen está lista, pero no se pudo cargar aquí. Usa Abrir.'); $('acciones').hidden = false; };
    imagen.src = url;
    $('abrir').onclick = () => app.openLink({ url });
    $('descargar').hidden = !app.getHostCapabilities()?.downloadFile;
    $('descargar').onclick = () => descargar(url, id, mime);
  }

  async function descargar(url, id, mime) {
    $('descargar').disabled = true;
    try {
      const archivo = await (await fetch(url)).blob();
      const blob = await new Promise((ok, mal) => {
        const lector = new FileReader();
        lector.onload = () => ok(lector.result.split(',')[1]);
        lector.onerror = mal;
        lector.readAsDataURL(archivo);
      });
      const nombre = 'imagen-' + id.slice(0, 8) + (mime === 'image/png' ? '.png' : '.jpg');
      await app.downloadFile(
        { contents: [{ type: 'resource', resource: { uri: 'file:///' + nombre, mimeType: mime, blob } }] },
        { timeout: 600000 },
      );
    } catch {
      avisar('No se pudo descargar. Usa Abrir y guárdala desde el navegador.');
    }
    $('descargar').disabled = false;
  }

  // Los manejadores van antes de connect() para no perder el primer resultado.
  app.ontoolresult = ({ structuredContent, content, isError }) => {
    const id = structuredContent?.id;
    if (isError || !/^[0-9a-f-]{36}$/.test(id ?? '')) {
      turno++;
      return avisar(content?.[0]?.text ?? 'No se pudo iniciar la generación.');
    }
    seguir(id);
  };
  await app.connect();
</script>
</body>
</html>`;
