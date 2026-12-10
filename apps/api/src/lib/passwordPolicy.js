// Password rules shared by sign-up, reset and change. Length 10-128 stays the main rule; on top of it we refuse
// passwords that are trivially guessable: very common ones, one repeated character, simple runs, or the person's own username.
const COMMON = new Set([
  '1234567890', '12345678910', '0123456789', '9876543210', '1111111111', '0000000000',
  'password12', 'password123', 'password1234', 'password@123', 'password@1234', 'passw0rd123',
  'qwertyuiop', 'qwerty1234', 'qwerty12345', 'asdfghjkl1', '1q2w3e4r5t', 'zaq12wsxcde',
  'iloveyou12', 'welcome123', 'welcome@123', 'admin12345', 'admin@1234', 'admin@12345', 'administrator',
  'india12345', 'india@123', 'changeme123', 'letmein123', 'abcdefghij', 'abcd123456', 'abc1234567',
]);

const isRun = (s) => {
  if (s.length < 6) return false;
  const codes = [...s].map((c) => c.charCodeAt(0));
  const step = codes[1] - codes[0];
  return Math.abs(step) === 1 && codes.every((c, i) => i === 0 || c - codes[i - 1] === step);
};

/** Returns a message when the password is too weak, otherwise null. Length limits are checked by the caller's schema. */
export function passwordProblem(password, { username, company } = {}) {
  const p = String(password || '');
  const lower = p.toLowerCase();
  if (COMMON.has(lower)) return 'That password is too common. Choose something harder to guess.';
  if (/^(.)\1+$/.test(p)) return 'A password cannot be one character repeated.';
  if (isRun(lower)) return 'A password cannot be a simple sequence like 1234567890 or abcdefghij.';
  for (const name of [username, company]) {
    const n = String(name || '').toLowerCase().trim();
    if (n.length >= 4 && lower.includes(n)) return 'Your password cannot contain your username or company code.';
  }
  return null;
}
