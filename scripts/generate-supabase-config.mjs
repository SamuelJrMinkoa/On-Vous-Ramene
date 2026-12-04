import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = (process.env.SUPABASE_URL || '').trim();
const anonKey = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

if ((url && !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) || (anonKey && !/^(sb_publishable_|eyJ)/.test(anonKey))) {
  throw new Error('SUPABASE_URL ou SUPABASE_ANON_KEY/SUPABASE_PUBLISHABLE_KEY a un format invalide.');
}

const output = fileURLToPath(new URL('../dist/assets/supabase-config.runtime.js', import.meta.url));
await mkdir(dirname(output), { recursive: true });
const config = `/* Généré au build depuis les variables Netlify. Cette configuration publique ne contient aucun secret. */\nwindow.OVR_SUPABASE_CONFIG = Object.freeze(${JSON.stringify({ url, anonKey })});\n`;
await writeFile(output, config, 'utf8');
console.log(`Configuration Supabase générée (${url ? 'URL définie' : 'URL absente'}, ${anonKey ? 'clé publique définie' : 'clé publique absente'}).`);
