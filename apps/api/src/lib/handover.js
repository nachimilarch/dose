// What a handover does with each kind of record a leaver owns. Every table in purgeUser's OWN list is named here
// exactly once (admin-controls.test.js fails if one is missing), so a new kind of record cannot be forgotten.

// [table, column, key, label, rowKey]: the leaver's past field work. With moveHistory the rows change owner;
// a row the successor already has an equal of (same day, same doctor...) stays with the leaver.
export const WORK = [
  ['dcr_visits', 'user_id', 'doctorCalls', 'Doctor call reports', 'id'],
  ['chemist_visits', 'user_id', 'chemistCalls', 'Chemist call reports', 'id'],
  ['chemist_orders', 'user_id', 'chemistOrders', 'Chemist orders', 'id'],
  ['rcpa_entries', 'user_id', 'rcpa', 'RCPA entries', 'id'],
  ['secondary_sales', 'user_id', 'secondarySales', 'Secondary sales entries', 'id'],
  ['call_plans', 'user_id', 'callPlans', 'Planned calls', 'id'],
  ['tour_plans', 'user_id', 'tourDays', 'Tour plan days', 'id'],
  ['tour_months', 'user_id', 'tourMonths', 'Monthly tour plans', 'id'],
  ['campaign_coverage', 'user_id', 'campaignDoctors', 'Campaign doctors', "CONCAT(campaign_id, ':', doctor_id)"],
  ['item_moves', 'user_id', 'stockMoves', 'Sample and gift stock movements', 'id'],
  ['item_requests', 'user_id', 'itemRequests', 'Sample and gift requests', 'id'],
  ['targets', 'user_id', 'targets', 'Targets', 'id'],
];

// About the person rather than the territory: their days, leave and claims. Moved only when asked separately,
// because it changes whose attendance, leave balance and reimbursements they count towards.
export const PERSONAL = [
  ['attendance', 'user_id', 'attendanceDays', 'Attendance days', 'id'],
  ['location_pings', 'user_id', 'locationRecords', 'Location records', 'id'],
  ['attendance_queries', 'user_id', 'attendanceRequests', 'Attendance correction requests', 'id'],
  ['leaves', 'user_id', 'leaveRequests', 'Leave requests', 'id'],
  ['expenses', 'user_id', 'expenseClaims', 'Expense claims', 'id'],
];

// Handled one by one in the handover itself (assignments are copied, the team re-pointed, stock in hand added up).
export const SPECIAL = [
  'doctor_assignments.user_id', 'chemist_assignments.user_id', 'user_managers.user_id', 'user_managers.manager_id', 'item_stock.user_id',
];

// Never moved: pay and bank details, personal settings, and the person's own sign-in traces.
export const STAYS = [
  'payslips.user_id', 'payslip_adjustments.user_id', 'employee_profiles.user_id', 'exstation_rates.scope_user_id',
  'notifications.user_id', 'push_tokens.user_id', 'ai_usage.user_id', 'reassignments.from_user_id',
  'consents.user_id', // a person's own notice answers stay with them
];

const count = async (db, table, column, id) => Number((await db.query('SELECT COUNT(*) AS n FROM ?? WHERE ?? = ?', [table, column, id]))[0][0].n);

/** [{ key, label, count }] of the leaver's records in a group, for the preview. */
export async function countGroup(db, group, id) {
  const out = [];
  for (const [table, column, key, label] of group) {
    const n = await count(db, table, column, id);
    if (n) out.push({ key, label, count: n });
  }
  return out;
}

/**
 * Moves the group's rows from one person to another inside the caller's transaction, listing every moved row under
 * the reassignment. Returns { moved: { key: n }, kept: { key: n } } (kept = rows the successor already had an equal of).
 */
export async function moveGroup(conn, group, from, to, reassignmentId) {
  const moved = {}, kept = {};
  for (const [table, column, key, , rowKey] of group) {
    const [ins] = await conn.query(
      `INSERT INTO reassignment_rows (reassignment_id, tbl, row_key) SELECT ?, ?, ${rowKey} FROM ?? WHERE ?? = ?`,
      [reassignmentId, table, table, column, from]);
    if (!ins.affectedRows) continue;
    await conn.query('UPDATE IGNORE ?? SET ?? = ? WHERE ?? = ?', [table, column, to, column, from]);
    const [left] = await conn.query(
      `DELETE FROM reassignment_rows WHERE reassignment_id = ? AND tbl = ? AND row_key IN (SELECT k FROM (SELECT ${rowKey} AS k FROM ?? WHERE ?? = ?) x)`,
      [reassignmentId, table, table, column, from]);
    if (ins.affectedRows - left.affectedRows) moved[key] = ins.affectedRows - left.affectedRows;
    if (left.affectedRows) kept[key] = left.affectedRows;
  }
  return { moved, kept };
}
