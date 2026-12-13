import { fileDigest } from './import-batch.js';
import { get, list } from './store.js';
import { MAX_BATCH_ITEMS, MAX_FILE_BYTES } from './import-limits.js';
import { measurementProvenance } from './measurement-provenance.js';
import { timestamp } from './input-validation.js';
import { storageBudget } from './storage-budget.js';

import { legacyMigrationFormat, migrationFormat } from './migration-format.js';
const shaPattern = /^[a-f0-9]{64}$/;
const hasText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const mappingFields = ['format', 'sheet', 'kind', 'layout', 'delimiter', 'decimalMark', 'widths', 'timeUnit', 'timeColumn',
  'speedColumn', 'declaredRateHz', 'channels', 'xMode', 'analysisProfile', 'rpm', 'amplitudeScale', 'densityBasis',
  'firstRow', 'lastRow', 'raw', 'calibrationRef', 'sensorId', 'sensorMount'];
const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object' ?
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, ordered(item)])) : value;
const validRpm = value => Number.isFinite(value) && value > 0 ? value : null;
function migrationMapping(value, fallback) {
  return {
    ...Object.fromEntries(mappingFields.filter(field => Object.hasOwn(value, field)).map(field => [field, value[field]])),
    provenance: measurementProvenance(value.provenance, fallback, value),
  };
}
function migrationSession(item) {
  return { name: item.sessionName.trim(), measuredAt: new Date(timestamp(item.measuredAt)).toISOString(),
    operatingMode: item.operatingMode?.trim() || 'V47', rpm: validRpm(item.rpm), loadCondition: item.loadCondition?.trim() || null };
}
async function migrationHash({ filename, sha256, pointId, session, mapping }) {
  const bytes = new TextEncoder().encode(JSON.stringify(ordered({ filename, sha256, pointId, session, mapping })));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('');
}

async function storedFingerprint(existing) {
  if (existing.legacy.fingerprint) return existing.legacy.fingerprint;
  const original = (existing.version ?? 1) === 1 ? existing :
    (await list('revisions')).find(item => item.recordId === existing.id && item.record.version === 1)?.record;
  const session = original ? await get('sessions', original.sessionId) : null;
  if (!session || !original.manifest) return null;
  return migrationHash({ filename: original.filename, sha256: original.sourceSha256, pointId: original.pointId,
    session: migrationSession({ ...session, sessionName: session.name }), mapping: migrationMapping(original.manifest, original) });
}

export async function inspectMigration(form, pointById) {
  const manifestFile = form.get('manifest');
  if (!manifestFile || manifestFile.size > 1024 * 1024) throw new Error('1 MiB хүртэлх JSON зураглал оруулна уу. / Add a JSON mapping up to 1 MiB.');
  const manifest = JSON.parse(await manifestFile.text());
  if (![migrationFormat, legacyMigrationFormat].includes(manifest?.schema) || !hasText(manifest.source, 160) || !Array.isArray(manifest.records)
    || !manifest.records.length || manifest.records.length > MAX_BATCH_ITEMS) throw new Error('Шилжилтийн JSON бүтэц буруу байна. / Invalid migration manifest.');
  const files = form.getAll('source');
  if (files.length > MAX_BATCH_ITEMS || files.some(file => file.size > MAX_FILE_BYTES)) throw new Error('Файлын тоо эсвэл хэмжээ хэтэрсэн. / File limits exceeded.');
  const byName = new Map(), hashes = new Map(), seenIds = new Set(), missingObjects = new Map();
  for (const file of files) {
    if (!byName.has(file.name)) byName.set(file.name, []);
    byName.get(file.name).push(file);
  }
  const source = manifest.source.trim();
  const migrated = new Map();
  for (const row of (await list('records')).filter(row => row.legacy)) {
    const key = row.legacy.id && row.legacy.source ? JSON.stringify([row.legacy.source.trim(), row.legacy.id]) : row.legacy.key;
    migrated.set(key, row);
  }
  const entries = [];
  for (const [index, item] of manifest.records.entries()) {
    const key = JSON.stringify([source, item?.legacyId]);
    const existing = migrated.get(key);
    const view = { index: index + 1, legacyId: item?.legacyId ?? '—', filename: item?.filename ?? '—',
      expectedSha256: item?.sha256 ?? null, recordId: existing?.id ?? null, pointId: item?.pointId ?? null, status: 'ready' };
    let file, fingerprint, mapping, session;
    if (!hasText(item?.legacyId, 160) || !hasText(item.filename, 255) || !shaPattern.test(item.sha256) || !hasText(item.sessionName, 160)
      || !hasText(item.measuredAt, 48) || !Number.isFinite(timestamp(item.measuredAt))
      || !hasText(item.pointId, 100) || !item.mapping || typeof item.mapping !== 'object' || Array.isArray(item.mapping)
      || (item.operatingMode != null && typeof item.operatingMode !== 'string') ||
      (item.loadCondition != null && typeof item.loadCondition !== 'string') || (item.rpm != null && !validRpm(item.rpm))) view.status = 'invalid';
    else if (seenIds.has(key)) view.status = 'duplicate_id';
    else {
      try {
        mapping = migrationMapping(item.mapping, item.provenance);
        session = migrationSession(item);
        fingerprint = await migrationHash({ ...item, session, mapping });
        view.mappingSessionSha256 = fingerprint;
        if (existing) {
          if (await storedFingerprint(existing) !== fingerprint) view.status = 'conflict';
          else view.status = await get('sources', item.sha256) ? 'existing' : 'missing_stored_source';
        } else if (!await pointById(item.pointId)) view.status = 'missing_point';
        else if (!byName.has(item.filename)) view.status = 'missing_source';
        else {
          const matched = byName.get(item.filename);
          for (const blob of matched) if (!hashes.has(blob)) hashes.set(blob, await fileDigest(blob));
          file = matched.find(blob => hashes.get(blob) === item.sha256);
          if (!file) view.status = 'hash_mismatch';
          else {
            view.observedSha256 = hashes.get(file);
            view.objectExists = Boolean(await get('sources', view.observedSha256));
            if (!view.objectExists) missingObjects.set(view.observedSha256, file.size);
          }
        }
      } catch (issue) {
        view.status = 'invalid';
        view.detail = issue.message;
      }
    }
    seenIds.add(key);
    entries.push({ view, item, key, source, file, fingerprint, mapping, session });
  }
  const storage = await storageBudget([...missingObjects.values()].reduce((bytes, size) => bytes + size, 0));
  if (!storage.fits) for (const entry of entries.filter(item => item.view.status === 'ready')) entry.view.status = 'quota_exceeded';
  return { entries, storage };
}
