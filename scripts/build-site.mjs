import { cp, copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

await import('./load-local-env.mjs');

const root = new URL('../', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
await mkdir(dist, { recursive: true });
const files = (await readdir(fileURLToPath(root))).filter((name) => name.toLowerCase().endsWith('.html'));
for (const file of files) await copyFile(new URL('../' + file, import.meta.url), new URL('../dist/' + file, import.meta.url));
for (const file of ['styles.css', 'script.js', 'route-simulator.js']) await copyFile(new URL('../' + file, import.meta.url), new URL('../dist/' + file, import.meta.url));
for (const file of ['robots.txt', 'sitemap.xml', '_headers']) await copyFile(new URL('../' + file, import.meta.url), new URL('../dist/' + file, import.meta.url));
await copyFile(new URL('../service-worker.js', import.meta.url), new URL('../dist/service-worker.js', import.meta.url));
await cp(new URL('../assets/', import.meta.url), new URL('../dist/assets/', import.meta.url), { recursive: true, force: true });
const geoapifyKey = (process.env.GEOAPIFY_API_KEY || '').trim();
const mapConfig = `/* Configuration publique générée au build. Restreindre la clé aux domaines autorisés dans Geoapify. */\nwindow.OVR_MAP_CONFIG = Object.freeze(${JSON.stringify({ apiKey: geoapifyKey })});\n`;
await writeFile(new URL('../dist/assets/ovr-map-config.js', import.meta.url), mapConfig, 'utf8');
await import('./generate-supabase-config.mjs');
console.log(`Site statique construit dans dist/ (clé Geoapify ${geoapifyKey ? 'configurée' : 'absente'}).`);
