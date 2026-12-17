// Estado de cada generación y sus imágenes, en Netlify Blobs.
import { randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';

const CADUCIDAD_MS = 6 * 60_000; // Gemini tiene 290 s; pasado esto, el trabajo se da por perdido
export const ES_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const trabajos = () => getStore({ name: 'trabajos', consistency: 'strong' });
const reservas = () => getStore({ name: 'reservas', consistency: 'strong' });
const imagenes = () => getStore({ name: 'imagenes', consistency: 'strong' });

export async function crearTrabajo(peticion) {
  const id = randomUUID();
  await trabajos().setJSON(id, { estado: 'generando', creado: Date.now(), peticion });
  return id;
}

export async function leerTrabajo(id) {
  if (!ES_ID.test(id)) return null;
  const trabajo = await trabajos().get(id, { type: 'json' });
  if (trabajo?.estado === 'generando' && Date.now() - trabajo.creado > CADUCIDAD_MS) {
    return { ...trabajo, estado: 'error', error: 'La generación no terminó a tiempo. Es posible que Google la haya cobrado.' };
  }
  return trabajo;
}

// Solo la primera llamada obtiene la reserva. Netlify puede repetir una función
// en segundo plano, y sin esto la misma imagen se pagaría varias veces.
export async function reservarTrabajo(id) {
  const { modified } = await reservas().set(id, '1', { onlyIfNew: true });
  return modified;
}

export async function completarTrabajo(id, trabajo, { mime, bytes }) {
  await imagenes().set(id, bytes, { metadata: { mime } });
  await trabajos().setJSON(id, { ...trabajo, estado: 'lista', mime });
}

export async function fallarTrabajo(id, trabajo, error) {
  await trabajos().setJSON(id, { ...trabajo, estado: 'error', error });
}

export const leerImagen = (id, type) =>
  ES_ID.test(id) ? imagenes().getWithMetadata(id, { type }) : null;
