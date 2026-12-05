// SPDX-License-Identifier: MPL-2.0
import { strict as assert } from 'node:assert';
import { createServer, type Server } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { chromium, type Browser, type Page } from 'playwright-core';
import { startHarness, type Harness, type HarnessOptions } from './daemon-harness.ts';

/*
 * The acceptance of Phase 12 through the web (P21, docs/32): Playwright (`playwright-core`) on the
 * REAL daemon in this process (`daemon-harness.ts`), with the `fake-agent` as every role, serving the
 * build of `packages/web` itself and signing in with the one-use code of `ot web`. No real client, no
 * login, no network beyond 127.0.0.1 and nothing downloaded.
 *
 * One section per item of the acceptance criterion that needs neither the real Opera nor a login:
 *   (a) the criterion of Phase 7, by the web: wizard, account, role rule, need in the chat, the
 *       delivery card, the play to DONE and one PR in the fake code host;
 *   (b) the Producer indicates two elements on a page and the Actor fixes both from the indications;
 *   (c) the Producer comments a line in Changes and runs a command in the Terminal under the sandbox,
 *       with the keyboard only;
 *   (d) Files: a text, an image and a PDF, the edit saved with the demand stopped, the edit refused
 *       with an Actor active, and an Actor showing a file with `show_file`;
 *   (e) Workflows: the graph editor, the synced YAML and the activation.
 * The extension paired in the real Opera is the manual script (`docs/reference/phase12-acceptance.md`);
 * its protocol is tried in `packages/daemon/src/browser/extension/chromium.e2e.test.ts` (P17b).
 *
 * `pnpm --filter @otheater/web e2e:accept`, after `pnpm build` and `pnpm --filter @otheater/web
 * build`. The exit code is 1 when a section fails, and also when Chromium does not load (the CI never
 * skips it). The screenshot of a failed section goes to `e2e-out/`.
 */

const PACKAGE_ROOT = resolve(import.meta.dirname, '..');
const OUT_DIR = process.env.OT_E2E_OUT ?? join(PACKAGE_ROOT, 'e2e-out');
const FIRST_RUN_MANUAL = 'web:\n  setup:\n    first_run: manual\n';
const SLOW = 90_000;

// ---------------------------------------------------------------------------------------------
// Fixtures: a page for the Browser tab, a PNG and a PDF for Files.
// ---------------------------------------------------------------------------------------------

const PAGE_HTML = `<!doctype html><html><head><title>Pagina de teste</title></head><body style="margin:0">
<h1 id="titulo" data-bug="1" style="position:absolute;left:100px;top:100px;width:400px;height:60px;margin:0;background:#fdd">Titulo quebrado</h1>
<p id="texto" data-bug="1" style="position:absolute;left:100px;top:220px;width:400px;height:60px;margin:0;background:#dfd">Texto quebrado</p>
<p id="outro" data-bug="1" style="position:absolute;left:100px;top:340px;width:400px;height:60px;margin:0;background:#ddf">Outro texto</p>
<span id="tick" style="position:absolute;left:700px;top:20px"></span>
<script>setInterval(()=>{document.getElementById('tick').textContent=String(Date.now())},100)</script></body></html>`;

/** A page the test serves on loopback: the Browser tab shows it and the Actor opens it. */
async function servePage(): Promise<{ url: string; server: Server }> {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(PAGE_HTML);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  return { url: `http://127.0.0.1:${String(address.port)}/`, server };
}

function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x80)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function pdf(text: string): Uint8Array {
  const stream = `BT /F1 24 Tf 40 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${String(stream.length)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(out.length);
    out += `${String(index + 1)} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ---------------------------------------------------------------------------------------------
// Helpers of the page.
// ---------------------------------------------------------------------------------------------

interface Session {
  readonly harness: Harness;
  readonly page: Page;
}

/** The text box of the chat of the Director (it is enabled once a scenario is selected). */
const chatBox = (page: Page) => page.locator('textarea[aria-label="Mensagem ao Orquestrador"]');

/** Opens the page with the one-use code, like `ot web`. */
async function signIn(browser: Browser, harness: Harness, height = 900): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1440, height },
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
  });
  const page = await context.newPage();
  await page.goto(await harness.loginUrl());
  return page;
}

/** Selects the project `repo` in the side bar and waits for the text box of the chat to be ready. */
async function selectRepo(page: Page): Promise<void> {
  const item = page.locator('.side .item', { hasText: 'repo' }).first();
  await item.waitFor();
  await item.click();
  await page.locator('textarea[aria-label="Mensagem ao Orquestrador"]:not([disabled])').waitFor();
}

/** Types the need in the chat and sends it with Enter. */
async function sendChat(page: Page, text: string): Promise<void> {
  await chatBox(page).fill(text);
  await page.keyboard.press('Enter');
}

/** Opens a tab by the menu `+` of the bar of tabs. */
async function openTab(page: Page, tab: string): Promise<void> {
  await page.locator('#menu-add').click();
  await page.locator(`#menu-pop [data-open="${tab}"]`).click();
  await page.locator(`.wtab.on[data-tab="${tab}"]`).waitFor();
}

const donePlays = async (harness: Harness): Promise<number> =>
  (await harness.daemon.store.plays.list({})).filter((play) => play.state === 'DONE').length;

/** Waits until `count` plays reached DONE. */
const waitPlays = (harness: Harness, count: number): Promise<boolean> =>
  harness.waitFor(
    `${String(count)} play(s) DONE`,
    async () => (await donePlays(harness)) >= count,
    SLOW,
  );

const payloadOf = async <T>(harness: Harness, type: string): Promise<T[]> =>
  (await harness.events(type)).map((event) => event.payload as T);

/** Presses Tab until the focused element matches `selector` (and, if given, contains `text`). */
async function tabTo(page: Page, selector: string, text?: string, max = 300): Promise<void> {
  for (let n = 0; n < max; n += 1) {
    const reached = await page.evaluate(
      ({ query, needle }) => {
        const element = document.activeElement;
        if (!element?.matches(query)) return false;
        return needle === '' || element.textContent.includes(needle);
      },
      { query: selector, needle: text ?? '' },
    );
    if (reached) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(
    `the keyboard never reached ${selector}${text === undefined ? '' : ` "${text}"`}`,
  );
}

/** Opens a tab with the keyboard only: the palette (Ctrl+K), "Abrir uma aba", Tab to the item, Enter. */
async function openTabByKeyboard(page: Page, tab: string): Promise<void> {
  await page.keyboard.press('Control+K');
  await page.waitForTimeout(400);
  await page.keyboard.type('Abrir uma aba');
  await page.waitForTimeout(400);
  await page.keyboard.press('Enter');
  await page.locator('#menu-pop').waitFor({ state: 'visible' });
  await tabTo(page, `[data-open="${tab}"]`);
  await page.keyboard.press('Enter');
  await page.locator(`.wtab.on[data-tab="${tab}"]`).waitFor();
}

// ---------------------------------------------------------------------------------------------
// The sections.
// ---------------------------------------------------------------------------------------------

type SectionBody = (browser: Browser, state: { session?: Session }) => Promise<void>;

interface Section {
  readonly id: string;
  readonly title: string;
  readonly run: SectionBody;
}

/** (a) The criterion of Phase 7, by the web. */
const phase7: SectionBody = async (browser, state) => {
  const harness = await startHarness({ extraClients: ['codex'], deliveryMode: 'ask' });
  try {
    const page = await signIn(browser, harness, 1000);
    state.session = { harness, page };

    // The first-run wizard opens by itself; with no account the step of the accounts waits.
    await page.locator('#wiz-ovl').waitFor();
    assert.match(await page.locator('#wiz-ovl').innerText(), /Detectar/);
    await page.locator('#wiz-next').click();
    assert.match(await page.locator('#wiz-ovl').innerText(), /Ligue ao menos uma conta/);
    assert.equal(await page.locator('#wiz-next').isDisabled(), true, 'no account, no way forward');

    // The account is added in the Settings (a fake `codex` client; the key goes to the in-memory vault).
    await page.getByRole('button', { name: 'Abrir as Configurações' }).click();
    await page.getByText('+ Adicionar assinatura').click();
    await page.locator('.work input[type="text"]').first().fill('conta-e2e');
    await page.locator('.work select').nth(2).selectOption({ label: 'API' });
    await page.locator('.work input[type="password"]').fill('chave-de-teste-e2e');
    await page.getByRole('button', { name: 'Adicionar conta' }).click();
    await page.getByText('Conta adicionada: codex/conta-e2e.').waitFor();
    assert.ok(
      (await harness.daemon.store.profiles.list()).some(
        (profile) => profile.client === 'codex' && profile.name === 'conta-e2e',
      ),
      'the account is in the store of the daemon',
    );

    // The role rule: the Director waits for the quota instead of going to the next Executor.
    await page.getByRole('button', { name: 'Papéis' }).click();
    await page.locator('.roles .card').first().getByRole('button', { name: 'Esperar' }).click();
    await page.locator('.work').getByRole('button', { name: 'Salvar' }).click();
    await page.getByText('Vale agora: roles.director.when_exhausted.').waitFor();
    const edited = await payloadOf<{ set: string[]; appliesOn: string }>(harness, 'config.edited');
    assert.ok(
      edited.some((payload) => payload.set.includes('roles.director.when_exhausted')),
      'config.edited names the key',
    );
    const changed = await payloadOf<{ hot: string[] }>(harness, 'config.changed');
    assert.ok(
      changed.some((payload) => payload.hot.includes('roles.director.when_exhausted')),
      'config.changed applies the key hot',
    );

    // Back to the wizard (the palette): detect, account, project, preset, confirm.
    await page.keyboard.press('Control+K');
    await page.keyboard.type('Assistente');
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await page.locator('#wiz-ovl').waitFor();
    for (let step = 0; step < 8 && (await page.locator('#wiz-ovl').count()) > 0; step += 1) {
      const text = await page.locator('#wiz-ovl').innerText();
      if (text.includes('Escolha a pasta') && !text.includes('Pasta escolhida')) {
        await page.locator('.wiz-path input').fill(harness.repo);
        await page.keyboard.press('Enter');
        await page.getByText('Pasta escolhida').waitFor();
      }
      await page.locator('#wiz-next:not([disabled])').click();
      await page.waitForTimeout(500);
    }
    assert.equal(await page.locator('#wiz-ovl').count(), 0, 'the wizard closed on Confirm');

    // The need in the chat; the delivery asks the Producer on a card.
    await selectRepo(page);
    await sendChat(page, '#ot-play write alpha and beta #outcome:approved');
    const first = page.locator('.btn.chat-opt', { hasText: 'Abrir um pull request' });
    await first.waitFor({ timeout: SLOW });
    assert.deepEqual(await page.locator('.btn.chat-opt').allInnerTexts(), [
      'Abrir um pull request',
      'Mesclar na base',
      'Cancelar a peça',
    ]);
    const created = await payloadOf<{ decision: { id: string; kind: string; playId: string } }>(
      harness,
      'decision.created',
    );
    assert.equal(created.length, 1);
    assert.equal(created.at(0)?.decision.kind, 'producer_menu');

    // Option 1: deliver as a PR.
    await first.click();
    await waitPlays(harness, 1);
    const answered = await payloadOf<{ decisionId: string; kind: string; decidedBy: string }>(
      harness,
      'decision.answered',
    );
    const menu = answered.find((payload) => payload.kind === 'producer_menu');
    assert.ok(menu, 'decision.answered for the delivery card');
    assert.equal(menu.decisionId, created.at(0)?.decision.id);
    assert.equal(menu.decidedBy, 'producer');
    const delivered = await payloadOf<{ mode: string; requestedBy: string }>(
      harness,
      'delivery.completed',
    );
    assert.equal(delivered.length, 1);
    assert.equal(delivered.at(0)?.mode, 'pr');
    assert.equal(delivered.at(0)?.requestedBy, 'producer');
    assert.equal(harness.codeHost.pullRequests().length, 1, 'one PR in the fake code host');
  } finally {
    await harness.stop();
  }
};

/** (b) The Producer indicates two elements and the Actor fixes both. */
const indicate: SectionBody = async (browser, state) => {
  const served = await servePage();
  const harness = await startHarness({
    openChat: true,
    deliveryMode: 'pr',
    files: { 'page.html': PAGE_HTML },
    extra: `${FIRST_RUN_MANUAL}browser:\n  sandbox: false\n  profile: shared\nroles:\n  actor:\n    policy:\n      browser: read\n`,
  });
  try {
    const page = await signIn(browser, harness);
    state.session = { harness, page };
    await selectRepo(page);

    // The Actor opens the page in the tab of the Browser and shows the file (`show_file`).
    await sendChat(
      page,
      `#ot-play open the page #actor-browse:alpha=${served.url} #actor-show:alpha=page.html:2 #outcome:approved`,
    );
    await waitPlays(harness, 1);

    await openTab(page, 'browser');
    await page.waitForFunction(() => document.querySelector('.br-view img') !== null, null, {
      timeout: 30_000,
    });
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('[data-act="br-ind"]')).every(
          (button) => !(button as HTMLButtonElement).disabled,
        ),
      null,
      { timeout: 15_000 },
    );

    // The Producer indicates the title and the paragraph (the mode turns itself off after each pick).
    for (const [x, y] of [
      [200, 130],
      [200, 250],
    ] as const) {
      await page.locator('[data-act="br-ind"]').click();
      const box = await page.evaluate(() => {
        const image = document.querySelector<HTMLImageElement>('.br-view img');
        if (image === null) throw new Error('the mirror of the tab has no image');
        const rect = image.getBoundingClientRect();
        return {
          x: rect.x,
          y: rect.y,
          w: rect.width,
          h: rect.height,
          nw: image.naturalWidth,
          nh: image.naturalHeight,
        };
      });
      const px = box.x + (x * box.w) / box.nw;
      const py = box.y + (y * box.h) / box.nh;
      await page.mouse.move(px, py);
      await page.waitForTimeout(800);
      await page.mouse.click(px, py);
      await page.waitForTimeout(1200);
    }
    const sends = page.getByRole('button', { name: 'Enviar ao chat' });
    assert.equal(await sends.count(), 2, 'two indications in the card of the Browser');
    await sends.first().click();
    await page.waitForTimeout(800);
    await sends.first().click();
    await page.waitForTimeout(800);
    assert.equal(await page.locator('#tray .tchip').count(), 2, 'two indications in the tray');

    // The Director reads the indications and tells the Actor to fix those two elements.
    await sendChat(page, '#ot-fix-indicated page.html');
    await waitPlays(harness, 2);
    const deliveries = await payloadOf<{ pushedSha: string }>(harness, 'delivery.completed');
    assert.equal(deliveries.length, 2);
    const sha = deliveries.at(1)?.pushedSha;
    assert.ok(sha, 'the second play pushed a commit');
    const fixed = harness.git('show', `${sha}:page.html`);
    assert.match(fixed, /id="titulo" data-fixed="1"/, 'the indicated title is fixed');
    assert.match(fixed, /id="texto" data-fixed="1"/, 'the indicated paragraph is fixed');
    assert.match(fixed, /id="outro" data-bug="1"/, 'the element nobody indicated is untouched');
    assert.equal(harness.codeHost.pullRequests().length, 2);
  } finally {
    await harness.stop();
    served.server.close();
  }
};

/** (c) A comment in Changes and a command in the Terminal under the sandbox, keyboard only. */
const keyboardOnly: SectionBody = async (browser, state) => {
  const harness = await startHarness({
    openChat: true,
    deliveryMode: 'pr',
    extra: FIRST_RUN_MANUAL,
  });
  try {
    const page = await signIn(browser, harness);
    state.session = { harness, page };
    await selectRepo(page);
    // The setup (a play whose diff Changes shows) may use the mouse; the criterion starts below.
    await sendChat(page, '#ot-play write alpha and beta #outcome:approved');
    await waitPlays(harness, 1);
    await page.locator('body').click({ position: { x: 5, y: 5 } });

    const key = page.keyboard;

    // The comment on a line of the diff.
    await openTabByKeyboard(page, 'changes');
    const line = page.locator('button.cm').first();
    await line.waitFor();
    const label = (await line.getAttribute('aria-label')) ?? '';
    assert.match(label, /^Comentar a linha \d+$/);
    await tabTo(page, `button[aria-label="${label}"]`);
    await key.press('Enter');
    await key.type('troque esta linha');
    await key.press('Tab');
    await tabTo(page, 'button', 'Enviar ao chat');
    await key.press('Enter');
    await page.locator('#tray .tchip').first().waitFor();
    assert.equal(await page.locator('#tray .tchip').count(), 1, 'the comment is in the tray');
    assert.match(await page.locator('#tray .tchip').first().innerText(), /CHANGELOG\.md:L\d+/);

    // The command in the Terminal, under the sandbox (the write to /etc is refused).
    await openTabByKeyboard(page, 'terminal');
    await page.waitForFunction(
      () => {
        const button = Array.from(document.querySelectorAll('button')).find((b) =>
          b.textContent.includes('nova sessão'),
        );
        return button !== undefined && !button.disabled;
      },
      null,
      { timeout: 30_000 },
    );
    await tabTo(page, 'button', '+ nova sessão');
    await key.press('Enter');
    await page.locator('.term-host').waitFor();
    await page.waitForTimeout(2500);
    await key.type('echo ola-$((40+2)); touch /etc/ot-nope 2>&1 | head -1');
    await key.press('Enter');
    await page.waitForFunction(
      () => {
        const text = (document.querySelector('.term-host')?.textContent ?? '').replace(/\s+/g, '');
        return text.includes('ola-42') && text.includes('Read-onlyfilesystem');
      },
      null,
      { timeout: 30_000 },
    );
    const opened = await payloadOf<{ place: string; origin: string }>(harness, 'terminal.opened');
    assert.equal(opened.length, 1);
    assert.equal(opened.at(0)?.place, 'sandbox', 'the session runs in the sandbox');
    assert.equal(opened.at(0)?.origin, 'producer');
  } finally {
    await harness.stop();
  }
};

/** (d) The Files panel: view, edit, refusal with an Actor active, `show_file`. */
const files: SectionBody = async (browser, state) => {
  const options: HarnessOptions = {
    openChat: true,
    deliveryMode: 'pr',
    files: {
      'notes.txt': 'linha um\nlinha dois\n',
      'pic.png': png(16, 8),
      'doc.pdf': pdf('Ola PDF'),
    },
    extra: FIRST_RUN_MANUAL,
  };

  // The Actor shows a file; the Producer opens a text, an image and a PDF, and edits the text.
  const harness = await startHarness(options);
  try {
    const page = await signIn(browser, harness);
    state.session = { harness, page };
    await selectRepo(page);
    await sendChat(page, '#ot-play write alpha #actor-show:alpha=notes.txt:1 #outcome:approved');
    await waitPlays(harness, 1);
    // `show_file` opens the tab by itself and puts the file in the viewer.
    await page.locator('#f-tree').waitFor();
    const shown = await payloadOf<{ path: string }>(harness, 'files.shown');
    assert.ok(
      shown.some((payload) => payload.path === 'notes.txt'),
      'files.shown names the file the Actor showed',
    );
    await page.locator('.viewer').getByText('linha dois').waitFor();

    await page.locator('#f-tree').getByText('pic.png').click();
    await page.waitForFunction(
      () => (document.querySelector<HTMLImageElement>('.viewer img')?.naturalWidth ?? 0) === 16,
    );
    await page.locator('#f-tree').getByText('doc.pdf').click();
    await page.locator('.viewer canvas').first().waitFor({ timeout: 30_000 });

    await page.locator('#f-tree').getByText('notes.txt').click();
    await page.getByRole('button', { name: 'Editar' }).click();
    const editor = page.locator('textarea#f-ed');
    assert.equal(await editor.isDisabled(), false, 'with the demand stopped the text is editable');
    await editor.fill('linha um\nlinha editada\n');
    await page.getByRole('button', { name: 'Salvar' }).click();
    await page.getByText('Salvo.').waitFor();
    await page.locator('.viewer').getByText('linha editada').waitFor();
  } finally {
    await harness.stop();
  }

  // With an Actor active the edit is refused (the control and the route).
  const busy = await startHarness(options);
  try {
    const page = await signIn(browser, busy);
    state.session = { harness: busy, page };
    await selectRepo(page);
    await sendChat(page, '#ot-play write alpha #actor-hang:alpha@1 #outcome:approved');
    await busy.waitFor(
      'the Actor executing',
      async () => {
        const attempts = await busy.daemon.store.attempts.list();
        return attempts.some((a) => a.state === 'executing' && a.attemptId.includes('/alpha/'));
      },
      SLOW,
    );
    await page.keyboard.press('Control+Shift+F');
    await page.locator('#f-tree').getByText('notes.txt').click();
    await page.getByRole('button', { name: 'Editar' }).click();
    await page.getByText('Ator ativo — edição bloqueada').waitFor();
    assert.equal(await page.locator('textarea#f-ed').isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Salvar' }).isDisabled(), true);
    const refused = await page.evaluate(async (scenarioId) => {
      const response = await fetch(`/v1/scenarios/${scenarioId}/files/content`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `k-${String(Date.now())}`,
        },
        body: JSON.stringify({ path: 'notes.txt', content: 'x\n' }),
      });
      return {
        status: response.status,
        body: (await response.json()) as { error?: { details?: { reason?: string } } },
      };
    }, busy.scenarioId);
    assert.equal(refused.status, 409);
    assert.equal(JSON.stringify(refused.body).includes('actor_active'), true);
    const events = await payloadOf<{ reason: string }>(busy, 'files.edit_refused');
    assert.ok(
      events.some((payload) => payload.reason === 'actor_active'),
      'files.edit_refused',
    );
    assert.equal(
      busy.git('show', 'HEAD:notes.txt'),
      'linha um\nlinha dois\n',
      'the file in the repository is as it was',
    );
  } finally {
    await busy.stop();
  }
};

/** (e) The workflow graph: open, edit a node, see the YAML in sync, activate. */
const workflows: SectionBody = async (browser, state) => {
  const harness = await startHarness({
    openChat: true,
    deliveryMode: 'pr',
    extra: FIRST_RUN_MANUAL,
  });
  try {
    const page = await signIn(browser, harness);
    state.session = { harness, page };
    await selectRepo(page);
    await openTab(page, 'workflows');
    await page.locator('[data-act="w-new"]').click();
    const nodes = page.locator('.react-flow__node');
    await nodes.first().waitFor();
    await nodes.first().click();
    const id = page.locator('[data-wf="id"]');
    await id.fill('ler');
    await id.press('Enter');
    const yaml = page.locator('.yed .cm-content');
    await page.waitForFunction(() =>
      (document.querySelector('.yed .cm-content')?.textContent ?? '').includes('ler:'),
    );
    const text = await yaml.innerText();
    assert.match(text, /ler:/, 'the YAML follows the node');
    assert.match(text, /- ler -> done/, 'the edge follows the rename');
    assert.match(
      (await nodes.allInnerTexts()).join(' ').replace(/\s+/g, ' '),
      /ler fetch_issue/,
      'the graph shows the renamed node',
    );
    await page.locator('[data-act="w-act"]').click();
    await page.locator('.note.ok', { hasText: 'my-workflow 0.1.0 gravada' }).waitFor();
    const row = page.locator('.work table tbody tr', { hasText: 'my-workflow' }).first();
    assert.match(await row.innerText(), /0\.1\.0/);
  } finally {
    await harness.stop();
  }
};

const SECTIONS: readonly Section[] = [
  { id: 'a', title: 'Phase 7 by the web: wizard, account, rule, need, card, PR', run: phase7 },
  { id: 'b', title: 'two elements indicated and fixed by the Actor', run: indicate },
  {
    id: 'c',
    title: 'Changes comment and Terminal under the sandbox, keyboard only',
    run: keyboardOnly,
  },
  { id: 'd', title: 'Files: text, image, PDF, edit, refusal and show_file', run: files },
  { id: 'e', title: 'Workflows: graph, synced YAML and activation', run: workflows },
];

async function main(): Promise<number> {
  await mkdir(OUT_DIR, { recursive: true });
  // The CI never skips this: a Chromium that does not load is a failure.
  let browser: Browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    console.error(`FAIL: Chromium did not load: ${String(error)}`);
    return 1;
  }
  const only = process.env.OT_E2E_SECTIONS?.split(',');
  let failed = 0;
  try {
    for (const section of SECTIONS) {
      if (only !== undefined && !only.includes(section.id)) continue;
      const state: { session?: Session } = {};
      const started = Date.now();
      try {
        await section.run(browser, state);
        console.log(
          `ok   (${section.id}) ${section.title} [${String(Math.round((Date.now() - started) / 1000))}s]`,
        );
      } catch (error) {
        failed += 1;
        console.error(
          `FAIL (${section.id}) ${section.title}\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
        await state.session?.page
          .screenshot({ path: join(OUT_DIR, `section-${section.id}.png`) })
          .catch(() => undefined);
      } finally {
        for (const context of browser.contexts()) await context.close().catch(() => undefined);
      }
    }
  } finally {
    await browser.close();
  }
  console.log(
    failed === 0
      ? 'acceptance e2e: all sections passed'
      : `acceptance e2e: ${String(failed)} section(s) failed`,
  );
  return failed === 0 ? 0 : 1;
}

process.exit(await main());
