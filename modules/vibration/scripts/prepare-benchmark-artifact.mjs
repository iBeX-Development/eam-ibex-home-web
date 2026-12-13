import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const asset = 'M07-f97f3bd5686ade61';
const data = Buffer.concat(await Promise.all([0, 1, 2].map(part => {
  const name = asset + '.part' + String(part).padStart(2, '0');
  return readFile(new URL('../research/artifacts/' + name, import.meta.url));
})));
const expected = 'f97f3bd5686ade6156a01bc2012dd7bd5cfc8e38ec40b135f3266e2abdcc083a';
if (createHash('sha256').update(data).digest('hex') !== expected) {
  throw new Error('Vibration M07 benchmark failed SHA-256 verification.');
}

const target = fileURLToPath(new URL('../public/research/ottawa-v1/', import.meta.url));
const temporary = await mkdtemp(join(target, '.m07-'));
try {
  const name = asset + '.onnx';
  await writeFile(join(temporary, name), data);
  await rename(join(temporary, name), join(target, name));
} finally {
  await rm(temporary, { recursive: true, force: true });
}
