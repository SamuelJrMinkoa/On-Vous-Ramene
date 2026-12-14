import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
const allowed = new Set([
  'SUPABASE_URL',
  'SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_ANON_KEY',
  'GEOAPIFY_API_KEY',
  'OVR_VAPID_PUBLIC_KEY',
]);

let contents;
try {
  contents = await readFile(envPath, 'utf8');
} catch (error) {
  if (error?.code === 'ENOENT') contents = '';
  else throw error;
}

for (const sourceLine of contents.split(/\r?\n/)) {
  const line = sourceLine.trim().replace(/^export\s+/, '');
  if (!line || line.startsWith('#')) continue;
  const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
  if (!match || !allowed.has(match[1]) || process.env[match[1]] !== undefined) continue;

  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  } else {
    value = value.replace(/\s+#.*$/, '').trim();
  }
  process.env[match[1]] = value;
}
