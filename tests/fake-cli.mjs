import { readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const [configPath, ...args] = process.argv.slice(2);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
appendFileSync(config.log, JSON.stringify(args) + '\n');
if (args[0] === 'list') {
  const output = JSON.stringify({ schema: 1, previews: config.list });
  if (config.splitUtf8) {
    const bytes = Buffer.from(output);
    const index = bytes.findIndex((byte) => byte > 127) + 1;
    process.stdout.write(bytes.subarray(0, index));
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.stdout.write(bytes.subarray(index));
  } else console.log(output);
  process.exitCode = config.listExit ?? 0;
} else if (args[0] === 'show') {
  const raw = args[args.indexOf('--id-file') + 1];
  const forced = args.find((arg) => arg.startsWith('--gradle-arg=-PcomposePreview.idFilterFile='));
  const anchored = forced?.split('=').slice(2).join('=');
  writeFileSync(config.observed, JSON.stringify({ raw, anchored, ids: readFileSync(raw, 'utf8'), filters: readFileSync(anchored, 'utf8'), args }));
  if (config.hang) {
    process.on('SIGTERM', () => {});
    spawn(process.execPath, ['-e', `process.on('SIGTERM',()=>{});setInterval(()=>require('node:fs').appendFileSync(${JSON.stringify(config.heartbeat)},'x'),20);`], { stdio: 'ignore' });
    setInterval(() => {}, 1000);
  } else {
    console.log(JSON.stringify({ previews: config.show ?? [] }));
    process.stderr.write(config.stderr ?? '');
    process.exitCode = config.showExit ?? 0;
  }
} else { throw new Error('Unexpected fake CLI argv'); }
