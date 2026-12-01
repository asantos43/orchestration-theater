// Spike da Fase 12 (P6): mede a LocalAPI do Tailscale so para leitura, sem sudo.
// Uso: node spikes/tailscale-discovery/probe.ts [--socket CAMINHO] [--runs N] [--json]
// So GET. Nada de POST, nada de `tailscale up/down/set/login`. Sem dependencia nova.
// A saida e mascarada: so a FORMA (tipos, contagens, <host-1>, <user-1>).
// Nada bruto e salvo em arquivo.
import { request } from 'node:http';
import { statSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

interface Reply {
  readonly status: number;
  readonly ms: number;
  readonly body: Json | undefined;
  readonly bytes: number;
}

/** [proposta] Candidatos de socket por sistema, em ordem. Fontes: ver README ([S]). */
const SOCKET_CANDIDATES: readonly string[] = [
  '/var/run/tailscale/tailscaled.sock', // Linux
  '/run/tailscale/tailscaled.sock', // Linux (alias de /var/run)
  '/var/run/tailscaled.socket', // macOS, tailscaled de codigo aberto
];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function get(socketPath: string, path: string, timeoutMs = 5000): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const req = request(
      { socketPath, path, method: 'GET', headers: { Host: 'local-tailscaled.sock' }, timeout: timeoutMs },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          let body: Json | undefined;
          try {
            body = JSON.parse(raw.toString('utf8')) as Json;
          } catch {
            body = undefined;
          }
          resolve({ status: res.statusCode ?? 0, ms: performance.now() - t0, body, bytes: raw.length });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

// ---- mascara ---------------------------------------------------------------

class Masker {
  private readonly maps = new Map<string, Map<string, number>>();
  tag(kind: string, value: string): string {
    let m = this.maps.get(kind);
    if (!m) this.maps.set(kind, (m = new Map()));
    let n = m.get(value);
    if (n === undefined) m.set(value, (n = m.size + 1));
    return `<${kind}-${n}>`;
  }
}

function shape(v: Json | undefined): string {
  if (v === null) return 'null';
  if (v === undefined) return 'ausente';
  if (Array.isArray(v)) return `array[${v.length}]${v.length > 0 ? `<${shape(v[0])}>` : ''}`;
  if (typeof v === 'object') return `objeto{${Object.keys(v).length}}`;
  return typeof v;
}

function obj(v: Json | undefined): Obj | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
}

function shapes(o: Obj | undefined): Record<string, string> | string {
  return o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shape(v)])) : 'ausente';
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? NaN;
}

function p95(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] ?? NaN;
}

function print(o: Record<string, unknown>, asJson: boolean): void {
  console.log(asJson ? JSON.stringify(o) : JSON.stringify(o, null, 2));
}

// ---- medicao -----------------------------------------------------------------

async function main(): Promise<void> {
  const runs = Number(arg('--runs') ?? '10');
  const asJson = process.argv.includes('--json');
  const out: Record<string, unknown> = {};
  const mask = new Masker();

  out.plataforma = process.platform;
  const explicit = arg('--socket');
  const candidates = explicit ? [explicit] : SOCKET_CANDIDATES;
  let socket: string | undefined;
  const stats: unknown[] = [];
  for (const c of candidates) {
    try {
      const st = statSync(c);
      stats.push({
        caminho: c,
        eSocket: st.isSocket(),
        modo: (st.mode & 0o7777).toString(8),
        donoUid: st.uid === 0 ? 'root' : '<uid-nao-root>',
        mesmoUsuarioQueRoda: st.uid === process.getuid?.(),
      });
      if (st.isSocket() && !socket) socket = c;
    } catch (e) {
      stats.push({ caminho: c, existe: false, erro: (e as NodeJS.ErrnoException).code });
    }
  }
  out.socket = stats;
  if (!socket) {
    out.resultado = 'sem socket legivel: pare (nada instalado, nada mudado)';
    print(out, asJson);
    return;
  }

  // 1) /status: latencia e forma
  const times: number[] = [];
  let status: Reply | undefined;
  try {
    for (let i = 0; i < runs; i++) {
      status = await get(socket, '/localapi/v0/status');
      times.push(status.ms);
    }
  } catch (e) {
    out.resultado = `socket existe mas nao respondeu: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`;
    print(out, asJson);
    return;
  }
  if (!status) return;
  out.status = {
    http: status.status,
    bytes: status.bytes,
    execucoes: runs,
    msMediana: Number(median(times).toFixed(2)),
    msP95: Number(p95(times).toFixed(2)),
    msMax: Number(Math.max(...times).toFixed(2)),
  };
  const body = obj(status.body);
  if (!body) {
    out.resultado = 'status nao devolveu um objeto JSON';
    print(out, asJson);
    return;
  }

  out.camposDoTopo = shapes(body);
  out.backendState = body.BackendState;
  out.versao = typeof body.Version === 'string' ? body.Version.split('-')[0] : shape(body.Version);

  const self = obj(body.Self);
  const peers = obj(body.Peer) ?? {};
  const users = obj(body.User) ?? {};
  // Peer e um MAPA chave-do-no -> no, nao um array.
  out.peerEhMapa = obj(body.Peer) !== undefined;
  const peerList = Object.values(peers).map((p) => obj(p));
  out.contagens = {
    peers: peerList.length,
    usuariosNoMapaUser: Object.keys(users).length,
    peersOnline: peerList.filter((p) => p?.Online === true).length,
    peersComTags: peerList.filter((p) => Array.isArray(p?.Tags) && p.Tags.length > 0).length,
    peersComUserID: peerList.filter((p) => typeof p?.UserID === 'number').length,
  };

  const fieldsOf = (n: Obj | undefined): Record<string, string> | string =>
    n
      ? Object.fromEntries(
          ['HostName', 'DNSName', 'TailscaleIPs', 'UserID', 'Online', 'Tags', 'OS', 'ID', 'PublicKey', 'Active'].map(
            (k) => [k, shape(n[k])],
          ),
        )
      : 'ausente';
  out.formaDoSelf = fieldsOf(self);
  const firstPeer = peerList[0];
  out.formaDoPrimeiroPeer = fieldsOf(firstPeer);
  out.formaDeUmaEntradaDeUser = shapes(obj(Object.values(users)[0]));
  out.userIdDoSelfEstaNoMapaUser = typeof self?.UserID === 'number' ? String(self.UserID) in users : 'n/a';
  out.userIdDeTodosOsPeersEstaNoMapaUser = peerList.every(
    (p) => typeof p?.UserID === 'number' && String(p.UserID) in users,
  );

  const selfUid = typeof self?.UserID === 'number' ? self.UserID : undefined;
  out.exemploMascarado = peerList.slice(0, 5).map((n) => ({
    host: mask.tag('host', String(n?.HostName ?? '')),
    user: mask.tag('user', String(n?.UserID ?? '')),
    mesmoUsuarioQueSelf: n?.UserID === selfUid,
    online: n?.Online,
    temTags: Array.isArray(n?.Tags) && n.Tags.length > 0,
    qtdIps: Array.isArray(n?.TailscaleIPs) ? n.TailscaleIPs.length : 0,
  }));

  // 2) /whois?addr=: um peer, o Self, um endereco fora da tailnet
  const whois: Record<string, unknown> = {};
  const probeWhois = async (label: string, ip: string | undefined): Promise<void> => {
    if (!ip) {
      whois[label] = 'sem IP para testar';
      return;
    }
    const ts: number[] = [];
    let last: Reply | undefined;
    for (let i = 0; i < runs; i++) {
      last = await get(socket as string, `/localapi/v0/whois?addr=${encodeURIComponent(`${ip}:1`)}`);
      ts.push(last.ms);
    }
    const b = obj(last?.body);
    const node = obj(b?.Node);
    whois[label] = {
      http: last?.status,
      msMediana: Number(median(ts).toFixed(2)),
      camposDoTopo: b ? shapes(b) : shape(last?.body),
      formaDoNode: shapes(node),
      formaDoUserProfile: shapes(obj(b?.UserProfile)),
    };
  };
  const ipsOf = (n: Obj | undefined): string[] =>
    Array.isArray(n?.TailscaleIPs) ? n.TailscaleIPs.filter((x): x is string => typeof x === 'string') : [];
  await probeWhois('peer', ipsOf(firstPeer)[0]);
  await probeWhois('self', ipsOf(self)[0]);
  try {
    const r = await get(socket, `/localapi/v0/whois?addr=${encodeURIComponent('203.0.113.9:1')}`);
    whois.enderecoForaDaTailnet = { http: r.status, corpo: r.body === undefined ? 'nao-JSON' : shape(r.body) };
  } catch (e) {
    whois.enderecoForaDaTailnet = { erro: (e as Error).message };
  }
  out.whois = whois;

  out.nota = 'so GET; nenhum POST enviado; nenhum comando tailscale executado';
  print(out, asJson);
}

main().catch((e: unknown) => {
  console.error('falha do probe:', e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
