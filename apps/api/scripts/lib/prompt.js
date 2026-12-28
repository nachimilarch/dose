import readline from 'node:readline';
import { Writable } from 'node:stream';

/** Asks in the terminal without showing what is typed. */
export function hidden(label) {
  if (!process.stdin.isTTY) throw new Error('Run this in a terminal.');
  const rl = readline.createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  rl.on('SIGINT', () => { process.stdout.write('\nCancelled.\n'); process.exit(130); });
  return new Promise((resolve) => { process.stdout.write(label); rl.question('', (a) => { process.stdout.write('\n'); rl.close(); resolve(a); }); });
}
