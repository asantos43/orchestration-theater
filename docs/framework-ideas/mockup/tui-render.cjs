// Gerador do mockup da TUI. Rode: node tui-render.cjs  → reescreve tui.html (telas pré-renderizadas, funcionam sem JavaScript).
// É .cjs porque o package.json da raiz tem "type": "module" (como .js, o require falha).
// Mesmo layout do app: chat em altura total com largura ajustável, lateral retrátil, painel de abas que abrem e fecham, seções recolhíveis.
const fs = require('fs');
const path = require('path');

const W = 140, H = 42;
let G;
function reset() { G = Array.from({ length: H }, () => Array.from({ length: W }, () => ({ c: ' ', k: '' }))); }
function put(x, y, s, k = '') { if (y < 0 || y >= H) return; for (let i = 0; i < s.length; i++) { const X = x + i; if (X < 0 || X >= W) continue; G[y][X] = { c: s[i], k }; } }
function fill(x, y, w, k, ch = ' ') { for (let i = 0; i < w; i++) put(x + i, y, ch, k); }
function recolor(x, y, w, k) { for (let i = 0; i < w; i++) if (G[y] && G[y][x + i]) G[y][x + i].k = k; }
function pad(s, n) { s = String(s); return s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s.padEnd(n); }
function rpad(s, n) { s = String(s); return s.length > n ? s.slice(0, n) : s.padStart(n); }
function seg(x, y, parts) { let X = x; for (const [s, k] of parts) { put(X, y, s, k || ''); X += s.length; } return X; }
function bar(x, y, w, p, k = 'ok') { const f = Math.round(w * p / 100); put(x, y, '█'.repeat(f), k); put(x + f, y, '░'.repeat(w - f), 'dim'); }
function box(x, y, w, h, title, on) {
  const k = on ? 'b-on' : 'b';
  put(x, y, '╭' + '─'.repeat(w - 2) + '╮', k);
  for (let j = 1; j < h - 1; j++) { put(x, y + j, '│', k); put(x + w - 1, y + j, '│', k); }
  put(x, y + h - 1, '╰' + '─'.repeat(w - 2) + '╯', k);
  if (title) { const t = title.length > w - 6 ? pad(title, w - 6) : title; put(x + 2, y, ' ' + t + ' ', on ? 'ti-on' : 'ti'); }
}
function wrap(t, w) {
  const out = []; let line = '';
  for (const word of t.split(' ')) {
    if (!line) line = word;
    else if ((line + ' ' + word).length <= w) line += ' ' + word;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  return out;
}
function hints(items) {
  fill(0, H - 1, W, ''); let X = 1;
  for (const [k, t] of items) X = seg(X, H - 1, [[' ' + k + ' ', 'key'], [' ' + t + '  ', 'hint']]);
}
function header(pill = '│ ! 1 decisão ') {
  fill(0, 0, W, 'hdr');
  seg(1, 0, [[' ◆ ot ', 'hdr-k'], ['│ loja-api › Peça #14 · Login OAuth ', 'hdr'], ['│ ● Execução ', 'hdr'], [pill, 'hdr-k']]);
  const r = 'daemon 127.0.0.1:7420 ●';
  put(W - r.length - 2, 0, r, 'hdr');
}

/* ---------------- lateral ---------------- */
const CEN = [
  ['●', 'acc', 'loja-api', '#14 exec', 'L', true],
  ['!', 'warn', 'relatorio-mensal', 'você', 'R'],
  ['✗', 'err', 'app-mobile', 'crít 2/2', 'A'],
  ['○', 'dim', 'pesquisa-acp', 'ocioso', 'P'],
  ['✓', 'ok', 'migracao-db', '#9 ok', 'M'],
];
// [nome, rótulo, % da janela de 5 h, cor, % da janela de 7 dias (null = sem cota semanal), reset de 5 h, reset de 7 dias]
const SUBS = [['cc/empresa', '5h 62%', 62, 'ok', 31, '11:30', 'ter 09:00'], ['cc/pessoal', '5h 91% !', 91, 'warn', 58, '10:05', 'seg 14:20'], ['cx/conta-1', '5h 34%', 34, 'ok', 22, '12:10', 'qui 21:00'], ['oc/minimax-api', 'US$ 3,20', 16, 'acc', null], ['oc/local', '1/2 slots', 50, 'acc', null]];
// barra fina da semana: traço cheio na cor da assinatura (esmaecida) e trilho escuro
function wbar(x, y, w, p, k) { const f = Math.round(w * p / 100); put(x, y, '━'.repeat(f), k + ' wk'); put(x + f, y, '─'.repeat(w - f), 'b'); }

function sideExpanded() {
  box(0, 1, 30, 40, 'Navegação', false);
  seg(22, 1, [[' « ', 'acc'], ['^B', 'key'], [' ', 'b']]);
  let y = 2;
  seg(2, y, [['▾ ', 'acc'], ['CENÁRIOS', 'dim']]); put(27, y, '+', 'acc'); y++;
  for (const [m, k, name, st, , sel] of CEN) {
    if (sel) fill(1, y, 28, 'sel');
    seg(2, y, [[sel ? '▸' : ' ', sel ? 'sel-acc' : ''], [' ' + m + ' ', sel ? 'sel-acc' : k], [pad(name, 15), sel ? 'sel' : ''], [rpad(st, 8), sel ? 'sel' : (k === 'dim' || k === 'ok' ? 'dim' : k)]]);
    y++;
  }
  y++;
  seg(2, y, [['▾ ', 'acc'], ['ASSINATURAS', 'dim']]); seg(17, y, [['█', 'dim'], ['5h ', 'dim'], ['━', 'dim'], ['7d', 'dim']]); put(27, y, '+', 'acc'); y++;
  for (const [n, v, p, k, wk] of SUBS) {
    const val = wk == null ? v : `${p}% · ${wk}%` + (k === 'warn' ? ' !' : '');
    put(2, y, pad(n, 15), ''); put(17, y, rpad(val, 11), k === 'warn' ? 'warn' : 'dim'); bar(2, y + 1, 26, p, k); y += 2;
    if (wk != null) { wbar(2, y, 26, wk, k); y++; }
  }
  y++;
  seg(2, y, [['▸ ', 'acc'], ['PLUGINS (3)', 'dim']]); y++;
  // O endereço do daemon fica só na barra azul do topo (#567): o rodapé desce uma linha.
  put(1, 37, '─'.repeat(28), 'b');
  seg(2, 38, [['⚙ ', 'acc'], [pad('Configurações', 22), 'bold'], ['F5', 'key']]);
  seg(2, 39, [['◫ ', 'acc'], [pad('Plugins', 22), ''], ['F6', 'key']]);
}
function sideRail() {
  box(0, 1, 5, 40, '', false);
  put(1, 2, ' » ', 'acc');
  CEN.forEach(([m, k, , , letter, sel], i) => {
    const y = 4 + i;
    if (sel) fill(1, y, 3, 'sel');
    seg(1, y, [[' ', sel ? 'sel' : ''], [letter, sel ? 'sel-acc' : 'bold'], [m, sel ? 'sel-acc' : k]]);
  });
  put(1, 10, ' + ', 'acc');
  put(1, 12, '───', 'b');
  { let ry = 13; for (const [, , p, k, wk] of SUBS) { bar(1, ry++, 3, p, k); if (wk != null) wbar(1, ry++, 3, wk, k); } }
  put(1, 36, '───', 'b');
  put(1, 37, ' ⚙ ', 'acc');
  put(1, 38, ' ◫ ', 'acc');
  put(1, 39, ' ● ', 'ok');
}

/* ---------------- chat (altura total) ---------------- */
const MSGS = [
  ['you', 'você', '09:12', 'Quero login OAuth com Google e GitHub na API, com testes de ponta a ponta. Pode abrir PR no final.'],
  ['orq', 'diretor', '09:12', 'Entendido. Abri a peça #14 no projeto loja-api e mandei a necessidade para o Autor. Aviso quando o plano passar pelo Revisor.'],
  ['sys', '09:19', 'autor', 'Opus · alto entregou o plano (7 passos)', 'ok'],
  ['sys', '09:23', 'revisor', 'Codex · alto aprovou na 1ª tentativa', 'ok'],
  ['sys', '09:27', 'roteiro', '5 demandas · D2 e D3 em paralelo', 'ok'],
  ['sys', '09:41', 'ator', 'D1 concluída por codex-sol-high@codex/conta-1', 'sys'],
  ['sys', '09:42', 'seleção', 'D3: codex-sol-high@codex/conta-1 sem vaga → claude-sonnet-medium@claude-code/empresa', 'warn'],
  ['orq', 'diretor', '09:42', 'D1 pronta. D2 (fluxo OAuth) e D3 (middleware de sessão) estão rodando em worktrees separadas. D4 (testes e2e) começa quando as duas terminarem.'],
];
function chat(x, w, perm) {
  box(x, 1, w, 40, 'Chat · Orquestrador (claude-haiku-low@claude-code/empresa)', true);
  const ix = x + 2, iw = w - 4;
  put(ix, 2, pad('Peça #14 · Login OAuth (Google e GitHub) na API', iw), 'bold');
  const pend = perm ? '! 2 permissões' : '! 1 decisão';
  if (iw >= 62) seg(ix, 3, [['● Execução', 'acc'], [' · Crítico 0/2 · Plano 1/2 · 38 min · ', 'dim'], [pend, 'warn']]);
  else seg(ix, 3, [['● Execução', 'acc'], [' · 38 min · ', 'dim'], [pend, 'warn']]);
  put(x + 1, 4, '─'.repeat(w - 2), 'b');

  // decisão pendente, logo acima da entrada (na tela de permissão, o cartão de permissão no lugar dela)
  let dTop;
  if (perm) dTop = permCard(ix, iw);
  else {
  const dw = Math.min(iw, 96), dText = wrap('O Ator da D2 precisa de credenciais de teste do Google para validar o callback. Uso um mock do provedor agora ou espero você configurar?', dw - 4);
  const dh = dText.length + 4;
  dTop = 36 - dh;
  box(ix, dTop, dw, dh, '', false);
  for (let j = 0; j < dh; j++) { recolor(ix, dTop + j, 1, 'warn'); recolor(ix + dw - 1, dTop + j, 1, 'warn'); }
  recolor(ix, dTop, dw, 'warn'); recolor(ix, dTop + dh - 1, dw, 'warn');
  put(ix + 2, dTop, ' ! Decisão do Produtor · D2 ', 'warn');
  dText.forEach((l, i) => put(ix + 2, dTop + 1 + i, l, i < dText.length - 1 ? 'bold' : ''));
  const opts = [[' 1 ', 'key'], [' Usar mock  ', 'hint'], [' 2 ', 'key'], [' Vou configurar  ', 'hint']];
  if (dw >= 52) opts.push([' esc ', 'key'], [' depois', 'hint']);
  seg(ix + 2, dTop + dh - 2, opts);
  }

  // mensagens: monta tudo e mostra o final (rolagem no fim)
  const L = [];
  for (const m of MSGS) {
    if (m[0] === 'sys') { L.push([[m[1] + ' ', 'dim'], [pad(m[2], 9), m[4]], [pad(m[3], iw - 15), 'dim']]); continue; }
    if (L.length && L[L.length - 1].length && MSGS.indexOf(m) > 0 && MSGS[MSGS.indexOf(m) - 1][0] === 'sys') L.push([]);
    L.push([[m[1], m[0] === 'you' ? 'you' : 'acc'], [' · ' + m[2], 'dim']]);
    wrap(m[3], iw).forEach(l => L.push([[l, '']]));
    L.push([]);
  }
  const top = 5, room = dTop - 1 - top;
  const shown = L.slice(Math.max(0, L.length - room));
  if (L.length > room) { put(x + w - 3, top, '▲', 'dim'); }
  shown.forEach((parts, i) => seg(ix, top + i, parts));

  // entrada
  put(x + 1, 37, '─'.repeat(w - 2), 'b');
  seg(ix, 38, [['› ', 'acc'], [' ', 'cur'], [pad(' Fale com o Orquestrador…', iw - 3), 'dim']]);
  seg(ix, 39, [['enter', 'key'], [' envia  ', 'hint'], ['/', 'key'], [' comandos  ', 'hint'], ['@', 'key'], [' arquivo', 'hint']]);
  // alça de largura
  for (let j = 18; j <= 23; j++) put(x + w - 1, j, '┃', 'acc');
  const lab = ' ◂ ' + w + ' col ▸ ^←/^→ ';
  put(x + w - lab.length - 2, 40, lab, 'acc');
}

/* ---------------- painel de abas ---------------- */
const TABS = { geral: 'Visão geral', traj: 'Trajetórias', consumo: 'Consumo', config: 'Configurações', plugins: 'Plugins', terminal: 'Terminal', mudancas: 'Mudanças', arquivos: 'Arquivos', agenda: 'Agenda', ordens: 'Diretrizes', workflows: 'Workflows', bundles: 'Bundles', direta: 'Sessão direta' };
function panel(x, w, open, active, content, foot) {
  box(x, 1, w, 40, '', false);
  const right = [['+', 'acc'], [' ^T  ', 'hint'], ['⟩', 'acc'], [' ^J', 'hint']];
  const rightLen = right.reduce((a, [s]) => a + s.length, 0);
  const avail = w - 4 - rightLen - 2;
  let names = open.map(id => TABS[id]);
  const full = names.reduce((a, n) => a + n.length + 5, 0);
  if (full > avail) { const max = Math.max(5, Math.floor(avail / open.length) - 5); names = names.map(n => pad(n, max).trimEnd()); }
  let X = x + 2;
  open.forEach((id, i) => {
    const on = id === active, label = ' ' + names[i] + ' ✕ ';
    put(X, 2, label, on ? 'tab-on' : 'dim');
    if (on) put(X, 3, '━'.repeat(label.length), 'acc');
    X += label.length;
    put(X, 2, '│', 'b'); X += 1;
  });
  seg(x + w - 2 - rightLen, 2, right);
  for (let i = x + 1; i < x + w - 1; i++) if (G[3][i].c === ' ') put(i, 3, '─', 'b');
  content(x + 2, 4, w - 4);
  if (foot) seg(x + 2, 39, foot);
}
function sec(x, y, w, title, open, right) {
  seg(x, y, [[open ? '▾ ' : '▸ ', 'acc'], [title, 'bold']]);
  if (right) put(x + w - right.length, y, right, 'dim');
  return y + 1;
}

function tabGeral(x, y, w) {
  y = sec(x, y, w, 'Pipeline', true, 'iniciada 09:12');
  put(x + 2, y++, '✓ Produtor ✓ Autor ✓ Dúvidas ✓ Revisor ✓ Roteiro', 'ok');
  seg(x + 2, y++, [['✓ Autor ', 'ok'], ['▶ Execução 1/5', 'acc'], [' ○ Integr. ○ Crítico ○ PR', 'dim']]);
  y++;
  y = sec(x, y, w, 'Demandas (DAG)', true, 'sem conflito');
  const dem = [['✓', 'ok', 'D1 Usuário e migração', 'codex-sol-high@codex/conta-1'], ['▶', 'acc', 'D2 Fluxo OAuth · 18/30m', 'codex-sol-high@codex/conta-1 !'], ['▶', 'acc', 'D3 Middleware · 7/20m', 'claude-sonnet-medium@claude-code/empresa'], ['○', 'dim', 'D4 Testes e2e ← D2, D3', ''], ['○', 'dim', 'D5 Documentação · fila', '']];
  for (const [m, k, n, e] of dem) seg(x + 2, y++, [[m + ' ', k], [pad(n, w - 17), k === 'dim' ? 'dim' : ''], [rpad(e, 13), e.includes('!') ? 'warn' : 'dim']]);
  y++;
  y = sec(x, y, w, 'Atores ativos · 2/4', true, 'RAM 6,1/16 GB');
  seg(x + 2, y, [['D2 ', 'bold'], [pad('cx/conta-1', 15), 'dim']]); bar(x + 20, y, w - 29, 60, 'acc'); put(x + w - 7, y++, '18/30m', 'dim');
  seg(x + 2, y++, [['   peca/14/D2/1 · ', 'dim'], ['aguarda decisão', 'warn']]);
  seg(x + 2, y, [['D3 ', 'bold'], [pad('cc/empresa', 15), 'dim']]); bar(x + 20, y, w - 29, 35, 'acc'); put(x + w - 7, y++, ' 7/20m', 'dim');
  seg(x + 2, y++, [['   peca/14/D3/1 · ', 'dim'], ['editando session.ts', 'acc']]);
  y++;
  y = sec(x, y, w, 'Eventos', false, '6 novos');
  y++;
  y = sec(x, y, w, 'Cota por assinatura', true, '↻ reset · há 40 s');
  // coluna de valores com 18 posições: "7d 31% ↻ ter 09:00"
  for (const [n, v, p, k, wk, r5, r7] of SUBS.slice(0, 4)) {
    const v5 = r5 ? `5h ${p}% ↻ ${r5}` + (k === 'warn' ? ' !' : '') : v;
    put(x + 2, y, pad(n, 15), ''); bar(x + 17, y, w - 36, p, k); put(x + w - 18, y++, pad(v5, 18), k === 'warn' ? 'warn' : 'dim');
    if (wk != null) { wbar(x + 17, y, w - 36, wk, k); put(x + w - 18, y++, pad(`7d ${wk}% ↻ ${r7}`, 18), 'dim'); }
  }
  y++;
  y = sec(x, y, w, 'Fontes do sinal de cota', false, '3');
}

function tabTraj(x, y, w) {
  const lw = 26;
  const at = [['D2 · tentativa 1', 'codex-sol-high@codex/conta-1 · 46 passos', true], ['D3 · tentativa 1', 'claude-sonnet-medium@claude-code/empresa · 21'], ['D1 · tentativa 1', 'concluída'], ['Roteirista', 'concluída'], ['Revisor', 'concluída'], ['Autor', 'concluída']];
  at.forEach(([a, b, sel], i) => {
    const yy = y + i * 3;
    if (sel) { fill(x, yy, lw - 1, 'sel'); fill(x, yy + 1, lw - 1, 'sel'); }
    seg(x, yy, [[sel ? '▸ ' : '  ', sel ? 'sel-acc' : ''], [pad(a, lw - 3), sel ? 'sel' : 'bold']]);
    put(x + 2, yy + 1, pad(b, lw - 3), sel ? 'sel' : 'dim');
  });
  seg(x, y + 19, [['e', 'key'], [' exportar ATIF', 'hint']]);
  for (let j = y; j < 39; j++) put(x + lw, j, '│', 'b');
  const sx = x + lw + 2, sw = w - lw - 2;
  seg(sx, y, [['D2 · Fluxo OAuth', 'bold'], [pad(' · 182k entrada (71% cache) · 9,4k saída', sw - 16), 'dim']]);
  let yy = y + 2;
  const st = (t, k, kk, txt, open) => { seg(sx, yy++, [[t + ' ', 'dim'], [open ? '▾ ' : '▸ ', 'acc'], [pad(k, 9), kk], [pad(txt, sw - 20), '']]); };
  st('09:42:30', 'contexto', 'sys', 'regras → papel ator → contrato C-2 → demanda D2');
  st('09:42:41', 'read', 'acc', 'src/models/user.ts · 86 linhas');
  st('09:42:44', 'mcp', 'ok', 'ler_contrato("C-2")');
  st('09:43:02', 'edit', 'acc', 'src/auth/oauth.ts  +118 −0', true);
  ['+ export class OAuthService {', '+   constructor(private providers, private users) {}', "+   authorize(provider: 'google' | 'github', state): URL { … }", '+   async callback(provider, code, state): Promise<Session>', '+ }'].forEach(d => { put(sx + 11, yy, '│', 'b'); put(sx + 13, yy++, pad(d, sw - 14), 'add'); });
  st('09:43:20', 'casca', 'ok', 'install_deps() · fila de pesados (2º) · 14 s · ok');
  st('09:43:52', 'mcp', 'warn', 'perguntar_produtor("credenciais do Google")');
  st('09:44:10', 'casca', 'err', 'run_tests("auth") → 11 ok, 1 falha', true);
  ['✗ oauth.callback › google › troca código por token', '  GOOGLE_CLIENT_ID ausente no ambiente de teste', '  saída truncada pela casca: 1.204 → 40 linhas'].forEach((d, i) => { put(sx + 11, yy, '│', 'b'); put(sx + 13, yy++, pad(d, sw - 14), i ? 'dim' : 'err'); });
  st('09:44:30', 'edit', 'acc', 'tests/auth/github.e2e.ts  +64 −0');
  yy++;
  seg(sx, yy, [['● em curso', 'acc'], [' · 18/30 min · WIP automático no timeout', 'dim']]);
}

function tabConfig(x, y, w) {
  let X = x;
  for (const [n, on] of [['Assinaturas'], ['Executores'], ['Papéis', true], ['Limites']]) {
    X = seg(X, y, [[' ' + n + ' ', on ? 'tab-on' : 'dim']]); X = seg(X, y, [['│', 'b']]);
  }
  if (X + 16 <= x + w) put(x + w - 14, y, 'escopo: global', 'dim');
  y += 2;
  const R = [
    ['Diretor (Orquestrador)', [['claude-haiku-low@claude-code/empresa', 'ok'], ['codex-luna-low@codex/conta-1', 'ok'], ['gemma4-low@opencode/local', 'ok']], 'próximo'],
    ['Autor', [['claude-opus-high@claude-code/empresa', 'ok'], ['codex-sol-high@codex/conta-1', 'ok']], 'próximo'],
    ['Revisor', [['codex-sol-high@codex/conta-1', 'ok'], ['claude-opus-high@claude-code/empresa', 'ok']], 'próximo'],
    ['Roteirista', [['claude-opus-high@claude-code/empresa', 'ok'], ['codex-sol-high@codex/conta-1', 'ok']], 'próximo', true],
    ['Ator', [['codex-sol-high@codex/conta-1', 'pool cheio'], ['claude-sonnet-medium@claude-code/empresa', 'ok'], ['minimax-m2-medium@opencode/minimax-api', 'ok'], ['codex-luna-medium@codex-pessoal', 'inválido']], 'próximo'],
    ['Crítico', [['claude-opus-high@claude-code/empresa', 'ok'], ['codex-sol-high@codex/conta-1', 'ok']], 'esperar'],
  ];
  const cw = w - 2;
  const ys = [y];
  R.forEach(([t, ex, rule, closed], i) => {
    const c = 0, cx = x + 1;
    let yy = ys[c];
    seg(cx, yy++, [[closed ? '▸ ' : '▾ ', 'acc'], [pad(t, cw - 14), 'bold'], [closed ? rpad(ex.length + ' executores', 12) : '', 'dim']]);
    if (!closed) {
      ex.forEach(([n, s], j) => {
        const sel = t === 'Ator' && j === 1, k = s === 'ok' ? 'ok' : s === 'inválido' ? 'err' : 'warn';
        if (sel) fill(cx, yy, cw, 'sel');
        const st = s === 'ok' ? '✓' : s === 'inválido' ? '✗' : s === 'pool cheio' ? 'cheio' : s;
        seg(cx, yy++, [[' ⋮', sel ? 'sel' : 'dim'], [(j + 1) + ' ', sel ? 'sel' : 'dim'], [pad(n, cw - 9), sel ? 'sel' : (s === 'inválido' ? 'dim' : '')], [rpad(st, 5), sel ? 'sel-acc' : k]]);
      });
      seg(cx, yy++, [['   se esgotado: ', 'dim'], [rule === 'próximo' ? '[● próximo]' : '[● esperar]', 'acc']]);
    }
    ys[c] = yy + 1;
  });
}

function rolesFoot() { return [['⇧↑↓', 'key'], [' reordenar  ', 'hint'], ['r', 'key'], [' regra  ', 'hint'], ['s', 'key'], [' salvar  ', 'hint'], ['enter', 'key'], [' recolher', 'hint']]; }
function geralFoot() { return [['enter', 'key'], [' recolher/expandir seção  ', 'hint'], ['^W', 'key'], [' fechar aba', 'hint']]; }

/* ---------------- Fase 12 (P22b): telas novas ---------------- */
// Valores ilustrativos, os mesmos do mockup do app (MOCK em app.html). Teclas das abas novas: [proposta].
const WT = 'peca-14-D2';
const PROMPT = (cmd, w) => [['ator@loja-api ', 'ok'], [WT + ' ', 'acc'], ['$ ', 'dim'], [pad(cmd, w - 17 - WT.length), 'bold']];

// cartão de permissão assíncrona (D6/N390, P15) no lugar da decisão, logo acima da entrada do chat
function permCard(ix, iw) {
  const dw = Math.min(iw, 96);
  const a = wrap('O Ator da D2 quer abrir o domínio accounts.google.com para testar o callback.', dw - 4);
  const b = wrap('plugin navegador-web · domínios permitidos agora: localhost, *.test', dw - 4);
  const dh = a.length + b.length + 5, dTop = 36 - dh;
  box(ix, dTop, dw, dh, '', false);
  recolor(ix, dTop, dw, 'warn'); recolor(ix, dTop + dh - 1, dw, 'warn');
  for (let j = 0; j < dh; j++) { recolor(ix, dTop + j, 1, 'warn'); recolor(ix + dw - 1, dTop + j, 1, 'warn'); }
  put(ix + 2, dTop, ' ! Permissão pedida · rede · D2 (1 de 2) ', 'warn');
  let y = dTop + 1;
  a.forEach(l => put(ix + 2, y++, l, 'bold'));
  b.forEach(l => put(ix + 2, y++, l, 'dim'));
  const X = seg(ix + 2, y, [['sessão do Ator pausada · prazo ', 'dim']]);
  bar(X, y, 8, 70, 'warn');
  seg(X + 9, y, [['04:12', 'warn'], [' · sem resposta: recusa', 'dim']]);
  seg(ix + 2, dTop + dh - 2, [[' 1 ', 'key'], [' Aprovar  ', 'hint'], [' 2 ', 'key'], [' Recusar  ', 'hint'], [' 3 ', 'key'], [' Sempre neste domínio', 'hint']]);
  return dTop;
}

// chip da indicação (I1) logo acima da entrada do chat
function chip(x, w, label, text) { seg(x, 36, [[' ' + label + ' ', 'key'], [' ' + pad(text, w - label.length - 3), 'sys']]); }

/* --- Terminal (o shell do painel; P13, docs/32; N187) --- */
const SH = [
  ['cmd', 'git status -sb'], ['m', '## peca/14/D2/1...origin/peca/14'], ['w', ' M src/auth/session.ts'], ['o', 'A  src/auth/oauth.ts'], ['m', '?? tests/oauth.spec.ts'],
  ['cmd', 'pnpm test auth'], ['m', '> loja-api@1.4.0 test /loja-api'],
  ['o', '✓ oauth.authorize › google (12 ms)'], ['o', '✓ oauth.authorize › github (9 ms)'], ['o', '✓ session.refresh › renova antes de expirar (21 ms)'],
  ['e', '✗ oauth.callback › google › troca código por token'], ['e', '  GOOGLE_CLIENT_ID ausente no ambiente de teste'], ['w', 'Testes: 11 ok, 1 falha (12)'],
];
function shLine(x, y, w, [k, t]) {
  if (k === 'cmd') seg(x, y, PROMPT(t, w));
  else put(x, y, pad(t, w), { m: 'dim', w: 'warn', o: 'ok', e: 'err' }[k]);
}
function tabTerminal(x, y, w) {
  seg(x, y, [[' shell 1 ', 'tab-on'], ['│', 'b'], [' servidor ', 'dim'], ['●', 'ok'], [' ', 'dim'], ['│', 'b'], [' + ', 'acc']]);
  put(x + w - 21, y, 'app.terminal: sandbox', 'dim');
  seg(x, y + 1, [['Execução ', 'dim'], ['(●) sandbox', 'ok'], ['  ( ) host', 'dim']]);
  put(x, y + 2, pad('Escrita só na worktree e rede só para localhost (app.terminal: sandbox).', w), 'dim');
  box(x, y + 3, w, 29, ' shell 1 · .worktrees/' + WT + ' ', true);
  SH.forEach((l, i) => shLine(x + 2, y + 4 + i, w - 4, l));
  seg(x + 2, y + 4 + SH.length, [['ator@loja-api ', 'ok'], [WT + ' ', 'acc'], ['$ ', 'dim'], [' ', 'cur']]);
  const sy = y + 3 + 27;
  fill(x + 1, sy, w - 2, 'sel');
  seg(x + 1, sy, [[' ● ', 'sel-acc'], ['shell 1 · ' + WT + ' · 77×23 · ', 'sel'], ['sandbox ligada', 'sel-acc']]);
  put(x + w - 27, sy, 'foco no shell · ^] solta ', 'sel');
}
const TERM_FOOT = [['^]', 'key'], [' solta o foco  ', 'hint'], ['fora dele:', 'dim'], [' x', 'key'], [' parar  ', 'hint'], ['n', 'key'], [' nova  ', 'hint'], ['m', 'key'], [' modo  ', 'hint'], ['[ ]', 'key'], [' sessão', 'hint']];

// o "!" da arquitetura (N187): o Ink se suspende e o terminal inteiro vai ao shell
function drawBang() {
  reset();
  put(0, 0, pad('── ot ! · shell sob a sandbox (app.terminal: sandbox) · worktree peca/14/D2/1 · "exit" ou ^D devolve o terminal à TUI ──', W), 'dim');
  SH.forEach((l, i) => shLine(0, 2 + i, W, l));
  seg(0, 2 + SH.length, [['ator@loja-api ', 'ok'], [WT + ' ', 'acc'], ['$ ', 'dim'], [' ', 'cur']]);
}

/* --- Mudanças (P11, docs/32): o diff da demanda e o comentário numa linha --- */
const DIFF = [
  [8, 8, ' ', 'export class Session {'], [9, 9, ' ', '  static create(user: User, state: string): Session {'],
  [10, null, '-', '    const ttl = 3600;'], [11, null, '-', '    return new Session(user.id, ttl);'],
  [null, 10, '+', '    const ttl = config.sessionTtl ?? 3600;'], [null, 11, '+', '    const s = new Session(user.id, ttl);'],
  [null, 12, '+', '    s.state = state;'], [null, 13, '+', '    return s;'],
  [12, 14, ' ', '  }'], [13, null, '-', '  refresh() { return this; }'],
  [null, 15, '+', '  refresh(): Session { return this.expiresSoon() ? Session.renew(this) : this; }'], [14, 16, ' ', '}'],
];
function tabMudancas(x, y, w) {
  y = sec(x, y, w, 'Mudanças · demanda D2', true, '3 arquivos · +180 −4');
  seg(x + 2, y++, [['de ', 'dim'], ['[● demanda D2]', 'acc'], [' [○ integração da peça #14]', 'dim'], ['   ←/→ troca', 'dim']]);
  y++;
  [['A', 'ok', 'src/auth/oauth.ts', '+118 −0'], ['M', 'warn', 'src/auth/session.ts', '+22 −4', true], ['A', 'ok', 'tests/oauth.spec.ts', '+40 −0']].forEach(([m, k, p, n, sel]) => {
    if (sel) fill(x, y, w, 'sel');
    seg(x, y++, [[sel ? '▸ ' : '  ', sel ? 'sel-acc' : ''], [m + ' ', sel ? 'sel-acc' : k], [pad(p, w - 14), sel ? 'sel' : ''], [rpad(n, 10), sel ? 'sel' : 'dim']]);
  });
  y++;
  seg(x, y++, [['@@ -8,7 +8,9 @@ ', 'acc'], ['trecho 1 de 1 · src/auth/session.ts', 'dim']]);
  const tw = w - 12;
  DIFF.forEach(([o, n, sg, t]) => {
    const cur = n === 12;
    const kk = sg === '+' ? 'add' : sg === '-' ? 'del' : '';
    if (cur) fill(x, y, w, 'sel');
    seg(x, y++, [[rpad(o == null ? '' : o, 4) + ' ', cur ? 'sel' : 'dim'], [rpad(n == null ? '' : n, 4) + ' ', cur ? 'sel' : 'dim'], [sg + ' ', cur ? 'sel-acc' : kk || 'dim'], [pad(t, tw), cur ? 'sel' : kk]]);
    if (cur) {
      seg(x + 10, y++, [['✎ ', 'acc'], ['você · ', 'you'], ['guardar o state só depois de validar a origem', 'bold']]);
      seg(x + 12, y++, [['indicado ao chat como ', 'dim'], ['code_snippet', 'sys'], [' (I1)', 'dim']]);
    }
  });
  y++;
  seg(x, y++, [['Comentários nesta demanda: ', 'dim'], ['1', 'bold'], ['  ·  c comenta  ·  enter indica ao chat', 'dim']]);
}
const MUD_FOOT = [['j/k', 'key'], [' linha  ', 'hint'], ['n/p', 'key'], [' trecho  ', 'hint'], ['[ ]', 'key'], [' arquivo  ', 'hint'], ['c', 'key'], [' comentar  ', 'hint'], ['enter', 'key'], [' indica ao chat', 'hint']];

/* --- Arquivos (P12b e P12c; app.files.edit e actors.show_file) --- */
const TREE = [
  ['▾ docs', 0], ['fluxo-oauth.png ↗', 1], ['relatorio-q3.pdf ↗', 1], ['▾ src', 0], ['▾ auth', 1], ['oauth.ts', 2, 'A', true], ['session.ts', 2, 'M'],
  ['▸ models', 1], ['▾ tests', 0], ['oauth.spec.ts', 1, 'A'], ['package.json', 0], ['README.md', 0],
];
const OAUTH = [
  '// Fluxo OAuth da loja (D2)', "import { ProviderRegistry } from './providers';", "import { UserRepo } from '../models/user';", '',
  'export class OAuthService {', '  constructor(private p: ProviderRegistry,', '              private users: UserRepo) {}', '',
  '  authorize(provider: Provider, state: string) {', '    const p = this.p.get(provider);', '    return p.authorizeUrl({ state });', '  }', '',
  '  async callback(provider, code, state) {', '    const t = await this.exchange(provider, code);',
  '    const user = await this.users.fromToken(t);', '    return Session.create(user, state);', '  }', '}',
];
function tabArquivos(x, y, w) {
  const lw = 25;
  y = sec(x, y, lw, 'Worktree', true, 'peca/14/D2/1');
  let yy = y;
  TREE.forEach(([n, d, m, sel]) => {
    if (sel) fill(x, yy, lw - 1, 'sel');
    const dir = n.startsWith('▾') || n.startsWith('▸');
    seg(x, yy++, [[sel ? '▸' : ' ', sel ? 'sel-acc' : ''], [' '.repeat(d * 2) + (dir ? '' : '  ') + pad(n, lw - 4 - d * 2 - (dir ? 0 : 2)), sel ? 'sel' : dir ? 'bold' : n.endsWith('↗') ? 'dim' : ''], [m ? m : ' ', sel ? 'sel-acc' : m === 'A' ? 'ok' : 'warn'], [' ', sel ? 'sel' : '']]);
  });
  for (let j = y - 1; j < 35; j++) put(x + lw, j, '│', 'b');
  const vx = x + lw + 2, vw = w - lw - 2;
  seg(vx, y - 1, [['▾ ', 'acc'], [pad('src/auth/oauth.ts', vw - 19), 'bold'], ['txt · 19 linhas', 'dim']]);
  seg(vx, y, [['somente leitura', 'warn'], [' · Ator da D2 ativo', 'dim']]);
  put(vx, y + 21, pad('app.files.edit: idle_only', vw), 'dim');
  OAUTH.forEach((t, i) => seg(vx, y + 2 + i, [[rpad(i + 1, 3) + ' ', 'dim'], [pad(t, vw - 4), '']]));
  seg(vx, y + 22, [['e ', 'key'], [' recusado: ', 'warn'], ['files.edit_refused · actor_active', 'warn']]);
  put(vx, y + 23, pad('Pare a demanda para editar ou use o editor externo.', vw), 'dim');
  put(vx, y + 24, pad('Imagens e PDF (↗) abrem fora da TUI.', vw), 'dim');
  seg(x, 36, [['▸ ', 'sys'], ['show_file', 'sys'], [' · o Ator da D2 mostrou ', 'dim'], ['src/auth/oauth.ts', 'bold']]);
  seg(x + 2, 37, [['aberto no seu editor com xdg-open (actors.show_file: auto)', 'dim']]);
}
const ARQ_FOOT = [['j/k', 'key'], [' move  ', 'hint'], ['enter', 'key'], [' abre/recolhe  ', 'hint'], ['e', 'key'], [' edita  ', 'hint'], ['o', 'key'], [' abre fora  ', 'hint'], ['/', 'key'], [' filtra', 'hint']];

/* --- Agenda (já existe na TUI: packages/tui/src/agenda/agenda-tab.tsx; textos de locales/pt-BR/tui.json, agenda.*) --- */
function tabAgenda(x, y, w) {
  put(x, y++, pad('Pausar peca-padrao? Ela para de disparar até você retomar. s/n', w), 'warn');
  put(x, y++, pad('s confirma, qualquer outra tecla cancela', w), 'dim');
  y++;
  y = sec(x, y, w, 'Tarefas agendadas', true, '4');
  [['relatorio-mensal', 'ativa', 'próxima 07/12 08:00', 'última concluída 30/11 08:00', 'ok'], ['peca-padrao', 'ativa', 'próxima hoje 10:05', 'última adiada hoje 09:20', 'ok', true],
    ['limpeza-worktrees', 'pausada', 'não dispara', 'última pulada hoje 03:44', 'warn'], ['saude-daemons', 'concluída', 'sem próximo momento', 'última falhou hoje 08:00', 'dim']].forEach(([t, st, nx, ls, k, sel]) => {
    const line = `${sel ? '›' : ' '} ${t}  ${st}  ${nx}  ${ls}`;
    if (sel) fill(x, y, w, 'sel');
    put(x, y++, pad(line, w), sel ? 'sel-acc' : k);
  });
  y++;
  y = sec(x, y, w, 'Detalhes', true);
  [['Workflow: peca-padrao', ''], ['Cenário: loja-api', ''], ['Gatilho: renovação da cota de cc/pessoal, esperar 5m (America/Sao_Paulo)', ''], ['Próximo momento: hoje 10:05', ''],
    ['Sobreposição: como na configuração. Momentos perdidos: como na configuração.', 'dim']].forEach(([t, k]) => put(x + 2, y++, pad(t, w - 2), k));
  put(x + 2, y++, pad('k/j navegam, p pausa, e retoma, n roda agora, r lê de novo', w - 2), 'dim');
  y++;
  y = sec(x, y, w, 'Histórico', true, '3');
  [['hoje 09:20  adiada  (cota de claude-code/pessoal em 91%)', 'warn'], ['ontem 09:20  concluída  execução r-0412', 'ok'], ['anteontem 09:20  concluída  execução r-0398', 'ok']].forEach(([t, k]) => put(x + 2, y++, pad(t, w - 2), k));
}
const AGE_FOOT = [['k/j', 'key'], [' navega  ', 'hint'], ['p', 'key'], [' pausa  ', 'hint'], ['e', 'key'], [' retoma  ', 'hint'], ['n', 'key'], [' roda agora  ', 'hint'], ['r', 'key'], [' recarrega', 'hint']];

/* --- Ordens, a aba Diretrizes da TUI (packages/tui/src/tabs/directives/directives-tab.tsx; locales directives.*) --- */
function tabOrdens(x, y, w) {
  put(x, y++, pad('n dar  e prorrogar  s suspender  r revogar  k/j selecionar', w), 'dim');
  const ord = (sel, head, right, timeline, k, warn) => {
    if (sel) fill(x + 2, y, w - 2, 'sel');
    put(x + 2, y, pad(head, w - 4 - right.length), sel ? 'sel-acc' : k || '');
    put(x + w - right.length, y++, right, warn ? 'warn' : sel ? 'sel' : 'dim');
    put(x + 6, y++, pad(timeline, w - 6), warn ? 'warn' : 'dim');
  };
  y = sec(x, y, w, 'Vigentes', true, '3');
  put(x + 2, y++, 'Global', 'bold');
  ord(false, '  o1 [regra] Nunca abrir PR fora da organização.', 'até ser revogada', '30/11 ━━━━━●───────────── até ser revogada');
  ord(false, '  o2 [instrução] Prefira o Sonnet em demandas de documentação.', 'termina em 14d', '28/11 ━━━●─────────── 15/12');
  put(x + 2, y++, 'Cenário loja-api', 'bold');
  ord(true, '› o3 [instrução] Use o mock do OAuth até as credenciais.', 'termina em 6h', 'hoje 09:45 ━●─────────────── fim da peça #14', '', true);
  put(x + 6, y++, pad('Papéis: todos', w - 6), '');
  put(x + 6, y++, pad('Fuso America/Sao_Paulo  Dada por Produtor', w - 6), 'dim');
  y++;
  y = sec(x, y, w, 'Agendadas', true, '1');
  put(x + 2, y++, 'Global', 'bold');
  ord(false, '  o4 [suspensão] Suspender codex/conta-1 na manutenção.', 'começa em 1d', '03/12 02:00 ●────────────── 03/12 04:00');
  y++;
  y = sec(x, y, w, 'Encerradas', true, '1');
  put(x + 2, y++, 'Cenário loja-api', 'bold');
  ord(false, '  o5 [regra] Testes e2e só depois de D2 e D3.', 'terminou há 1d', '25/11 ━━━━━━━━━━━━━━━━━━● 30/11', 'dim');
}
const ORD_FOOT = [['n', 'key'], [' dar  ', 'hint'], ['e', 'key'], [' prorrogar  ', 'hint'], ['s', 'key'], [' suspender  ', 'hint'], ['r', 'key'], [' revogar  ', 'hint'], ['k/j', 'key'], [' seleciona', 'hint']];

/* --- Workflows (workflows-tab: biblioteca, versões e o editor de texto; o grafo é só da web, N393) --- */
function tabWorkflows(x, y, w) {
  y = sec(x, y, w, 'Biblioteca', true, '5');
  [['peca-padrao', '1.2.0', 'ativa', 'pronto', true], ['pr-review', '1.0.0', 'ativa', 'pronto'], ['ci-fix', '1.0.0', 'ativa', 'pronto'], ['revisao-rapida', '0.4.1', 'ativa', 'seu'], ['relatorio-mensal', '1.0.0', 'ativa', 'pacote financeiro']].forEach(([id, v, st, src, sel]) => {
    if (sel) fill(x, y, w, 'sel');
    seg(x, y++, [[sel ? '› ' : '  ', sel ? 'sel-acc' : ''], [pad(id, 20), sel ? 'sel-acc' : ''], [pad(v, 8), sel ? 'sel' : 'dim'], [pad(st, 8), sel ? 'sel' : 'ok'], [pad(src, w - 38), sel ? 'sel' : 'dim']]);
  });
  y++;
  y = sec(x, y, w, 'Versão', true, 'peca-padrao 1.2.0');
  [['Origem: pronto', ''], ['Hash: sha256:7c1e…a90b', ''], ['Gravada: 28/11 14:02', ''], ['Última vez que ficou ativa: hoje 08:50', ''], ['A versão ativa de peca-padrao é a 1.2.0.', 'ok']].forEach(([t, k]) => put(x + 2, y++, pad(t, w - 2), k));
  put(x + 2, y++, pad('As execuções em andamento ficam na versão em que nasceram', w - 2), 'dim');
  put(x + 2, y++, pad('(workflows.running_on_change: pin)', w - 2), 'dim');
  y++;
  put(x, y++, pad('e edita, n começa um novo, a ativa, d desativa a ativa, r lê de novo', w), 'dim');
  y++;
  put(x, y++, pad('Desativar peca-padrao 1.2.0? O workflow fica sem versão ativa;', w), 'warn');
  put(x, y++, pad('as execuções em andamento mantêm a sua. s/n', w), 'warn');
  put(x, y++, pad('s confirma, qualquer outra tecla cancela', w), 'dim');
  y++;
  put(x, y++, pad('O grafo de nós é só da web (N393); na TUI o editor é o texto do workflow.', w), 'dim');
}
const YAML = [
  ['id: revisao-rapida', ''], ['version: 0.4.2', ''], ["engine: '>=1 <2'", ''], ["description: 'Revisão rápida de um PR de outra pessoa.'", ''], ['nodes:', 'acc'],
  ["  fetch: { type: fetch_pr, number: '{{input.pr}}' }", ''], ["  review: { type: agent, role: critic, timeout: 30m }", ''],
  ["  approve: { type: approval, prompt: 'Publicar?', timeout: 24h }", ''],
  ["  post: { type: comment, target: pr, body: '{{review.text}}' }", ''], ['edges:', 'acc'], ['  fetch -> review', ''], ['  review -> approve', ''], ['  approve -> posta', 'err'],
];
function tabWorkflowsEditor(x, y, w) {
  seg(x, y, [['revisao-rapida 0.4.2', 'bold'], ['  alterado', 'warn']]);
  put(x + w - 19, y++, 'linha 13, coluna 19', 'dim');
  put(x, y++, '─'.repeat(w), 'b');
  YAML.forEach(([t, k], i) => {
    const bad = k === 'err';
    seg(x, y++, [[rpad(i + 1, 3) + ' ', bad ? 'err' : 'dim'], [pad(t, w - 4), bad ? 'err' : k]]);
  });
  put(x + 4 + 18, y - 1, ' ', 'cortina');
  y++;
  put(x, y++, '─'.repeat(w), 'b');
  seg(x, y++, [['✗ 1 erro', 'err'], ['  conferido aqui com as regras do validador', 'dim']]);
  put(x + 2, y++, pad('13:14  a aresta aponta para o nó "posta", que não existe', w - 2), 'err');
  y++;
  put(x, y++, pad('O daemon confere o que está instalado ao gravar.', w), 'dim');
  put(x, y++, pad('Há alterações não gravadas. Esc de novo sai sem gravar.', w), 'warn');
}
const WF_FOOT = [['e', 'key'], [' edita  ', 'hint'], ['n', 'key'], [' novo  ', 'hint'], ['a', 'key'], [' ativa  ', 'hint'], ['d', 'key'], [' desativa  ', 'hint'], ['r', 'key'], [' recarrega', 'hint']];
const WFE_FOOT = [['^S', 'key'], [' grava  ', 'hint'], ['^G', 'key'], [' grava e ativa  ', 'hint'], ['^N', 'key'], [' próximo problema  ', 'hint'], ['esc', 'key'], [' sai', 'hint']];

/* --- Bundles (bundles-tab; locales bundles.*) --- */
function tabBundles(x, y, w) {
  put(x, y++, pad('Projeto: loja-api', w), 'dim');
  y = sec(x, y, w, 'Instalados', true, '3');
  [['financeiro', '1.1.0', 'assinado', 'ligado', 'global', 'ok', true], ['ci-extra', '0.2.0', 'sem assinatura', 'desligado', 'loja-api', 'warn'], ['fixtures-pt', '1.0.0', 'assinatura inválida', 'desligado', 'global', 'err']].forEach(([id, v, sg, st, esc, k, sel]) => {
    if (sel) fill(x, y, w, 'sel');
    seg(x, y++, [[sel ? '› ' : '  ', sel ? 'sel-acc' : ''], [pad(id, 14), sel ? 'sel-acc' : ''], [pad(v, 7), sel ? 'sel' : 'dim'], [pad(sg, 21), sel ? 'sel' : k], [pad(st, 11), sel ? 'sel' : 'dim'], [pad(esc, w - 55), sel ? 'sel' : 'dim']]);
  });
  y++;
  y = sec(x, y, w, 'Detalhes', true, 'financeiro 1.1.0');
  [['Origem: git exemplo.test/financeiro#v1.1.0', ''], ['Assinatura: assinado (chave 3f9a…c1)', 'ok'], ['Hash: sha256:9f2c…e41a', ''], ['Permissões: Ferramentas: read, call_tool. Efeitos: notify.', ''],
    ['Trouxe (workflows): relatorio-mensal, fechamento-mensal', ''], ['Trouxe (plugins): conciliacao-csv', ''], ['Em loja-api: ligado.', 'ok']].forEach(([t, k]) => put(x + 2, y++, pad(t, w - 2), k));
  y++;
  put(x, y++, pad('i instala, u atualiza, e/d plugins, o/f bundle, x remove, r lê de novo', w), 'dim');
  y++;
  put(x, y++, pad('Desligar financeiro em todos os projetos? Ele continua instalado. s/n', w), 'warn');
  put(x, y++, pad('s confirma, qualquer outra tecla cancela', w), 'dim');
}
const BUN_FOOT = [['i', 'key'], [' instala  ', 'hint'], ['u', 'key'], [' atualiza  ', 'hint'], ['e/d', 'key'], [' plugins no projeto  ', 'hint'], ['o/f', 'key'], [' bundle  ', 'hint'], ['x', 'key'], [' remove', 'hint']];

/* --- Sessão direta (direct-tab; D6: a sessão em somente leitura roda sob a sandbox) --- */
function tabDireta(x, y, w) {
  put(x, y++, pad('n nova  t escreve  c para  x encerra  d demanda  p peça  k/j seleciona', w), 'dim');
  put(x, y++, pad('› d1 · claude-sonnet-medium@claude-code/empresa · só leitura · em turno', w), 'acc');
  put(x, y++, pad('  d2 · codex-luna-low@codex/conta-1 · worktree própria · encerrada', w), 'dim');
  put(x, y++, pad('pasta .worktrees/' + WT + ' · branch peca/14/D2/1 · 3 turnos', w), 'dim');
  put(x, y++, '─'.repeat(w), 'b');
  [
    ['you', 'você › Por que o teste oauth.callback falha só no google?'],
    ['dim', '  ✓ Read src/auth/oauth.ts'], ['dim', '  ✓ Grep GOOGLE_CLIENT_ID'], ['dim', '  ✓ Bash pnpm test auth'],
    ['acc', 'ator › O teste lê GOOGLE_CLIENT_ID do ambiente, e o de teste não o define.'],
    ['acc', '        O github passa porque tem um valor padrão. Posso criar um .env.test.'],
    ['you', 'você › Crie o .env.test com um valor de mock.'],
    ['warn', '  ⛨ barrado: Edit .env.test (readonly: escrita negada nesta sessão)'],
    ['acc', 'ator › A sessão é somente leitura, então não gravei nada. Sugestão de conteúdo:'],
    ['acc', '        GOOGLE_CLIENT_ID=mock-id-de-teste'],
  ].forEach(([k, t]) => put(x, y++, pad(t, w), k));
  put(x, 35, '─'.repeat(w), 'b');
  seg(x, 36, [['t › ', 'acc'], ['Mande o conteúdo para a demanda D2 pelo d', ''], [' ', 'cur']]);
  seg(x, 37, [['enter', 'key'], [' envia  ', 'hint'], ['esc', 'key'], [' sai do campo', 'hint']]);
}
const DIR_FOOT = [['n', 'key'], [' nova  ', 'hint'], ['t', 'key'], [' escrever  ', 'hint'], ['c', 'key'], [' parar  ', 'hint'], ['x', 'key'], [' encerrar  ', 'hint'], ['d', 'key'], [' demanda  ', 'hint'], ['p', 'key'], [' peça', 'hint']];

/* --- Atalhos: a ajuda sobre a tela principal (overlay da ajuda; grupos e ações do tui.json) --- */
function drawHelp(sobre) {
  reset(); header(); sideExpanded(); chat(30, 56);
  panel(86, 54, ['geral', 'traj', 'consumo'], 'geral', tabGeral, geralFoot());
  hints(BASE_HINTS);
  const ox = 28, oy = 3, ow = 84, oh = 36;
  for (let j = 0; j < oh; j++) fill(ox, oy + j, ow, '');
  box(ox, oy, ow, oh, '', true);
  put(ox + 2, oy + 1, 'Atalhos', 'acc');
  put(ox + ow - 30, oy + 1, 'app.keymap.preset: classic', 'dim');
  const rows = [
    ['Layout', null], ['^B', 'Mostrar ou ocultar a barra lateral'], ['^J', 'Mostrar ou ocultar o painel de trabalho'], ['^← / ^→', 'Estreitar ou alargar o chat'], ['Tab / Shift+Tab', 'Mover o foco para a próxima ou a anterior área'], [],
    ['Abas', null], ['^T', 'Abrir uma aba'], ['^W', 'Fechar a aba'], ['F5 / F6 / F7 / F8 / F9', 'Abrir Config, Plugins, Workflows, Bundles, Agenda'],
    ['(só pela paleta)', 'Abrir o Terminal'], ['(só pela paleta)', 'Abrir Mudanças'], ['(só pela paleta)', 'Abrir Arquivos'], [],
    ['Decisões e permissões', null], ['1 / 2 / 3', 'Responder a decisão ou a permissão pendente'], ['esc', 'Pôr a decisão de lado'], [],
    ['Navegação', null], ['^K', 'Abrir a paleta de comandos'], ['esc', 'Fechar a paleta ou a ajuda'], ['^Q', 'Sair'], [],
    ['Caixa de texto', null], ['enter', 'Enviar a mensagem'], ['shift+enter', 'Nova linha (protocolo kitty)'], ['!', 'Abrir o shell (app.terminal)'],
  ];
  let y = oy + 3;
  rows.forEach(r => {
    if (r.length === 0) { y++; return; }
    if (r[1] === null) { put(ox + 2, y++, r[0], 'acc'); return; }
    const only = r[0].startsWith('(');
    put(ox + 4, y, pad(r[0], 24), only ? 'dim' : 'bold');
    put(ox + 29, y++, pad(r[1], ow - 33), only ? 'dim' : '');
  });
  put(ox + 2, oy + oh - 2, 'PageUp e PageDown rolam · Esc fecha', 'dim');
  if (sobre) seg(ox + ow - 22, oy + oh - 2, [[' a ', 'key'], [' Sobre o OTheater', 'hint']]);
}

/* ---------------- Variantes [proposta] (N403): padrões de TUIs de agentes do awesome-tuis, só as ideias, sem código, texto ou imagem ---------------- */
// Cores novas só destas telas (CSS no fim do gerador): borda grossa em foco, selos e o quadro do tema claro.
function hbox(x, y, w, h, title) {
  put(x, y, '┏' + '━'.repeat(w - 2) + '┓', 'b-hot');
  for (let j = 1; j < h - 1; j++) { put(x, y + j, '┃', 'b-hot'); put(x + w - 1, y + j, '┃', 'b-hot'); }
  put(x, y + h - 1, '┗' + '━'.repeat(w - 2) + '┛', 'b-hot');
  if (title) put(x + 2, y, ' ' + pad(title, w - 6) + ' ', 'ti-hot');
}
// linha do compositor sob a caixa de entrada (4a): Diretor, modelo, esforço, % de contexto, cota ou custo
function composer(x, y, iw) {
  if (iw >= 100) seg(x, y, [['Diretor ', 'dim'], ['claude-haiku-low@claude-code/empresa', ''], [' · esforço ', 'dim'], ['baixo', ''], [' · contexto ', 'dim'], ['18%', 'ok'], [' · cota ', 'dim'], ['5h 62%', 'ok'], [' ↻ 11:30', 'dim'], [' · 7d 31%', 'dim'], [' · US$ 0,00 (assinatura)', 'dim']]);
  else if (iw >= 56) seg(x, y, [['Diretor ', 'dim'], ['haiku', ''], [' · esforço ', 'dim'], ['baixo', ''], [' · ctx ', 'dim'], ['18%', 'ok'], [' · ', 'dim'], ['5h 62%', 'ok'], [' ↻ 11:30', 'dim']]);
  else seg(x, y, [['Diretor ', 'dim'], ['haiku·baixo', ''], [' · ctx ', 'dim'], ['18%', 'ok'], [' · ', 'dim'], ['5h 62%', 'ok']]);
}
// o chat das variantes: caixa (grossa quando em foco), abas opcionais, corpo desenhado por `body`, entrada, compositor e dicas
function chatV(x, w, o) {
  const ix = x + 2, iw = w - 4;
  if (o.heavy) hbox(x, 1, w, 40, o.title); else box(x, 1, w, 40, o.title, true);
  let top;
  if (o.tabs) {
    let X = ix;
    o.tabs.forEach(([t, on]) => { X = seg(X, 2, [[' ' + t + ' ', on ? 'tab-on' : 'dim'], ['│', 'b']]); });
    if (o.tabsRight) put(ix + iw - o.tabsRight.length, 2, o.tabsRight, 'dim');
    put(x + 1, 3, '─'.repeat(w - 2), 'b'); top = 4;
  } else {
    put(ix, 2, pad('Peça #14 · Login OAuth (Google e GitHub) na API', iw), 'bold');
    seg(ix, 3, [['● Execução', 'acc'], [' · Crítico 0/2 · Plano 1/2 · 38 min · ', 'dim'], ['! 2 aguardando você', 'warn']]);
    put(x + 1, 4, '─'.repeat(w - 2), 'b'); top = 5;
  }
  o.body(ix, top, iw);
  put(x + 1, 36, '─'.repeat(w - 2), 'b');
  if (o.directing) seg(ix, 37, [['↳ ', 'warn'], ['Diretor · turno em curso ', 'warn'], ['› ', 'acc'], [' ', 'cur'], [pad(' o que mudar de rumo?', iw - 29), 'dim']]);
  else seg(ix, 37, [['› ', 'acc'], [' ', 'cur'], [pad(' Fale com o Orquestrador…', iw - 3), 'dim']]);
  composer(ix, 38, iw);
  seg(ix, 39, o.hint || [['enter', 'key'], [' envia  ', 'hint'], ['/', 'key'], [' comandos  ', 'hint'], ['@', 'key'], [' arquivo', 'hint']]);
}
// rodapé sensível ao contexto (1b) com o contador de estado (2a) à direita
function footV(items, more) {
  fill(0, H - 1, W, '');
  let X = 1;
  for (const [k, t] of items) X = seg(X, H - 1, [[' ' + k + ' ', 'key'], [' ' + t + '  ', 'hint']]);
  if (more !== false) seg(X, H - 1, [[' ? ', 'key'], [' mais', 'hint']]);
  const st = [['⠹ ', 'acc'], ['3 rodando', 'bold'], [' · ', 'dim'], ['! 2 aguardando você', 'warn']];
  const len = st.reduce((a, [s]) => a + s.length, 0);
  seg(W - len - 2, H - 1, st);
}
const FOOT_CHAT = [['enter', 'envia'], ['1-3', 'abas'], ['^N', 'próxima aba'], ['^P', 'paleta'], ['^O', 'fila de atenção']];

// à esquerda: cenários e demandas, com o marcador de alterações (±N arquivos alterados)
function colLeft() {
  box(0, 1, 30, 40, 'Cenários e demandas', false);
  let y = 2;
  const row = (ind, g, gk, name, right, rk, sel) => {
    if (sel) fill(1, y, 28, 'sel');
    const pl = 28 - ind.length - 2 - (right ? right.length + 1 : 0);
    seg(1, y++, [[ind, sel ? 'sel' : ''], [g + ' ', sel ? 'sel-acc' : gk], [pad(name, pl), sel ? 'sel' : ''], [right ? ' ' + right : '', sel ? 'sel-acc' : rk]]);
  };
  row(' ▾ ', '●', 'acc', 'loja-api', '#14 ±4', 'warn', true);
  row('     ', '✓', 'ok', 'D1 Usuário e migração', '', '');
  row('     ', '!', 'warn', 'D2 Fluxo OAuth', '±3', 'warn');
  row('     ', '▶', 'acc', 'D3 Middleware', '±1', 'warn');
  row('     ', '▶', 'acc', 'D5 Documentação', '', '');
  row('     ', '○', 'dim', 'D4 Testes e2e', '', '');
  row(' ▸ ', '!', 'warn', 'relatorio-mensal', 'você', 'warn');
  row(' ▸ ', '✗', 'err', 'app-mobile', 'crít 2/2', 'err');
  row(' ▸ ', '○', 'dim', 'pesquisa-acp', 'ocioso', 'dim');
  row(' ▸ ', '✓', 'ok', 'migracao-db', '#9 ok', 'dim');
  y++;
  put(2, y++, '±N = arquivos alterados', 'dim');
  put(1, 31, '─'.repeat(28), 'b');
  put(2, 32, 'ASSINATURAS', 'dim');
  let yy = 33;
  for (const [n, , p, k, wk] of SUBS.slice(0, 3)) {
    put(2, yy, pad(n, 13), ''); put(15, yy, rpad(`${p}% · ${wk}%` + (k === 'warn' ? ' !' : ''), 12), k === 'warn' ? 'warn' : 'dim');
    bar(2, yy + 1, 26, p, k); yy += 2;
  }
}
// à direita: os arquivos alterados da demanda (M, A, D e +N −M)
function colAlt() {
  box(100, 1, 40, 40, 'Arquivos alterados', false);
  let y = 2;
  const grp = (t, n) => { seg(102, y, [['▾ ', 'acc'], [pad(t, 22), 'bold'], [rpad(n, 12), 'dim']]); y++; };
  const f = (m, p, n) => seg(102, y++, [['  ', ''], [m + ' ', m === 'A' ? 'ok' : m === 'D' ? 'err' : 'warn'], [pad(p, 21), ''], [rpad(n, 10), 'dim']]);
  grp('D2 · peca/14/D2/1', '4 arquivos');
  f('M', 'src/auth/session.ts', '+22 −4'); f('A', 'src/auth/oauth.ts', '+118 −0'); f('A', 'tests/oauth.spec.ts', '+40 −0'); f('D', 'src/auth/legacy.ts', '+0 −31');
  put(102 + 36 - 10, y++, rpad('+180 −35', 10), 'bold');
  y++;
  grp('D3 · peca/14/D3/1', '1 arquivo');
  f('M', 'src/middleware/auth.ts', '+14 −2');
  y++;
  put(102, y++, pad('enter abre em Mudanças', 36), 'dim');
  put(102, y++, pad('o abre em Arquivos', 36), 'dim');
}
// as linhas do turno: estado com spinner e duração (2a)
function stateRow(x, y, w, [g, gk, name, st, stk, dur]) {
  seg(x, y, [[g + ' ', gk], [pad(name, 26), g === '○' ? 'dim' : ''], [pad(st, 16), stk], [rpad(dur, w - 44), 'dim']]);
}
const ROWS_COMPACT = [
  ['⠹', 'acc', 'D3 Middleware', 'trabalhando', 'acc', '7m 40s'], ['⠹', 'acc', 'D5 Documentação', 'trabalhando', 'acc', '2m 18s'], ['⠹', 'acc', 'Orquestrador', 'pensando', 'acc', '42 s'],
  ['!', 'warn', 'D2 Fluxo OAuth', 'esperando você', 'warn', '2m 05s'], ['✓', 'ok', 'D1 Usuário e migração', 'concluída', 'ok', '9m 31s'],
];
function bodyTres(ix, y, iw) {
  [['você', '09:12', 'you', 'Quero login OAuth com Google e GitHub na API, com testes de ponta a ponta. Pode abrir PR no final.'],
    ['diretor', '09:42', 'acc', 'D1 pronta. D2 (fluxo OAuth) e D3 (middleware de sessão) rodam em worktrees separadas; D4 começa quando as duas terminarem.']].forEach(([n, h, k, t]) => {
    seg(ix, y++, [[n, k], [' · ' + h, 'dim']]);
    wrap(t, iw).forEach(l => put(ix, y++, l, ''));
    y++;
  });
  y = sec(ix, y, iw, 'Turno do Diretor', true, '42 s');
  ROWS_COMPACT.forEach(r => stateRow(ix + 2, y++, iw - 2, r));
}

/* --- V1: três colunas, borda grossa no painel em foco, estados e a linha do compositor (1a, 1c, 2a, 4a) --- */
function drawTres() {
  reset(); header('│ ! 2 aguardando ');
  colLeft();
  chatV(30, 70, { heavy: true, title: 'Conversa · loja-api › Peça #14', tabs: [['Chat', true], ['1 Terminal', false], ['2 Mudanças', false], ['3 Arquivos', false]], tabsRight: '^N próxima', body: bodyTres });
  colAlt();
  footV(FOOT_CHAT);
}

/* --- V2: paleta Ctrl+P com seções (1b) --- */
function drawPaleta() {
  drawTres();
  const ox = 34, oy = 4, ow = 72, oh = 31;
  for (let j = 0; j < oh; j++) fill(ox, oy + j, ow, '');
  box(ox, oy, ow, oh, '', true);
  seg(ox + 2, oy + 1, [['› ', 'acc'], [' ', 'cur'], [' digite para filtrar', 'dim']]);
  put(ox + ow - 24, oy + 1, 'tab pula de seção', 'dim');
  put(ox + 1, oy + 2, '─'.repeat(ow - 2), 'b');
  let y = oy + 3;
  const h = t => { put(ox + 2, y++, t, 'dim'); };
  const it = (t, r, sel) => {
    if (sel) fill(ox + 1, y, ow - 2, 'sel');
    seg(ox + 2, y, [[sel ? '▸ ' : '  ', sel ? 'sel-acc' : ''], [pad(t, ow - 14), sel ? 'sel' : ''], [rpad(r || '', 8), sel ? 'sel-acc' : 'dim']]); y++;
  };
  h('TELAS');
  it('Mudanças · demanda D2', '2', true); it('Terminal', '1'); it('Arquivos', '3'); it('Consumo', '');
  y++; h('COMANDOS');
  it('Revisar a demanda D2 (abrir o Crítico)', ''); it('Revogar uma ordem', ''); it('Sobre o OTheater', ''); it('Trocar tema (escuro, claro, automático)', '');
  y++; h('CENÁRIOS');
  it('loja-api · Peça #14', ''); it('relatorio-mensal · aguarda você', '');
  y++; h('AGENTES');
  it('D2 · codex-sol-high@codex/conta-1', 'espera'); it('D3 · claude-sonnet-medium@claude-code/empresa', 'roda');
  y++;
  seg(ox + 2, oy + oh - 2, [['enter', 'key'], [' abre  ', 'hint'], ['tab', 'key'], [' seção  ', 'hint'], ['↑↓', 'key'], [' move  ', 'hint'], ['esc', 'key'], [' fecha  ', 'hint'], ['?', 'key'], [' o resto', 'hint']]);
  footV([['enter', 'abre'], ['tab', 'próxima seção'], ['esc', 'fecha']]);
}

/* --- V3: tema trocável ao vivo, com o automático claro/escuro (1c) --- */
function ltBox(x, y, w, h, title, lines) {
  for (let j = 0; j < h; j++) fill(x, y + j, w, 'lt');
  put(x, y, '┏' + '━'.repeat(w - 2) + '┓', 'lt-a');
  for (let j = 1; j < h - 1; j++) { put(x, y + j, '┃', 'lt-a'); put(x + w - 1, y + j, '┃', 'lt-a'); }
  put(x, y + h - 1, '┗' + '━'.repeat(w - 2) + '┛', 'lt-a');
  put(x + 2, y, ' ' + title + ' ', 'lt-a');
  lines.forEach(([t, k], i) => put(x + 2, y + 2 + i, pad(t, w - 4), k));
}
function drawTema() {
  drawTres();
  const ox = 22, oy = 6, ow = 96, oh = 28;
  for (let j = 0; j < oh; j++) fill(ox, oy + j, ow, '');
  box(ox, oy, ow, oh, '', true);
  put(ox + 2, oy + 1, 'Tema', 'acc'); put(ox + ow - 42, oy + 1, 'ui.theme: auto  (escuro | claro | auto)', 'dim');
  const op = (on, t, d, y) => seg(ox + 3, y, [[on ? '(●) ' : '( ) ', on ? 'acc' : 'dim'], [pad(t, 12), on ? 'bold' : ''], [d, 'dim']]);
  op(false, 'escuro', 'fundo escuro, como as outras telas', oy + 3);
  op(false, 'claro', 'fundo claro', oy + 4);
  op(true, 'automático', 'segue o claro/escuro do terminal [N: o terminal precisa informar]', oy + 5);
  put(ox + 3, oy + 7, 'ao vivo: a tela já mostra o tema da linha em foco · enter fixa · esc volta', 'dim');
  const fy = oy + 9;
  seg(ox + 4, fy, [['escuro', 'bold'], ['  (o terminal pediu escuro)', 'dim']]);
  seg(ox + 52, fy, [['claro', 'bold'], ['  (o terminal passa a pedir claro)', 'dim']]);
  box(ox + 3, fy + 1, 44, 12, '', false);
  put(ox + 4, fy + 2, pad(' ◆ ot │ loja-api › Peça #14 │ ● Execução ', 42), 'hdr');
  put(ox + 3, fy + 4, '┏' + '━'.repeat(42) + '┓', 'b-hot');
  for (let j = 5; j <= 9; j++) { put(ox + 3, fy + j, '┃', 'b-hot'); put(ox + 46, fy + j, '┃', 'b-hot'); }
  put(ox + 3, fy + 10, '┗' + '━'.repeat(42) + '┛', 'b-hot');
  put(ox + 5, fy + 4, ' Conversa ', 'ti-hot');
  seg(ox + 5, fy + 5, [['diretor', 'acc'], [' · 09:42', 'dim']]);
  put(ox + 5, fy + 6, 'D1 pronta. D2 e D3 estão rodando.', '');
  seg(ox + 5, fy + 7, [['✓ ', 'ok'], ['D1  ', ''], ['⠹ ', 'acc'], ['D3  ', ''], ['! ', 'warn'], ['D2', '']]);
  put(ox + 5, fy + 9, '› _', 'acc');
  put(ox + 48, fy + 6, '⇄', 'bold');
  ltBox(ox + 52, fy + 1, 40, 12, 'Conversa', []);
  put(ox + 53, fy + 2, pad(' ◆ ot │ loja-api › Peça #14 │ ● Execução ', 38), 'lt-hdr');
  put(ox + 54, fy + 4, 'diretor', 'lt-a'); put(ox + 61, fy + 4, ' · 09:42', 'lt-d');
  put(ox + 54, fy + 5, 'D1 pronta. D2 e D3 estão rodando.', 'lt');
  seg(ox + 54, fy + 6, [['✓ ', 'lt-ok'], ['D1  ', 'lt'], ['⠹ ', 'lt-a'], ['D3  ', 'lt'], ['! ', 'lt-w'], ['D2', 'lt']]);
  put(ox + 54, fy + 8, '› _', 'lt-a');
  put(ox + 3, oy + oh - 2, 'A borda grossa do painel em foco usa a cor de destaque do tema.', 'dim');
  footV([['↑↓', 'escolhe'], ['enter', 'fixa'], ['esc', 'volta']], false);
}

/* --- V4: fila de atenção, estados, Atores do turno e direcionar o Diretor (2a, 2b, 2c) --- */
const ROWS_DET = [
  ['⠹', 'acc', 'D3 Middleware', 'trabalhando', 'acc', '7m 40s', 'sonnet-medium@cc/empresa', 'Read×4 Grep×3 Edit×2'],
  ['⠹', 'acc', 'D5 Documentação', 'trabalhando', 'acc', '2m 18s', 'sonnet-medium@cc/empresa', 'Read×2 Edit×1'],
  ['⠹', 'acc', 'Orquestrador', 'pensando', 'acc', '42 s', 'haiku-low@cc/empresa', 'sem ferramentas'],
  ['!', 'warn', 'D2 Fluxo OAuth', 'esperando você', 'warn', '2m 05s', 'sol-high@cx/conta-1', 'Read×6 Edit×3 Bash×2 + pedido de rede'],
  ['✓', 'ok', 'D1 Usuário e migração', 'concluída', 'ok', '9m 31s', 'sol-high@cx/conta-1', 'Read×5 Edit×4 Bash×3'],
];
function bodyFila(ix, y, iw) {
  y = sec(ix, y, iw, 'Atores do turno', true, '5 · ferramentas usadas');
  ROWS_DET.forEach(r => {
    stateRow(ix + 2, y++, iw - 2, r);
    put(ix + 5, y++, pad(r[6] + ' · ' + r[7], iw - 5), 'dim');
  });
  y++;
  seg(ix, y++, [['⠹ ', 'acc'], ['Orquestrador', 'acc'], [' · 09:50', 'dim']]);
  wrap('Revendo a ordem das demandas: D2 está parada na permissão e D4 espera D2 e D3.', iw).forEach(l => put(ix, y++, l, ''));
}
function colFila() {
  box(100, 1, 40, 40, 'Fila de atenção', false);
  put(138 - 4, 1, ' 4 ', 'warn');
  let y = 2;
  put(102, y++, pad('^O pula para o próximo item', 36), 'dim');
  y++;
  const it = (sel, g, gk, t, d, badge, bk) => {
    if (sel) { fill(101, y, 38, 'sel'); fill(101, y + 1, 38, 'sel'); }
    seg(102, y, [[sel ? '› ' : '  ', sel ? 'sel-acc' : ''], [g + ' ', sel ? 'sel-acc' : gk], [pad(t, 32), sel ? 'sel' : '']]);
    seg(106, y + 1, [[pad(d, 36 - 4 - badge.length - 2), sel ? 'sel' : 'dim'], [' ' + badge + ' ', bk]]);
    y += 3;
  };
  it(true, '!', 'warn', 'Permissão de rede · D2', 'D2 · prazo 04:12', 'BLOQUEADO', 'bd-w');
  it(false, '!', 'warn', 'Decisão do Produtor', 'Produtor · há 12 min', 'BLOQUEADO', 'bd-w');
  it(false, '▲', 'warn', 'D3 trocou de conta', 'sem vaga em cx/conta-1', 'AVISO', 'bd-i');
  it(false, '▲', 'warn', 'cc/pessoal acaba às 10:01', 'antes do reinício 10:05', 'AVISO', 'bd-i');
  y++;
  put(102, y++, pad('Bloqueado: a demanda espera você.', 36), 'dim');
  put(102, y++, pad('Aviso: segue; dá para dispensar.', 36), 'dim');
  y++;
  put(102, y++, pad('enter abre  ·  x dispensa o aviso', 36), 'dim');
}
function drawFila() {
  reset(); header('│ ! 2 aguardando ');
  colLeft();
  chatV(30, 70, { heavy: true, title: 'Conversa · loja-api › Peça #14', tabs: [['Chat', true], ['1 Terminal', false], ['2 Mudanças', false], ['3 Arquivos', false]], tabsRight: '^N próxima', body: bodyFila, directing: true, hint: [['enter', 'key'], [' envia sem parar o turno  ', 'hint'], ['esc', 'key'], [' interrompe o turno', 'hint']] });
  colFila();
  footV([['enter', 'envia'], ['esc', 'interrompe'], ['^O', 'próximo que precisa de você'], ['^P', 'paleta']]);
}

/* --- #570 parte 1: o turno ao vivo do Diretor (texto aos poucos, pensamento, ferramentas, consultas, plano, rodapé) --- */
// ui.chat.tools [proposta]: collapsed (padrão, escolha do dono), expanded, hidden. ^T alterna recolhido e aberto [proposta].
// Desde a parte 3 (N422), em curso e à espera em amarelo [proposta].
const LIVE_ICON = { ok: ['✓', 'ok'], run: ['⠹', 'warn'], fail: ['✗', 'err'], wait: ['○', 'warn'] };
function liveRow(ix, y, iw, open, state, verb, what, extra, sel) {
  const [g, gk] = LIVE_ICON[state];
  if (sel) fill(ix - 1, y, iw + 1, 'sel');
  seg(ix, y, [[open ? '▾ ' : '▸ ', sel ? 'sel-acc' : 'dim'], [g + ' ', sel ? 'sel' : gk], [verb + ' ', sel ? 'sel' : 'dim'], [what, sel ? 'sel' : 'bold'], [extra ? '  ' + extra : '', sel ? 'sel-acc' : state === 'fail' ? 'err' : 'dim']]);
  return y + 1;
}
function livePlan(ix, y, open, steps) {
  const done = steps.filter(([st]) => st === 'ok').length;
  seg(ix, y++, [[open ? '▾ ' : '▸ ', 'dim'], ['☰ ', 'acc'], ['Plano ', 'dim'], [done + ' de ' + steps.length, 'bold']]);
  if (open) steps.forEach(([st, t]) => {
    const m = { ok: ['✓', 'ok', 'dim'], run: ['◐', 'acc', 'bold'], wait: ['○', 'dim', ''] }[st];
    seg(ix + 4, y++, [[m[0] + ' ', m[1]], [t, m[2]]]);
  });
  return y;
}
const LIVE_PLAN = [['ok', 'Ler a demanda D2 e o diff'], ['ok', 'Rodar os testes de auth'], ['run', 'Conferir o redirect do GitHub'], ['wait', 'Responder ao Produtor']];
function liveAsk(ix, y, iw) {
  seg(ix, y++, [['você', 'you'], [' · 09:41', 'dim']]);
  put(ix, y++, 'Revise a D2 e me diga se o OAuth está pronto para o PR.', '');
  y++;
  seg(ix, y++, [['diretor', 'acc'], [' · 09:41', 'dim']]);
  return y;
}
function bodyLive(ix, y, iw) {
  y = liveAsk(ix, y, iw);
  seg(ix, y++, [['▸ ', 'dim'], ['∴ ', 'sys'], ['Pensou por 6 s', 'dim']]);
  y = liveRow(ix, y, iw, false, 'ok', 'Leu', 'packages/api/src/auth/oauth.ts', '118 linhas');
  y = liveRow(ix, y, iw, false, 'ok', 'Buscou', '"redirect" em packages/api/src', '14 resultados');
  y = liveRow(ix, y, iw, false, 'ok', 'Consultou', 'Consultor · gpt-5-mini@codex/empresa', '8 s · 3 ferramentas', true);
  y = livePlan(ix, y, true, LIVE_PLAN);
  y = liveRow(ix, y, iw, false, 'run', 'Rodando', 'pnpm test auth', '12 s');
  y++;
  const txt = 'O diff da D2 cobre o fluxo do Google. O redirect do GitHub ainda aponta para /cb, e o teste de callback não pega isso; vou conferir a configuração';
  const ls = wrap(txt, iw);
  ls.forEach((l, i) => { put(ix, y, l, ''); if (i === ls.length - 1) put(ix + l.length, y, ' ', 'cur'); y++; });
  y = 34;
  seg(ix, y, [['⠹ ', 'acc'], ['Diretor trabalhando', 'acc'], [' · 1 min 04 s · 4,1 mil tokens · ', 'dim'], ['esc', 'key'], [' interrompe', 'hint']]);
}
function bodyLiveOpen(ix, y, iw) {
  y = liveAsk(ix, y, iw);
  seg(ix, y++, [['▾ ', 'dim'], ['∴ ', 'sys'], ['Pensou por 6 s', 'dim']]);
  put(ix + 4, y++, pad('O Produtor quer saber se a D2 fecha. Ler o oauth.ts e rodar os testes antes de responder.', iw - 4), 'dim');
  y = liveRow(ix, y, iw, true, 'ok', 'Leu', 'packages/api/src/auth/oauth.ts', '118 linhas');
  put(ix + 4, y++, '  1 import { OAuth2Client } from "./client";', 'dim');
  put(ix + 4, y++, '  … 117 linhas · enter abre no visualizador', 'dim');
  y = liveRow(ix, y, iw, true, 'ok', 'Consultou', 'Consultor · gpt-5-mini@codex/empresa', '8 s · 3 ferramentas');
  ['✓ Buscou "GITHUB_REDIRECT" em packages/api', '✓ Leu packages/api/.env.example', '✓ Leu packages/api/src/auth/github.ts'].forEach(t => put(ix + 4, y++, t, 'dim'));
  put(ix + 4, y++, pad('↳ O redirect do GitHub é lido de OAUTH_REDIRECT, que ainda vale /cb.', iw - 4), '');
  y = liveRow(ix, y, iw, true, 'fail', 'Rodou', 'pnpm test auth', '11 ok · 1 falha · 21 s', true);
  put(ix + 4, y++, '✗ callback do GitHub › redireciona para /auth/github', 'err');
  put(ix + 4, y++, '  esperado "/auth/github", recebido "/cb"', 'dim');
  y = livePlan(ix, y, false, LIVE_PLAN.map(([, t]) => ['ok', t]));
  y++;
  ['Ainda não. O fluxo do Google está pronto, mas o redirect do GitHub usa OAUTH_REDIRECT, que vale /cb, e o', 'teste de callback falha por isso. Sugiro uma demanda curta para separar as duas variáveis antes do PR.'].forEach(l => put(ix, y++, l, ''));
  y++;
  const f = [['✓ ', 'ok'], ['turno de 1 min 32 s', 'dim'], [' · terminou 09:43 · ', 'dim'], ['18,4 mil tokens', 'bold'], [' (16,1 mil entrada · 2,3 mil saída) · US$ 0,03', 'dim']];
  const len = f.reduce((a, [t]) => a + t.length, 0);
  put(ix, y, '─'.repeat(2), 'b'); seg(ix + 3, y, f); put(ix + 4 + len, y, '─'.repeat(Math.max(0, iw - len - 4)), 'b');
}
function drawLive(open) {
  reset(); header('');
  sideRail();
  chatV(5, 135, { title: 'Chat · Orquestrador (claude-haiku-low@claude-code/empresa)', body: open ? bodyLiveOpen : bodyLive, directing: !open,
    hint: open ? [['↑↓', 'key'], [' escolhe a linha  ', 'hint'], ['enter', 'key'], [' expande ou recolhe  ', 'hint'], ['^T', 'key'], [' recolhe tudo  ', 'hint'], ['/', 'key'], [' comandos', 'hint']]
      : [['enter', 'key'], [' envia sem parar o turno  ', 'hint'], ['esc', 'key'], [' interrompe  ', 'hint'], ['^T', 'key'], [' abre as ferramentas', 'hint']] });
  footV(open ? [['↑↓', 'linha'], ['enter', 'expande'], ['^T', 'recolhe tudo'], ['^P', 'paleta']] : [['esc', 'interrompe'], ['^T', 'abre tudo'], ['^P', 'paleta']]);
}

/* --- #570 parte 2: as opções da última resposta (lista numerada no fim, ui.chat.options: list) --- */
// Escolhas do dono de 2026-12-03: prompt e texto, envia "N. rótulo", só a última resposta. Foco, Outra e as teclas são [proposta].
const OPTS = [['Abrir uma demanda curta', 'separa OAUTH_REDIRECT do Google e do GitHub'], ['Abrir o PR assim', 'o redirect do GitHub fica para depois'], ['Esperar', 'eu mesmo ajusto a configuração']];
function bodyOptions(mode) {
  return (ix, y, iw) => {
    seg(ix, y++, [['você', 'you'], [' · 09:41', 'dim']]);
    put(ix, y++, 'Revise a D2 e me diga se o OAuth está pronto para o PR.', '');
    y++;
    seg(ix, y++, [['diretor', 'acc'], [' · 09:43', 'dim']]);
    y = livePlan(ix, y, false, LIVE_PLAN.map(([, t]) => ['ok', t]));
    y++;
    ['Ainda não. O fluxo do Google está pronto, mas o redirect do GitHub usa OAUTH_REDIRECT, que vale /cb, e o', 'teste de callback falha por isso. Posso seguir de três jeitos:'].forEach(l => put(ix, y++, l, ''));
    y++;
    OPTS.forEach(([l, d], i) => put(ix, y++, (i + 1) + '. ' + l + ' — ' + d, ''));
    y++;
    if (mode === 'hint') {
      seg(ix, y++, [['A resposta tem opções para escolher. ', 'dim'], ['^O', 'key'], [' as abre.', 'dim']]);
      return;
    }
    const cw = Math.min(iw, 90), top = y;
    box(ix, top, cw, OPTS.length + 5, '', true);
    put(ix + 2, top, ' Escolha uma das opções da resposta ', 'ti-on');
    y = top + 1;
    const cur = mode === 'other' ? OPTS.length : 0;
    OPTS.forEach(([l, d], i) => {
      const sel = i === cur;
      if (sel) fill(ix + 1, y, cw - 2, 'sel');
      seg(ix + 2, y++, [[sel ? '› ' : '  ', sel ? 'sel-acc' : 'acc'], [(i + 1) + '. ', sel ? 'sel-acc' : 'dim'], [l, sel ? 'sel' : 'bold'], ['  ' + d, sel ? 'sel' : 'dim']]);
    });
    const so = mode === 'other';
    if (so) fill(ix + 1, y, cw - 2, 'sel');
    seg(ix + 2, y++, [[so ? '› ' : '  ', so ? 'sel-acc' : 'acc'], [(OPTS.length + 1) + '. ', so ? 'sel-acc' : 'dim'], ['Outra', so ? 'sel' : 'bold'], [so ? '  ▏ só depois do teste de callback' : '  escreva outra resposta', so ? 'sel' : 'dim']]);
    y++;
    seg(ix + 2, y, so ? [['enter', 'key'], [' envia  ', 'hint'], ['esc', 'key'], [' volta à lista', 'hint']]
      : [['1-3', 'key'], [' envia "N. rótulo"  ', 'hint'], ['↑↓ enter', 'key'], [' escolhe  ', 'hint'], ['letra', 'key'], [' abre Outra  ', 'hint'], ['esc', 'key'], [' fecha', 'hint']]);
  };
}
function drawOptions(mode) {
  reset(); header('');
  sideRail();
  chatV(5, 135, { title: 'Chat · Orquestrador (claude-haiku-low@claude-code/empresa)', body: bodyOptions(mode),
    hint: mode === 'hint' ? [['enter', 'key'], [' envia  ', 'hint'], ['^O', 'key'], [' abre as opções  ', 'hint'], ['/', 'key'], [' comandos', 'hint']]
      : [['1-3', 'key'], [' escolhe  ', 'hint'], ['esc', 'key'], [' fecha e volta à caixa', 'hint']] });
  footV(mode === 'hint' ? [['^O', 'opções'], ['^P', 'paleta']] : [['1-3', 'escolhe'], ['esc', 'fecha'], ['^P', 'paleta']]);
}

/* --- #570 parte 3: cores e texto (ui.chat.colors: auto, mono, high-contrast; ui.chat.links: click, osc8, off) --- */
// Escolhas do dono de 2026-12-03: todos os itens, a chave ui.chat.colors e o clique no link (xdg-open). Os tons são [proposta].
function bodyColors(mono) {
  // Em mono, as cores e os fundos saem; ficam negrito e sublinhado.
  const k = (cls) => (!mono ? cls : { 'you-bgh': 'bold', 'you-bg': '', 'code-bg': '', 'code-bgd': '', lnk: 'und', lnkd: 'und', acc: 'bold', you: 'bold' }[cls] ?? (cls === 'bold' || cls === 'und' ? cls : ''));
  return (ix, y, iw) => {
    const band = (parts) => { fill(ix, y, iw, k('you-bg')); seg(ix, y++, parts.map(([t, c]) => [t, k(c)])); };
    band([['você', 'you-bgh'], [' · 09:41', 'you-bg']]);
    band([['Rode os testes de auth e me mande o link do PR quando passar.', 'you-bg']]);
    y++;
    seg(ix, y++, [['diretor', k('acc')], [' · 09:42', k('dim')]]);
    y = liveRow(ix, y, iw, false, 'ok', 'Leu', 'packages/api/src/auth/oauth.ts', '118 linhas');
    if (mono) recolor(ix, y - 1, iw, '');
    y = liveRow(ix, y, iw, false, 'run', 'Rodando', 'pnpm test auth', '12 s');
    if (mono) recolor(ix, y - 1, iw, '');
    y = liveRow(ix, y, iw, false, 'fail', 'Rodou', 'pnpm lint', '1 aviso tratado como erro');
    if (mono) recolor(ix, y - 1, iw, '');
    y++;
    seg(ix, y++, [['! pnpm test auth', 'bold']]);
    ['│  ✓ oauth › google › troca o code pelo token', '│  ✓ oauth › github › redireciona para /auth/github', '│  12 passed (12) · 2.1 s'].forEach((l) => { fill(ix, y, iw, k('code-bg')); put(ix, y++, l, k('code-bg')); });
    seg(ix, y++, [['Terminou com o código 0 em 3 s.', k('ok')]]);
    y++;
    seg(ix, y++, [['O PR ficou em ', ''], ['#42', k('lnk')], [' (', k('dim')], ['https://github.com/loja/api/pull/42', k('lnkd')], [')', k('dim')], ['; o clique no link o abre no navegador.', '']]);
    y++;
    seg(ix, y++, [['⚠ ', k('warn')], ['Esc de novo interrompe o turno do Diretor.', k('warn')]]);
  };
}
function drawColors(mono) {
  reset(); header('');
  sideRail();
  chatV(5, 135, { title: 'Chat · Orquestrador (claude-haiku-low@claude-code/empresa)', body: bodyColors(mono),
    hint: [['clique', 'key'], [' no link abre o navegador  ', 'hint'], ['enter', 'key'], [' envia  ', 'hint'], ['/', 'key'], [' comandos', 'hint']] });
  // A linha do Diretor e do modo, numa cor própria (info); em mono, esmaecida.
  recolor(7, 38, 131, mono ? 'dim' : 'info');
  footV([['enter', 'envia'], ['^P', 'paleta']]);
}

/* --- #570 parte 4: o diff das ferramentas de edição (ui.chat.diff: color, plain, off; com ui.chat.tools: expanded) --- */
// Escolha do dono de 2026-12-04: o diff vem no update (N423). A marca ±, o recuo e as cores são [proposta].
const DIFF_LINES = [
  ['@@ -10,4 +10,5 @@', 'acc'],
  ['   export function redirectOf(provider: Provider): string {', ''],
  ['-    return env.OAUTH_REDIRECT;', 'del'],
  ['+    if (provider === "github") return env.GITHUB_REDIRECT;', 'add'],
  ['+    return env.GOOGLE_REDIRECT;', 'add'],
  ['   }', ''],
];
function bodyDiff(mode) {
  return (ix, y, iw) => {
    seg(ix, y++, [['você', 'you'], [' · 09:45', 'dim']]);
    put(ix, y++, 'Separe o redirect do Google e do GitHub.', '');
    y++;
    seg(ix, y++, [['diretor', 'acc'], [' · 09:45', 'dim']]);
    y = liveRow(ix, y, iw, true, 'ok', 'Editou', 'packages/api/src/auth/redirect.ts', '', true);
    if (mode !== 'off') {
      seg(ix + 2, y++, [['± ', 'dim'], ['packages/api/src/auth/redirect.ts', 'dim']]);
      DIFF_LINES.forEach(([t, c]) => put(ix + 4, y++, t, mode === 'color' ? c : ''));
    } else put(ix + 4, y++, '→ packages/api/src/auth/redirect.ts', 'dim');
    y = liveRow(ix, y, iw, true, 'ok', 'Editou', 'packages/api/.env.example', '');
    if (mode !== 'off') {
      seg(ix + 2, y++, [['± ', 'dim'], ['packages/api/.env.example', 'dim']]);
      [['@@ -3,1 +3,2 @@', 'acc'], ['-OAUTH_REDIRECT=http://localhost:3000/cb', 'del'], ['+GOOGLE_REDIRECT=http://localhost:3000/auth/google', 'add'], ['+GITHUB_REDIRECT=http://localhost:3000/auth/github', 'add']]
        .forEach(([t, c]) => put(ix + 4, y++, t, mode === 'color' ? c : ''));
      put(ix + 4, y++, '… 37 linhas cortadas (events.tool_diff_max_lines)', 'dim');
    } else put(ix + 4, y++, '→ packages/api/.env.example', 'dim');
    y = liveRow(ix, y, iw, false, 'ok', 'Rodou', 'pnpm test auth', '12 ok · 4 s');
    y++;
    put(ix, y++, 'Pronto: o GitHub usa GITHUB_REDIRECT e o Google, GOOGLE_REDIRECT. Os 12 testes de auth passam.', '');
  };
}
function drawDiff(mode) {
  reset(); header('');
  sideRail();
  chatV(5, 135, { title: 'Chat · Orquestrador (claude-haiku-low@claude-code/empresa)', body: bodyDiff(mode),
    hint: [['↑↓', 'key'], [' escolhe a linha  ', 'hint'], ['enter', 'key'], [' expande ou recolhe  ', 'hint'], ['^T', 'key'], [' recolhe tudo  ', 'hint'], ['/', 'key'], [' comandos', 'hint']] });
  footV([['↑↓', 'linha'], ['enter', 'expande'], ['^T', 'recolhe tudo'], ['^P', 'paleta']]);
}

/* --- #570 parte 5: realce de sintaxe nos blocos de código e no diff (ui.chat.highlight: on, off) --- */
// Escolha do dono de 2026-12-04: as gramáticas Lezer, as mesmas do visualizador da web (N424). As cores por classe são [proposta].
function bodyRealce(on) {
  // Um trecho de código como segmentos: [texto, classe de sintaxe]; sem realce, tudo na cor base.
  const code = (parts, base) => parts.map(([t, c]) => [t, on && c !== '' ? c : base]);
  return (ix, y, iw) => {
    seg(ix, y++, [['você', 'you'], [' · 09:52', 'dim']]);
    put(ix, y++, 'Como ficou o redirect?', '');
    y++;
    seg(ix, y++, [['diretor', 'acc'], [' · 09:52', 'dim']]);
    y = liveRow(ix, y, iw, true, 'ok', 'Editou', 'packages/api/src/auth/redirect.ts', '', true);
    seg(ix + 2, y++, [['± ', 'dim'], ['packages/api/src/auth/redirect.ts', 'dim']]);
    put(ix + 4, y++, '@@ -10,3 +10,4 @@', 'acc');
    seg(ix + 4, y++, code([[' ', ''], ['  ', ''], ['export', 'acc'], [' ', ''], ['function', 'acc'], [' redirectOf(provider: ', ''], ['Provider', 'sys'], ['): ', ''], ['string', 'sys'], [' {', '']], 'dim'));
    seg(ix + 4, y++, code([['-', ''], ['    ', ''], ['return', 'acc'], [' env.', ''], ['OAUTH_REDIRECT', 'info'], [';', '']], 'del'));
    seg(ix + 4, y++, code([['+', ''], ['    ', ''], ['if', 'acc'], [' (provider === ', ''], ["'github'", 'ok'], [') ', ''], ['return', 'acc'], [' env.', ''], ['GITHUB_REDIRECT', 'info'], [';', '']], 'add'));
    seg(ix + 4, y++, code([['+', ''], ['    ', ''], ['return', 'acc'], [' env.', ''], ['GOOGLE_REDIRECT', 'info'], [';', '']], 'add'));
    y++;
    put(ix, y++, 'Assim fica o uso, com o tempo de espera em segundos:', '');
    seg(ix, y++, [['│ ', 'dim'], ['ts', 'dim']]);
    seg(ix, y++, [['│ ', 'dim'], ...code([['// o GitHub tem o próprio redirect', 'dim']], 'info')]);
    seg(ix, y++, [['│ ', 'dim'], ...code([['const', 'acc'], [' url = redirectOf(', ''], ["'github'", 'ok'], [');', '']], 'info')]);
    seg(ix, y++, [['│ ', 'dim'], ...code([['await', 'acc'], [' login(url, { timeout: ', ''], ['30', 'warn'], [', retry: ', ''], ['true', 'warn'], [' });', '']], 'info')]);
    y++;
    put(ix, y++, on ? 'Palavras-chave no destaque, textos em verde, números em amarelo, tipos em roxo, comentários esmaecidos.' : 'Com off, o código fica numa cor só (o bloco) ou na cor da linha (o diff).', 'dim');
  };
}
function drawRealce(on) {
  reset(); header('');
  sideRail();
  chatV(5, 135, { title: 'Chat · Orquestrador (claude-haiku-low@claude-code/empresa)', body: bodyRealce(on),
    hint: [['↑↓', 'key'], [' escolhe a linha  ', 'hint'], ['enter', 'key'], [' expande ou recolhe  ', 'hint'], ['/', 'key'], [' comandos', 'hint']] });
  footV([['↑↓', 'linha'], ['enter', 'expande'], ['^P', 'paleta']]);
}

/* --- V5 e V6: permissão com diff e três escolhas (3a), diff recolhível no chat (3b), unificado e lado a lado (3c) --- */
function permDiffCard(ix, iw, sbs) {
  const dw = Math.min(iw, sbs ? 130 : 100);
  const hh = sbs ? 7 : 9, dh = hh + 7, dTop = 36 - dh;
  box(ix, dTop, dw, dh, '', false);
  recolor(ix, dTop, dw, 'warn'); recolor(ix, dTop + dh - 1, dw, 'warn');
  for (let j = 0; j < dh; j++) { recolor(ix, dTop + j, 1, 'warn'); recolor(ix + dw - 1, dTop + j, 1, 'warn'); }
  put(ix + 2, dTop, ' ! Permissão pedida · escrita fora da worktree · D3 (2 de 2) ', 'warn');
  let y = dTop + 1;
  put(ix + 2, y++, pad('O Ator da D3 quer alterar .env.test, na raiz do projeto, fora da worktree.', dw - 4), 'bold');
  put(ix + 2, y++, pad('sandbox · escrita permitida só em .worktrees/peca-14-D3', dw - 4), 'dim');
  seg(ix + 2, y++, [['.env.test', 'acc'], ['  +2 −2', 'dim'], [sbs ? '    [ unificado ]  [● lado a lado]' : '    [● unificado]  [ lado a lado ]', 'dim'], ['   v alterna', 'key']]);
  if (sbs) {
    const cw = Math.floor((dw - 4 - 3) / 2), lx = ix + 2, rx = ix + 2 + cw + 3;
    put(lx, y, pad('antes', cw), 'dim'); put(rx, y++, pad('depois', cw), 'dim');
    [['GOOGLE_CLIENT_ID=', 'GOOGLE_CLIENT_ID=mock-id-de-teste'], ['OAUTH_REDIRECT=http://localhost:3000/cb', 'OAUTH_REDIRECT=http://localhost:3000/auth/google']].forEach(([a, b], i) => {
      put(lx, y, rpad(i + 1, 2) + ' ', 'dim'); put(lx + 3, y, pad(a, cw - 3), 'del');
      put(rx - 2, y, '│', 'b'); put(rx, y, rpad(i + 1, 2) + ' ', 'dim'); put(rx + 3, y++, pad(b, cw - 3), 'add');
    });
  } else {
    put(ix + 2, y++, '@@ -1,2 +1,2 @@', 'acc');
    [['-', 'GOOGLE_CLIENT_ID='], ['+', 'GOOGLE_CLIENT_ID=mock-id-de-teste'], ['-', 'OAUTH_REDIRECT=http://localhost:3000/cb'], ['+', 'OAUTH_REDIRECT=http://localhost:3000/auth/google']].forEach(([s, t]) => put(ix + 2, y++, pad(s + ' ' + t, dw - 4), s === '+' ? 'add' : 'del'));
  }
  y++;
  const X = seg(ix + 2, dTop + dh - 3, [['sessão do Ator pausada · prazo ', 'dim']]);
  bar(X, dTop + dh - 3, 8, 70, 'warn');
  seg(X + 9, dTop + dh - 3, [['04:12', 'warn'], [' · sem resposta: nega', 'dim']]);
  seg(ix + 2, dTop + dh - 2, [[' a ', 'key'], [' Aprovar uma vez  ', 'hint'], [' A ', 'key'], [' Aprovar nesta sessão  ', 'hint'], [' r ', 'key'], [' Negar', 'hint']]);
  return dTop;
}
function bodyPerm(sbs) {
  return (ix, y, iw) => {
    const dTop = permDiffCard(ix, iw, sbs);
    seg(ix, y++, [['diretor', 'acc'], [' · 09:42', 'dim']]);
    put(ix, y++, 'D1 pronta. D2 e D3 estão rodando em worktrees separadas.', '');
    y++;
    seg(ix, y++, [['ator D3', 'sys'], [' · 09:44', 'dim']]);
    const row = (open, t, sel) => {
      if (sel) fill(ix, y, 62, 'sel');
      seg(ix, y++, [[open ? '▾ ' : '▸ ', sel ? 'sel-acc' : 'acc'], [t[0] + ' ', sel ? 'sel' : 'dim'], [t[1], sel ? 'sel' : 'bold'], [' ' + t[2], sel ? 'sel-acc' : t[3] || 'dim']]);
    };
    row(false, ['Editou', 'src/auth/oauth.ts', '(+118 −0)', 'dim']);
    row(true, ['Editou', 'src/auth/session.ts', '(+5 −1)', 'dim'], true);
    [['@@ -10,3 +10,7 @@', 'acc'], ['-    const ttl = 3600;', 'del'], ['+    const ttl = config.sessionTtl ?? 3600;', 'add'], ['+    const s = new Session(user.id, ttl);', 'add'], ['+    s.state = state;', 'add'], ['+    return s;', 'add']].forEach(([t, k]) => put(ix + 4, y++, t, k));
    if (!sbs) { row(false, ['Rodou', 'pnpm test auth', '(11 ok, 1 falha)', 'err']); row(false, ['Editou', 'tests/oauth.spec.ts', '(+40 −0)', 'dim']); }
    if (dTop - y < 2) y = dTop - 1;
  };
}
function drawPerm(sbs) {
  reset(); header('│ ! 2 aguardando ');
  sideRail();
  chatV(5, 135, { title: 'Chat · Orquestrador (claude-haiku-low@claude-code/empresa)', body: bodyPerm(sbs), hint: [['enter', 'key'], [' expande ou recolhe a edição  ', 'hint'], ['a', 'key'], [' uma vez  ', 'hint'], ['A', 'key'], [' sessão  ', 'hint'], ['r', 'key'], [' nega  ', 'hint'], ['v', 'key'], [' diff', 'hint']] });
  footV([['a/A/r', 'responde'], ['v', 'diff'], ['enter', 'expande'], ['^P', 'paleta'], ['^O', 'fila de atenção']]);
}

/* --- V7: cotas por conta, previsão e a explicação da escolha (4a, 4b, 4c) --- */
function pctBar(x, y, w, used, k) { bar(x, y, w, 100 - used, k); }
function tabCotas(x, y, w) {
  y = sec(x, y, w, 'Cota por conta', true, 'agora 09:50 · ↻ há 20 s');
  seg(x, y++, [[pad('  Conta', 17), 'dim'], [pad('5h restante', 14), 'dim'], [pad('reinicia', 10), 'dim'], [pad('7d restante', 14), 'dim'], [pad('reinicia', 10), 'dim'], ['previsão', 'dim']]);
  const R = [
    ['●', 'cc/empresa', 62, 'em 1h40', 31, 'em 6d 23h', 'folga', 'ok'],
    [' ', 'cc/pessoal', 91, 'em 15m', 58, 'em 6d 4h', 'acaba 10:01 !', 'warn'],
    [' ', 'cx/conta-1', 34, 'em 2h20', 22, 'em 3d 11h', 'folga', 'ok'],
    [' ', 'cx/pessoal', 97, 'em 40m', 71, 'em 2d 9h', 'acaba 09:55 !!', 'err'],
  ];
  R.forEach(([a, n, u, r5, w7, r7, pv, k]) => {
    const k7 = w7 >= 95 ? 'err' : w7 >= 80 ? 'warn' : 'ok';
    seg(x, y, [[a + ' ', 'acc'], [pad(n, 15), ''], [' ', '']]);
    pctBar(x + 17, y, 8, u, k); put(x + 26, y, rpad(100 - u + '%', 4), k);
    put(x + 31, y, pad(r5, 10), 'dim');
    wbar(x + 41, y, 8, 100 - w7, k7); put(x + 50, y, rpad(100 - w7 + '%', 4), k7);
    put(x + 55, y, pad(r7, 10), 'dim');
    put(x + 65, y++, pad(pv, 15), k);
  });
  seg(x, y++, [['  oc/minimax-api', ''], ['  US$ 3,20 de 20 (16%)', 'acc'], ['   sem janela de 5h', 'dim']]);
  seg(x, y++, [['  oc/local', ''], ['        1/2 slots', 'acc'], ['   sem cota', 'dim']]);
  y++;
  seg(x + 2, y++, [['● em uso   faixa pelo usado:', 'dim'], ['  abaixo de 80% ', 'ok'], ['  80% a 95% ', 'warn'], ['  acima de 95%', 'err']]);
  y++;
  y = sec(x, y, w, 'Por que esta conta · D3, 09:42', true);
  [['codex-sol-high@codex/conta-1', 'pulada', 'sem vaga (2/2 slots em uso)', 'warn'], ['claude-sonnet-medium@claude-code/empresa', 'escolhida', 'folga na janela de 5h (62% usado), reinicia 11:30', 'ok'], ['claude-code/pessoal', 'não tentada', 'acaba às 10:01 pela taxa de consumo', 'dim']].forEach(([n, st, why, k]) => {
    put(x + 2, y++, pad(n, w - 2), '');
    seg(x + 4, y++, [[pad(st, 12), k], [pad(why, w - 18), 'dim']]);
  });
  y++;
  put(x + 2, y++, pad('Previsão = ritmo de consumo da janela, projetado até 100% [proposta]', w - 2), 'dim');
  put(x + 2, y++, pad('"acaba 10:01" antes do reinício (10:05) vira aviso na fila de atenção (^O).', w - 2), 'dim');
}
function drawCotas() {
  reset(); header('│ ! 2 aguardando '); sideRail();
  chatV(5, 50, { title: 'Chat · Orquestrador (claude-haiku-low@claude-code/empresa)', body: (ix, y, iw) => { bodyTres(ix, y, iw); } });
  panel(55, 85, ['geral', 'traj', 'consumo'], 'consumo', tabCotas, [['j/k', 'key'], [' conta  ', 'hint'], ['enter', 'key'], [' por que  ', 'hint'], ['r', 'key'], [' recarrega', 'hint']]);
  footV([['enter', 'envia'], ['^J', 'painel'], ['^P', 'paleta'], ['^O', 'fila de atenção']]);
}

/* ---------------- Sobre o OTheater (N404): a cortina de palco no overlay largo, no compacto e no splash ---------------- */
// Arte escolhida pelo dono em 2026-12-01 (opção D): cortina vermelha, letreiro OTHEATER com gradiente e o piso do palco.
// Desenho próprio, sem fonte do figlet. Meios-blocos (▀ ▄ █): cada célula junta dois "pixels" na vertical.
function halfBlocks(rows) {
  const out = [];
  for (let y = 0; y < rows.length; y += 2) {
    const a = rows[y], b = rows[y + 1] || '';
    let line = '';
    for (let x = 0; x < a.length; x++) { const t = a[x] === '#', u = b[x] === '#'; line += t && u ? '█' : t ? '▀' : u ? '▄' : ' '; }
    out.push(line);
  }
  return out;
}
// letreiro grosso (8 pixels de altura, 4 linhas) e fino (6 pixels, 3 linhas)
const FONT_GROSSA = {
  O: ['.####.', '##..##', '##..##', '##..##', '##..##', '##..##', '##..##', '.####.'],
  T: ['######', '######', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..'],
  H: ['##..##', '##..##', '##..##', '######', '######', '##..##', '##..##', '##..##'],
  E: ['######', '##....', '##....', '#####.', '##....', '##....', '##....', '######'],
  A: ['.####.', '##..##', '##..##', '######', '##..##', '##..##', '##..##', '##..##'],
  R: ['#####.', '##..##', '##..##', '#####.', '####..', '##.##.', '##..##', '##..##'],
};
const FONT_FINA = {
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '.###.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..'],
  H: ['#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  E: ['#####', '#....', '####.', '#....', '#....', '#####'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#'],
  R: ['####.', '#...#', '####.', '#.#..', '#..#.', '#...#'],
};
function letreiroDe(font, gap) {
  const rows = [];
  for (let y = 0; y < font.O.length; y++) rows.push('OTHEATER'.split('').map((c) => font[c][y]).join('.'.repeat(gap)));
  return halfBlocks(rows);
}
const LET_GROSSO = letreiroDe(FONT_GROSSA, 2); // 62 colunas por 4 linhas
const LET_FINO = letreiroDe(FONT_FINA, 1); // 47 colunas por 3 linhas
// gradiente do dourado (comédia) ao lilás (tragédia), em 8 classes pela coluna; em 16 cores vira uma cor só (tui.about.color)
function gradiente(x, y, linha) {
  for (let i = 0; i < linha.length; i++) if (linha[i] !== ' ') put(x + i, y, linha[i], 'g' + Math.min(7, Math.floor((i / linha.length) * 8)));
}
function centro(x, w, y, t, k) { put(x + Math.floor((w - t.length) / 2), y, t, k); }
const espelho = (t) => t.split('').reverse().map((c) => (c === '▌' ? '▐' : c)).join('');
// a cortina: bambinela em cima, panos presos dos lados, letreiro no meio e o piso do palco embaixo
function cortina(x, y, w, panos, letreiro, linhas) {
  put(x, y, '█'.repeat(w), 'cortina');
  put(x, y + 1, '▀█▀▀▀'.repeat(Math.ceil(w / 5)).slice(0, w), 'cortina');
  panos.forEach((p, j) => { put(x, y + 2 + j, p, 'cortina'); put(x + w - p.length, y + 2 + j, espelho(p), 'cortina'); });
  letreiro.forEach((l, j) => gradiente(x + Math.floor((w - l.length) / 2), y + 3 + j, l));
  let ly = y + 3 + letreiro.length + 1;
  for (const [t, k] of linhas) centro(x, w, ly++, t, k);
  put(x, y + 2 + panos.length, '▀'.repeat(w), 'piso');
}
// arte larga: 80 colunas por 12 linhas (com 80 colunas ou mais)
const PANOS_LARGOS = ['██▓█▓██', '██▓█▓█▌', '█▓█▓██ ', '██▓█▌  ', '█▓█▌   ', '▓█▌    ', '█▓▌    ', '██▓▌   ', '███▓▌  '];
function arteLarga(x, y) {
  cortina(x, y, 80, PANOS_LARGOS, LET_GROSSO, [['Orchestration Theater', 'bold'], ['orquestração multi-agente e multi-conta', 'dim']]);
}
// arte compacta: 56 colunas por 8 linhas (abaixo de 80 colunas), com o letreiro fino
const PANOS_COMPACTOS = ['█▓█▌', '█▓▌ ', '▓▌  ', '█▌  ', '█▓▌ '];
function arteCompacta(x, y) { cortina(x, y, 56, PANOS_COMPACTOS, LET_FINO, [['Orchestration Theater', 'bold']]); }


const URL_REPO = 'https://github.com/asantos43/orchestration-theater';
const URL_DOCS = URL_REPO + '/tree/main/docs';
const SOBRE_FOOT = [['esc', 'key'], [' fecha  ', 'hint'], ['r', 'key'], [' repositório  ', 'hint'], ['d', 'key'], [' documentação  ', 'hint'], ['c', 'key'], [' créditos completos', 'hint']];

// o corpo do Sobre, igual nas duas larguras; `w` é a largura útil e `lab` a coluna dos rótulos
function sobreCorpo(x, y, w, lab) {
  const kv = (k, v, kk) => { put(x, y, pad(k, lab), 'dim'); put(x + lab, y++, pad(v, w - lab), kk || ''); };
  put(x, y++, 'Versão e build', 'acc');
  kv('OTheater', '0.0.0');
  kv('Commit', 'e518f9a0 (main)');
  kv('Build', '2026-12-01 14:20 (UTC-3)');
  seg(x, y, [[pad('Daemon', lab), 'dim'], ['0.0.0 · 127.0.0.1:7420 ', ''], ['● conectado', 'ok']]); y++;
  y++;
  put(x, y++, 'Licença', 'acc');
  kv('Projeto', 'MPL-2.0 · arquivo LICENSE');
  y++;
  put(x, y++, 'Créditos', 'acc');
  if (w >= 70) { put(x, y++, pad('Ink 8.0.0 · React 19.3.1 · Hono 4.13.16 · ws 8.23.0 · Zod 4.6.7', w), ''); }
  else { put(x, y++, pad('Ink · React · Hono · ws · Zod', w), ''); }
  put(x, y++, pad('c mostra todas as dependências com as licenças', w), 'dim');
  y++;
  put(x, y++, 'Links (abrem com xdg-open)', 'acc');
  if (w >= 70) { kv('Repositório', URL_REPO, 'sys'); kv('Documentação', URL_DOCS, 'sys'); }
  else {
    put(x, y++, 'Repositório', 'dim'); put(x, y++, pad(URL_REPO.replace('https://', ''), w), 'sys');
    put(x, y++, 'Documentação', 'dim'); put(x, y++, pad(URL_REPO.replace('https://', ''), w), 'sys'); put(x, y++, pad('/tree/main/docs', w), 'sys');
  }
  return y;
}

function drawSobreLargo() {
  reset(); header(); sideExpanded(); chat(30, 56);
  panel(86, 54, ['geral', 'traj', 'consumo'], 'geral', tabGeral, geralFoot());
  hints(BASE_HINTS);
  const ox = 24, oy = 3, ow = 92, oh = 37;
  for (let j = 0; j < oh; j++) fill(ox, oy + j, ow, '');
  box(ox, oy, ow, oh, '', true);
  put(ox + 2, oy + 1, 'Sobre o OTheater', 'acc');
  put(ox + ow - 42, oy + 1, 'tui.about.art: auto (80 colunas ou mais)', 'dim');
  arteLarga(ox + 6, oy + 3);
  const y = sobreCorpo(ox + 4, oy + 16, ow - 8, 14);
  put(ox + 4, y + 1, pad('Abre por: ^P › "Sobre o OTheater" · a na Ajuda (?) · splash na partida', ow - 8), 'dim');
  seg(ox + 2, oy + oh - 2, SOBRE_FOOT);
}

function drawSobreCompacto() {
  reset();
  // um terminal de 64 colunas, desenhado no meio da grade de 140
  const fx = 2, fw = 64;
  box(fx, 1, fw, 40, ' terminal estreito · ' + fw + ' colunas ', false);
  put(fx + 2, 2, pad('◆ ot │ loja-api › Peça #14', fw - 4), 'dim');
  const ox = fx + 2, oy = 4, ow = fw - 4, oh = 35;
  box(ox, oy, ow, oh, '', true);
  put(ox + 2, oy + 1, 'Sobre o OTheater', 'acc');
  put(ox + ow - 22, oy + 1, 'tui.about.art: auto', 'dim');
  // arte compacta (< 80 colunas): a mesma cortina, mais estreita, com o letreiro fino
  arteCompacta(ox + 2, oy + 3);
  const y = sobreCorpo(ox + 3, oy + 12, ow - 6, 11);
  put(ox + 3, y + 1, pad('^P › "Sobre o OTheater" · a na Ajuda', ow - 6), 'dim');
  seg(ox + 2, oy + oh - 2, [['esc', 'key'], [' fecha ', 'hint'], ['r', 'key'], [' repo ', 'hint'], ['d', 'key'], [' docs ', 'hint'], ['c', 'key'], [' créditos', 'hint']]);
  // à direita: as chaves [proposta] e as aberturas
  const rx = 70, rw = 70;
  box(rx, 1, rw, 40, 'Variante [proposta] · como a arte e o splash se escolhem', false);
  let ry = 3;
  const line = (t, k) => { put(rx + 2, ry++, pad(t, rw - 4), k || ''); };
  line('tui.about.art', 'acc'); line('  auto      (padrão) cortina larga com 80+ colunas, senão a compacta', ''); line('  full      sempre a cortina larga (80 colunas)', ''); line('  compact   sempre a cortina compacta (56 colunas)', ''); ry++;
  line('tui.about.color', 'acc'); line('  auto      (padrão) gradiente em truecolor; senão 16 cores; NO_COLOR, sem', ''); line('  truecolor · ansi16 (cores do tema, sem gradiente) · mono', ''); ry++;
  line('tui.about.splash', 'acc'); line('  first_run (padrão) só na primeira partida do perfil', ''); line('  always    a cada partida da TUI', ''); line('  off       nunca', ''); ry++;
  line('tui.about.splash_seconds', 'acc'); line('  3 (padrão) · o splash some sozinho ou com qualquer tecla', ''); ry++;
  line('Três aberturas', 'acc'); line('  1  item "Sobre o OTheater" na paleta (^P)', ''); line('  2  link "Sobre" (tecla a) no rodapé da Ajuda (?)', ''); line('  3  splash na partida, conforme tui.about.splash', ''); ry++;
  line('Notas', 'acc');
  line('  Cortina escolhida pelo dono (opção D, 2026-12-01); desenho próprio.', 'dim');
  line('  Meios-blocos ▀ ▄ █ e sombras ▓ ▌ ▐: Unicode básico, sem Nerd Font.', 'dim');
  line('  Versão 0.0.0 e licença MPL-2.0: package.json e LICENSE [V];', 'dim');
  line('  commit, build e daemon: valores ilustrativos [N].', 'dim');
  line('  Licença de cada dependência: lida do pacote no build [proposta].', 'dim');
  line('  O "já visto" do first_run é estado da TUI, não configuração [N].', 'dim');
}

function drawSplash() {
  reset();
  arteLarga(Math.floor((W - 80) / 2), 8);
  const lin = [['OTheater 0.0.0', ''], [' · daemon 0.0.0 ', 'dim'], ['● conectado', 'ok']];
  const len = lin.reduce((a, [s]) => a + s.length, 0);
  seg(Math.floor((W - len) / 2), 22, lin);
  const bw = 30, bx = Math.floor((W - bw) / 2);
  bar(bx, 25, bw, 66, 'acc');
  centro(0, W, 26, 'some em 1 s · qualquer tecla continua', 'dim');
  put(2, H - 2, 'splash da primeira partida · tui.about.splash: first_run · tui.about.splash_seconds: 3', 'dim');
  put(2, H - 1, 'o splash cobre a tela inteira enquanto o daemon conecta; não é um overlay', 'dim');
}

/* ---------------- telas ---------------- */
const BASE_HINTS = [['^B', 'Lateral'], ['^J', 'Painel'], ['^←/^→', 'Largura do chat'], ['^T', 'Abrir aba'], ['^W', 'Fechar aba'], ['Tab', 'Foco'], ['F5', 'Config'], ['^K', 'Comandos'], ['^Q', 'Sair']];
const SCREENS = {
  main: { label: 'Principal', desc: 'Lateral aberta · chat 56 col · aba Visão geral com seções recolhidas', draw() {
    reset(); header(); sideExpanded(); chat(30, 56);
    panel(86, 54, ['geral', 'traj', 'consumo'], 'geral', tabGeral, geralFoot());
    hints(BASE_HINTS);
  } },
  traj: { label: 'Trajetórias', desc: 'Lateral recolhida (^B) · chat estreitado para 50 col · aba Trajetórias', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'consumo'], 'traj', tabTraj, [['enter', 'key'], [' expandir passo  ', 'hint'], ['f', 'key'], [' filtrar  ', 'hint'], ['d', 'key'], [' diff  ', 'hint'], ['F', 'key'], [' seguir ao vivo', 'hint']]);
    hints(BASE_HINTS);
  } },
  config: { label: 'Configurações', desc: 'Configurações aberta como aba (F5) · sub-aba Papéis · Consumo fechada', draw() {
    reset(); header(); sideExpanded(); chat(30, 46);
    panel(76, 64, ['geral', 'traj', 'config'], 'config', tabConfig, rolesFoot());
    hints(BASE_HINTS);
  } },
  focus: { label: 'Só o chat', desc: 'Painel fechado (^J) e lateral recolhida (^B): o chat ocupa a tela toda', draw() {
    reset(); header(); sideRail(); chat(5, 135);
    hints([['^J', 'Reabrir painel'], ['^B', 'Lateral'], ['^T', 'Abrir aba'], ['F5', 'Config'], ['^K', 'Comandos'], ['^Q', 'Sair']]);
  } },
  // Fase 12 (P22b): as telas abaixo são novas; as quatro de cima ficam como estavam (N402). `src` é a fonte de cada tela.
  terminal: { label: 'Terminal', desc: 'Aba Terminal: shell com PTY sob a sandbox, sessões, modo sandbox/host e a linha de estado; ^] solta o foco', src: 'P13 e §5.13 do docs/32 (o shell ! com PTY, N187; app.terminal: sandbox | host | off) e o Terminal do mockup do app (app.html, MOCK.terminal). As teclas da aba (^], x, n, m, [ ]) são [proposta].', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'terminal'], 'terminal', tabTerminal, TERM_FOOT);
    hints(BASE_HINTS);
  } },
  bang: { label: 'Terminal (!)', desc: 'O "!" do chat: o Ink se suspende e o terminal inteiro vai ao shell sob a sandbox; exit ou ^D volta à TUI', src: 'Arquitetura (N187): o shell ! é a TUI interativa com PTY, e a do daemon só roda sob app.terminal. Desenho [proposta]; emular o terminal dentro do Ink, se o dono preferir a aba, é [N] (precisa de um emulador de VT).', draw: drawBang },
  mudancas: { label: 'Mudanças', desc: 'Aba Mudanças: o diff da demanda D2 com o cursor numa linha e o comentário que vira code_snippet no chat', src: 'P11 e §5.13 do docs/32 (a rota do diff da demanda já existe) e as Mudanças do mockup do app (MOCK.mudancas). A indicação code_snippet é a I1 do docs/32. O formato do chip e as teclas j/k, n/p, [ ], c são [proposta].', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    chip(7, 46, 'code_snippet', 'session.ts:12 · guardar o state só depois…');
    panel(55, 85, ['geral', 'traj', 'mudancas'], 'mudancas', tabMudancas, MUD_FOOT);
    hints(BASE_HINTS);
  } },
  arquivos: { label: 'Arquivos', desc: 'Aba Arquivos: árvore da worktree e o visualizador; edição recusada com o Ator ativo; aviso do show_file', src: 'P12b e P12c do docs/32 (app.files.edit: idle_only, files.edit_refused com actor_active, actors.show_file; na TUI, show_file mostra um aviso e abre com xdg-open) e os Arquivos do mockup do app. Teclas e o aviso no pé do painel: [proposta]. Imagem e PDF abrem fora da TUI.', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'arquivos'], 'arquivos', tabArquivos, ARQ_FOOT);
    hints(BASE_HINTS);
  } },
  permissao: { label: 'Permissão', desc: 'Cartão de permissão assíncrona no chat: a sessão do Ator pausa até o Produtor aprovar ou recusar, com prazo', src: 'D6 e N390 (a porta assíncrona de permissão do P15; eventos permission.requested, granted, denied e expired) e as permissões do mockup do app (pm1, pm2). O prazo, o texto "sem resposta: recusa" e as teclas 1/2/3 são [proposta].', draw() {
    reset(); header('│ ! 2 permissões '); sideRail(); chat(5, 135, true);
    hints([['1/2/3', 'Responder'], ['^J', 'Painel'], ['^T', 'Abrir aba'], ['F5', 'Config'], ['^K', 'Comandos'], ['^Q', 'Sair']]);
  } },
  agenda: { label: 'Agenda', desc: 'Aba Agenda (F9, já existe na TUI): tarefas agendadas, detalhes e histórico; confirmação de pausa', src: 'packages/tui/src/agenda/agenda-tab.tsx, packages/client/src/models/agenda e locales/pt-BR/tui.json (agenda.*) [V]; a Agenda é uma aba da Fase 12 do docs/32 (§5.13) e já está na TUI. Datas e tarefas ilustrativas (MOCK.agenda do mockup do app).', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'agenda'], 'agenda', tabAgenda, AGE_FOOT);
    hints(BASE_HINTS);
  } },
  ordens: { label: 'Ordens', desc: 'Aba Ordens (na TUI, "Diretrizes"): vigentes, agendadas e encerradas por escopo, com a linha do tempo', src: 'packages/tui/src/tabs/directives/directives-tab.tsx e locales/pt-BR/tui.json (directives.*) [V]; as Ordens do mockup do app (MOCK.ordens). O rótulo "Diretrizes" da TUI diverge de "Ordens" da web: [proposta] unificar.', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'ordens'], 'ordens', tabOrdens, ORD_FOOT);
    hints(BASE_HINTS);
  } },
  workflows: { label: 'Workflows', desc: 'Aba Workflows (F7): biblioteca, versão selecionada e confirmação de desativar; o grafo de nós não existe aqui', src: 'packages/tui/src/tabs/workflows e locales/pt-BR/tui.json (workflows.*) [V]; o editor em grafo é só da web (N393). A Biblioteca ilustrativa vem do mockup do app.', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'workflows'], 'workflows', tabWorkflows, WF_FOOT);
    hints(BASE_HINTS);
  } },
  wfedit: { label: 'Workflows (editor)', desc: 'O editor de texto do workflow (e na biblioteca): problemas do validador, posição e saída com alteração pendente', src: 'locales/pt-BR/tui.json (workflows.edit.*) e packages/tui/src/tabs/workflows [V]; teclas ^S, ^G, ^N e Esc conforme o código. O grafo de nós (N393) é só da web.', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'workflows'], 'workflows', tabWorkflowsEditor, WFE_FOOT);
    hints(BASE_HINTS);
  } },
  bundles: { label: 'Bundles', desc: 'Aba Bundles (F8): instalados com assinatura e estado por projeto, detalhes e confirmação de desligar', src: 'packages/tui/src/tabs/bundles e locales/pt-BR/tui.json (bundles.*) [V]; os Bundles do mockup do app (MOCK.bundles).', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'bundles'], 'bundles', tabBundles, BUN_FOOT);
    hints(BASE_HINTS);
  } },
  direta: { label: 'Sessão direta', desc: 'Aba Sessão direta: conversa com um Ator fora do roteiro; em somente leitura, a escrita é barrada pela sandbox', src: 'packages/tui/src/tabs/direct/direct-tab.tsx [V]; D6 e N390 (sandbox em readonly) e as Sessões diretas do mockup do app (MOCK.direta). O texto da conversa é ilustrativo.', draw() {
    reset(); header(); sideRail(); chat(5, 50);
    panel(55, 85, ['geral', 'traj', 'direta'], 'direta', tabDireta, DIR_FOOT);
    hints(BASE_HINTS);
  } },
  atalhos: { label: 'Atalhos', desc: 'A ajuda (Atalhos) sobre a tela principal: grupos e ações do tui.json, e as abas novas "só pela paleta"', src: 'locales/pt-BR/tui.json (grupos e ações) e packages/tui/src/layout/overlays.tsx [V]; §5.13 e N398 do docs/32 (app.keymap.preset: claude | agents | classic). O preset mostrado (classic) é o das telas acima; o padrão real da TUI e as teclas das abas novas são [N].', draw() { drawHelp(false); } },
  // Variantes [proposta] (N403): padrões de TUIs de agentes, para o dono revisar. Não mudam as telas acima.
  tres: { label: 'Três colunas', desc: 'Variante [proposta]: cenários e demandas à esquerda, conversa com abas Terminal, Mudanças e Arquivos no centro, arquivos alterados à direita; borda grossa no painel em foco; estados, contador no rodapé e linha do compositor', src: 'Ideias da seção "AI Agents" do awesome-tuis, só o padrão de interface, sem copiar código, textos nem imagens; qual projeto inspirou cada padrão é [N] (sem acesso à rede para conferir). Padrões 1a, 1c, 2a e 4a da N403. Teclas 1 a 3 e ^N/^P entre as abas, a borda grossa e a linha do compositor (Diretor, esforço, % de contexto, cota): [proposta].', draw: drawTres },
  paleta: { label: 'Paleta ^P', desc: 'Variante [proposta]: paleta Ctrl+P com seções (telas, comandos, cenários, agentes) e rodapé de teclas que muda com o contexto, com ? para o resto', src: 'Ideias da seção "AI Agents" do awesome-tuis, só o padrão de interface, sem copiar código, textos nem imagens; qual projeto inspirou cada padrão é [N] (sem acesso à rede para conferir). Padrão 1b da N403. Hoje a paleta da TUI é a ^K (comandos); trocar para ^P e as seções são [proposta]. Inclui o item "Sobre o OTheater" (N404).', draw: drawPaleta },
  tema: { label: 'Tema', desc: 'Variante [proposta]: escolha de tema com troca ao vivo e o modo automático (claro ou escuro do terminal); os dois quadros mostram a troca', src: 'Ideias da seção "AI Agents" do awesome-tuis, só o padrão de interface, sem copiar código, textos nem imagens; qual projeto inspirou cada padrão é [N] (sem acesso à rede para conferir). Padrão 1c da N403. A chave ui.theme e os modos escuro, claro e auto são [proposta]; o modo auto depende de o terminal informar o claro/escuro [N].', draw: drawTema },
  fila: { label: 'Fila de atenção', desc: 'Variante [proposta]: ^O pula para o próximo item que precisa do Produtor, com selo BLOQUEADO ou AVISO; Atores do turno com tempo e ferramentas; mensagem ao Diretor durante o turno', src: 'Ideias da seção "AI Agents" do awesome-tuis, só o padrão de interface, sem copiar código, textos nem imagens; qual projeto inspirou cada padrão é [N] (sem acesso à rede para conferir). Padrões 2a, 2b e 2c da N403. A tecla ^O, os selos e a separação bloqueado/aviso são [proposta]. Os eventos que alimentam a fila já existem (permission.requested, daemon.notice).', draw: drawFila },
  permdiff: { label: 'Permissão + diff', desc: 'Variante [proposta]: cartão de permissão com o diff do arquivo e três escolhas (uma vez, nesta sessão, negar); no chat, a edição recolhida "Editou arquivo (+5 −1)" que expande; diff unificado', src: 'Ideias da seção "AI Agents" do awesome-tuis, só o padrão de interface, sem copiar código, textos nem imagens; qual projeto inspirou cada padrão é [N] (sem acesso à rede para conferir). Padrões 3a, 3b e 3c da N403. As teclas a, A, r e v e a escolha "nesta sessão" são [proposta]; permission.requested e o prazo já existem (D6, N390).', draw() { drawPerm(false); } },
  permsbs: { label: 'Permissão (lado a lado)', desc: 'Variante [proposta]: o mesmo cartão com o diff lado a lado (tecla v), só quando a largura permite', src: 'Ideias da seção "AI Agents" do awesome-tuis, só o padrão de interface, sem copiar código, textos nem imagens; qual projeto inspirou cada padrão é [N] (sem acesso à rede para conferir). Padrão 3c da N403. Com menos de 120 colunas a tecla v não troca e fica o unificado [proposta].', draw() { drawPerm(true); } },
  cotas: { label: 'Cotas por conta', desc: 'Variante [proposta]: tabela de contas com % restante e reinício por janela (5h e 7d), cor por faixa, conta em uso, previsão "acaba às" e o porquê da escolha ou do pulo', src: 'Ideias da seção "AI Agents" do awesome-tuis, só o padrão de interface, sem copiar código, textos nem imagens; qual projeto inspirou cada padrão é [N] (sem acesso à rede para conferir). Padrões 4a, 4b e 4c da N403. As faixas (abaixo de 80%, 80% a 95%, acima de 95%) e a previsão pelo ritmo de consumo são [proposta]; a linha do compositor está no pé do chat.', draw: drawCotas },
  // Sobre o OTheater (N404)
  sobre: { label: 'Sobre (largo)', desc: 'Overlay "Sobre o OTheater" no padrão da Ajuda, com a cortina de palco e o letreiro em gradiente; versão, commit, build, daemon, licença, créditos e links', src: 'N404 e packages/tui/src/layout/overlays.tsx (HelpOverlay) [V]. Versão 0.0.0 e licença MPL-2.0 do package.json e do LICENSE [V]; commit, build e daemon ilustrativos. A arte (cortina, opção D) e o padrão auto de tui.about.color foram escolhidos pelo dono em 2026-12-01 [V]. As chaves tui.about.art, tui.about.color, tui.about.splash e tui.about.splash_seconds e as teclas r, d, c são [proposta].', draw: drawSobreLargo },
  sobrec: { label: 'Sobre (compacto)', desc: 'O mesmo overlay num terminal de 64 colunas (menos de 80): a cortina compacta, com o letreiro fino; as chaves e as três aberturas ao lado', src: 'N404. A cortina compacta (56 colunas) aparece abaixo de 80 colunas com tui.about.art: auto [proposta].', draw: drawSobreCompacto },
  splash: { label: 'Splash', desc: 'Splash na partida: a mesma cortina do Sobre (escolha do dono), por alguns segundos; some sozinho ou com qualquer tecla', src: 'N404. tui.about.splash (off, first_run, always; padrão first_run) e tui.about.splash_seconds (3) são [proposta].', draw: drawSplash },
  atalhos2: { label: 'Atalhos + Sobre', desc: 'A Ajuda com o link "Sobre" (tecla a) no rodapé, que abre o overlay', src: 'N404 e locales/pt-BR/tui.json [V]. O link e a tecla a são [proposta].', draw() { drawHelp(true); } },
  vivo: { label: 'Turno ao vivo', desc: 'O turno do Diretor em curso: o texto chega aos poucos, o pensamento e as ferramentas ficam recolhidos com o marcador de estado (✓ ⠹ ✗), a consulta ao Consultor é uma linha e o plano mostra o passo atual', src: '#570 (parte 1) e as escolhas do dono de 2026-12-03 (ferramentas recolhidas, mockup por parte). Hoje o chat só mostra a resposta final [V] (director.ts junta os agent_message_chunk); desde o #568 os mesmos updates vão para a trajetória do chat [V]. A chave ui.chat.tools (collapsed, expanded, hidden), a tecla ^T, os ícones e o rodapé com tokens e custo são [proposta]; o custo só aparece quando o executor informa o uso [N].', draw() { drawLive(false); } },
  vivoab: { label: 'Turno ao vivo (aberto)', desc: 'O mesmo turno encerrado, com as linhas abertas (ui.chat.tools: expanded ou enter na linha): o que o Consultor fez, a falha do teste e o rodapé do turno com duração, hora, tokens e custo', src: '#570 (parte 1) e as escolhas do dono de 2026-12-03 (ferramentas recolhidas, mockup por parte). Hoje o chat só mostra a resposta final [V] (director.ts junta os agent_message_chunk); desde o #568 os mesmos updates vão para a trajetória do chat [V]. A chave ui.chat.tools (collapsed, expanded, hidden), a tecla ^T, os ícones e o rodapé com tokens e custo são [proposta]; o custo só aparece quando o executor informa o uso [N].', draw() { drawLive(true); } },
  opcoes: { label: 'Opções da resposta', desc: 'A última resposta do Diretor termina numa lista numerada: o chat a mostra como opções no estilo do card de decisão; um dígito ou enter envia "N. rótulo" como mensagem', src: '#570 (parte 2) e as escolhas do dono de 2026-12-03: o prompt pede o ask_producer e, quando a resposta traz escolhas no texto, uma lista numerada no fim; o cliente a torna selecionável; a escolha envia "N. rótulo"; só a última resposta, até o Produtor mandar outra mensagem [V]. A chave ui.chat.options (list, text), o foco igual ao do card de decisão, a Outra aberta por uma letra, e de 2 a 9 itens são [proposta]; o ^O é a tecla que já abre o card (decision.open) [V].', draw() { drawOptions('list'); } },
  opcoesout: { label: 'Opções (Outra)', desc: 'Uma letra na lista abre a Outra com o texto já começado; enter envia a resposta livre e esc volta à lista', src: '#570 (parte 2) e as escolhas do dono de 2026-12-03: o prompt pede o ask_producer e, quando a resposta traz escolhas no texto, uma lista numerada no fim; o cliente a torna selecionável; a escolha envia "N. rótulo"; só a última resposta, até o Produtor mandar outra mensagem [V]. A chave ui.chat.options (list, text), o foco igual ao do card de decisão, a Outra aberta por uma letra, e de 2 a 9 itens são [proposta]; o ^O é a tecla que já abre o card (decision.open) [V].', draw() { drawOptions('other'); } },
  opcoesdica: { label: 'Opções (fechadas)', desc: 'Com esc a lista fecha e a caixa volta; uma linha avisa que há opções e ^O as reabre. Qualquer mensagem do Produtor faz a lista sumir', src: '#570 (parte 2) e as escolhas do dono de 2026-12-03: o prompt pede o ask_producer e, quando a resposta traz escolhas no texto, uma lista numerada no fim; o cliente a torna selecionável; a escolha envia "N. rótulo"; só a última resposta, até o Produtor mandar outra mensagem [V]. A chave ui.chat.options (list, text), o foco igual ao do card de decisão, a Outra aberta por uma letra, e de 2 a 9 itens são [proposta]; o ^O é a tecla que já abre o card (decision.open) [V].', draw() { drawOptions('hint'); } },
  cores: { label: 'Cores do chat', desc: 'ui.chat.colors: auto. A mensagem do Produtor numa faixa de fundo, a saída do ! num bloco de fundo, os marcadores em verde, amarelo e vermelho, o link sublinhado com o endereço ao lado, o aviso em amarelo e a linha do Diretor em azul', src: '#570 (parte 3) e as escolhas do dono de 2026-12-03 (todos os itens, a chave ui.chat.colors, o clique com xdg-open). A web já tinha o fundo da mensagem, o código e os links [V]. As chaves ui.chat.colors (auto, mono, high-contrast) e ui.chat.links (click, osc8, off), os tons dos fundos (youBackground, codeBackground) e o amarelo do em curso são [proposta].', draw() { drawColors(false); } },
  coresmono: { label: 'Cores do chat (mono)', desc: 'ui.chat.colors: mono. Sem cor nem fundo: o que separa as partes é o negrito e o sublinhado; a linha do Diretor fica esmaecida', src: '#570 (parte 3) e as escolhas do dono de 2026-12-03 (todos os itens, a chave ui.chat.colors, o clique com xdg-open). As chaves ui.chat.colors (auto, mono, high-contrast) e ui.chat.links (click, osc8, off) são [proposta]; o high-contrast troca o texto esmaecido pelo forte e os fundos pelos mais fortes do tema.', draw() { drawColors(true); } },
  diff: { label: 'Diff das edições', desc: 'ui.chat.diff: color. Com as ferramentas abertas, a edição mostra o diff do arquivo: linhas acrescentadas em verde, removidas em vermelho, cabeças @@ na cor de destaque; o corte diz quantas linhas faltam', src: '#570 (parte 4) e a escolha do dono de 2026-12-04 (o diff vem no update, N423). O adaptador calcula o diff unificado do conteúdo ACP diff; o daemon o mascara e o corta (events.tool_diff, events.tool_diff_max_lines, padrão 200) [V: testes]. A chave ui.chat.diff (color, plain, off), a marca ±, o recuo e o diff só com ui.chat.tools: expanded são [proposta].', draw() { drawDiff('color'); } },
  diffplain: { label: 'Diff das edições (plain)', desc: 'ui.chat.diff: plain. As mesmas linhas, sem cor; os sinais + e - seguem legíveis. Com off, o diff some e fica só o arquivo (→)', src: '#570 (parte 4) e a escolha do dono de 2026-12-04 (o diff vem no update, N423). O adaptador calcula o diff unificado do conteúdo ACP diff; o daemon o mascara e o corta (events.tool_diff, events.tool_diff_max_lines, padrão 200) [V: testes]. A chave ui.chat.diff (color, plain, off), a marca ±, o recuo e o diff só com ui.chat.tools: expanded são [proposta].', draw() { drawDiff('plain'); } },
  realce: { label: 'Realce de sintaxe', desc: 'ui.chat.highlight: on. O bloco de código da resposta e as linhas do diff ganham as cores da linguagem: palavras-chave, textos, números, tipos, comentários; a marca + e - e o resto ficam na cor da linha', src: '#570 (parte 5) e a escolha do dono de 2026-12-04 (as gramáticas Lezer da web, N424). O cliente colore o código com os parsers Lezer, sem o CodeMirror, para a TUI e a web [V: testes]. A chave ui.chat.highlight (on, off), as cores por classe e o realce do diff por trecho são [proposta].', draw() { drawRealce(true); } },
  realceoff: { label: 'Realce de sintaxe (off)', desc: 'ui.chat.highlight: off. O bloco de código numa cor só e o diff na cor de cada linha, como antes', src: '#570 (parte 5) e a escolha do dono de 2026-12-04 (as gramáticas Lezer da web, N424). O cliente colore o código com os parsers Lezer, sem o CodeMirror, para a TUI e a web [V: testes]. A chave ui.chat.highlight (on, off), as cores por classe e o realce do diff por trecho são [proposta].', draw() { drawRealce(false); } },
};

/* ---------------- render ---------------- */
function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function render() {
  return G.map(row => {
    let line = '', cur = null, buf = '';
    const flush = () => { if (buf) line += cur ? '<span class="' + cur + '">' + esc(buf) + '</span>' : esc(buf); buf = ''; };
    for (const c of row) { if (c.k !== cur) { flush(); cur = c.k; } buf += c.c; }
    flush(); return line;
  }).join('\n');
}

const keys = Object.keys(SCREENS);
// as quatro primeiras telas usam F2 a F5; as novas usam 1 a 9, 0, - e = (F6 em diante pertencem ao navegador)
const NEWKEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', 'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'z', 'x', 'c'];
const keyOf = i => i < 4 ? 'F' + (i + 2) : NEWKEYS[i - 4];
const sections = keys.map((id, i) => {
  SCREENS[id].draw();
  const s = SCREENS[id];
  const src = s.src ? `<p class="src">Fonte: ${s.src}</p>` : '';
  return `<section class="screen${i === 0 ? ' on' : ''}" data-s="${id}"><h2>${keyOf(i)} · ${s.label} <span>${s.desc}</span></h2><p class="desc">${s.desc}</p>${src}<div class="wrap">
  <div class="chrome"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><span>ot — loja-api — 140×42</span></div>
  <pre class="term" aria-label="Tela ${s.label} da TUI">${render()}</pre>
</div></section>`;
}).join('\n');
const SEPS = { terminal: 'Fase 12 · telas novas', tres: 'Variantes [proposta] (N403)', sobre: 'Sobre (N404)', vivo: 'Chat (#570)' };
const buttons = keys.map((id, i) => (SEPS[id] ? '<span class="sepb">' + SEPS[id] + '</span>\n    ' : '') + `<button data-s="${id}"${i === 0 ? ' class="on"' : ''}>${keyOf(i)} · ${SCREENS[id].label}</button>`).join('\n    ');

const page = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OTheater · TUI</title>
<!-- Gerado por tui-render.cjs. Não edite à mão: altere o gerador e rode "node tui-render.cjs". -->
<style>
:root{--bg:#eef0f3;--text:#1b1f24;--muted:#5d6672;--line:#d3d8df;--panel:#fff;--accent:#4a5bd4}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0b0d10;--text:#e6e8ec;--muted:#9aa3af;--line:#2a303a;--panel:#14171d;--accent:#8190ff}}
:root[data-theme="dark"]{--bg:#0b0d10;--text:#e6e8ec;--muted:#9aa3af;--line:#2a303a;--panel:#14171d;--accent:#8190ff}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 "Segoe UI",system-ui,sans-serif;padding:20px 16px}
header{max-width:1100px;margin:0 auto 12px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header h1{font-size:17px;margin:0}
header p{margin:0;color:var(--muted);font-size:13px}
.switch{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap}
.switch button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--panel);color:var(--text);border-radius:8px;padding:5px 11px;cursor:pointer}
.switch button.on{border-color:var(--accent);color:var(--accent);font-weight:600}
.screen{max-width:1100px;margin:0 auto 24px}
.screen h2{font-size:13px;color:var(--text);margin:0 0 6px;font-weight:650}
.screen h2 span{font-weight:400;color:var(--muted);margin-left:6px}
.screen .desc{display:none;margin:0 0 8px;color:var(--muted);font-size:13px}
html.js .screen{display:none}
html.js .screen.on{display:block}
html.js .screen h2{display:none}
html.js .screen .desc{display:block}
.wrap{overflow-x:auto;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.25)}
.chrome{background:#2b2f37;padding:7px 12px;display:flex;gap:7px;align-items:center;border-radius:10px 10px 0 0;min-width:max-content}
.chrome i{width:11px;height:11px;border-radius:50%;display:inline-block}
.chrome span{color:#aeb4bf;font:12px "Segoe UI",sans-serif;margin-left:10px}
/* A fonte do painel de terminal do Claude desktop (xterm.js: Menlo, Monaco, "Courier New", monospace; 13 px; altura da linha da própria fonte), para comparar com a TUI de verdade. */
pre.term{margin:0;background:#11141a;color:#c9ced6;font:13px/normal Menlo,Monaco,"Courier New",monospace;padding:10px 12px;min-width:max-content;border-radius:0 0 10px 10px}
.b{color:#3a4150}.b-on{color:#7d8cff}.ti{color:#e6e8ec;font-weight:700}.ti-on{color:#aab4ff;font-weight:700}
.dim{color:#6b7380}.wk{opacity:.6}.acc{color:#8f9cff}.ok{color:#4fc98f}.warn{color:#e8a948}.err{color:#ef6b6b}.sys{color:#b4a6ff}
.cortina{color:#c23b47}.piso{color:#7a5634}.g0{color:#e8a948}.g1{color:#e3a36a}.g2{color:#d99d8a}.g3{color:#cd9aa8}.g4{color:#c19bc4}.g5{color:#b79fdc}.g6{color:#aca3f0}.g7{color:#a3a8ff}
.you{color:#7cc4ff;font-weight:700}.info{color:#5aa8e6}.und{text-decoration:underline}
.you-bg{background:#182233;color:#c9ced6}.you-bgh{background:#182233;color:#7cc4ff;font-weight:700}.code-bg{background:#1a1e27;color:#c9ced6}
.lnk{color:#5aa8e6;text-decoration:underline}.lnkd{color:#6b7380;text-decoration:underline}.bold{color:#e6e8ec;font-weight:700}
.hdr{background:#3a46a8;color:#fff}.hdr-k{background:#3a46a8;color:#ffd479;font-weight:700}
.sel{background:#232a44;color:#fff}.sel-acc{background:#232a44;color:#8f9cff}
.tab-on{background:#232a44;color:#fff;font-weight:700}
.key{background:#2b3140;color:#ffd479;font-weight:700}.hint{color:#9aa3af}
.cur{background:#c9ced6;color:#11141a}
.add{color:#4fc98f}.del{color:#ef6b6b}
.b-hot{color:#ffb454;font-weight:700}.ti-hot{color:#11141a;background:#ffb454;font-weight:700}
.bd-w{background:#7a3a1d;color:#ffd9b0;font-weight:700}.bd-i{background:#5a4a14;color:#ffe9a8;font-weight:700}
.lt{background:#f4f1ea;color:#2b2f37}.lt-a{background:#f4f1ea;color:#3a46a8;font-weight:700}.lt-d{background:#f4f1ea;color:#7a7f88}.lt-ok{background:#f4f1ea;color:#1b8a5a}.lt-w{background:#f4f1ea;color:#b36b00}.lt-hdr{background:#3a46a8;color:#fff}
.sepb{align-self:center;font-size:12px;color:var(--muted);padding:0 4px 0 8px;border-left:1px solid var(--line)}
.screen .src{display:none;margin:0 0 8px;color:var(--muted);font-size:12.5px}
html.js .screen .src{display:block}
.note{max-width:1100px;margin:12px auto 0;color:var(--muted);font-size:12.5px}
.note code{font-family:Consolas,monospace;font-size:12px}
</style>
</head>
<body>
<header>
  <div><h1>OTheater · mockup da TUI</h1><p>Cliente de terminal da mesma API do daemon (Ink). Mesmo layout do app: chat em altura total, lateral retrátil, painel de abas.</p></div>
  <div class="switch" id="sw">
    ${buttons}
    <button id="theme" title="Alternar tema da página">◐</button>
  </div>
</header>
${sections}
<p class="note">Atalhos da TUI: <code>Alt+S</code> recolhe a lateral · <code>Alt+J</code> abre/fecha o painel · <code>Ctrl+Shift+←/→</code> ajusta a largura do chat (lembrada entre sessões) · <code>Alt+A</code>/<code>Alt+W</code> abrem e fecham abas · <code>Alt+K</code> ou <code>F1</code> abre a paleta (atalhos da v0.33, N35) · <code>Enter</code> no título recolhe uma seção · <code>F5</code> abre Configurações como aba. Telas pré-renderizadas (aparecem mesmo sem JavaScript); para alterá-las, edite <code>tui-render.cjs</code> e rode <code>node tui-render.cjs</code>. Valores ilustrativos, os mesmos do mockup do app. Baseado em <code>arquitetura.md</code> v0.4.</p>
<p class="note">Telas novas da Fase 12 (P22b, N402), para a revisão do dono antes de entrarem na TUI: teclas <code>1</code> a <code>9</code>, <code>0</code>, <code>-</code> e <code>=</code>. Ficaram de fora, por serem só da web: o Navegador (a indicação por clique no elemento da página, <code>web_element</code>, precisa de um navegador de verdade; na TUI só chegam as indicações <code>code_snippet</code>), o painel de Daemons (P18) e o editor de workflows em grafo (N393); o editor de texto está na tela "Workflows (editor)". O que for [proposta] está marcado em cada tela. Valores ilustrativos, os mesmos do mockup do app.</p>
<p class="note">Variantes [proposta] (N403, de padrões de TUIs de agentes; só ideias de interface, nada copiado) e a tela Sobre (N404): teclas <code>q</code> a <code>s</code> e o botão de cada uma. As quatro primeiras telas (F2 a F5) ficam como estavam.</p>
<script>
(function(){
  const root=document.documentElement;root.classList.add("js");
  function go(s){document.querySelectorAll(".screen").forEach(x=>x.classList.toggle("on",x.dataset.s===s));document.querySelectorAll("#sw [data-s]").forEach(b=>b.classList.toggle("on",b.dataset.s===s));}
  document.querySelectorAll("#sw [data-s]").forEach(b=>b.addEventListener("click",()=>go(b.dataset.s)));
  const KEYS=${JSON.stringify(Object.fromEntries(keys.map((k, i) => [keyOf(i), k])))};
  document.addEventListener("keydown",e=>{const m=KEYS[e.key];if(m){e.preventDefault();go(m);}});
  document.getElementById("theme").addEventListener("click",()=>{const dark=root.dataset.theme?root.dataset.theme==="dark":matchMedia("(prefers-color-scheme: dark)").matches;root.dataset.theme=dark?"light":"dark";});
})();
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(__dirname, 'tui.html'), page);
console.log('telas geradas:', keys.join(', '));
