// Punto de entrada de Claude: MCP por Streamable HTTP, sin sesiones.
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { rechazarSinClave } from '../../src/auth.mjs';
import { crearServidor } from '../../src/servidor.mjs';

export default async (req) => {
  const rechazo = rechazarSinClave(req);
  if (rechazo) return rechazo;
  if (req.method !== 'POST') {
    return Response.json(
      { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null },
      { status: 405, headers: { Allow: 'POST' } },
    );
  }
  const transporte = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await crearServidor(new URL(req.url).origin).connect(transporte);
  return transporte.handleRequest(req);
};

export const config = { path: '/mcp' };
