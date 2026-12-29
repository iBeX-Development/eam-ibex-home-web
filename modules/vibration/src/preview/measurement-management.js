import { auditEntry, get, write, requireWorkspaceRole } from './store.js';
import { clean, place } from './equipment.js';
import { calibrationRangeFlags } from './calibration.js';
import { withoutFields } from './metadata.js';

export const recordStates = ['active', 'archived', 'trash'];
export const recordState = row => row.management?.state ?? 'active';
export const isActive = row => recordState(row) === 'active';
const uid = () => crypto.randomUUID();

function reject(code, mn, en, status = 422) {
  throw Object.assign(new Error(mn + ' / ' + en), { code, status });
}
export function requireActive(row) {
  if (!isActive(row)) reject('RECORD_INACTIVE', 'Эхлээд хэмжилтийг сэргээнэ үү.', 'Restore this measurement first.', 409);
  return row;
}

// Capture the version seen by the user. Changing a filter never expands a pending command.
export function selectionItem(row) {
  return { id: row.id, inputRevisionId: row.inputRevisionId, classificationRevision: row.classificationRevision ?? 0,
    sequence: row.management?.sequence ?? 0, filename: row.filename, sessionName: row.sessionName,
    equipmentId: row.equipmentId, pointId: row.pointId, equipmentCode: row.equipmentCode, pointCode: row.pointCode,
    folder: row.management?.folder ?? '', state: recordState(row), priorState: row.management?.priorState,
    fromDevice: !!row.manifest?.iot };
}
function historyFields(row) {
  const { state, folder, equipmentId, pointId, equipmentCode, pointCode, inputRevisionId } = selectionItem(row);
  return { state, folder, equipmentId, pointId, equipmentCode, pointCode, inputRevisionId,
    sessionId: row.sessionId, manufacturer: row.manufacturer, model: row.model };
}

async function target(destination, assetById, pointById) {
  if (destination?.type === 'folder' && typeof destination.name === 'string') {
    const name = clean(destination.name).normalize('NFC');
    if (name.length > 100 || (!name && destination.name !== '') || /[\u0000-\u001f]/.test(destination.name)) {
      reject('INVALID_FOLDER', 'Хавтасны нэрийг шалгана уу. 100 хүртэл тэмдэгт оруулна.', 'Use a folder name of up to 100 characters.');
    }
    return { folder: name };
  }
  if (destination?.type === 'point' && typeof destination.equipmentId === 'string' && typeof destination.pointId === 'string') {
    const [asset, point] = await Promise.all([assetById(destination.equipmentId), pointById(destination.pointId)]);
    if (asset && point && point.equipmentId === asset.id) return { asset, point };
  }
  reject('INVALID_DESTINATION', 'Төхөөрөмж болон түүнд бүртгэлтэй цэгийг сонгоно уу.', 'Choose an equipment item and one of its registered points.');
}

function reassigned(row, session, { asset, point }) {
  // A new placement is a new input revision. Prior reports keep the old snapshot.
  // The signal arrays and the actual acquisition sensor are unchanged.
  const manifest = { ...row.manifest, sessionId: session.id, sensorId: row.sensorId };
  delete manifest.calibrationId;
  delete manifest.calibrationRef;
  const flags = (row.flags ?? []).filter(f => f.code !== 'CALIBRATION_UNVERIFIED');
  if (row.signalKind === 'waveform') flags.push(...calibrationRangeFlags(row.channels, null));
  return { ...withoutFields(row, 'management'), version: row.version + 1, inputRevisionId: uid(),
    signalRevisionId: row.signalRevisionId ?? row.inputRevisionId, sessionId: session.id, manifest,
    equipmentId: asset.id, equipmentCode: asset.code, equipmentName: asset.name, equipmentLocation: place(asset),
    equipmentCategory: asset.categoryCode, manufacturer: asset.manufacturer ?? '', model: asset.model ?? '',
    pointId: point.id, pointCode: point.code, pointName: point.name, shaftName: point.shaftName, shaftId: point.shaftId,
    bearingSuggestion: point.bearingId ? { id: point.bearingId, name: point.bearingName } : null,
    sensorLabel: point.sensorLabel, calibration: null, calibrationRef: null, flags,
    qualityStatus: flags.length ? 'limited' : row.qualityStatus };
}

// Called inside browserApi's workspace write lock. No database changes until all rows pass.
export async function manageMeasurements(body, { assetById, pointById, classified }) {
  requireWorkspaceRole('operator');
  const { action, selection, destination } = body ?? {};
  if (!['move','archive','trash','restore'].includes(action) || !Array.isArray(selection) || !selection.length ||
    selection.some(item => typeof item?.id !== 'string' || !item.id) || new Set(selection.map(item => item.id)).size !== selection.length) {
    reject('INVALID_SELECTION', 'Давхардалгүй хэмжилт сонгоно уу.', 'Choose a nonempty set of distinct measurements.');
  }
  if (action === 'trash' && body.confirmTrash !== true) {
    reject('CONFIRM_TRASH', 'Устгах үйлдлийг баталгаажуулна уу.', 'Confirm moving these measurements to Trash.');
  }
  const to = action === 'move' ? await target(destination, assetById, pointById) : null;
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
  const entries = [], sessions = new Map(), batchId = uid();
  let changed = 0;
  for (const item of selection) {
    const raw = await get('records', item.id);
    const row = raw && await classified(raw);
    if (!row || item.inputRevisionId !== row.inputRevisionId || item.sequence !== (row.management?.sequence ?? 0) ||
        item.classificationRevision !== row.classificationRevision) {
      reject('REVISION_CHANGED', 'Сонгосон хэмжилт өөрчлөгдсөн байна. Жагсаалтаа шинэчилж дахин сонгоно уу.',
        'A measurement changed. Refresh the list and select again.', 412);
    }
    const state = recordState(row);
    if (!recordStates.includes(state) || (action === 'restore' && state === 'active') ||
      (action === 'trash' && state === 'trash') || (action === 'archive' && state !== 'active') ||
      (action === 'move' && state === 'trash')) {
      reject('INVALID_RECORD_STATE', 'Одоогийн төлөвт энэ үйлдлийг хийх боломжгүй.', 'Action unavailable in this state.', 409);
    }
    const sequence = item.sequence + 1;
    const management = { state, sequence, changedAt: new Date().toISOString(), folder: row.management?.folder ?? '' };
    let next = raw;
    if (action === 'archive') management.state = 'archived';
    if (action === 'trash') {
      management.state = 'trash';
      management.priorState = state;
    }
    if (action === 'restore') {
      management.state = state === 'trash' && row.management?.priorState === 'archived' ? 'archived' : 'active';
    }
    if (to?.point) {
      if (row.pointId === to.point.id && row.equipmentId === to.asset.id) continue;
      let session = sessions.get(row.sessionId);
      if (!session) {
        const source = await get('sessions', row.sessionId);
        if (!source || source.pointId !== row.pointId || source.equipmentId !== row.equipmentId) {
          reject('SESSION_MISMATCH', 'Сесс болон цэгийн холбоосыг шалгана уу.', 'Check the session and point binding.', 409);
        }
        if (source.remeasureId || source.remeasureTargetId) {
          reject('BOUND_SESSION', 'Дахин хэмжих даалгавартай мөрийн цэгийг солих боломжгүй. Хавтас сонгоно уу.',
            'A repeat-measurement task fixes this point. Choose a folder instead.', 409);
        }
        // Never reassign other files from a shared session, or reuse its import key.
        session = { ...source, id: uid(), equipmentId: to.asset.id, pointId: to.point.id, sourceSessionId: source.id,
          createdAt: management.changedAt, requestKey: null, fingerprint: null };
        sessions.set(row.sessionId, session);
        entries.push(['sessions', session], auditEntry('measurement.session', session.id));
      }
      if (row.manifest?.iot) {
        reject('BOUND_IOT', 'IoT хэмжилт мэдрэгчийн цэгтэй холбоотой. Хавтас сонгоно уу.',
          'IoT measurements retain their registered point. Choose a folder instead.', 409);
      }
      next = reassigned(raw, session, to);
      entries.push(['revisions', { id: next.inputRevisionId, recordId: next.id, record: next }],
        ['taxonomy', { id: next.id, manufacturer: next.manufacturer, model: next.model, revision: row.classificationRevision + 1 }]);
    } else if (to) {
      if (to.folder === management.folder) continue;
      management.folder = to.folder;
    }
    const updated = { ...next, management };
    const audit = auditEntry('measurement.' + action, row.id, sequence);
    const history = { ...audit[1], recordId: row.id, batchId, kind: action, revision: sequence, reason,
      previous: historyFields(row), next: historyFields(next === raw ? { ...row, management } : updated) };
    entries.push(['records', updated], ['classificationHistory', history], audit);
    changed++;
  }
  if (entries.length) await write(entries);
  return { changed, unchanged: selection.length - changed, batchId };
}
