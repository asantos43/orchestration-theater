// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1). Injetado pelo proxy do driver no html da web (e do mockup), como
// `<script src="/__spike/probe.js">` (a CSP da web permite `script-src 'self'`). Nao altera a pagina:
// so conta as teclas que chegam a ela e as mensagens do WebSocket, e executa os comandos do driver
// (abrir uma aba para a captura de fidelidade). Fala com o proxy na mesma origem (`/__spike/*`).
(() => {
  if (window.__otSpike) return;
  window.__otSpike = true;

  const send = (payload) => {
    try {
      void fetch('/__spike/ev', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ source: 'page', t: Date.now(), ...payload }),
        keepalive: true,
      });
    } catch {
      // The driver is gone.
    }
  };

  // The messages of the WebSocket of the page (the events of the daemon stream), counted.
  let wsMessages = 0;
  let wsOpened = 0;
  const NativeWebSocket = window.WebSocket;
  function CountingWebSocket(url, protocols) {
    wsOpened += 1;
    const socket = protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
    socket.addEventListener('message', () => {
      wsMessages += 1;
    });
    return socket;
  }
  CountingWebSocket.prototype = NativeWebSocket.prototype;
  for (const name of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) CountingWebSocket[name] = NativeWebSocket[name];
  window.WebSocket = CountingWebSocket;

  window.addEventListener(
    'keydown',
    (event) => {
      const info = {
        type: 'key',
        key: event.key,
        code: event.code,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        meta: event.metaKey,
        repeat: event.repeat,
      };
      // After the page's own handlers ran: did one of them take the key (preventDefault)?
      setTimeout(() => send({ ...info, defaultPrevented: event.defaultPrevented }), 0);
    },
    true,
  );

  const STILL_CSS =
    '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const until = async (test, what, timeoutMs = 15000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = test();
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await wait(50);
    }
  };

  // The same sequence as `capture()` of packages/web/fidelity/run.ts, after the page loaded.
  async function prepareScreen(tab) {
    await until(() => document.querySelector('.app .wtab.on'), '.app .wtab.on');
    if (!document.getElementById('spike-still')) {
      const style = document.createElement('style');
      style.id = 'spike-still';
      style.textContent = STILL_CSS;
      document.head.appendChild(style);
    }
    if (tab) {
      const button = document.querySelector(`.wtab[data-tab="${tab}"]`);
      if (button) {
        button.click();
      } else {
        document.querySelector('#menu-add > .ib').click();
        await until(() => document.querySelector(`#menu-pop [data-open="${tab}"]`), `the menu entry of ${tab}`);
        document.querySelector(`#menu-pop [data-open="${tab}"]`).click();
      }
      await until(() => document.querySelector(`.wtab.on[data-tab="${tab}"]`), `the tab ${tab}`);
    }
    await document.fonts.ready;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await wait(250);
  }

  async function runCommand(command) {
    try {
      if (command.op === 'screen') await prepareScreen(command.tab);
      else if (command.op === 'focus') window.focus();
      send({ type: 'cmd-done', id: command.id, ok: true, innerWidth: window.innerWidth, innerHeight: window.innerHeight, dpr: window.devicePixelRatio, screenW: screen.width, screenH: screen.height, availW: screen.availWidth, availH: screen.availHeight });
    } catch (error) {
      send({ type: 'cmd-done', id: command.id, ok: false, error: String(error && error.message ? error.message : error) });
    }
  }

  async function pollCommands() {
    for (;;) {
      try {
        const reply = await fetch('/__spike/pagecmd');
        const text = await reply.text();
        if (text) await runCommand(JSON.parse(text));
      } catch {
        await wait(500);
      }
    }
  }

  const ready = () => {
    send({
      type: 'ready',
      dpr: window.devicePixelRatio,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      screenW: screen.width,
      screenH: screen.height,
      availW: screen.availWidth,
      availH: screen.availHeight,
      userAgent: navigator.userAgent,
      href: location.pathname,
    });
    void pollCommands();
    setInterval(() => send({ type: 'beat', wsMessages, wsOpened, visibility: document.visibilityState }), 2000);
  };
  if (document.readyState === 'complete') ready();
  else window.addEventListener('load', ready);
})();
