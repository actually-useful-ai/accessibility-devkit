import { readFileSync } from 'node:fs';
import { isatty } from 'node:tty';

import { executeCommand } from './command';

const args = process.argv.slice(2);
// Standard input is read only when a command asks for it with "-". Reading it
// through process.stdin would make a pipe non-blocking, and a slow writer would
// then fail the read.
// Only readability takes "-"; any other command must not wait on an open pipe.
const stdin =
  args[0] === 'readability' && args.includes('-') && !isatty(0)
    ? readFileSync(0, 'utf8')
    : undefined;
const result = await executeCommand(args, { stdin });
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exitCode = result.exitCode;
