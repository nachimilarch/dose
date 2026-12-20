// Permanently removing a person. Every column that points at a user is listed here exactly once
// (admin-controls.test.js fails if a migration adds one that is not).

// Their own records: the row is deleted. [table, column, label]. A label means the rows count as history:
// the admin is shown them and has to confirm before anything is deleted.
export const OWN = [
  ['dcr_visits', 'user_id', 'Doctor call reports'], // their products and samples given go with them (cascade)
  ['chemist_visits', 'user_id', 'Chemist call reports'],
  ['chemist_orders', 'user_id', 'Chemist orders'], // order lines go with them (cascade)
  ['rcpa_entries', 'user_id', 'RCPA entries'],
  ['secondary_sales', 'user_id', 'Secondary sales entries'],
  ['attendance', 'user_id', 'Attendance days'],
  ['location_pings', 'user_id', 'Location records'],
  ['attendance_queries', 'user_id', 'Attendance correction requests'],
  ['leaves', 'user_id', 'Leave requests'],
  ['expenses', 'user_id', 'Expense claims'],
  ['payslips', 'user_id', 'Payslips'],
  ['payslip_adjustments', 'user_id', 'Payslip arrears and deductions'],
  ['employee_profiles', 'user_id', 'Salary and bank details'],
  ['targets', 'user_id', 'Targets'],
  ['call_plans', 'user_id', 'Planned calls'],
  ['tour_plans', 'user_id', 'Tour plan days'],
  ['tour_months', 'user_id', 'Monthly tour plans'],
  ['campaign_coverage', 'user_id', 'Campaign doctors'],
  ['item_moves', 'user_id', 'Sample and gift stock movements'],
  ['item_requests', 'user_id', 'Sample and gift requests'],
  ['reassignments', 'from_user_id', 'Handover records'],
  // set-up rather than work: deleted without needing a warning
  ['item_stock', 'user_id'],
  ['exstation_rates', 'scope_user_id'], // their personal ex-station rates
  ['doctor_assignments', 'user_id'],
  ['chemist_assignments', 'user_id'],
  ['user_managers', 'user_id'],
  ['user_managers', 'manager_id'], // anyone reporting to them loses that manager
  ['notifications', 'user_id'],
  ['push_tokens', 'user_id'],
  ['ai_usage', 'user_id'],
  ['consents', 'user_id'], // their notice acknowledgements go with them
];

// Company records and other people's records where this person only entered or approved something:
// the row stays and the column is cleared.
export const KEEP = [
  'invoices.created_by', 'purchases.created_by', 'trade_notes.created_by', 'stock_ledger.created_by',
  'collections.recorded_by', 'collections.decided_by',
  'item_moves.created_by', 'item_requests.decided_by',
  'expenses.decided_by', 'leaves.decided_by', 'attendance_queries.decided_by', 'tour_plans.decided_by', 'tour_months.decided_by',
  'payslips.issued_by', 'payslip_adjustments.created_by', 'secondary_sales.created_by',
  'call_plans.created_by', 'campaigns.created_by', 'campaign_coverage.recorded_by', 'chemist_orders.cancelled_by',
  'dcr_visits.joint_work_user_id',
  'doctors.added_by', 'doctors.location_set_by', 'chemists.location_set_by',
  'detailing_assets.uploaded_by', 'doctor_detail_picks.updated_by', 'import_jobs.created_by',
  'reassignments.to_user_id', 'reassignments.initiated_by',
  'audit_log.user_id',
  'privacy_requests.created_by', 'privacy_requests.handled_by',
];

/** What would be lost: [{ label, count }] for the kinds of record this person actually has. */
export async function userHistory(db, id) {
  const history = [];
  for (const [table, column, label] of OWN) {
    if (!label) continue;
    const [[{ n }]] = await db.query('SELECT COUNT(*) AS n FROM ?? WHERE ?? = ?', [table, column, id]);
    if (n) history.push({ label, count: Number(n) });
  }
  return history;
}

/** Deletes the person inside the caller's transaction. Returns their bill photos, to remove once it commits. */
export async function purgeUser(conn, id) {
  const [bills] = await conn.query('SELECT attachment_path FROM expenses WHERE user_id = ? AND attachment_path IS NOT NULL', [id]);
  for (const ref of KEEP) {
    const [table, column] = ref.split('.');
    await conn.query('UPDATE ?? SET ?? = NULL WHERE ?? = ?', [table, column, column, id]);
  }
  for (const [table, column] of OWN) await conn.query('DELETE FROM ?? WHERE ?? = ?', [table, column, id]);
  await conn.query('DELETE FROM users WHERE id = ?', [id]);
  return bills.map((b) => b.attachment_path);
}
