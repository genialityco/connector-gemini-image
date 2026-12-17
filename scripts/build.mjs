// Prepara public/: la biblioteca de MCP Apps que carga el visor y una portada mínima.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';

mkdirSync('public/vendor', { recursive: true });
copyFileSync(
  'node_modules/@modelcontextprotocol/ext-apps/dist/src/app-with-deps.js',
  'public/vendor/mcp-app.js',
);
writeFileSync(
  'public/index.html',
  '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Conector MCP</title><p>Conector MCP activo.</p></html>\n',
);
console.log('public/ preparado');
