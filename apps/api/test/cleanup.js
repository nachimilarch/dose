// Removes company databases/users left behind by an interrupted earlier test run.
export async function dropLeftovers(admin) {
  const [dbs] = await admin.query("SHOW DATABASES LIKE 'cipher\\_t\\_%'");
  for (const row of dbs) await admin.query(`DROP DATABASE \`${Object.values(row)[0]}\``);
  const [users] = await admin.query("SELECT user AS u, host AS h FROM mysql.user WHERE user LIKE 'ct\\_%'");
  for (const x of users) await admin.query(`DROP USER ${admin.escape(x.u)}@${admin.escape(x.h)}`);
}
