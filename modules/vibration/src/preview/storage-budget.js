export async function storageBudget(requiredBytes) {
  let estimate;
  try { estimate = await globalThis.navigator?.storage?.estimate?.(); } catch {}
  const availableBytes = Number.isFinite(estimate?.quota) && Number.isFinite(estimate?.usage)
    ? Math.max(0, estimate.quota - estimate.usage) : null;
  return { requiredBytes, availableBytes, fits: availableBytes == null || availableBytes >= requiredBytes };
}

export async function requireStorage(requiredBytes) {
  if (!(await storageBudget(requiredBytes)).fits) {
    throw Object.assign(new Error('Браузерийн хадгалах зай хүрэлцэхгүй байна. / Insufficient browser storage.'), {
      name: 'QuotaExceededError', code: 'STORAGE_CAPACITY',
    });
  }
}
