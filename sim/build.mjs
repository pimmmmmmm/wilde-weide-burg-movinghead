// Bundles sim/main.js (with the core and the venue config) and three.js into one self-contained index.html
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const venue = readFileSync(new URL('../config/venue.json', import.meta.url), 'utf8');
const r = await build({
  entryPoints: [new URL('./main.js', import.meta.url).pathname],
  bundle: true, format: 'iife', minify: true, write: false, target: 'es2019',
  define: { __VENUE__: JSON.stringify(JSON.parse(venue)) },
  external: ['node:*'],
});
const app = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const page = readFileSync(new URL('./page.tpl.html', import.meta.url), 'utf8');
const three = readFileSync(new URL('./three.min.js', import.meta.url), 'utf8').replace(/<\/script/gi, '<\\/script');
// replacement functions, so that "$&" and friends in the code are not read as patterns
const out = page.replace('/*__THREE__*/', () => three).replace('/*__APP__*/', () => app);
writeFileSync(new URL('../index.html', import.meta.url), out);
console.log('index.html written,', out.length, 'bytes');
