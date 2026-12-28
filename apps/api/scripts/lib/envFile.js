import fs from 'node:fs';

/** A value as dotenv reads it back unchanged. */
function quoted(value) {
  if (/[\r\n]/.test(value)) throw new Error('A setting cannot hold a line break.');
  const mark = ["'", '`', '"'].find((m) => !value.includes(m) && !(m === '"' && value.includes('\\')));
  if (!mark) throw new Error('This value mixes every kind of quote mark, so it cannot be saved in .env. Choose another password.');
  return mark + value + mark;
}

/** Sets values in a .env file: replaces the line of a name that is there, adds the rest at the end. Only the owner can read the result. */
export function setEnv(file, values) {
  const left = new Map(Object.entries(values));
  const lines = fs.readFileSync(file, 'utf8').replace(/\n+$/, '').split('\n').flatMap((line) => {
    const name = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/.exec(line)?.[1];
    if (!(name in values)) return [line];
    if (!left.has(name)) return []; // a second line with the same name would win over the first
    left.delete(name);
    return [`${name}=${quoted(values[name])}`];
  });
  for (const [name, value] of left) lines.push(`${name}=${quoted(value)}`);
  const tmp = `${file}.new`;
  fs.writeFileSync(tmp, `${lines.join('\n')}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file); // in one step, so a crash never leaves half a file
}
