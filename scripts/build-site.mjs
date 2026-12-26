import { cp, copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

await import('./load-local-env.mjs');

const root = new URL('../', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
await mkdir(dist, { recursive: true });
const files = (await readdir(fileURLToPath(root))).filter((name) => name.toLowerCase().endsWith('.html'));
for (const file of files) {
  const source = await readFile(new URL('../' + file, import.meta.url), 'utf8');
  const isPublicWithHeader = /<header class="site-header"/.test(source) && !/espace-personnel|espace-professionnel|administration/.test(file);
  const injected = isPublicWithHeader
    ? source.replace('</body>', '<link rel="stylesheet" href="assets/site-session.css?v=avatar-actions-1"><script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script><script src="assets/supabase-config.runtime.js"></script><script src="assets/supabase-client.js"></script><script src="assets/ovr-idle-timeout.js" defer></script><link rel="stylesheet" href="/assets/ovr-confirm-logout.css?v=1"><script src="/assets/ovr-confirm-logout.js?v=1" defer></script><script src="assets/site-session.js?v=avatar-actions-1" defer></script></body>')
    : source;
  const usesSharedTypography = /href=["']\/?styles\.css(?:\?[^"']*)?["']/i.test(injected);
  const missingSharedFonts = usesSharedTypography && !/fonts\.googleapis\.com\/css[^"']*family=DM\+Sans[^"']*family=Manrope|fonts\.googleapis\.com\/css[^"']*family=Manrope[^"']*family=DM\+Sans/.test(injected);
  const sharedFonts = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400..800&amp;family=Manrope:wght@400..800&amp;display=swap">';
  const withTypography = missingSharedFonts ? injected.replace('</head>', sharedFonts + '</head>') : injected;
  await writeFile(new URL('../dist/' + file, import.meta.url), withTypography, 'utf8');
}
for (const file of ['styles.css', 'script.js', 'route-simulator.js']) await copyFile(new URL('../' + file, import.meta.url), new URL('../dist/' + file, import.meta.url));
for (const file of ['robots.txt', 'sitemap.xml', '_headers']) await copyFile(new URL('../' + file, import.meta.url), new URL('../dist/' + file, import.meta.url));
await copyFile(new URL('../service-worker.js', import.meta.url), new URL('../dist/service-worker.js', import.meta.url));
await cp(new URL('../assets/', import.meta.url), new URL('../dist/assets/', import.meta.url), { recursive: true, force: true });
const geoapifyKey = (process.env.GEOAPIFY_API_KEY || '').trim();
const mapConfig = `/* Configuration publique générée au build. Restreindre la clé aux domaines autorisés dans Geoapify. */\nwindow.OVR_MAP_CONFIG = Object.freeze(${JSON.stringify({ apiKey: geoapifyKey })});\n`;
await writeFile(new URL('../dist/assets/ovr-map-config.js', import.meta.url), mapConfig, 'utf8');
await import('./generate-supabase-config.mjs');
console.log(`Site statique construit dans dist/ (clé Geoapify ${geoapifyKey ? 'configurée' : 'absente'}).`);
