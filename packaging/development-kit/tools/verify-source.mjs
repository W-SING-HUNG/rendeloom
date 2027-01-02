import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const base = new URL('../', import.meta.url);
const entries = JSON.parse(await readFile(new URL('tools/source-manifest.json', base), 'utf8'));
const bad = [];
for (const {path, sha256} of entries.files) {
  if (path.split('/').some(s => !s || s === '..' || s === '.') || /[:\\]/.test(path)) throw Error('Invalid filename');
  try {
    const file = await readFile(new URL('project/' + path.split('/').map(encodeURIComponent).join('/'), base));
    if (createHash('sha256').update(file).digest('hex') !== sha256) bad.push(path);
  } catch {bad.push(path);}
}
if (bad.length) {console.error('Missing or changed source files:', bad.join('\n')); process.exitCode = 1;}
else console.log('RendeLoom ' + entries.version + ': ' + entries.files.length + ' source files match.');
