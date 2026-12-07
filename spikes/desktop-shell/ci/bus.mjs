// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1). O canal entre o driver, a casca e a pagina.
//
//  - O PROXY (porta `port`) fica na frente do daemon e e o que a casca abre. A web do daemon tem CSP
//    `connect-src 'self'` e `script-src 'self'`, entao a pagina nao fala com o driver por outra porta:
//    o proxy injeta `<script src="/__spike/probe.js">` no html e atende `/__spike/*` ele mesmo. Ele
//    reescreve Host, Origin e Referer (o daemon confere a origem do POST /v1/web/session) e a CSP
//    (a porta do daemon vira a do proxy). O WebSocket passa cru.
//  - O CANAL DA CASCA (porta `ctrlPort`, outra): `POST /event` (a casca conta o que houve) e
//    `GET /cmd?after=n` (long poll: o driver manda hide, show, close, rect, quit).
//  - A pagina conta o que viu em `POST /__spike/ev` e recebe comandos em `GET /__spike/pagecmd`.
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const INJECT = '<script src="/__spike/probe.js"></script>';

function injectProbe(html) {
  const head = html.search(/<head[^>]*>/i);
  if (head >= 0) {
    const end = html.indexOf('>', head) + 1;
    return html.slice(0, end) + INJECT + html.slice(end);
  }
  return INJECT + html;
}

const readBody = (request) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });

export async function startBus({ target, mockupRoot }) {
  const targetUrl = new URL(target);
  const targetPort = Number(targetUrl.port);
  const targetOrigin = `http://127.0.0.1:${String(targetPort)}`;
  const events = [];
  // What crossed the proxy: the event stream of the daemon is SSE over fetch (not a WebSocket), so it is counted here.
  const stats = { sseChunks: 0, sseBytes: 0, wsBytes: 0 };
  const waiters = [];
  const shellCommands = [];
  const shellWaiters = [];
  const pageCommands = [];
  const pageWaiters = [];
  const pageDone = new Map();
  let proxyPort = 0;
  let commandId = 0;
  let shellN = 0;

  const record = (event) => {
    events.push(event);
    for (const waiter of [...waiters]) {
      if (waiter.test(event)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(event);
      }
    }
  };

  const probeSource = await readFile(join(HERE, 'probe.js'));

  async function serveMockup(path, response) {
    const relative = normalize(path.replace(/^\/__mockup/, '') || '/app.html');
    const file = join(mockupRoot, relative === sep || relative === '/' ? 'app.html' : relative);
    if (!file.startsWith(mockupRoot)) {
      response.writeHead(403).end();
      return;
    }
    try {
      let body = await readFile(file);
      if (file.endsWith('.html')) body = Buffer.from(injectProbe(body.toString('utf8')));
      response.writeHead(200, {
        'content-type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream',
        'cache-control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  }

  async function handleSpike(request, response, path) {
    if (path === '/__spike/probe.js') {
      response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      response.end(probeSource);
    } else if (path === '/__spike/ev' && request.method === 'POST') {
      try {
        const event = JSON.parse((await readBody(request)).toString('utf8'));
        if (event.type === 'cmd-done') pageDone.get(event.id)?.(event);
        else record(event);
      } catch {
        // Malformed: ignored.
      }
      response.writeHead(204).end();
    } else if (path === '/__spike/pagecmd') {
      const next = pageCommands.shift();
      if (next) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(next));
        return;
      }
      const timer = setTimeout(() => {
        pageWaiters.splice(pageWaiters.indexOf(deliver), 1);
        response.writeHead(200).end('');
      }, 20000);
      const deliver = (command) => {
        clearTimeout(timer);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(command));
      };
      pageWaiters.push(deliver);
      response.on('close', () => {
        clearTimeout(timer);
        const index = pageWaiters.indexOf(deliver);
        if (index >= 0) pageWaiters.splice(index, 1);
      });
    } else {
      response.writeHead(404).end();
    }
  }

  const proxy = createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0];
    if (path.startsWith('/__spike/')) {
      void handleSpike(request, response, path);
      return;
    }
    if (path.startsWith('/__mockup')) {
      void serveMockup(path, response);
      return;
    }
    const headers = { ...request.headers, host: `127.0.0.1:${String(targetPort)}`, 'accept-encoding': 'identity' };
    if (headers.origin) headers.origin = targetOrigin;
    if (headers.referer) {
      headers.referer = String(headers.referer).replace(`http://127.0.0.1:${String(proxyPort)}`, targetOrigin);
    }
    const upstream = httpRequest(
      { host: '127.0.0.1', port: targetPort, method: request.method, path: request.url, headers },
      (reply) => {
        const out = { ...reply.headers };
        for (const name of ['content-security-policy', 'content-security-policy-report-only']) {
          if (typeof out[name] === 'string') {
            out[name] = out[name].replaceAll(`:${String(targetPort)}`, `:${String(proxyPort)}`);
          }
        }
        if (typeof out.location === 'string') {
          out.location = out.location.replace(targetOrigin, `http://127.0.0.1:${String(proxyPort)}`);
        }
        const type = String(out['content-type'] ?? '');
        if (type.includes('text/event-stream')) {
          reply.on('data', (chunk) => {
            stats.sseChunks += 1;
            stats.sseBytes += chunk.length;
          });
        }
        if (type.includes('text/html')) {
          const chunks = [];
          reply.on('data', (chunk) => chunks.push(chunk));
          reply.on('end', () => {
            const body = Buffer.from(injectProbe(Buffer.concat(chunks).toString('utf8')));
            delete out['transfer-encoding'];
            out['content-length'] = String(body.length);
            response.writeHead(reply.statusCode ?? 502, out);
            response.end(body);
          });
        } else {
          response.writeHead(reply.statusCode ?? 502, out);
          reply.pipe(response);
        }
      },
    );
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502);
      response.end('upstream error');
    });
    request.pipe(upstream);
  });
  // The WebSocket: the request is rewritten like the others and then both sockets are piped.
  proxy.on('upgrade', (request, socket, head) => {
    const upstream = connect(targetPort, '127.0.0.1', () => {
      const lines = [`${request.method} ${request.url} HTTP/1.1`];
      for (let i = 0; i < request.rawHeaders.length; i += 2) {
        const name = request.rawHeaders[i];
        let value = request.rawHeaders[i + 1];
        if (name.toLowerCase() === 'host') value = `127.0.0.1:${String(targetPort)}`;
        else if (name.toLowerCase() === 'origin') value = targetOrigin;
        lines.push(`${name}: ${value}`);
      }
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      upstream.on('data', (chunk) => {
        stats.wsBytes += chunk.length;
      });
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    socket.on('close', () => upstream.destroy());
  });

  const control = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/event' && request.method === 'POST') {
      void readBody(request).then((body) => {
        try {
          record(JSON.parse(body.toString('utf8')));
        } catch {
          // Malformed: ignored.
        }
        response.writeHead(200, { 'content-length': '0', connection: 'close' }).end();
      });
    } else if (url.pathname === '/cmd') {
      const after = Number(url.searchParams.get('after') ?? '0');
      const next = shellCommands.find((command) => command.n > after);
      const reply = (command) => {
        const text = command ? `${String(command.n)} ${command.cmd}${command.arg ? ` ${command.arg}` : ''}` : '';
        response.writeHead(200, { 'content-type': 'text/plain', 'content-length': String(Buffer.byteLength(text)), connection: 'close' });
        response.end(text);
      };
      if (next) {
        reply(next);
        return;
      }
      const timer = setTimeout(() => {
        shellWaiters.splice(shellWaiters.indexOf(waiter), 1);
        reply(undefined);
      }, 25000);
      const waiter = { after, deliver: (command) => { clearTimeout(timer); reply(command); } };
      shellWaiters.push(waiter);
      response.on('close', () => {
        clearTimeout(timer);
        const index = shellWaiters.indexOf(waiter);
        if (index >= 0) shellWaiters.splice(index, 1);
      });
    } else {
      response.writeHead(404, { 'content-length': '0', connection: 'close' }).end();
    }
  });

  const listen = (server) =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
  proxyPort = await listen(proxy);
  const ctrlPort = await listen(control);

  const bus = {
    port: proxyPort,
    origin: `http://127.0.0.1:${String(proxyPort)}`,
    ctrl: `http://127.0.0.1:${String(ctrlPort)}`,
    events,
    stats,
    /** Index to pass to `since` later: the events recorded from now on. */
    mark: () => events.length,
    since: (mark, test = () => true) => events.slice(mark).filter(test),
    /** Resolves with the first event (already recorded since `mark`, or future) that passes `test`; `undefined` after `timeoutMs`. */
    waitFor(test, timeoutMs, mark = events.length) {
      const old = events.slice(mark).find(test);
      if (old) return Promise.resolve(old);
      return new Promise((resolve) => {
        const waiter = { test, resolve: (event) => { clearTimeout(timer); resolve(event); } };
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(waiter), 1);
          resolve(undefined);
        }, timeoutMs);
        waiters.push(waiter);
      });
    },
    /** A new shell starts: the commands of the old one are not for it. */
    resetShell() {
      shellCommands.length = 0;
    },
    shellCommand(cmd, arg = '') {
      shellN += 1;
      const command = { n: shellN, cmd, arg };
      shellCommands.push(command);
      const waiter = shellWaiters.find((candidate) => command.n > candidate.after);
      if (waiter) {
        shellWaiters.splice(shellWaiters.indexOf(waiter), 1);
        waiter.deliver(command);
      }
    },
    /** Runs a command in the page (the probe) and resolves with its answer. */
    pageCommand(op, params = {}, timeoutMs = 30000) {
      commandId += 1;
      const command = { id: commandId, op, ...params };
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pageDone.delete(command.id);
          resolve({ ok: false, error: `no answer from the page in ${String(timeoutMs)} ms` });
        }, timeoutMs);
        pageDone.set(command.id, (done) => {
          clearTimeout(timer);
          pageDone.delete(command.id);
          resolve(done);
        });
        const deliver = pageWaiters.shift();
        if (deliver) deliver(command);
        else pageCommands.push(command);
      });
    },
    async close() {
      proxy.closeAllConnections();
      control.closeAllConnections();
      await Promise.all([new Promise((done) => proxy.close(done)), new Promise((done) => control.close(done))]);
    },
  };
  return bus;
}
