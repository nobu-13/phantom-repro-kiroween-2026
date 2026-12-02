// Synthetic host Unix socket for the TB-ACC-06 positive control (host side only; no real host socket is read).
// Node is an existing B1 dependency; this removes the BSD / GNU netcat differences for Unix sockets.
//   listen <path>  bind a listener, accept and close every connection; on SIGTERM / SIGINT close and unlink
//   probe  <path>  connect once; exit 0 only when the connection is established (2 s timeout)
// Prints nothing. Exit codes: 0 ok, 1 failure, 2 usage.
import fs from 'node:fs';
import net from 'node:net';

const [mode, sockPath] = process.argv.slice(2);
if (!['listen', 'probe'].includes(mode) || !sockPath || process.argv.length !== 4) process.exit(2);

if (mode === 'probe') {
  const c = net.createConnection(sockPath);
  const timer = setTimeout(() => { c.destroy(); process.exit(1); }, 2000);
  c.on('connect', () => { clearTimeout(timer); c.end(); process.exit(0); });
  c.on('error', () => { clearTimeout(timer); process.exit(1); });
} else {
  const server = net.createServer((s) => { s.on('error', () => {}); s.end(); });
  const stop = () => {
    server.close();
    try { fs.unlinkSync(sockPath); } catch { /* already absent */ }
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  server.on('error', () => process.exit(1));
  server.listen(sockPath);
}
