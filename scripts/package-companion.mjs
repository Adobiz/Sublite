import { readFileSync, mkdirSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
if (!readFileSync('companion/server.py', 'utf8').includes(`\nVERSION = "${version}"\n`)) {
  throw new Error('Companion VERSION must match package.json');
}
mkdirSync('.output', { recursive: true });
const file = `.output/sublite-${version}-companion.zip`;
const entries = ['README.md', 'Start-Sublite-Companion.command', 'Start-Sublite-Companion.bat', 'server.py']
  .map(name => 'companion/' + name);
const tmp = file + '.' + process.pid + '.zip';
if (process.platform === 'win32') {
  execFileSync('tar', ['-a', '-cf', tmp, ...entries]);
} else {
  execFileSync('zip', ['-X', tmp, ...entries]);
}
renameSync(tmp, file);
console.log(file);
