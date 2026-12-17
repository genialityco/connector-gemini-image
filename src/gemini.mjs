// Cliente de la API de imágenes de Gemini (Interactions API).
import { leerImagen } from './trabajos.mjs';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const API_REVISION = '2026-05-20';
const MODELO = 'gemini-nano-banana-3';
const TIMEOUT_MS = 290_000;

export const ASPECTOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'];
// Sin 8K: el archivo podría superar los 20 MB que Netlify permite por respuesta.
export const RESOLUCIONES = ['1K', '2K', '4K'];
export const MAX_ENTRADAS = 14;

const MIME_POR_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

async function prepararEntrada(referencia) {
  if (referencia.startsWith('https://')) {
    // La descarga Google, no este servidor.
    const ext = new URL(referencia).pathname.split('.').pop().toLowerCase();
    return { type: 'image', uri: referencia, ...(MIME_POR_EXT[ext] && { mime_type: MIME_POR_EXT[ext] }) };
  }
  const imagen = await leerImagen(referencia, 'arrayBuffer');
  if (!imagen) throw new Error(`No existe la imagen ${referencia}.`);
  return { type: 'image', mime_type: imagen.metadata.mime, data: Buffer.from(imagen.data).toString('base64') };
}

export async function generarImagen({ prompt, aspecto, resolucion, transparente, imagenes = [] }) {
  const clave = process.env.GEMINI_API_KEY?.trim();
  if (!clave) throw new Error('El servidor no tiene configurada GEMINI_API_KEY.');

  const cuerpo = {
    model: process.env.GEMINI_IMAGE_MODEL || MODELO,
    input: [...(await Promise.all(imagenes.map(prepararEntrada))), { type: 'text', text: prompt }],
    response_format: {
      type: 'image',
      mime_type: transparente ? 'image/png' : 'image/jpeg',
      image_size: resolucion,
      ...(aspecto && { aspect_ratio: aspecto }),
      ...(transparente && { background: 'transparent' }),
    },
    store: false, // no guardar la interacción en los servidores de Google
  };

  let respuesta;
  let texto;
  try {
    respuesta = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave, 'Api-Revision': API_REVISION },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    texto = await respuesta.text();
  } catch (err) {
    if (err.name === 'TimeoutError') {
      throw new Error(`Gemini no respondió en ${TIMEOUT_MS / 1000} s. Es posible que haya cobrado la petición.`);
    }
    throw new Error(`No se pudo conectar con Gemini: ${err.cause?.message ?? err.message}`);
  }

  let datos;
  try {
    datos = [JSON.parse(texto)].flat()[0] ?? {}; // algunos errores llegan dentro de un array
  } catch {
    throw new Error(`Respuesta no válida de Gemini (HTTP ${respuesta.status}).`);
  }
  if (!respuesta.ok) {
    throw new Error(`Gemini devolvió HTTP ${respuesta.status}: ${datos.error?.message ?? 'sin detalles'}`);
  }

  // Los borradores intermedios llegan en pasos "thought"; la imagen final, en "model_output".
  const contenido = (datos.steps ?? [])
    .filter((paso) => paso.type === 'model_output')
    .flatMap((paso) => paso.content ?? []);
  const imagen = contenido.find((item) => item.type === 'image' && item.data);
  if (imagen) {
    const bytes = Buffer.from(imagen.data, 'base64');
    return { mime: imagen.mime_type, bytes: new Uint8Array(bytes).buffer };
  }

  const detalles = [
    datos.status && `estado: ${datos.status}`,
    ...[datos.error, ...(datos.errors ?? [])].map((e) => e?.message),
    ...contenido.filter((item) => item.type === 'text').map((item) => item.text),
  ].filter(Boolean);
  throw new Error(`Gemini no devolvió ninguna imagen (posible bloqueo de seguridad). ${detalles.join(' | ')}`.trim());
}
