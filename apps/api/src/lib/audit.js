// Company-side audit log (tenant table audit_log). Writing must never break the request it records.

/** Records one action by the signed-in person. Fire-and-forget. */
export function audit(req, action, entity = null, entityId = null, meta = null) {
  const m = { ...(meta || {}), ...(req.impersonator ? { operator: req.impersonator } : {}) };
  return req.db
    .query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)',
      [req.user?.id ?? null, String(action).slice(0, 60), entity, entityId == null ? null : String(entityId), Object.keys(m).length ? JSON.stringify(m).slice(0, 4000) : null])
    .catch((e) => console.error('[audit]', e.message));
}

/** Path with numeric ids kept and the query string dropped, e.g. "PATCH /api/users/12". */
export const requestLabel = (req) => `${req.method} ${req.originalUrl.split('?')[0]}`.slice(0, 200);
