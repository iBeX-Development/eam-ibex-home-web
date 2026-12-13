function sourceColumn(target) {
  if (Object.hasOwn(target, 'sourceColumn')) return target.sourceColumn;
  try {
    const identity = JSON.parse(target.id);
    return Array.isArray(identity) ? identity[3] ?? null : null;
  } catch {
    return null;
  }
}

export function linkRemeasure(task, reading, targetId = null) {
  const used = new Set();
  const targets = task.targets.map(target => {
    if (targetId && target.id !== targetId) return target;
    if (target.pointId !== reading.pointId || target.recordId && target.recordId !== reading.id) return target;
    if (target.inputRevisionId && target.inputRevisionId !== reading.inputRevisionId) return target;
    const column = sourceColumn(target);
    const channel = !target.sourceRecordIds?.includes(reading.id) && reading.channels.find(item => !used.has(item.id)
      && (!target.channelId || target.channelId === item.id)
      && (!target.axis || target.axis === item.axis) && (!target.name || target.name === item.name)
      && (targetId || column == null || column === item.sourceColumn));
    if (channel) {
      used.add(channel.id);
      return { ...target, sourceColumn: column, sessionId: reading.sessionId, recordId: reading.id,
        inputRevisionId: reading.inputRevisionId, channelId: channel.id };
    }
    return target.recordId ? { ...target, recordId: null, sessionId: null, channelId: null, inputRevisionId: null } : target;
  });
  return { ...task, targets, status: targets.every(target => target.recordId) ? 'SUCCEEDED' : 'PENDING' };
}
