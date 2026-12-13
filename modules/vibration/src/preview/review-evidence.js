const invalid = (message, code = 'INVALID_EVIDENCE') => Object.assign(new Error(message), { code, status: 422 });

export function checkedIds(ids, { optional = false, code = 'INVALID_EVIDENCE' } = {}) {
  if (!Array.isArray(ids) || (!optional && !ids.length) ||
      ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) {
    throw invalid('Хоосон, буруу эсвэл давхардсан лавлагаа байна. / Invalid, empty or duplicate references.', code);
  }
  return ids;
}

export function evidenceFor(runs, ids, { requireCoverage = false } = {}) {
  const entries = runs.flatMap(run => (run.evidence ?? []).flatMap(row => {
    const channel = run.channels?.find(item => item.id === row.channelId);
    return channel && (!row.analysisId || row.analysisId === run.id) ? [{ run, row, channel }] : [];
  }));
  const selected = checkedIds(ids, { optional: true });
  const linked = selected.map(id => {
    const matches = entries.filter(entry => entry.row.id === id);
    if (matches.length !== 1) {
      throw invalid('Нотолгоо тухайн шинжилгээний сувагт хамаарахгүй байна. / Evidence is outside the selected analysis channels.');
    }
    return matches[0];
  });
  const missing = requireCoverage ? runs.flatMap(run => (run.channels ?? []).filter(channel =>
    !linked.some(entry => entry.run.id === run.id && entry.channel.id === channel.id)
  ).map(channel => channel.name ?? channel.id)) : [];
  if (missing.length || requireCoverage && runs.some(run => !run.channels?.length)) {
    const issue = invalid('Шинжилгээний суваг бүрд дор хаяж нэг нотолгоо сонгоно уу. / Select evidence for each channel in each analysis.', 'EVIDENCE_REQUIRED');
    issue.channels = missing;
    throw issue;
  }
  return linked;
}

export function reviewEvidence(runs, ids) {
  const selected = ids ?? runs.flatMap(run => (run.evidence ?? []).filter(row => row.kind !== 'harmonic').map(row => row.id));
  evidenceFor(runs, selected);
  return selected;
}

export function decisionEvidence(runs, review, decision, selected) {
  const allowed = reviewEvidence(runs, review.evidenceIds);
  const ids = selected ?? allowed;
  if (!Array.isArray(ids) || ids.some(id => !allowed.includes(id))) {
    throw invalid('Шийдвэрийн нотолгоо кейсийн сонголтод байхгүй байна. / Decision evidence must belong to the review.');
  }
  return evidenceFor(runs, ids, { requireCoverage: decision === 'APPROVE' });
}
