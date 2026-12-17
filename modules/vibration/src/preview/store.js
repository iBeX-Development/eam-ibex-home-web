import { requireLive } from '../environment.js';
import { monitoringRows } from './monitoring.js';

export const databaseVersion = 10;
const legacyName = 'full-vibration-trial-1';
let workspace;
let name;

export function configureWorkspace(profile) {
  requireLive();
  if (!/^[a-f0-9]{64}$/.test(profile?.workspaceId ?? '') || !['viewer', 'operator', 'analyst', 'admin'].includes(profile.role)
    || !Array.isArray(profile.roles) || typeof profile.name !== 'string') {
    throw new Error('Invalid workspace identity.');
  }
  if (workspace && (workspace.workspaceId !== profile.workspaceId || workspace.owner !== (profile.owner === true))) {
    throw new Error('Reload the page after changing accounts.');
  }
  workspace = { workspaceId: profile.workspaceId, owner: profile.owner === true,
    name: profile.name, role: profile.role, roles: [...profile.roles] };
  name = workspace.owner ? legacyName : 'ibex-workspace-' + workspace.workspaceId;
}

export function workspaceActor() {
  if (!workspace) {
    throw Object.assign(new Error('Нэвтэрч орно уу. / Sign in to open the workspace.'), { code: 'SIGN_IN_REQUIRED', status: 401 });
  }
  return { actorId: workspace.workspaceId, actor: workspace.name || workspace.workspaceId.slice(0, 12), actorRole: workspace.role };
}

export function requireWorkspaceRole(role) {
  const actor = workspaceActor();
  if (role && !workspace.roles.includes(role)) {
    throw Object.assign(new Error('Энэ үйлдлийг хийх эрх шаардлагатай. / Your role does not allow this action.'), { code: 'ACCESS_DENIED', status: 403 });
  }
  return actor;
}

export const auditEntry = (name, objectId, objectVersion) => ['audit', {
  id: crypto.randomUUID(), name, objectId, ...(objectVersion == null ? {} : { objectVersion }),
  ...workspaceActor(), createdAt: new Date().toISOString(),
}];
export const stores = ['sessions', 'records', 'revisions', 'signals', 'sources', 'imports', 'jobs',
  'runs', 'series', 'reviews', 'reports', 'exports', 'audit', 'remeasure', 'pendingImports', 'experiments', 'batches', 'trainingLabels', 'trainingRuns', 'modelDecisions',
  'bearings', 'standards', 'equipment', 'equipmentModels', 'equipmentTypes', 'points', 'taxonomy', 'calibrations', 'classificationHistory'];
const leaseStore = 'writeLeases';
export const monitoringStore = 'monitoringSummaries';
const indexed = {
  points: { byEquipment: 'equipmentId' },
  sessions: { byRequest: 'requestKey', byPoint: 'pointId' },
  imports: { byRequest: 'key' },
  jobs: { byStatus: 'status' },
  reviews: { byStatus: 'status', byApproved: 'approvedKey' },
  records: { bySession: 'sessionId', byPoint: 'pointId', byEquipment: 'equipmentId' },
  classificationHistory: { byRecord: 'recordId' },
  calibrations: { byPoint: 'pointId' },
  remeasure: { byReview: 'reviewId' },
};
const dated = ['jobs', 'runs', 'reviews', 'reports', 'records', 'batches', 'audit', 'sources'];
let connection;

function withReviewIndexes(review) {
  const decisions = review.decisions ?? [];
  const latest = decisions.at(-1);
  return { ...review, decisionIds: decisions.map(decision => decision.id),
    approvedKey: latest?.decision === 'APPROVE' && review.status === 'APPROVE' ? [latest.createdAt, latest.id] : undefined };
}

function saveMonitoring(tx, run) {
  const table = tx.objectStore(monitoringStore);
  if (run.status !== 'SUCCEEDED') { table.delete(run.id); return; }
  const save = readings => {
    const rows = monitoringRows(run, readings);
    if (rows.length) table.put({ id: run.id, createdAt: run.createdAt, rows });
    else table.delete(run.id);
  };
  const ids = [...new Set((run.channels ?? []).filter(channel => !Object.hasOwn(channel, 'sourceDataset'))
    .map(channel => channel.revisionId).filter(Boolean))];
  if (!ids.length) { save(); return; }
  const readings = new Map();
  let remaining = ids.length;
  for (const id of ids) {
    const request = tx.objectStore('revisions').get(id);
    request.onsuccess = () => {
      readings.set(id, request.result?.record);
      if (--remaining === 0) save(readings);
    };
  }
}

function database() {
  requireLive();
  workspaceActor();
  if (!connection) connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(name, databaseVersion);
    request.onupgradeneeded = event => {
      const tx = request.transaction;
      for (const store of [...stores, leaseStore, monitoringStore]) {
        const table = request.result.objectStoreNames.contains(store)
          ? request.transaction.objectStore(store) : request.result.createObjectStore(store, { keyPath: 'id' });
        for (const [index, key] of Object.entries(indexed[store] ?? {})) {
          if (!table.indexNames.contains(index)) table.createIndex(index, key);
        }
        if (dated.includes(store) && !table.indexNames.contains('byNewest')) table.createIndex('byNewest', ['createdAt', 'id']);
      }
      const reviews = tx.objectStore('reviews');
      if (!reviews.indexNames.contains('byDecision')) reviews.createIndex('byDecision', 'decisionIds', { multiEntry: true });
      if (event.oldVersion > 0 && event.oldVersion < 8) {
        const approvals = reviews.openCursor();
        approvals.onsuccess = () => {
          const cursor = approvals.result;
          if (!cursor) return;
          cursor.update(withReviewIndexes(cursor.value));
          cursor.continue();
        };
        const runs = tx.objectStore('runs').openCursor();
        runs.onsuccess = () => {
          const cursor = runs.result;
          if (!cursor) return;
          saveMonitoring(tx, cursor.value);
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        connection = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Object.assign(new Error('Өмнөх табыг хаагаад дахин оролдоно уу. / Close the older tab and retry the database upgrade.'),
      { code: 'STORAGE_UPGRADE_BLOCKED' }));
  }).catch(error => {
    connection = null;
    throw error;
  });
  return connection;
}

async function query(store, run) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = run(db.transaction(store).objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const get = (store, id) => query(store, table => table.get(id));
export const list = store => query(store, table => table.getAll());
export const findIndexed = (store, index, key) => query(store, table => table.index(index).get(key));
export const listIndexed = (store, index, key) => query(store, table => table.index(index).getAll(key));
export const countRows = store => query(store, table => table.count());
export const countIndexed = (store, index, key) => query(store, table => table.index(index).count(key));

export async function datedPage(store, { limit, cursor, match = () => true, index = 'byNewest' }) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const table = db.transaction(store).objectStore(store);
    const bound = cursor ? IDBKeyRange.upperBound(cursor, true) : undefined;
    const request = table.index(index).openCursor(bound, 'prev');
    const items = [];
    let lastKey;
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const row = request.result;
      if (!row) { resolve({ items, nextCursor: null }); return; }
      if (match(row.value)) {
        if (items.length === limit) {
          resolve({ items, nextCursor: JSON.stringify(lastKey) });
          return;
        }
        items.push(row.value);
        lastKey = row.key;
      }
      row.continue();
    };
  });
}

export async function write(entries) {
  const db = await database();
  const names = [...new Set(entries.map(([store]) => store))];
  if (names.includes('runs')) {
    if (!names.includes('revisions')) names.push('revisions');
    names.push(monitoringStore);
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new Error('Хадгалах ажиллагаа тасалдлаа.'));
    try {
      for (const [name, item, operation] of entries) {
        const store = tx.objectStore(name);
        if (operation === 'delete') store.delete(item.id);
        else store.put(name === 'reviews' ? withReviewIndexes(item) : item);
      }
      for (const [name, item, operation] of entries) {
        if (name !== 'runs') continue;
        if (operation === 'delete') tx.objectStore(monitoringStore).delete(item.id);
        else saveMonitoring(tx, item);
      }
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

let pending = Promise.resolve();
export function serialize(run) {
  workspaceActor();
  if (globalThis.navigator?.locks) return navigator.locks.request(name, run);
  const next = pending.then(() => withWriteLease(run));
  pending = next.catch(() => {});
  return next;
}

function claimWriteLease(db, owner, release = false) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(leaseStore, 'readwrite');
    const store = tx.objectStore(leaseStore);
    const request = store.get(name);
    let granted = false;
    tx.onabort = () => reject(tx.error ?? new Error('Could not secure the browser write lock.'));
    tx.oncomplete = () => resolve(granted);
    request.onsuccess = () => {
      const lease = request.result;
      if (release) {
        if (lease?.owner === owner) store.delete(name);
      } else if (!lease || lease.until <= Date.now() || lease.owner === owner) {
        granted = true;
        store.put({ id: name, owner, until: Date.now() + 240_000 });
      }
    };
  });
}

async function withWriteLease(run) {
  const db = await database();
  const owner = crypto.randomUUID();
  while (!(await claimWriteLease(db, owner))) await new Promise(resolve => setTimeout(resolve, 75));
  const renew = setInterval(() => { void claimWriteLease(db, owner).catch(() => {}); }, 30_000);
  try { return await run(); }
  finally { clearInterval(renew); await claimWriteLease(db, owner, true); }
}

export async function snapshotRows() {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores);
    const snapshot = {};
    tx.oncomplete = () => resolve(snapshot);
    tx.onabort = () => reject(tx.error);
    for (const name of stores) {
      const request = tx.objectStore(name).getAll();
      request.onsuccess = () => { snapshot[name] = request.result; };
    }
  });
}

export async function update(store, id, change, auditRow) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(auditRow?[store,'audit']:store, 'readwrite');
    const table = tx.objectStore(store);
    const reader = table.get(id);
    let changed;
    tx.oncomplete = () => resolve(changed);
    tx.onabort = () => reject(tx.error || new Error('Хадгалах ажиллагаа тасалдлаа.'));
    reader.onsuccess = () => {
      try {
        const current = reader.result;
        if (current == null || change(current) === false) return;
        table.put(store === 'reviews' ? withReviewIndexes(current) : current);
        if(auditRow)tx.objectStore('audit').put(auditRow[1]);
        changed = current;
      } catch (issue) {
        tx.abort();
        reject(issue);
      }
    };
  });
}
