// Herramientas MCP que ve Claude.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { ASPECTOS, MAX_ENTRADAS, RESOLUCIONES } from './gemini.mjs';
import { crearTrabajo, ES_ID, fallarTrabajo, leerTrabajo } from './trabajos.mjs';
import { VISOR_URI, visorHtml } from './visor.mjs';

const ESPERA_MS = 20_000; // muy por debajo del límite de 60 s de las funciones de Netlify
const MAX_VISTA_PREVIA = 100_000; // bytes; en base64 cabe en los 150.000 caracteres que admite Claude

const texto = (text) => ({ type: 'text', text });
const error = (text) => ({ isError: true, content: [texto(text)] });
const pausa = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const opciones = {
  aspecto: z.enum(ASPECTOS).optional().describe('Proporción. Elígela según el uso: 9:16 para historias, 16:9 para banners.'),
  resolucion: z.enum(RESOLUCIONES).default('1K').describe('Usa 1K salvo que el usuario pida más resolución: las mayores cuestan más.'),
  transparente: z.boolean().default(false).describe('Fondo transparente (PNG), para logos, iconos y stickers. No disponible en 4K.'),
};

// Acepta un id, el enlace a una imagen de este servidor o una URL https pública.
function normalizarReferencia(referencia, origen) {
  const valor = referencia.trim();
  if (ES_ID.test(valor)) return valor;
  if (!URL.canParse(valor)) return null;
  const url = new URL(valor);
  if (url.origin === origen) {
    const id = url.pathname.split('/').pop();
    return ES_ID.test(id) ? id : null;
  }
  return url.protocol === 'https:' ? url.href : null;
}

async function iniciar(peticion, origen) {
  if (peticion.transparente && peticion.resolucion === '4K') {
    return error('El fondo transparente solo está disponible en 1K y 2K.');
  }
  const id = await crearTrabajo(peticion);
  try {
    const respuesta = await fetch(`${origen}/interno/generar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.CONNECTOR_KEY.trim() },
      body: JSON.stringify({ id }),
    });
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
  } catch (err) {
    await fallarTrabajo(id, await leerTrabajo(id), 'No se pudo iniciar la generación.');
    return error(`No se pudo iniciar la generación: ${err.message}`);
  }
  // Algunos clientes solo enseñan structuredContent al modelo, así que las indicaciones van en ambos.
  const datos = {
    id,
    estado: 'generando',
    url: `${origen}/img/${id}`,
    siguiente_paso: `Llama a ver_imagen con id "${id}" para comprobar el resultado. No generes la imagen otra vez.`,
  };
  return { content: [texto(JSON.stringify(datos))], structuredContent: datos };
}

async function vistaPrevia(id, origen) {
  try {
    const url = `${origen}/.netlify/images?url=${encodeURIComponent(`/img/${id}`)}&w=640&q=70&fm=webp`;
    const respuesta = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const mimeType = respuesta.headers.get('content-type')?.split(';')[0];
    if (!respuesta.ok || !mimeType?.startsWith('image/')) return null;
    const bytes = Buffer.from(await respuesta.arrayBuffer());
    return bytes.length <= MAX_VISTA_PREVIA ? { type: 'image', mimeType, data: bytes.toString('base64') } : null;
  } catch {
    return null; // la miniatura es opcional: el enlace basta
  }
}

export function crearServidor(origen) {
  const server = new McpServer(
    { name: 'gemini-imagenes', title: 'Imágenes con Gemini', version: '1.0.0' },
    {
      instructions:
        'Genera y edita imágenes con Gemini. Cada generación se cobra al usuario: no repitas una por tu cuenta más de una vez. ' +
        'generar_imagen y editar_imagen devuelven un id al instante; después llama a ver_imagen con ese id hasta que esté lista.',
    },
  );
  const _meta = { ui: { resourceUri: VISOR_URI } };
  const annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

  registerAppTool(
    server,
    'generar_imagen',
    {
      title: 'Generar imagen',
      description:
        'Crea una imagen nueva con Gemini a partir de una descripción: fotos, ilustraciones, logos, iconos, pósteres, banners o stickers. ' +
        'No sirve para gráficos de datos ni diagramas. Devuelve un id al instante; usa ver_imagen para el resultado.',
      inputSchema: {
        prompt: z.string().trim().min(1).max(20_000).describe(
          'Descripción detallada: sujeto, escena, estilo, luz y encuadre. El texto que deba aparecer en la imagen va entre comillas y en su idioma.',
        ),
        ...opciones,
      },
      annotations,
      _meta,
    },
    (peticion) => iniciar(peticion, origen),
  );

  registerAppTool(
    server,
    'editar_imagen',
    {
      title: 'Editar imagen',
      description:
        'Modifica o combina imágenes existentes con Gemini. Acepta ids de imágenes generadas con este conector o URL https públicas (máx. 15 MB). ' +
        'No puede leer archivos adjuntos en el chat. Devuelve un id al instante; usa ver_imagen para el resultado.',
      inputSchema: {
        prompt: z.string().trim().min(1).max(20_000).describe('Qué cambiar y qué debe quedar igual.'),
        imagenes: z.array(z.string()).min(1).max(MAX_ENTRADAS).describe('Ids o URL https de las imágenes de partida.'),
        ...opciones,
      },
      annotations,
      _meta,
    },
    async (peticion) => {
      const imagenes = peticion.imagenes.map((ref) => normalizarReferencia(ref, origen));
      for (const [i, ref] of imagenes.entries()) {
        if (!ref) return error(`Referencia no válida: "${peticion.imagenes[i]}". Usa un id de este conector o una URL https pública.`);
        if (ES_ID.test(ref) && (await leerTrabajo(ref))?.estado !== 'lista') {
          return error(`La imagen ${ref} no existe o todavía no está lista.`);
        }
      }
      return iniciar({ ...peticion, imagenes }, origen);
    },
  );

  server.registerTool(
    'ver_imagen',
    {
      title: 'Ver imagen',
      description:
        'Comprueba una imagen pedida con generar_imagen o editar_imagen y devuelve una miniatura y su enlace. ' +
        'Espera unos segundos si aún se está generando; si sigue pendiente, vuelve a llamar.',
      inputSchema: { id: z.string().trim().regex(ES_ID, 'Id no válido').describe('Id devuelto al generar o editar.') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const limite = Date.now() + ESPERA_MS;
      let trabajo = await leerTrabajo(id);
      while (trabajo?.estado === 'generando' && Date.now() < limite) {
        await pausa(2000);
        trabajo = await leerTrabajo(id);
      }
      if (!trabajo) return error(`No existe ninguna imagen con id ${id}.`);
      if (trabajo.estado === 'error') return error(`No se pudo generar la imagen: ${trabajo.error}`);
      if (trabajo.estado === 'generando') {
        return { content: [texto('Todavía se está generando. Vuelve a llamar a ver_imagen con el mismo id; no la generes de nuevo.')] };
      }
      const miniatura = await vistaPrevia(id, origen);
      return {
        content: [texto(`Imagen lista: ${origen}/img/${id}\nDale el enlace al usuario.`), ...(miniatura ? [miniatura] : [])],
      };
    },
  );

  registerAppResource(server, 'Visor de imágenes', VISOR_URI, { description: 'Muestra la imagen generada' }, async () => ({
    contents: [
      {
        uri: VISOR_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: visorHtml(origen),
        _meta: { ui: { csp: { resourceDomains: [origen], connectDomains: [origen] } } },
      },
    ],
  }));

  return server;
}
