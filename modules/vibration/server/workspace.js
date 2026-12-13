const capabilities = {
  viewer: [], operator: ['operator'], analyst: ['operator', 'analyst'],
  admin: ['operator', 'analyst', 'admin'],
};
const first = async query => (await query.all()).results[0];
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

export async function workspaceAccess(env, user, { provision = false } = {}) {
  const db = env.PROFILE_DB;
  const ownerQuery = () => db.prepare('SELECT user_id FROM vibration_workspace_owner WHERE singleton = 1');
  let owner = await first(ownerQuery());
  const ownerEmail = normalizeEmail(env.IBEX_OWNER_EMAIL);
  const eligibleOwner = user.homeOwner || (ownerEmail && normalizeEmail(user.email) === ownerEmail);
  if (!owner && provision && eligibleOwner) {
    // The deployment seeds the owner from the existing Sites owner. Subsequent access uses only the stable site ID.
    await db.prepare('INSERT INTO vibration_workspace_owner (singleton, user_id) VALUES (1, ?) ON CONFLICT (singleton) DO NOTHING')
      .bind(user.userId).run();
    owner = await first(ownerQuery());
  }
  const legacyOwner = owner?.user_id === user.userId && (user.homeOwner ?? true);
  const entry = legacyOwner ? null : await first(db.prepare('SELECT role FROM vibration_workspace_roles WHERE user_id = ?').bind(user.userId));
  const role = legacyOwner ? 'admin' : entry?.role ?? 'viewer';
  return { role, roles: capabilities[role], owner: legacyOwner };
}

export async function workspaceProfile(user, access) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ibex-workspace-v1:' + user.userId));
  const workspaceId = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
  return { workspaceId, ...access };
}

export async function workspaceMembers(db) {
  const { results } = await db.prepare(`
    SELECT p.user_id AS id, COALESCE(p.display_name, '') AS name,
           CASE WHEN o.user_id IS NOT NULL THEN 'admin' ELSE COALESCE(r.role, 'viewer') END AS role,
           CASE WHEN o.user_id IS NOT NULL THEN 1 ELSE 0 END AS owner
    FROM vibration_user_profiles p LEFT JOIN vibration_workspace_roles r ON r.user_id = p.user_id
    LEFT JOIN vibration_workspace_owner o ON o.user_id = p.user_id
    ORDER BY owner DESC, name, p.created_at
  `).all();
  return results;
}

export async function changeWorkspaceRole(db, actor, { memberId, role } = {}) {
  if (typeof memberId !== 'string' || memberId === actor || typeof role !== 'string' || !Object.hasOwn(capabilities, role)) return false;
  const member = await first(db.prepare('SELECT user_id FROM vibration_user_profiles WHERE user_id = ?').bind(memberId));
  if (!member) return false;
  await db.batch([
    role === 'viewer'
      ? db.prepare('DELETE FROM vibration_workspace_roles WHERE user_id = ?').bind(memberId)
      : db.prepare('INSERT INTO vibration_workspace_roles (user_id, role) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET role = excluded.role')
        .bind(memberId, role),
    db.prepare('INSERT INTO vibration_workspace_role_events (id, actor_id, member_id, role, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), actor, memberId, role, new Date().toISOString()),
  ]);
  return true;
}
