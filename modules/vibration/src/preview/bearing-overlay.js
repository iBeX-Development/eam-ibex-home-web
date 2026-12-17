import { computed, ref, shallowReactive, watch } from 'vue';
import { bearingReference, validRpm } from './bearings.js';

// Owned by the current analysis view. Saved channel metadata and run evidence stay immutable.
export function useBearingOverlay(channel, release) {
  const applied = shallowReactive(new Map());
  const choice = ref(null);
  const cancel = () => { choice.value = null; };
  watch(() => channel.value?.id, cancel, { flush: 'sync' });

  function begin() {
    const target = channel.value;
    if (!target) return;
    const previous = applied.get(target.id) ?? target.bearing;
    choice.value = {
      channelId: target.id, model: previous?.id ?? '', ring: previous?.ring ?? 'inner',
      rpm: previous?.rpm ?? (validRpm(target.rpm) ? target.rpm : ''),
    };
  }
  const preview = computed(() => {
    const edit = choice.value;
    const entry = release.value;
    if (!edit?.model || edit.channelId !== channel.value?.id || entry?.id !== edit.model || entry.status !== 'active') return null;
    return bearingReference(entry, edit.rpm, edit.ring);
  });
  function overlayFor(channelId) {
    if (choice.value?.channelId === channelId && preview.value?.markers?.length) return preview.value;
    return applied.get(channelId);
  }
  const reference = computed(() => channel.value && (overlayFor(channel.value.id) ?? channel.value.bearing));
  const changed = computed(() => applied.has(channel.value?.id));
  function apply() {
    const next = preview.value;
    if (!next?.markers?.length) return;
    const original = channel.value.bearing;
    if (original?.id === next.id && original.sha256 === next.sha256 && original.ring === next.ring && original.rpm === next.rpm) {
      applied.delete(channel.value.id);
    } else {
      applied.set(channel.value.id, next);
    }
    cancel();
  }
  function reset() {
    cancel();
    applied.delete(channel.value?.id);
  }
  return { choice, preview, overlayFor, reference, changed, begin, apply, cancel, reset };
}
