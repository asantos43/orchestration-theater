// SPDX-License-Identifier: MPL-2.0
import type { FilesEditMode } from '@otheater/protocol';

/*
 * The example data of the mockup (docs/framework-ideas/mockup/app.html), for the empty shell of
 * P2. It is structure and identifiers only: every sentence is in the `web` catalog under `sample.*`
 * (and the other namespaces of that file). P7 and later replace it with data from the API; nothing
 * here is a model of the real data.
 */

export type Dot = 'run' | 'wait' | 'err' | 'ok' | '';

export interface SampleScenario {
  /** Name of the scenario (an identifier, not translated). */
  readonly id: string;
  /** `p` project, `t` task, `c` chat: the class of the icon. */
  readonly kind: 'p' | 't' | 'c';
  readonly initial: string;
  readonly dot: Dot;
}

export const SAMPLE_SCENARIOS: readonly SampleScenario[] = [
  { id: 'loja-api', kind: 'p', initial: 'L', dot: 'run' },
  { id: 'relatorio-mensal', kind: 't', initial: 'R', dot: 'wait' },
  { id: 'app-mobile', kind: 'p', initial: 'A', dot: 'err' },
  { id: 'pesquisa-acp', kind: 'c', initial: 'P', dot: '' },
  { id: 'migracao-db', kind: 'p', initial: 'M', dot: 'ok' },
];

export const SAMPLE_FILTERS = ['all', 'projects', 'tasks', 'chats'] as const;

export type WeekDay = 'mon' | 'tue' | 'thu';

export interface SampleSubscription {
  /** Short key of the entry under `sample.subs.*`. */
  readonly key: string;
  /** Profile id, `<client>/<profile>` (an identifier, not translated). */
  readonly id: string;
  readonly kind: 'plan' | 'api' | 'local';
  /** Percent of the 5 hour window (plan) or of the daily ceiling (api) or of the slots (local). */
  readonly five: number;
  /** Percent of the 7 day window; only for `plan`. */
  readonly week?: number;
  readonly resetFive?: string;
  readonly resetWeek?: { readonly day: WeekDay; readonly time: string };
}

export const SAMPLE_SUBSCRIPTIONS: readonly SampleSubscription[] = [
  {
    key: 'claudeWork',
    id: 'claude-code/empresa',
    kind: 'plan',
    five: 62,
    week: 31,
    resetFive: '11:30',
    resetWeek: { day: 'tue', time: '09:00' },
  },
  {
    key: 'claudePersonal',
    id: 'claude-code/pessoal',
    kind: 'plan',
    five: 91,
    week: 58,
    resetFive: '10:05',
    resetWeek: { day: 'mon', time: '14:20' },
  },
  {
    key: 'codex',
    id: 'codex/conta-1',
    kind: 'plan',
    five: 34,
    week: 22,
    resetFive: '12:10',
    resetWeek: { day: 'thu', time: '21:00' },
  },
  { key: 'minimax', id: 'opencode/minimax-api', kind: 'api', five: 16 },
  { key: 'local', id: 'opencode/local', kind: 'local', five: 50 },
];

/** From this percent the bar of a window turns to the warning color (`i.w`). */
export const WARN_PERCENT = 80;

export interface PipelineStage {
  readonly id: string;
  readonly state: 'done' | 'cur' | '';
  /** What the circle shows: a check or the number of the stage. */
  readonly mark: string;
}

export const SAMPLE_PIPELINE: readonly PipelineStage[] = [
  { id: 'producer', state: 'done', mark: '✓' },
  { id: 'author', state: 'done', mark: '✓' },
  { id: 'questions', state: 'done', mark: '✓' },
  { id: 'reviewer', state: 'done', mark: '✓' },
  { id: 'scripter', state: 'done', mark: '✓' },
  { id: 'scriptAuthor', state: 'done', mark: '✓' },
  { id: 'execution', state: 'cur', mark: '7' },
  { id: 'integration', state: '', mark: '8' },
  { id: 'critic', state: '', mark: '9' },
  { id: 'delivery', state: '', mark: '10' },
];

export interface DagNode {
  readonly id: string;
  readonly state: 'ok' | 'run' | 'wait' | 'q';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Offsets of the two lines of text from the top of the box. */
  readonly titleDy: number;
  readonly subDy: number;
}

export const SAMPLE_DAG_NODES: readonly DagNode[] = [
  { id: 'd1', state: 'ok', x: 10, y: 90, width: 140, height: 50, titleDy: 21, subDy: 38 },
  { id: 'd2', state: 'run', x: 200, y: 30, width: 140, height: 50, titleDy: 21, subDy: 38 },
  { id: 'd3', state: 'run', x: 200, y: 150, width: 140, height: 50, titleDy: 21, subDy: 38 },
  { id: 'd4', state: 'wait', x: 390, y: 90, width: 125, height: 50, titleDy: 21, subDy: 38 },
  { id: 'd5', state: 'q', x: 390, y: 172, width: 125, height: 46, titleDy: 19, subDy: 35 },
];

export const SAMPLE_DAG_PATHS: readonly string[] = [
  'M150 115 C175 115 175 55 200 55',
  'M150 115 C175 115 175 175 200 175',
  'M340 55 C365 55 365 115 390 115',
  'M340 175 C365 175 365 115 390 115',
  'M455 140 L455 172',
];

export interface SampleEvent {
  readonly id: string;
  readonly time: string;
  /** The event code of the protocol-like names in the mockup (an identifier, not translated). */
  readonly code: string;
}

export const SAMPLE_EVENTS: readonly SampleEvent[] = [
  { id: 'e1', time: '09:44:10', code: 'ferramenta.chamada' },
  { id: 'e2', time: '09:43:52', code: 'decisao.pendente' },
  { id: 'e3', time: '09:42:31', code: 'executor.selecionado' },
  { id: 'e4', time: '09:42:30', code: 'executor.selecionado' },
  { id: 'e5', time: '09:41:05', code: 'tentativa.concluida' },
];

export interface SampleActor {
  readonly id: 'd2' | 'd3';
  readonly progress: number;
  readonly state: 'warn' | 'run';
  readonly worktree: string;
}

export const SAMPLE_ACTORS: readonly SampleActor[] = [
  { id: 'd2', progress: 60, state: 'warn', worktree: 'peca/14/D2/1' },
  { id: 'd3', progress: 35, state: 'run', worktree: 'peca/14/D3/1' },
];

export const SAMPLE_ATTEMPTS = ['d2', 'd3', 'd1', 'scripter', 'reviewer', 'author'] as const;

/** The lines of the `edit` step (code, not translated). */
export const SAMPLE_EDIT_LINES: readonly string[] = [
  '+ export class OAuthService {',
  '+   constructor(private providers: ProviderRegistry, private users: UserRepo) {}',
  "+   authorize(provider: 'google' | 'github', state: string): URL { … }",
  '+   async callback(provider, code, state): Promise<Session> { … }',
  '+ }',
];

export interface SampleRoleRow {
  readonly id: 'director' | 'author' | 'reviewer' | 'scriptwriter' | 'actors';
  readonly executor: string;
  readonly tokens: string;
  readonly cache: string;
  readonly minutes: number | null;
}

export const SAMPLE_ROLE_ROWS: readonly SampleRoleRow[] = [
  {
    id: 'director',
    executor: 'claude-haiku-low@claude-code/empresa',
    tokens: '38k',
    cache: '82%',
    minutes: null,
  },
  {
    id: 'author',
    executor: 'claude-opus-high@claude-code/empresa',
    tokens: '96k',
    cache: '40%',
    minutes: 7,
  },
  {
    id: 'reviewer',
    executor: 'codex-sol-high@codex/conta-1',
    tokens: '51k',
    cache: '55%',
    minutes: 4,
  },
  {
    id: 'scriptwriter',
    executor: 'claude-opus-high@claude-code/empresa',
    tokens: '63k',
    cache: '61%',
    minutes: 4,
  },
  { id: 'actors', executor: 'codex / sonnet', tokens: '402k', cache: '69%', minutes: 40 },
];

export interface SampleSignalRow {
  readonly id: 'claude' | 'codex' | 'minimax';
  readonly profile: string;
  readonly source: string;
  readonly read: string;
  readonly confidence: 'ok' | 'warn';
  /** Whether a word (`statusline`) comes before the source; MiniMax shows the path alone. */
  readonly labeled: boolean;
}

export const SAMPLE_SIGNAL_ROWS: readonly SampleSignalRow[] = [
  {
    id: 'claude',
    profile: 'claude-*',
    source: 'rate_limits',
    read: '09:43:58',
    confidence: 'ok',
    labeled: true,
  },
  {
    id: 'codex',
    profile: 'codex/conta-1',
    source: 'account/rateLimits',
    read: '09:44:01',
    confidence: 'ok',
    labeled: true,
  },
  {
    id: 'minimax',
    profile: 'opencode/minimax-api',
    source: '/v1/token_plan/remains',
    read: '09:30:00',
    confidence: 'warn',
    labeled: false,
  },
];

export interface SampleExecutor {
  readonly id: string;
  readonly client: 'claude' | 'codex' | 'opencode';
  readonly profile: string;
  readonly model: string;
  readonly effort: 'high' | 'medium' | 'low';
  readonly valid: boolean;
}

export const SAMPLE_EXECUTORS: readonly SampleExecutor[] = [
  {
    id: 'claude-opus-high@claude-code/empresa',
    client: 'claude',
    profile: 'claude-code/empresa',
    model: 'opus-5.5',
    effort: 'high',
    valid: true,
  },
  {
    id: 'codex-sol-high@codex/conta-1',
    client: 'codex',
    profile: 'codex/conta-1',
    model: 'gpt-6-sol',
    effort: 'high',
    valid: true,
  },
  {
    id: 'codex-luna-medium@codex-pessoal',
    client: 'codex',
    profile: '',
    model: '',
    effort: 'medium',
    valid: false,
  },
];

export interface SampleRoleOrder {
  readonly role: 'director' | 'critic';
  readonly executors: readonly { readonly id: string; readonly ok: boolean }[];
  /** `next` takes the next executor of the list; `wait` waits for the quota to reset. */
  readonly onLimit: 'next' | 'wait';
}

export const SAMPLE_ROLE_ORDERS: readonly SampleRoleOrder[] = [
  {
    role: 'director',
    executors: [
      { id: 'claude-haiku-low@claude-code/empresa', ok: true },
      { id: 'codex-luna-low@codex/conta-1', ok: true },
      { id: 'gemma4-low@opencode/local', ok: true },
    ],
    onLimit: 'next',
  },
  {
    role: 'critic',
    executors: [
      { id: 'claude-opus-high@claude-code/empresa', ok: true },
      { id: 'codex-sol-high@codex/conta-1', ok: true },
    ],
    onLimit: 'wait',
  },
];

/** The address the mockup shows for the daemon; P4 replaces it with the real one. */
export const SAMPLE_DAEMON_ADDRESS = '127.0.0.1:7420';

export const SAMPLE_LIMITS = [
  { id: 'planRejections', value: 3 },
  { id: 'criticRejections', value: 3 },
  { id: 'attempts', value: 3 },
  { id: 'actorTimeout', value: 30 },
] as const;

export interface SamplePlugin {
  readonly id: string;
  readonly version: string;
  readonly on: boolean;
  /** A secret name the description cites in monospace between its two halves. */
  readonly secret?: string;
  readonly tools: readonly {
    readonly name: string;
    readonly kind: 'ok' | 'warn' | 'err';
  }[];
}

export const SAMPLE_PLUGINS: readonly SamplePlugin[] = [
  {
    id: 'banco-postgres',
    version: 'v1.0.0',
    on: true,
    secret: 'PG_URL',
    tools: [
      { name: 'consultar_sql', kind: 'ok' },
      { name: 'migrar', kind: 'err' },
    ],
  },
  {
    id: 'navegador-web',
    version: 'v0.3.1',
    on: true,
    tools: [
      { name: 'abrir_pagina', kind: 'warn' },
      { name: 'captura', kind: 'ok' },
    ],
  },
  {
    id: 'jira',
    version: 'v2.1.0',
    on: false,
    tools: [{ name: 'ler_ticket', kind: 'warn' }],
  },
];

/** The profile directory the mockup shows on the Claude card of the settings. */
export const SAMPLE_DIRECTORY = 'profiles/claude-code/empresa';

/*
 * The example data of the tabs Agenda, Ordens, Bundles and Sessão direta (P9 of docs/32), taken
 * from `MOCK.agenda`, `MOCK.ordens`, `MOCK.bundles` and `MOCK.direta` of the mockup. What is text
 * (names, dates, windows) is in the catalog under `agenda.sample.*`, `orders.sample.*`,
 * `bundles.sample.*` and `direct.sample.*`; only the ids and the states are here.
 */

export interface SampleTask {
  readonly id: 'a1' | 'a2' | 'a3' | 'a4';
  readonly trigger: 'once' | 'cron' | 'interval' | 'after_reset';
  readonly state: 'active' | 'paused' | 'completed';
  readonly run: 'fired' | 'skipped' | 'deferred' | 'missed' | 'finished' | 'failed';
}

export const SAMPLE_TASKS: readonly SampleTask[] = [
  { id: 'a1', trigger: 'cron', state: 'active', run: 'finished' },
  { id: 'a2', trigger: 'after_reset', state: 'active', run: 'deferred' },
  { id: 'a3', trigger: 'interval', state: 'paused', run: 'skipped' },
  { id: 'a4', trigger: 'once', state: 'completed', run: 'failed' },
];

export interface SampleOrder {
  readonly id: 'o1' | 'o2' | 'o3' | 'o4' | 'o5';
  /** `global`, or the id of the scenario. */
  readonly scope: string;
  readonly kind: 'instruction' | 'rule' | 'suspension';
  readonly state: 'inForce' | 'scheduled' | 'ended';
}

export const SAMPLE_ORDERS: readonly SampleOrder[] = [
  { id: 'o1', scope: 'global', kind: 'rule', state: 'inForce' },
  { id: 'o2', scope: 'global', kind: 'instruction', state: 'inForce' },
  { id: 'o3', scope: 'loja-api', kind: 'instruction', state: 'inForce' },
  { id: 'o4', scope: 'global', kind: 'suspension', state: 'scheduled' },
  { id: 'o5', scope: 'loja-api', kind: 'rule', state: 'ended' },
];

export interface SampleBundle {
  readonly id: 'financeiro' | 'ci-extra' | 'fixtures-pt';
  readonly version: string;
  readonly signature: 'valid' | 'absent' | 'invalid';
  readonly on: boolean;
}

export const SAMPLE_BUNDLES: readonly SampleBundle[] = [
  { id: 'financeiro', version: '1.1.0', signature: 'valid', on: true },
  { id: 'ci-extra', version: '0.2.0', signature: 'absent', on: false },
  { id: 'fixtures-pt', version: '1.0.0', signature: 'invalid', on: false },
];

/** A daemon of the tab Daemons in the example data (the mockup's `MOCK.daemons.achados`; the names are in the catalog). */
export interface SampleDaemon {
  readonly id: 'k1' | 'k2' | 'k3';
  readonly address: string;
  readonly origin: 'local' | 'tailnet';
  readonly fingerprint: string;
  readonly state: 'connected' | 'available' | 'unpaired';
}

export const SAMPLE_DAEMONS: readonly SampleDaemon[] = [
  {
    id: 'k1',
    address: '127.0.0.1:7420',
    origin: 'local',
    fingerprint: '3F:A9:5C:E1:07:B2:9D:44',
    state: 'connected',
  },
  {
    id: 'k2',
    address: 'estudio.exemplo.ts.net:7420',
    origin: 'tailnet',
    fingerprint: 'B8:12:6E:90:D3:7A:0F:C1',
    state: 'available',
  },
  {
    id: 'k3',
    address: 'casa.exemplo.ts.net:7420',
    origin: 'tailnet',
    fingerprint: '51:C7:AA:3E:68:F4:12:9B',
    state: 'unpaired',
  },
];

/** The pairing code of the example (it never works: the example has no daemon) and its time left. */
export const SAMPLE_PAIR_CODE = '482 913';
export const SAMPLE_PAIR_LEFT = '04:32';
/** The time left the "new code" button shows in the example (the mockup's `05:00`). */
export const SAMPLE_PAIR_LEFT_NEW = '05:00';

/** The paired devices of the example (names and "last access" are in the catalog). */
export const SAMPLE_DEVICES: readonly { readonly id: 'p1' | 'p2' | 'p3' }[] = [
  { id: 'p1' },
  { id: 'p2' },
  { id: 'p3' },
];

export interface SampleDirectSession {
  readonly id: 'd1' | 'd2';
  readonly executor: string;
  readonly workspace: 'readonly' | 'worktree';
  readonly active: boolean;
}

export const SAMPLE_DIRECT_SESSIONS: readonly SampleDirectSession[] = [
  {
    id: 'd1',
    executor: 'claude-sonnet-medium@claude-code/empresa',
    workspace: 'readonly',
    active: true,
  },
  { id: 'd2', executor: 'codex-luna-low@codex/conta-1', workspace: 'worktree', active: false },
];

/** The Executors the mockup offers to open a direct session with (`MOCK.executores`). */
export const SAMPLE_DIRECT_EXECUTORS: readonly string[] = [
  'claude-opus-high@claude-code/empresa',
  'claude-sonnet-medium@claude-code/empresa',
  'claude-haiku-low@claude-code/empresa',
  'codex-sol-high@codex/conta-1',
  'codex-luna-low@codex/conta-1',
  'minimax-m2-medium@opencode/minimax-api',
  'gemma4-low@opencode/local',
];
/** A box of the "Cota por assinatura" card of the Overview (P8): the mockup's four. */
export interface SampleQuotaCard {
  /** The key of its texts in `sample.overview.quotas`. */
  readonly key: string;
  readonly id: string;
  /** The tone of its badge. */
  readonly tone: 'ok' | 'warn' | 'info';
  readonly windows: readonly SampleQuotaWindow[];
}

export interface SampleQuotaWindow {
  /** The key of its label and value in `sample.overview.quotas.<card>`. */
  readonly id: string;
  /** The width of its bar; none when the line has no bar (the daily and monthly caps). */
  readonly percent?: number;
  /** The bar turns to the warning color. */
  readonly warn?: boolean;
  /** The bar is the accent color (an API account's spend). */
  readonly api?: boolean;
}

export const SAMPLE_QUOTA_CARDS: readonly SampleQuotaCard[] = [
  {
    key: 'claudeWork',
    id: 'claude-code/empresa',
    tone: 'ok',
    windows: [
      { id: 'five', percent: 62 },
      { id: 'week', percent: 31 },
    ],
  },
  {
    key: 'claudePersonal',
    id: 'claude-code/pessoal',
    tone: 'warn',
    windows: [
      { id: 'five', percent: 91, warn: true },
      { id: 'week', percent: 58 },
    ],
  },
  {
    key: 'codex',
    id: 'codex/conta-1',
    tone: 'ok',
    windows: [
      { id: 'five', percent: 34 },
      { id: 'week', percent: 22 },
    ],
  },
  {
    key: 'minimax',
    id: 'opencode/minimax-api',
    tone: 'info',
    windows: [{ id: 'today', percent: 16, api: true }, { id: 'caps' }],
  },
];

/*
 * The Files tab (P12c of docs/32): the tree and the texts of the "4. Arquivos" screen of the mockup.
 * The texts are the content of the example files (code and prose of a file, as `SAMPLE_EDIT_LINES`
 * above), not words of the interface; the words around them are in the catalog (`sample.files.*`).
 */

export type SampleFileKind = 'dir' | 'img' | 'pdf' | 'txt';

export interface SampleFileNode {
  /** The path in the worktree. */
  readonly p: string;
  /** The depth of the row (the mockup's `--d`). */
  readonly d: number;
  readonly t: SampleFileKind;
  /** `A` added, `M` modified, since the base of the demand. */
  readonly mod?: 'A' | 'M';
}

export const SAMPLE_FILES_TREE: readonly SampleFileNode[] = [
  { p: 'docs', d: 0, t: 'dir' },
  { p: 'docs/fluxo-oauth.png', d: 1, t: 'img' },
  { p: 'docs/relatorio-q3.pdf', d: 1, t: 'pdf' },
  { p: 'src', d: 0, t: 'dir' },
  { p: 'src/auth', d: 1, t: 'dir' },
  { p: 'src/auth/oauth.ts', d: 2, t: 'txt', mod: 'A' },
  { p: 'src/auth/session.ts', d: 2, t: 'txt', mod: 'M' },
  { p: 'src/models', d: 1, t: 'dir' },
  { p: 'src/models/user.ts', d: 2, t: 'txt' },
  { p: 'tests', d: 0, t: 'dir' },
  { p: 'tests/oauth.spec.ts', d: 1, t: 'txt', mod: 'A' },
  { p: 'package.json', d: 0, t: 'txt' },
  { p: 'README.md', d: 0, t: 'txt' },
];

/** The file the screen opens with. */
export const SAMPLE_FILES_OPEN = 'src/auth/oauth.ts';

/** The pages of the example PDF. */
export const SAMPLE_FILES_PDF_PAGES = 3;

/** `app.files.edit` of the example (the badge of the edit notice). */
export const SAMPLE_FILES_EDIT_MODE: FilesEditMode = 'idle_only';

export const SAMPLE_FILES_TEXTS: Readonly<Record<string, string>> = {
  'src/auth/oauth.ts':
    "// Fluxo OAuth da loja (D2)\nimport { ProviderRegistry } from './providers';\nimport { UserRepo } from '../models/user';\n\nexport class OAuthService {\n  constructor(private providers: ProviderRegistry, private users: UserRepo) {}\n\n  authorize(provider: 'google' | 'github', state: string): URL {\n    const p = this.providers.get(provider);\n    return p.authorizeUrl({ state, scope: p.defaultScope });\n  }\n\n  async callback(provider: string, code: string, state: string): Promise<Session> {\n    const token = await this.providers.get(provider).exchange(code);\n    const user = await this.users.findOrCreateByProvider(provider, token.profile);\n    return Session.create(user, state);\n  }\n}",
  'src/auth/session.ts':
    'export class Session {\n  static create(user: User, state: string): Session {\n    const ttl = config.sessionTtl ?? 3600;\n    const s = new Session(user.id, ttl);\n    s.state = state;\n    return s;\n  }\n  refresh(): Session { return this.expiresSoon() ? Session.renew(this) : this; }\n}',
  'src/models/user.ts':
    "export interface User {\n  id: string;\n  provider: 'google' | 'github';\n  nome: string;\n}\n\nexport class UserRepo {\n  findOrCreateByProvider(provider: string, perfil: unknown): Promise<User> { /* … */ }\n}",
  'tests/oauth.spec.ts':
    "import { describe, it, expect } from 'vitest';\nimport { OAuthService } from '../src/auth/oauth';\n\ndescribe('oauth.callback', () => {\n  it('troca o código por token (google)', async () => {\n    const svc = new OAuthService(fakeProviders(), fakeUsers());\n    const s = await svc.callback('google', 'abc', 'st1');\n    expect(s.user.id).toBeDefined();\n  });\n});",
  'package.json':
    '{\n  "name": "loja-api",\n  "version": "1.4.0",\n  "scripts": {\n    "dev": "tsx watch src/server.ts",\n    "test": "vitest run"\n  }\n}',
  'README.md':
    '# loja-api\n\nAPI da loja de exemplo.\n\n## Login\nGoogle e GitHub via OAuth (peça #14).',
};

/** A line of the example diff: its sign (`+`, `-` or a space) and the text. Code, not translated. */
export type SampleChangeLine = readonly ['+' | '-' | ' ', string];

/** A file of the "3. Mudanças" screen: one hunk each, and the figures the mockup shows (`MOCK.mudancas`). */
export interface SampleChangeFile {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  /** The file is new (the mockup's `novo`). */
  readonly isNew: boolean;
  /** The first line of the hunk in the old and in the new file (`ini`). */
  readonly start: readonly [number, number];
  readonly lines: readonly SampleChangeLine[];
}

export const SAMPLE_CHANGE_FILES: readonly SampleChangeFile[] = [
  {
    path: 'src/auth/oauth.ts',
    added: 118,
    removed: 0,
    isNew: true,
    start: [0, 1],
    lines: [
      ['+', 'export class OAuthService {'],
      ['+', '  constructor(private providers: ProviderRegistry, private users: UserRepo) {}'],
      ['+', ''],
      ['+', "  authorize(provider: 'google' | 'github', state: string): URL {"],
      ['+', '    const p = this.providers.get(provider);'],
      ['+', '    return p.authorizeUrl({ state, scope: p.defaultScope });'],
      ['+', '  }'],
      ['+', ''],
      ['+', '  async callback(provider: string, code: string, state: string): Promise<Session> {'],
      ['+', '    const token = await this.providers.get(provider).exchange(code);'],
      ['+', '    const user = await this.users.findOrCreateByProvider(provider, token.profile);'],
      ['+', '    return Session.create(user, state);'],
      ['+', '  }'],
      ['+', '}'],
    ],
  },
  {
    path: 'src/auth/session.ts',
    added: 22,
    removed: 4,
    isNew: false,
    start: [8, 8],
    lines: [
      [' ', 'export class Session {'],
      [' ', '  static create(user: User, state: string): Session {'],
      ['-', '    const ttl = 3600;'],
      ['-', '    return new Session(user.id, ttl);'],
      ['+', '    const ttl = config.sessionTtl ?? 3600;'],
      ['+', '    const s = new Session(user.id, ttl);'],
      ['+', '    s.state = state;'],
      ['+', '    return s;'],
      [' ', '  }'],
      ['-', '  refresh() { return this; }'],
      ['+', '  refresh(): Session { return this.expiresSoon() ? Session.renew(this) : this; }'],
      [' ', '}'],
    ],
  },
  {
    path: 'tests/oauth.spec.ts',
    added: 40,
    removed: 0,
    isNew: true,
    start: [0, 1],
    lines: [
      ['+', "import { describe, it, expect } from 'vitest';"],
      ['+', "import { OAuthService } from '../src/auth/oauth';"],
      ['+', ''],
      ['+', "describe('oauth.callback', () => {"],
      ['+', "  it('troca o código por token (google)', async () => {"],
      ['+', '    const svc = new OAuthService(fakeProviders(), fakeUsers());'],
      ['+', "    const s = await svc.callback('google', 'abc', 'st1');"],
      ['+', '    expect(s.user.id).toBeDefined();'],
      ['+', '  });'],
      ['+', '});'],
    ],
  },
];

// ---- The tab Workflows (P15b), `MOCK.workflows` of the mockup ----------------------------------

/** A row of the library of the mockup. */
export interface SampleWorkflowRow {
  readonly id: string;
  readonly active: string;
  readonly versions: number;
  readonly source: 'builtin' | 'user' | 'package';
  readonly live: number;
  readonly bundle?: string;
}

export const SAMPLE_WORKFLOWS: readonly SampleWorkflowRow[] = [
  { id: 'peca-padrao', active: '1.2.0', versions: 3, source: 'builtin', live: 1 },
  { id: 'pr-review', active: '1.0.0', versions: 1, source: 'builtin', live: 0 },
  { id: 'ci-fix', active: '1.0.0', versions: 1, source: 'builtin', live: 0 },
  { id: 'revisao-rapida', active: '0.4.1', versions: 2, source: 'user', live: 0 },
  {
    id: 'relatorio-mensal',
    active: '1.0.0',
    versions: 1,
    source: 'package',
    live: 0,
    bundle: 'financeiro',
  },
];

/** A group of the node palette of the workflows tab: the id of its title and the step types of it. */
export interface SampleStepGroup {
  readonly id: 'play' | 'generic' | 'code_host' | 'agent';
  readonly steps: readonly string[];
}

/** The catalog of nodes the mockup lists (`grupos`); the `api` mode lists every type of the registry. */
export const SAMPLE_WORKFLOW_GROUPS: readonly SampleStepGroup[] = [
  {
    id: 'play',
    steps: [
      'plan',
      'clarify',
      'review',
      'script',
      'execute_dag',
      'integrate',
      'critique',
      'decide',
      'deliver',
    ],
  },
  { id: 'generic', steps: ['call_tool', 'wait_event', 'branch', 'approval', 'notify'] },
  {
    id: 'code_host',
    steps: ['fetch_issue', 'fetch_pr', 'fetch_ci_log', 'comment', 'label'],
  },
  { id: 'agent', steps: ['agent', 'run_play', 'push_play'] },
];

/** The workflow the editor opens on (`selecionado`). */
export const SAMPLE_WORKFLOW_SELECTED = 'pr-review';

/** The roles that exist (docs/24, step `agent`). */
export const SAMPLE_WORKFLOW_ROLES: readonly string[] = [
  'director',
  'reviewer',
  'scriptwriter',
  'actor',
  'critic',
  'author',
];

/** The text of each workflow of the library (the two ready-made ones are shortened copies of docs/27). */
export const SAMPLE_WORKFLOW_YAMLS: Readonly<Record<string, string>> = {
  'pr-review':
    [
      '# pr-review (docs/27): the pull request of someone else gets a review, published as a',
      '# comment only after the approval.',
      'id: pr-review',
      'version: 1.0.0',
      "engine: '>=1 <2'",
      "description: 'A pull request of someone else gets a review, published as a comment after approval.'",
      'inputs:',
      '  pr: { type: number }',
      'triggers:',
      '  - { type: code_host.pr_opened }',
      'nodes:',
      '  read: { step: fetch_pr }',
      '  review:',
      '    step: agent',
      '    role: critic',
      '    params:',
      '      context: pr',
      "      prompt: 'Review the pull request below as the Critic: say what is wrong, what is risky and what is good. Change no code. Answer with the review as the summary.'",
      '      timeout: 30m',
      '  ask:',
      '    step: approval',
      '    params:',
      '      prompt: "Comment this review on the pull request?\\n\\n${nodes.review.summary}"',
      '      timeout: 24h',
      '      on_timeout: stop',
      "  post: { step: comment, params: { target: pr, body: '${nodes.review.summary}' } }",
      'edges:',
      '  - read -> review when output.state == "open"',
      '  - read -> done',
      '  # [example] the review only reaches the comment after the approval',
      '  - review -> ask',
      '  - ask -> post when output.approved',
      '  - ask -> cancelled',
      '  - post -> done',
    ].join('\n') + '\n',
  'ci-fix':
    [
      '# ci-fix (docs/27): the pull request with a red CI gets the fix, pushed to its branch',
      '# only after the approval.',
      'id: ci-fix',
      'version: 1.0.0',
      "engine: '>=1 <2'",
      "description: 'A pull request whose CI failed gets the log read and a fix pushed to its own branch, after the approval.'",
      'inputs:',
      '  pr: { type: number }',
      'triggers:',
      '  - { type: code_host.ci_failed }',
      'nodes:',
      '  log: { step: fetch_ci_log }',
      '  fix:',
      '    step: run_play',
      '    params:',
      '      from: ci_log',
      "      instructions: 'The CI of the pull request below failed. Find the cause in the log and fix it. The fix is pushed to the branch of the pull request after the approval of the Producer.'",
      '      delivery: hold',
      '      base: pr',
      '      timeout: 4h',
      '  ask:',
      '    step: approval',
      '    params:',
      '      prompt: "Push this fix to the branch of the pull request?\\n\\n${nodes.fix.summary}"',
      '      timeout: 24h',
      '      on_timeout: stop',
      '  push: { step: push_play, params: { play: fix, target: pr_branch } }',
      "  reply: { step: comment, params: { target: pr, body: '${nodes.push.summary}' } }",
      'edges:',
      '  - log -> fix when output.failed',
      '  - log -> done',
      '  - fix -> ask when output.held',
      '  - fix -> done',
      '  - ask -> push when output.approved',
      '  - ask -> cancelled',
      '  - push -> reply',
      '  - reply -> done',
    ].join('\n') + '\n',
  'revisao-rapida':
    [
      'id: revisao-rapida',
      'version: 0.4.1',
      "engine: '>=1 <2'",
      'nodes:',
      "  autor: { step: agent, role: author, params: { prompt: 'Write the draft.' } }",
      "  revisor: { step: agent, role: reviewer, params: { prompt: 'Review the draft.' } }",
      'edges:',
      '  - autor -> revisor',
      '  - revisor -> done',
    ].join('\n') + '\n',
};

/** The text of a library row the mockup has no YAML for: the smallest valid one. */
export function sampleWorkflowStub(id: string, version: string): string {
  return `id: ${id}\nversion: ${version}\nengine: '>=1 <2'\nnodes:\n  inicio: { step: fetch_issue }\nedges:\n  - inicio -> done\n`;
}

/** A line of the shortcuts tab in the mockup: the id of the text and the keys, one box for each. */
export interface SampleShortcutRow {
  readonly id: string;
  readonly keys: readonly string[];
}

/** The groups of the shortcuts tab in the `sample` data mode, as the mockup draws them (`atalhos`). */
export const SAMPLE_SHORTCUTS: readonly {
  readonly id: string;
  readonly rows: readonly SampleShortcutRow[];
}[] = [
  {
    id: 'layout',
    rows: [
      { id: 'sidebar', keys: ['Ctrl', 'B'] },
      { id: 'work', keys: ['Ctrl', '.'] },
      { id: 'closeWork', keys: ['Ctrl', '\\'] },
      { id: 'layout', keys: [] },
    ],
  },
  {
    id: 'navigation',
    rows: [
      { id: 'palette', keys: ['Ctrl', 'K'] },
      { id: 'shortcuts', keys: ['Ctrl', '/'] },
      { id: 'close', keys: ['Esc'] },
    ],
  },
  {
    id: 'tabs',
    rows: [
      { id: 'terminal', keys: [] },
      { id: 'browser', keys: [] },
      { id: 'changes', keys: [] },
      { id: 'files', keys: [] },
    ],
  },
  {
    id: 'chat',
    rows: [
      { id: 'send', keys: ['Enter'] },
      { id: 'queue', keys: ['Ctrl', 'Enter'] },
      { id: 'modelMenu', keys: ['Ctrl', 'Shift', '.'] },
      { id: 'effortMenu', keys: ['Ctrl', 'Shift', 'E'] },
      { id: 'newline', keys: ['Shift', 'Enter'] },
      { id: 'dictate', keys: ['Ctrl', 'D'] },
      { id: 'attach', keys: ['Ctrl', 'U'] },
      { id: 'director', keys: ['Alt', 'M'] },
      { id: 'fork', keys: ['Ctrl', 'Alt', 'O'] },
      { id: 'stop', keys: ['Esc'] },
      { id: 'editLast', keys: ['Esc', 'Esc'] },
    ],
  },
];

/**
 * A line of the command palette in the `sample` data mode, as the mockup lists it (`commands()`,
 * 9b of app.html). `group` and `title` are catalog keys; `keys` is the label of the keys at the
 * right (`Ctrl+B`); `tab` opens that tab of the web and `action` runs that action of the registry;
 * a line with neither is only drawn, as the mockup's own demo-only commands. The `api` mode lists
 * the registry of the client instead (P10).
 */
export interface SamplePaletteLine {
  readonly id: string;
  readonly section: 'screens' | 'commands';
  readonly group: string;
  readonly title: string;
  readonly keys: string;
  readonly tab?: string;
  readonly action?: string;
}

const GROUP_OPEN = 'palette.groupScreens';
const GROUP_LAYOUT = 'palette.sample.groups.layout';
const GROUP_APPEARANCE = 'palette.sample.groups.appearance';
const GROUP_CHAT = 'palette.sample.groups.chat';
const GROUP_HELP = 'palette.sample.groups.help';
const GROUP_SETUP = 'palette.groupSetup';

/** One "Abrir" line: the title is the tab's own name. */
function openLine(id: string, tab: string, keys = ''): SamplePaletteLine {
  return { id, section: 'screens', group: GROUP_OPEN, title: `tabs.${tab}`, keys, tab };
}

function commandLine(
  id: string,
  group: string,
  title: string,
  keys = '',
  action?: string,
): SamplePaletteLine {
  return action === undefined
    ? { id, section: 'commands', group, title, keys }
    : { id, section: 'commands', group, title, keys, action };
}

export const SAMPLE_PALETTE: readonly SamplePaletteLine[] = [
  openLine('tabs.open.overview', 'overview'),
  openLine('tabs.open.trajectories', 'trajectories'),
  openLine('tabs.open.usage', 'usage'),
  openLine('sample.open.terminal', 'terminal'),
  openLine('sample.open.browser', 'browser'),
  openLine('sample.open.changes', 'changes'),
  openLine('tabs.openFiles', 'files'),
  {
    id: 'sample.open.sideChat',
    section: 'screens',
    group: GROUP_OPEN,
    title: 'palette.sample.sideChat',
    keys: '',
  },
  openLine('tabs.open.agenda', 'agenda'),
  openLine('tabs.openOrders', 'orders'),
  openLine('sample.open.workflows', 'workflows'),
  openLine('tabs.open.bundles', 'bundles'),
  openLine('tabs.open.direct', 'direct'),
  openLine('sample.open.daemons', 'daemons'),
  openLine('help.show', 'shortcuts', 'Ctrl+/'),
  openLine('tabs.open.settings', 'settings'),
  openLine('tabs.open.plugins', 'plugins'),
  commandLine(
    'layout.toggleSidebar',
    GROUP_LAYOUT,
    'palette.sample.sidebar',
    'Ctrl+B',
    'layout.toggleSidebar',
  ),
  commandLine(
    'layout.togglePanel',
    GROUP_LAYOUT,
    'palette.sample.panel',
    'Ctrl+.',
    'layout.togglePanel',
  ),
  commandLine('sample.layout.normal', GROUP_LAYOUT, 'palette.sample.layoutNormal'),
  commandLine('sample.layout.split', GROUP_LAYOUT, 'palette.sample.layoutSplit'),
  commandLine('sample.layout.chatRight', GROUP_LAYOUT, 'palette.sample.layoutChatRight'),
  commandLine('sample.theme', GROUP_APPEARANCE, 'palette.sample.theme'),
  commandLine('chat.dictate', GROUP_CHAT, 'palette.sample.dictate', 'Ctrl+D', 'chat.dictate'),
  commandLine('sample.chat.attach', GROUP_CHAT, 'palette.sample.attach', 'Ctrl+U'),
  commandLine('sample.chat.director', GROUP_CHAT, 'palette.sample.director', 'Alt+M'),
  commandLine('sample.chat.fork', GROUP_CHAT, 'palette.sample.fork', 'Ctrl+Alt+O'),
  commandLine('sample.chat.sideChat', GROUP_CHAT, 'palette.sample.sideChatOpen'),
  commandLine('sample.chat.clearQueue', GROUP_CHAT, 'palette.sample.clearQueue'),
  commandLine('sample.chat.clearMarks', GROUP_CHAT, 'palette.sample.clearMarks'),
  // The screen "Sobre o OTheater" (Phase 13, P12), as `help.about` of the registry. [proposta]
  commandLine('help.about', GROUP_HELP, 'about.title', '', 'help.about'),
  commandLine('setup:wizard', GROUP_SETUP, 'setup.palette.wizard'),
  commandLine('setup:project', GROUP_SETUP, 'palette.sample.newProject'),
];

/** A client the setup assistant says it found, as the mockup lists it (`AS.clientes`): the name and the version. */
export interface SampleWizardClient {
  readonly client: string;
  readonly name: string;
  readonly version: string;
}

/** The versions of the official clients in the assistant's first step (`sample` mode; the daemon says them in `api`). */
export const SAMPLE_WIZARD_CLIENTS: readonly SampleWizardClient[] = [
  { client: 'claude-code', name: 'Claude Code', version: '2.3.0' },
  { client: 'codex', name: 'Codex', version: '0.9.1' },
  { client: 'opencode', name: 'OpenCode', version: '1.4.2' },
];
