// Función en segundo plano (hasta 15 min): llama a Gemini y guarda el resultado.
import { rechazarSinClave } from '../../src/auth.mjs';
import { generarImagen } from '../../src/gemini.mjs';
import { completarTrabajo, fallarTrabajo, leerTrabajo, reservarTrabajo } from '../../src/trabajos.mjs';

export default async (req) => {
  const rechazo = rechazarSinClave(req);
  if (rechazo) return rechazo;

  const { id } = await req.json();
  const trabajo = await leerTrabajo(id);
  if (trabajo?.estado !== 'generando' || !(await reservarTrabajo(id))) return;

  try {
    await completarTrabajo(id, trabajo, await generarImagen(trabajo.peticion));
  } catch (err) {
    // No se relanza: Netlify repetiría la función.
    console.error(`Trabajo ${id}: ${err.message}`);
    await fallarTrabajo(id, trabajo, err.message);
  }
};

export const config = { path: '/interno/generar', method: 'POST', background: true };
