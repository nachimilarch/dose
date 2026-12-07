// Removes a throwaway test company (its database, DB user, org row and directory entries).
//   node scripts/remove-test-company.js <company-code>
// Only codes starting with "zz-claude-" are accepted, so a real company can never be removed by mistake.
import { platform } from '../src/db/platform.js';
import { destroyOrganization } from '../src/provisioning/provision.js';

const slug = process.argv[2];
if (!slug || !slug.startsWith('zz-claude-')) {
  console.error('Refusing: only test company codes starting with "zz-claude-" can be removed.');
  process.exit(1);
}
const [[org]] = await platform.query('SELECT id, slug, name, db_name FROM organizations WHERE slug = ?', [slug]);
if (!org) {
  console.log(`No company with code ${slug}; nothing to do.`);
} else {
  await destroyOrganization(org.id);
  console.log(`Removed ${org.slug} (id ${org.id}, database ${org.db_name}).`);
}
await platform.end();
