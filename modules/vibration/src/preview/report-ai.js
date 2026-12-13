import { modulePath } from '../module-paths.js';
import { calibrationApplies } from './calibration.js';
import { evidenceName } from './evidence-name.js';

const issue = (code, mn, en) => Object.assign(new Error(mn + ' / ' + en), { code, status: 422 });

export function reportAiEvidence(links) {
  const channels = new Map(), references = new Map();
  for (const { evidence } of [...links].sort((a, b) => a.decision.id.localeCompare(b.decision.id))) {
    for (const { run, row, channel } of evidence) {
      if (!Number.isFinite(row.value) || references.has(row.id)) continue;
      const key = JSON.stringify([run.id, channel.id]);
      if (!channels.has(key)) {
        channels.set(key, {
          axis: channel.axis, quantity: channel.quantity, sampleRate: channel.sampleRate, rpm: channel.rpm, rpmSource: channel.rpmSource,
          calibrated: calibrationApplies(channel.calibration, channel.pointId, channel.sensorId, channel.measuredAt)
            && channel.calibration.unit === channel.unit,
          synthetic: channel.synthetic === true, limited: channel.qualityStatus === 'limited',
          bearingMarkers: channel.bearing?.rpm === channel.rpm ? channel.bearing?.markers ?? [] : [],
          rows: [],
        });
      }
      const ref = 'E' + (references.size + 1);
      const { method, kind, value, unit, frequency, startHz, endHz, order, timeSeconds } = row;
      channels.get(key).rows.push({ ref, method, kind, value, unit, frequency, startHz, endHz, order, timeSeconds });
      references.set(row.id, { ref, id: row.id, analysisId: run.id, recordId: channel.recordId, channel: channel.name, axis: channel.axis,
        method, kind, value, unit, frequency, startHz, endHz, order, timeSeconds, label: row.label });
      if (channels.size > 36 || references.size > 360) throw issue('AI_EVIDENCE_LIMIT',
        'Нэг AI хүсэлтэд 36 суваг, 360 нотолгоо хүртэл хамруулна.', 'An AI request can include up to 36 channels and 360 evidence items.');
    }
  }
  if (!references.size) throw issue('AI_EVIDENCE_INVALID', 'Хэмжсэн тоон нотолгоо олдсонгүй.', 'No numerical evidence was found.');
  return { channels: [...channels.values()], references: [...references.values()] };
}

export function sameIds(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && new Set(a).size === a.length && a.every(id => b.includes(id));
}

export async function aiScopeHash(analysisIds, decisionIds) {
  const ids = JSON.stringify([[...analysisIds].sort(), [...decisionIds].sort()]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ids));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export const aiHeadings = lang => lang === 'en'
  ? ['Observations', 'Limitations', 'Next checks'] : ['Ажиглалт', 'Хязгаарлалт', 'Дараагийн шалгалт'];

export function aiEvidenceText(row, lang) {
  const number = value => Number(value.toPrecision(7)).toString();
  const position = Number.isFinite(row.frequency) ? number(row.frequency) + ' Hz'
    : Number.isFinite(row.startHz) && Number.isFinite(row.endHz) ? number(row.startHz) + '–' + number(row.endHz) + ' Hz'
      : Number.isFinite(row.order) ? number(row.order) + '×'
        : Number.isFinite(row.timeSeconds) ? number(row.timeSeconds) + ' s' : null;
  return [row.channel || row.axis, evidenceName(row, lang === 'en'), position, number(row.value) + ' ' + row.unit].filter(Boolean).join(' · ');
}

export function buildAiDraft(output, references, analysisIds, decisionIds, receipt = output.receipt) {
  const { provider, providerName, model, runId, createdAt, evidenceHash, evidenceCount, lang } = output;
  const headings = aiHeadings(lang);
  const byRef = new Map(references.map(row => [row.ref, row]));
  const title = lang === 'en' ? 'AI interpretation suggestion' : 'AI шинжилгээний санал';
  const lines = [title + ' · ' + providerName + ' · ' + model, headings[0]];
  const ids = new Set();
  for (const item of output.observations) {
    const entries = item.refs.map(ref => byRef.get(ref));
    for (const row of entries) ids.add(row.id);
    lines.push('• ' + item.text + ' [' + entries.map(row => aiEvidenceText(row, lang)).join(' | ') + ']');
  }
  if (output.limitations.length) lines.push(headings[1], ...output.limitations.map(text => '• ' + text));
  if (output.nextChecks.length) lines.push(headings[2], ...output.nextChecks.map(text => '• ' + text));
  return { provider, providerName, model, runId, createdAt, evidenceHash, evidenceCount, lang,
    evidenceIds: [...ids], analysisIds: [...analysisIds], decisionIds: [...decisionIds], draftText: lines.join('\n'), receipt };
}

export async function reportAiAttachment(draft, analysisIds, decisionIds, links) {
  const wrongScope = () => issue('AI_DRAFT_SCOPE', 'AI саналыг одоогийн батлах шийдвэрүүдээр дахин үүсгэнэ үү.',
    'Generate the AI suggestion again from the current approvals.');
  const invalid = () => issue('AI_RECEIPT_INVALID', 'AI саналын гарал үүслийг баталгаажуулахын тулд дахин үүсгэнэ үү.',
    'Regenerate the AI suggestion to verify its provenance.');
  if (!draft || !sameIds(draft.analysisIds, analysisIds) || !sameIds(draft.decisionIds, decisionIds)) throw wrongScope();

  const prepared = reportAiEvidence(links);
  const allowed = new Set(prepared.references.map(row => row.id));
  if (!Array.isArray(draft.evidenceIds) || !draft.evidenceIds.length || draft.evidenceIds.some(id => !allowed.has(id))) throw wrongScope();
  if (typeof draft.receipt !== 'string' || !draft.receipt || draft.receipt.length > 24_000) throw invalid();
  let response;
  try {
    response = await fetch(modulePath('api/ai/verify'), {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receipt: draft.receipt, scopeHash: await aiScopeHash(analysisIds, decisionIds), channels: prepared.channels }),
    });
  } catch {
    throw issue('AI_UNAVAILABLE', 'AI баталгаажуулалтад холбогдож чадсангүй.', 'Could not reach AI verification.');
  }
  if (response.status >= 500) {
    throw issue('AI_UNAVAILABLE', 'AI баталгаажуулалт түр боломжгүй байна.', 'AI verification is temporarily unavailable.');
  }
  if (!response.ok) throw invalid();
  const canonical = buildAiDraft(await response.json(), prepared.references, analysisIds, decisionIds, draft.receipt);
  if (draft.draftText !== canonical.draftText || !sameIds(draft.evidenceIds, canonical.evidenceIds)) throw invalid();
  return canonical;
}
