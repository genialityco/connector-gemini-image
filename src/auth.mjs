import { createHash, timingSafeEqual } from 'node:crypto';

const hash = (value) => createHash('sha256').update(value).digest();

// Devuelve null si la petición trae la clave correcta, o la respuesta de error.
export function rechazarSinClave(req) {
  const esperada = process.env.CONNECTOR_KEY?.trim();
  if (!esperada) {
    console.error('Falta la variable CONNECTOR_KEY: se rechazan todas las peticiones.');
    return Response.json({ error: 'El servidor no tiene configurada CONNECTOR_KEY.' }, { status: 500 });
  }
  const recibida =
    req.headers.get('x-api-key') ?? req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (timingSafeEqual(hash(recibida.trim()), hash(esperada))) return null;
  return Response.json({ error: 'Clave del conector ausente o incorrecta.' }, { status: 401 });
}
