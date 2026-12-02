// SPDX-License-Identifier: MPL-2.0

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

export const SAMPLE_ATTEMPTS = ['d2', 'd3', 'd1'] as const;

/** The lines of the `edit` step (code, not translated). */
export const SAMPLE_EDIT_LINES: readonly string[] = [
  '+ export class OAuthService {',
  '+   constructor(private providers: ProviderRegistry, private users: UserRepo) {}',
  "+   authorize(provider: 'google' | 'github', state: string): URL { … }",
  '+   async callback(provider, code, state): Promise<Session> { … }',
  '+ }',
];

export interface SampleRoleRow {
  readonly id: 'director' | 'author' | 'reviewer';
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
