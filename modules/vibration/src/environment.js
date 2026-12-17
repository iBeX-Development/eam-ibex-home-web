// Only this entry point enables the simulator. Query strings never switch data stores.
export const virtualMode = typeof document !== 'undefined' &&
  document.querySelector?.('meta[name="ibex-environment"]')?.content === 'virtual';
export function requireLive() {
  if (virtualMode) throw new Error('Virtual workspace cannot access live services');
}
