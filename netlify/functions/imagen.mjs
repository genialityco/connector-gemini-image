// Sirve las imágenes y su estado. Es público: el id aleatorio hace de permiso de lectura.
import { leerImagen, leerTrabajo } from '../../src/trabajos.mjs';

const CABECERAS = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' };

export default async (req) => {
  const [, tipo, id] = new URL(req.url).pathname.split('/');

  if (tipo === 'estado') {
    const trabajo = await leerTrabajo(id);
    const datos = trabajo
      ? { estado: trabajo.estado, mime: trabajo.mime, error: trabajo.error }
      : { estado: 'error', error: 'La imagen no existe.' };
    return Response.json(datos, { status: trabajo ? 200 : 404, headers: { ...CABECERAS, 'Cache-Control': 'no-store' } });
  }

  const imagen = await leerImagen(id, 'stream');
  if (!imagen) {
    return new Response('Imagen no encontrada', { status: 404, headers: { ...CABECERAS, 'Cache-Control': 'no-store' } });
  }
  return new Response(imagen.data, {
    headers: {
      ...CABECERAS,
      'Content-Type': imagen.metadata.mime,
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
};

export const config = { path: ['/img/:id', '/estado/:id'], method: 'GET' };
