'use strict';
// High-confidence source gate. Never print matched credentials.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\0').filter(Boolean);
const patterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{24,}/,
  /\bAKIA[A-Z0-9]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{50,}\b/,
];
let failures = 0;
for (const file of new Set(paths)) {
  // An ignore rule does not protect a file that was already tracked.
  // Public client build configuration has a deliberately narrow exception.
  if (/(?:^|\/)\.env(?:\..*)?$/.test(file) && !/(?:^|\/)\.env\.example$/.test(file)) {
    if (file !== '.env.production') {
      console.error(`Environment file must not be committed: ${file}`); failures++; continue;
    }
    if (fs.existsSync(file)) {
      for (const [index,line] of fs.readFileSync(file,'utf8').split(/\r?\n/).entries()) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const match = /^REACT_APP_API_URL=(.*)$/.exec(line);
        if (match && match[1].trim() === '/api') continue;
        try {
          const url = new URL(match?.[1].trim());
          if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) continue;
        } catch {}
        console.error(`Unexpected public build setting: ${file}:${index+1}`); failures++;
      }
    }
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
  if (/(?:^|\/)\.env\.example$/.test(file)) {
    for (const [lineIndex,line] of fs.readFileSync(file,'utf8').split(/\r?\n/).entries()) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (!m) continue;
      const [_, name, value] = m;
      if (/(?:SECRET|PASSWORD|PASSKEY|TOKEN|API_KEY|CONSUMER_KEY|PRIVATE_KEY|ENCRYPTION_KEY)/i.test(name) && value.trim()) {
        console.error(`Credential template must be blank: ${file}:${lineIndex+1}`); failures++;
      }
    }
  }
  const buffer = fs.readFileSync(file);
  if (buffer.includes(0)) continue;
  const lines = buffer.toString('utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    const connection = /mongodb(?:\+srv)?:\/\/[^\s@/:]+:[^\s@]+@([^\s\/"'\)]+)/i.exec(line);
    const externalUri = connection && !/^(?:localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?|example\.mongodb\.net)$/i.test(connection[1]);
    if (patterns.some(pattern => pattern.test(line)) || externalUri) { console.error(`Possible credential: ${file}:${index + 1}`); failures++; }
  });
}
if (failures) process.exitCode = 1;
else console.log(`Secret pattern check passed (${new Set(paths).size} files; high-confidence patterns only).`);
