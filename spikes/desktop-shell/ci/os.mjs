// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1): o que muda de um sistema para outro. Memoria dos processos,
// teclas injetadas e captura da tela. Cada funcao devolve `{ ok: false, reason }` em vez de lancar,
// para o driver gravar "unavailable" com o motivo.
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const OS = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';

export function run(cmd, args, { timeout = 20000, input } = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', timeout, windowsHide: true, input, maxBuffer: 64 * 1024 * 1024 });
  return {
    code: result.status ?? (result.error ? -1 : 0),
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? String(result.error.message) : ''}`,
  };
}

const ps = (file, ...args) =>
  run('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, file), ...args], { timeout: 30000 });

/** `[{ pid, ppid, rss, private, pss, name }]` in bytes, for every process of the machine. */
export function processTable() {
  if (OS === 'windows') {
    const out = ps('win-procs.ps1');
    if (out.code !== 0) return [];
    const parsed = JSON.parse(out.stdout);
    return (Array.isArray(parsed) ? parsed : [parsed]).map((row) => ({
      pid: row.ProcessId,
      ppid: row.ParentProcessId,
      rss: Number(row.WorkingSetSize ?? 0),
      private: Number(row.PrivatePageCount ?? 0),
      name: String(row.Name ?? ''),
    }));
  }
  const out = run('ps', ['-Ao', 'pid=,ppid=,rss=,comm=']);
  const rows = [];
  for (const line of out.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const row = { pid: Number(match[1]), ppid: Number(match[2]), rss: Number(match[3]) * 1024, name: match[4].trim() };
    if (OS === 'linux') {
      try {
        const rollup = readFileSync(`/proc/${String(row.pid)}/smaps_rollup`, 'utf8');
        const pss = /^Pss:\s+(\d+) kB/m.exec(rollup);
        if (pss) row.pss = Number(pss[1]) * 1024;
      } catch {
        // The process ended, or is not ours.
      }
    }
    rows.push(row);
  }
  return rows;
}

/** The root and every descendant of it. */
export function descendants(table, rootPid) {
  const byParent = new Map();
  for (const row of table) {
    if (!byParent.has(row.ppid)) byParent.set(row.ppid, []);
    byParent.get(row.ppid).push(row);
  }
  const found = [];
  const root = table.find((row) => row.pid === rootPid);
  if (!root) return found;
  const stack = [root];
  while (stack.length > 0) {
    const row = stack.pop();
    found.push(row);
    for (const child of byParent.get(row.pid) ?? []) stack.push(child);
  }
  return found;
}

/**
 * The memory of the shell: its process tree. `extra` adds processes that are not children (on macOS,
 * WKWebView runs in system XPC services named `com.apple.WebKit.*`): they are counted apart.
 */
export function measureTree(rootPid, extra) {
  const table = processTable();
  const tree = descendants(table, rootPid);
  const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
  const system = extra ? table.filter((row) => extra.test(row.name) && !tree.includes(row)) : [];
  const sample = {
    processes: tree.length,
    rss: sum(tree, 'rss'),
    rssSystemServices: sum(system, 'rss'),
    systemServices: system.length,
  };
  if (OS === 'linux') sample.pss = sum(tree, 'pss');
  if (OS === 'windows') sample.private = sum(tree, 'private');
  sample.names = Object.fromEntries(
    Object.entries(
      tree.reduce((acc, row) => {
        const name = row.name.split(/[\\/]/).pop();
        acc[name] = (acc[name] ?? 0) + 1;
        return acc;
      }, {}),
    ),
  );
  return sample;
}

export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Ends the tree of a process the spike started (never by name). */
export function killTree(pid) {
  if (OS === 'windows') {
    run('taskkill', ['/PID', String(pid), '/T', '/F']);
    return;
  }
  const rows = descendants(processTable(), pid);
  for (const row of rows.reverse()) {
    try {
      process.kill(row.pid, 'SIGKILL');
    } catch {
      // Gone already.
    }
  }
}

const MAC_KEYS = { tab: 48 };

/** Injects a combination like `ctrl+n` or `ctrl+alt+k` at the OS level. */
export function sendKeys(combo, pid) {
  const parts = combo.split('+');
  if (OS === 'linux') {
    if (run('which', ['xdotool']).code !== 0) return { ok: false, reason: 'xdotool is not installed' };
    run('xdotool', ['mousemove', '640', '400']);
    if (pid) {
      const found = run('xdotool', ['search', '--onlyvisible', '--pid', String(pid)]).stdout.trim().split('\n').filter(Boolean);
      if (found.length > 0) run('xdotool', ['windowfocus', found[found.length - 1]]);
    }
    const out = run('xdotool', ['key', '--clearmodifiers', ...[parts.map((p) => (p === 'tab' ? 'Tab' : p)).join('+')]]);
    return out.code === 0 ? { ok: true } : { ok: false, reason: `xdotool: ${out.stderr.trim()}` };
  }
  if (OS === 'windows') {
    const out = ps('win-keys.ps1', '-Keys', combo, ...(pid ? ['-ProcessId', String(pid)] : []));
    return out.code === 0 ? { ok: true, note: out.stdout.trim().split(/\r?\n/).filter((line) => /^(foreground|window)=/.test(line)).join(' | ') } : { ok: false, reason: `keybd_event: ${out.stderr.trim().slice(0, 300)}` };
  }
  const key = parts[parts.length - 1];
  const modifiers = parts
    .slice(0, -1)
    .map((p) => ({ ctrl: 'control down', alt: 'option down', shift: 'shift down' })[p])
    .join(', ');
  const target = key in MAC_KEYS ? `key code ${String(MAC_KEYS[key])}` : `keystroke "${key}"`;
  const script = `tell application "System Events" to ${target}${modifiers ? ` using {${modifiers}}` : ''}`;
  const out = run('osascript', ['-e', script], { timeout: 15000 });
  return out.code === 0 ? { ok: true } : { ok: false, reason: `osascript: ${out.stderr.trim().slice(0, 300)}` };
}

/** The whole screen as a PNG file (the driver crops it to the window). */
export function captureScreen(outPath) {
  // Test hook of the local run with `stub-shell.mjs` (a headless browser has no screen to capture).
  if (process.env.OT_SPIKE_STUB_SCREEN) {
    if (!existsSync(process.env.OT_SPIKE_STUB_SCREEN)) return { ok: false, reason: 'the stub wrote no screen' };
    copyFileSync(process.env.OT_SPIKE_STUB_SCREEN, outPath);
    return { ok: true };
  }
  if (OS === 'linux') {
    const out = run('import', ['-window', 'root', outPath]);
    if (out.code !== 0) return { ok: false, reason: `import: ${out.stderr.trim().slice(0, 300)}` };
  } else if (OS === 'windows') {
    const out = ps('win-capture.ps1', '-Out', outPath);
    if (out.code !== 0) return { ok: false, reason: `CopyFromScreen: ${out.stderr.trim().slice(0, 300)}` };
  } else {
    const out = run('screencapture', ['-x', '-t', 'png', outPath]);
    if (out.code !== 0) return { ok: false, reason: `screencapture: ${out.stderr.trim().slice(0, 300)}` };
  }
  return existsSync(outPath) ? { ok: true } : { ok: false, reason: 'no file written' };
}
