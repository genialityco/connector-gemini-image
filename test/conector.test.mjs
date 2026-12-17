// Prueba el conector completo con Blobs en local y Gemini simulado: no gasta nada.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { setEnvironmentContext } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import generar from '../netlify/functions/generar.mjs';
import imagen from '../netlify/functions/imagen.mjs';
import mcp from '../netlify/functions/mcp.mjs';

const ORIGEN = 'https://conector.test';
const CLAVE = 'clave-de-prueba';
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const fetchReal = globalThis.fetch;
let servidor;
let carpeta;
let peticionesGemini;
let respuestaGemini;
let enSegundoPlano;

const exito = () =>
  Response.json({
    steps: [
      { type: 'thought', content: [{ type: 'image', mime_type: 'image/png', data: 'Ym9ycmFkb3I=' }] },
      { type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: PIXEL }] },
    ],
  });

// Hace de red: reparte las peticiones entre las funciones, Gemini simulado y Blobs.
async function red(entrada, opciones) {
  const req = new Request(entrada, opciones);
  const url = new URL(req.url);
  if (url.hostname === 'generativelanguage.googleapis.com') {
    peticionesGemini.push({ clave: req.headers.get('x-goog-api-key'), cuerpo: await req.json() });
    return respuestaGemini();
  }
  if (url.origin !== ORIGEN) return fetchReal(entrada, opciones);
  if (url.pathname === '/mcp') return mcp(req);
  if (url.pathname === '/interno/generar') {
    enSegundoPlano = generar(req);
    return new Response(null, { status: 202 });
  }
  if (url.pathname === '/.netlify/images') {
    return new Response(Buffer.from(PIXEL, 'base64'), { headers: { 'Content-Type': 'image/webp' } });
  }
  return imagen(req);
}

async function conectar(clave = CLAVE) {
  const cliente = new Client({ name: 'prueba', version: '1.0.0' });
  await cliente.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGEN}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${clave}` } },
    }),
  );
  return cliente;
}

const llamar = (cliente, name, args) => cliente.callTool({ name, arguments: args });

before(async () => {
  carpeta = await mkdtemp(join(tmpdir(), 'conector-'));
  servidor = new BlobsServer({ directory: carpeta, token: 'token' });
  const { port } = await servidor.start();
  const url = `http://localhost:${port}`;
  setEnvironmentContext({ edgeURL: url, uncachedEdgeURL: url, siteID: 'sitio', token: 'token' });
  process.env.CONNECTOR_KEY = CLAVE;
  process.env.GEMINI_API_KEY = 'clave-gemini';
  delete process.env.GEMINI_IMAGE_MODEL;
  globalThis.fetch = red;
});

after(async () => {
  globalThis.fetch = fetchReal;
  await servidor.stop();
  await rm(carpeta, { recursive: true, force: true });
});

beforeEach(() => {
  peticionesGemini = [];
  respuestaGemini = exito;
});

test('rechaza peticiones sin la clave correcta', async () => {
  for (const headers of [{}, { 'x-api-key': 'mala' }, { Authorization: 'Bearer ' }]) {
    const req = () => new Request(`${ORIGEN}/mcp`, { method: 'POST', headers, body: '{}' });
    assert.equal((await mcp(req())).status, 401);
    assert.equal((await generar(req())).status, 401);
  }
});

test('se cierra si CONNECTOR_KEY no está configurada', async () => {
  delete process.env.CONNECTOR_KEY;
  try {
    assert.equal((await mcp(new Request(`${ORIGEN}/mcp`, { method: 'POST', body: '{}' }))).status, 500);
  } finally {
    process.env.CONNECTOR_KEY = CLAVE;
  }
});

test('anuncia las herramientas y el visor', async () => {
  const cliente = await conectar();
  const { tools } = await cliente.listTools();
  assert.deepEqual(tools.map((t) => t.name), ['generar_imagen', 'editar_imagen', 'ver_imagen']);
  const uri = tools[0]._meta.ui.resourceUri;
  const { contents } = await cliente.readResource({ uri });
  assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.ok(contents[0].text.includes(`${ORIGEN}/vendor/mcp-app.js`));
  assert.deepEqual(contents[0]._meta.ui.csp.resourceDomains, [ORIGEN]);
});

test('genera, consulta, sirve y edita una imagen', async () => {
  const cliente = await conectar();
  const generada = await llamar(cliente, 'generar_imagen', { prompt: 'un gato', aspecto: '16:9' });
  const { id, url } = generada.structuredContent;
  await enSegundoPlano;

  assert.equal(peticionesGemini[0].clave, 'clave-gemini');
  assert.deepEqual(peticionesGemini[0].cuerpo.response_format, {
    type: 'image', mime_type: 'image/jpeg', image_size: '1K', aspect_ratio: '16:9',
  });

  const vista = await llamar(cliente, 'ver_imagen', { id });
  assert.ok(vista.content[0].text.includes(url));
  assert.equal(vista.content[1].type, 'image');

  const servida = await fetch(url);
  assert.equal(servida.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await servida.arrayBuffer()).toString('base64'), PIXEL);
  assert.equal((await (await fetch(`${ORIGEN}/estado/${id}`)).json()).estado, 'lista');

  await llamar(cliente, 'editar_imagen', {
    prompt: 'ponle sombrero', transparente: true, imagenes: [url, 'https://ejemplo.com/foto.jpg'],
  });
  await enSegundoPlano;
  const { input, response_format } = peticionesGemini[1].cuerpo;
  assert.deepEqual(input[0], { type: 'image', mime_type: 'image/png', data: PIXEL });
  assert.deepEqual(input[1], { type: 'image', uri: 'https://ejemplo.com/foto.jpg', mime_type: 'image/jpeg' });
  assert.equal(response_format.background, 'transparent');
  assert.equal(response_format.mime_type, 'image/png');
});

test('un reintento de Netlify no vuelve a llamar a Gemini', async () => {
  const cliente = await conectar();
  let liberar;
  respuestaGemini = () => new Promise((resolve) => { liberar = () => resolve(exito()); });
  const { structuredContent } = await llamar(cliente, 'generar_imagen', { prompt: 'un perro' });
  const primera = enSegundoPlano;
  while (!liberar) await new Promise((r) => setTimeout(r, 5));
  await fetch(`${ORIGEN}/interno/generar`, {
    method: 'POST', headers: { 'x-api-key': CLAVE }, body: JSON.stringify({ id: structuredContent.id }),
  });
  await enSegundoPlano;
  liberar();
  await primera;
  assert.equal(peticionesGemini.length, 1);
});

test('comunica los errores de Gemini', async () => {
  const cliente = await conectar();
  const casos = [
    [() => Response.json({ error: { message: 'cuota agotada' } }, { status: 429 }), /429: cuota agotada/],
    [() => Response.json({ status: 'completed', steps: [] }), /no devolvió ninguna imagen/],
    [() => new Response('<html>'), /Respuesta no válida/],
  ];
  for (const [respuesta, esperado] of casos) {
    respuestaGemini = respuesta;
    const { structuredContent } = await llamar(cliente, 'generar_imagen', { prompt: 'x' });
    await enSegundoPlano;
    const vista = await llamar(cliente, 'ver_imagen', { id: structuredContent.id });
    assert.equal(vista.isError, true);
    assert.match(vista.content[0].text, esperado);
  }
});

test('rechaza referencias y opciones no válidas sin llamar a Gemini', async () => {
  const cliente = await conectar();
  const desconocido = '00000000-0000-4000-8000-000000000000';
  for (const ref of ['http://ejemplo.com/a.png', 'file:///etc/passwd', '../x', desconocido]) {
    assert.equal((await llamar(cliente, 'editar_imagen', { prompt: 'x', imagenes: [ref] })).isError, true, ref);
  }
  assert.equal((await llamar(cliente, 'generar_imagen', { prompt: 'x', transparente: true, resolucion: '4K' })).isError, true);
  assert.equal((await llamar(cliente, 'ver_imagen', { id: desconocido })).isError, true);
  assert.equal((await fetch(`${ORIGEN}/img/${desconocido}`)).status, 404);
  assert.equal((await fetch(`${ORIGEN}/img/nada`)).status, 404);
  assert.equal(peticionesGemini.length, 0);
});
