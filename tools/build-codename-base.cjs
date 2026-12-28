// Copy the shared visual assets from a user-provided Codename Engine install.
const fs = require('node:fs');
const path = require('node:path');
if (!process.argv[2]) throw new Error('Provide the Codename assets directory.');
const source = path.resolve(process.argv[2]);
const dest = path.resolve(__dirname, '../assets/codename-base');
const files = {};
function copyTree(relative) {
  const dir = path.join(source, relative);
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relative + '/' + entry.name;
    if (entry.isDirectory()) copyTree(rel);
    else if (/\.(png|xml|json)$/i.test(entry.name)) {
      const out = path.join(dest, rel);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(path.join(source, rel), out);
      files[rel.toLowerCase()] = rel;
    }
  }
}
for (const dir of ['data/characters', 'data/stages', 'images/characters', 'images/stages', 'images/icons']) copyTree(dir);
fs.mkdirSync(dest, { recursive: true });
fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify({ files }));
console.log('Prepared', Object.keys(files).length, 'Codename shared visual files.');
