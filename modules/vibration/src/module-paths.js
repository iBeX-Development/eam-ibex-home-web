export const withinHome = import.meta.env?.BASE_URL === '/vibration/';
const base = withinHome ? '/vibration/' : '/';
export const modulePath = path => base + path.replace(/^\/+/, '');
