// Build a local character fallback library from a user-provided Psych Engine install.
// Only character definitions, their atlases and health icons are included.
const fs = require('node:fs');
const path = require('node:path');
const source = path.resolve(process.argv[2] || '');
const destination = path.resolve(__dirname, '../assets/psych-base');
const files = new Map();
function index(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) index(full);
    else files.set(path.relative(source, full).replaceAll('\\', '/').toLowerCase(), full);
  }
}
index(path.join(source, 'characters'));
index(path.join(source, 'images', 'characters'));
index(path.join(source, 'images', 'icons'));
const manifest = { characters: {}, files: {} };
function copy(key) {
  const full = files.get(key.toLowerCase());
  if (!full) return;
  const rel = path.relative(source, full).replaceAll('\\', '/');
  const out = path.join(destination, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(full, out);
  manifest.files[key.toLowerCase()] = rel;
}
for (const [key, full] of files) {
  if (!/^characters\/[^/]+\.json$/.test(key)) continue;
  const def = JSON.parse(fs.readFileSync(full, 'utf8'));
  const name = path.basename(key, '.json');
  manifest.characters[name] = key;
  copy(key);
  for (const img of String(def.image || '').split(',').map(s => s.trim()).filter(Boolean)) {
    copy('images/' + img + '.png');
    copy('images/' + img + '.xml');
  }
}
for (const key of files.keys()) if (/^images\/icons\/[^/]+\.png$/.test(key)) copy(key);
fs.mkdirSync(destination, { recursive: true });
fs.writeFileSync(path.join(destination, 'manifest.json'), JSON.stringify(manifest));
console.log('Prepared', Object.keys(manifest.characters).length, 'base characters.');
