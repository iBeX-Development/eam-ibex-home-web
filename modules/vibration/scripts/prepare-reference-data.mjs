import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const directory = fileURLToPath(new URL('../', import.meta.url));
const research = join(directory, 'research');
const catalogueSource = join(research, 'bearing-catalog');
const featureSource = join(research, 'benchmark-features');
const catalogueOutput = join(directory, 'public', 'bearing-catalog');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const sha256 = data => createHash('sha256').update(data).digest('hex');

function frequencies(definition, speed, earlierColumns) {
  if ('sameColumn' in definition) return earlierColumns[definition.sameColumn];
  if ('fixed' in definition) return speed.map(() => definition.fixed);
  if ('values' in definition) return definition.values;

  const corrections = new Map(definition.corrections ?? []);
  return speed.map((rpm, index) => {
    if (corrections.has(index)) return corrections.get(index);
    if ('roundedMillihertzPerRpm' in definition) {
      return Math.floor(rpm * definition.roundedMillihertzPerRpm + 0.5) / 1000;
    }
    return rpm / 60 * definition.rpmPerSecondMultiplier;
  });
}

async function prepareCatalogue(stage) {
  const manifest = await json(join(catalogueSource, 'manifest.json'));
  const speed = Array.from({ length: manifest.speed.count }, (_, i) =>
    manifest.speed.start + i * manifest.speed.step);
  let models = 0;
  let rows = 0;

  for (const shard of manifest.shards) {
    const source = await json(join(catalogueSource, shard.file));
    const sheetRows = source.rowSources.map(groups => groups.flatMap(group =>
      Array.from({ length: group.count }, (_, i) => [group.sheet, group.firstRow + i])));
    const result = {};

    for (const [id, model] of Object.entries(source.models)) {
      const sampleRows = sheetRows[model.sourceGroup];
      const columns = [];
      for (const definition of model.frequencies) columns.push(frequencies(definition, speed, columns));
      if (sampleRows?.length !== speed.length || columns.length !== 14 ||
        columns.some(column => column?.length !== speed.length)) {
        throw new Error('Invalid bearing catalogue column or RPM range for ' + id);
      }
      result[id] = speed.map((rpm, i) => [rpm, ...columns.map(column => column[i]), ...sampleRows[i]]);
      models++;
      rows += speed.length;
    }

    const ordered = JSON.stringify(result);
    if (Object.keys(result).length !== shard.modelCount || sha256(ordered) !== shard.rowsSha256) {
      throw new Error('Bearing catalogue failed comparison with the V91 reference rows: ' + shard.file);
    }
    await writeFile(join(stage, shard.file.replace(/\.json$/, '.bin')), gzipSync(ordered));
  }

  if (models !== manifest.models || rows !== manifest.rows) {
    throw new Error('The generated bearing catalogue is incomplete.');
  }
  await mkdir(catalogueOutput, { recursive: true });
  for (const file of await readdir(stage)) await rename(join(stage, file), join(catalogueOutput, file));
  return { models, rows };
}

async function prepareFeatures(stage) {
  const entries = await readdir(featureSource);
  for (const file of entries) {
    if (!file.endsWith('.f32.json')) continue;
    const definition = await json(join(featureSource, file));
    const count = definition.shape.reduce((product, length) => product * length, 1);
    if (definition.values.length !== count || definition.values.some(value => !Number.isFinite(value))) {
      throw new Error('Invalid numeric reference array: ' + file);
    }
    const raw = Buffer.alloc(count * 4);
    definition.values.forEach((value, i) => raw.writeFloatLE(value, i * 4));
    const output = join(directory, 'public', 'research', definition.release);
    const manifest = await json(join(output, 'release.json'));
    const expected = Object.values(manifest.validationInputs).find(item => item.file === definition.file);
    if (sha256(raw) !== definition.sha256 || expected?.sha256 !== definition.sha256) {
      throw new Error('Benchmark reference did not match its existing SHA-256: ' + file);
    }
    const temporary = join(stage, definition.file);
    await writeFile(temporary, raw);
    await rename(temporary, join(output, definition.file));
  }
}

function sampleTime(index, sampleRate) {
  const ticks = index * 10_000_000_000;
  const remainder = ticks % sampleRate;
  let value = Math.floor(ticks / sampleRate);
  if (remainder * 2 > sampleRate || (remainder * 2 === sampleRate && value % 2 === 1)) {
    value++;
  }
  const fixed = String(value).padStart(11, '0');
  return fixed.slice(0, -10) + '.' + fixed.slice(-10);
}

async function prepareSyntheticSample(stage) {
  const sampleRate = 4096;
  const rows = ['time_s,acceleration_m_s2,rpm'];
  for (let index = 0; index < 20_480; index++) {
    const time = index / sampleRate;
    const acceleration = 1.4 * Math.sin(2 * Math.PI * 30 * time)
      + 0.45 * Math.sin(2 * Math.PI * 60 * time);
    rows.push(sampleTime(index, sampleRate) + ',' + acceleration.toFixed(10) + ',1800.00000000');
  }
  const csv = rows.join('\n') + '\n';
  const original = '9472d30c494f32d70cb19f26e0da8926be6b5ac9d11f0b178ab29296fb7756dc';
  if (sha256(csv) !== original) {
    throw new Error('Synthetic 30 Hz and 60 Hz reference does not match the V91 fixture.');
  }
  const output = join(directory, 'public', 'samples');
  await mkdir(output, { recursive: true });
  const temporary = join(stage, 'fft-reference.csv');
  await writeFile(temporary, csv);
  await rename(temporary, join(output, 'fft-reference.csv'));
}

const stage = await mkdtemp(join(research, '.reference-build-'));
try {
  const { models, rows } = await prepareCatalogue(stage);
  await prepareFeatures(stage);
  await prepareSyntheticSample(stage);
  console.log('Verified and prepared V91 references for ' + models + ' models and ' + rows + ' RPM rows.');
} finally {
  await rm(stage, { recursive: true, force: true });
}
