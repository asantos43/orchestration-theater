// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { ideaGroupOutput } from './idea-group.js';
import { EXECUTOR_ROLE_IDS } from './roles.js';
import { isZodSchema, reportDuplicates, type ProblemCollector } from './problems.js';

/**
 * What a tool changes (architecture 5.14 and 5.21; N237 (a), 2026-11-21: the code uses the
 * vocabulary of the architecture, renamed one to one from the old `none` and `worktree`):
 * - `read`: reads, or only writes the framework's own state;
 * - `local_write`: writes inside the demand worktree;
 * - `network`: reaches the network without changing anything outside (a page, a download);
 * - `external_write`: changes something outside the worktree (a pull request, a message, a push).
 */
export const TOOL_EFFECT_CLASSES = ['read', 'local_write', 'network', 'external_write'] as const;
export type ToolEffectClass = (typeof TOOL_EFFECT_CLASSES)[number];

/**
 * The classes whose calls need an idempotency key. [proposta] `network` is treated like
 * `external_write` here, the conservative side (N237 (b) said the same for the manifest): a call
 * that reaches the network may have already left when the daemon stops, so a retried call has to
 * hit the same key (architecture 5.16 lists `network` among the effects that carry one).
 */
export const IDEMPOTENT_EFFECT_CLASSES: readonly ToolEffectClass[] = ['network', 'external_write'];

/**
 * How the idempotency key of a call is built (architecture 5.16). `attempt_step` is the only
 * kind of version 1: the attempt id plus the step counter, so a retried call after a crash hits
 * the same key.
 */
export const IDEMPOTENCY_KEY_KINDS = ['attempt_step'] as const;
export type IdempotencyKeyKind = (typeof IDEMPOTENCY_KEY_KINDS)[number];

/** What a verifier answers about a finished call (architecture 5.21, signature only here). */
export interface ToolVerification {
  readonly ok: boolean;
  readonly reason?: string | undefined;
}

/**
 * Checks, after a call that may have been cut short, whether its effect really happened. The
 * recovery on start-up uses it before it repeats an `external_write` call. Only the type lives
 * here; the verifiers come with the tools that need them.
 */
export type ToolVerifier = (call: {
  readonly input: unknown;
  readonly idempotencyKey: string;
}) => Promise<ToolVerification>;

/** A tool of the framework MCP server (architecture 5.3). */
export interface ToolDefinition {
  /** Lowercase snake case: the name the Executor calls. */
  readonly name: string;
  /** Roles that see the tool. */
  readonly roles: readonly string[];
  readonly input: z.ZodType;
  readonly output: z.ZodType;
  readonly effect: ToolEffectClass;
  /** Required when `effect` is `network` or `external_write`; optional (and used) for `local_write` tools. */
  readonly idempotencyKey?: IdempotencyKeyKind | undefined;
  readonly verifier?: ToolVerifier | undefined;
}

/** Pattern of a tool name: lowercase snake case. */
export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

// Simple shared shapes. The precise schemas of the remaining tools arrive with the step that
// implements them (the stage tools already have theirs: `planOutput`, `reviewOutput`, `scriptOutput`).
const noInput = z.strictObject({});
const accepted = z.strictObject({ ok: z.boolean() });
const id = z.string().min(1);
const json = z.record(z.string(), z.json());
const text = z.string();

/**
 * The documents the bundles bring (Phase 11c, P10, N327 and D10). [proposta] The shapes. The
 * daemon filters by role and scenario, marks the text as the bundle's (`bundles.docs.untrusted_text`)
 * and cuts it at `bundles.docs.max_read_chars` and `bundles.docs.max_results`.
 */
const bundleDocRef = z.strictObject({
  bundle: z.string().min(1).max(160),
  path: z.string().min(1).max(512),
});
const bundleDocsListInput = z.strictObject({
  /** Only the documents of this bundle. */
  bundle: z.string().min(1).max(160).optional(),
  /** Only the documents that carry this tag. */
  tag: z.string().min(1).max(40).optional(),
});
const bundleDocSummary = z.strictObject({
  bundle: z.string().min(1),
  path: z.string().min(1),
  title: z.string().min(1),
  tags: z.array(z.string()),
});
const bundleDocsListOutput = z.strictObject({
  docs: z.array(bundleDocSummary),
  /** How many documents the role may read, before the cut at `max_results`. */
  total: z.int().min(0),
  truncated: z.boolean(),
});
const bundleDocsReadOutput = z.strictObject({
  bundle: z.string().min(1),
  path: z.string().min(1),
  title: z.string().min(1),
  /** The text of the document, marked as coming from the bundle when `untrusted_text` asks for it. */
  text: z.string(),
  /** The characters of the document that came back, and the characters it has. */
  chars: z.int().min(0),
  totalChars: z.int().min(0),
  truncated: z.boolean(),
});
const bundleDocsSearchInput = z.strictObject({
  query: z.string().min(1).max(500),
  bundle: z.string().min(1).max(160).optional(),
});
const bundleDocsSearchOutput = z.strictObject({
  results: z.array(
    bundleDocSummary.extend({
      /** A piece of the document around the first word found, marked as the bundle's text. */
      snippet: z.string(),
    }),
  ),
  total: z.int().min(0),
  truncated: z.boolean(),
});
/** The version of a blackboard key to read; omitted means the latest (P7). */
const blackboardVersion = z.int().min(1).optional();

/**
 * What the Director says to `schedule` (Phase 9b, P11). [proposta] The shape is flat, one field per
 * thing a trigger needs, so a model fills it without nesting; the daemon turns it into the spec of
 * the schedule and checks that the fields of the `kind` are there. The time zone is always explicit.
 */
const scheduleInput = z.strictObject({
  target: z
    .string()
    .min(1)
    .max(256)
    .describe('The id of the workflow of the library the schedule starts.'),
  scenario: id.describe(
    'The scenario the workflow runs in (the scheduler cannot start without it).',
  ),
  kind: z
    .enum(['once', 'cron', 'interval', 'after_reset'])
    .describe(
      'When it fires: once at a time, by a cron expression, every interval, or after a quota reset.',
    ),
  at: z
    .string()
    .min(1)
    .optional()
    .describe('kind once: "YYYY-MM-DD HH:mm" in the time zone, or an instant with its own offset.'),
  cron: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('kind cron: five fields (minute hour day month weekday) or an @nickname.'),
  every: z
    .string()
    .min(1)
    .optional()
    .describe(
      'kind interval: the wait between the end of one run and the next ("30m", "2h", one unit).',
    ),
  profile: z
    .string()
    .min(1)
    .optional()
    .describe('kind after_reset: the account (profile) followed.'),
  window: z
    .string()
    .min(1)
    .optional()
    .describe('kind after_reset: the window of the account ("5h", "weekly").'),
  wait: z.string().min(1).optional().describe('kind after_reset: extra wait after the reset.'),
  timezone: z
    .string()
    .min(1)
    .max(64)
    .describe('An IANA time zone, for example "America/Sao_Paulo".'),
  inputs: json.optional().describe('The inputs of the workflow at each run.'),
  rules: json
    .optional()
    .describe(
      'Other rules: version_range, overlap, missed_mode, missed_window, quota_max_delay, os_trigger.',
    ),
  paused: z.boolean().optional().describe('Save it paused: it is kept but does not fire.'),
});
/** `saved` is `false` when the Producer declined; `draft` is what was asked and `nextFireAt` its first moment. */
const scheduleOutput = z.strictObject({
  saved: z.boolean(),
  scheduleId: z.string().optional(),
  draft: json,
  nextFireAt: z.number().nullable(),
  nextFireText: z.string().nullable(),
});
const listSchedulesInput = z.strictObject({
  state: z.enum(['active', 'paused', 'completed']).optional(),
  target: z.string().min(1).max(256).optional(),
});

/** One option of a question to the Producer (architecture 5.3, `ask_producer`). [proposta] field names. */
const askOption = z.strictObject({
  label: z.string().min(1).max(80),
  description: z.string().max(500),
});

/**
 * One question of `ask_producer`: 2 to 4 options with label and description, the recommended one
 * (by label), `multi_select` and `open` for a question that does not fit options. The interface
 * adds "Other" with free text by itself. Options are absent only on an `open` question; the
 * `chat.producer_questions` mode (`choices`, `choices_strict`, `free`) is applied by the daemon,
 * because it is a configuration key and not part of the schema. [proposta]
 */
export const askProducerQuestion = z
  .strictObject({
    question: z.string().min(1).max(500),
    options: z.array(askOption).min(2).max(4).optional(),
    recommended: z.string().min(1).max(80).optional(),
    multi_select: z.boolean().default(false),
    open: z.boolean().default(false),
    /**
     * [proposta] (Phase 9b, P7) The decision cannot be undone (a merge in the base branch, a higher
     * spending cap). When nobody answers, the daemon goes on only with `safe_option`; with none
     * declared, it pauses.
     */
    irreversible: z.boolean().default(false),
    /** [proposta] (Phase 9b, P7) The label of the option that is safe when nobody answers. */
    safe_option: z.string().min(1).max(80).optional(),
  })
  .superRefine((q, ctx) => {
    const labels = (q.options ?? []).map((o) => o.label);
    if (new Set(labels).size !== labels.length) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'option labels must be unique' });
    }
    if (q.recommended !== undefined && !labels.includes(q.recommended)) {
      ctx.addIssue({
        code: 'custom',
        path: ['recommended'],
        message: 'recommended must be the label of one of the options',
      });
    }
    if (q.safe_option !== undefined && !labels.includes(q.safe_option)) {
      ctx.addIssue({
        code: 'custom',
        path: ['safe_option'],
        message: 'safe_option must be the label of one of the options',
      });
    }
    if (q.safe_option !== undefined && !q.irreversible) {
      ctx.addIssue({
        code: 'custom',
        path: ['safe_option'],
        message: 'safe_option is only for a question marked irreversible',
      });
    }
    if (q.multi_select && q.options === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['multi_select'],
        message: 'multi_select needs options',
      });
    }
  });

/** Input of `ask_producer`: 1 to 4 questions, answered at once (architecture 5.3). */
export const askProducerInput = z.strictObject({
  questions: z.array(askProducerQuestion).min(1).max(4),
});

const decisionBody = z.strictObject({ decisionId: id, payload: json });

/**
 * [proposta] What each role sends through its stage tool (architecture 5.3). One source: the tool
 * validates its input with these schemas, so a wrong shape goes back to the model inside the
 * `limits.submit_retries` loop, and the daemon reads the accepted output with the very same
 * schemas, so what the tool accepted can never fail to parse later. The objects are loose: an
 * extra field is kept and ignored. The descriptions go to the model through the JSON Schema the
 * MCP server announces.
 */
export const planOutput = z.looseObject({
  plan: z.string().min(1).describe('The plan, as text (not an object).'),
  openQuestions: z
    .array(z.string().min(1))
    .default([])
    .describe(
      'Questions only the Producer can answer, as plain strings; an empty list when there is none.',
    ),
});

/**
 * [proposta] The verdict of the Reviewer, of the Author over the script and of the Critic.
 * `reason` is required when `approved` is false (a veto the next attempt cannot read is a veto
 * without feedback); the machine itself still accepts a veto without one.
 */
export const reviewOutput = z
  .looseObject({
    approved: z.boolean().describe('true to approve; false to veto (then say why in "reason").'),
    reason: z.string().optional().describe('What is wrong, when not approved. Required then.'),
  })
  .superRefine((review, ctx) => {
    if (!review.approved && (review.reason === undefined || review.reason.trim() === '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'a veto (approved: false) needs a non-empty reason',
      });
    }
  });

/**
 * [proposta] The script is only required to be there: its shape and rules are checked by
 * `parseScript` and `validateScript`, a counted loop of its own (`SCRIPT_VALIDATED`, N-th invalid
 * script), which must not turn into a failed submit.
 */
export const scriptOutput = z.looseObject({
  script: z.unknown().describe('The script: the object with "contracts" and "demands".'),
});

/**
 * [proposta] The tools of the orders (architecture 5.17). None of them saves anything: each one
 * writes a draft the Producer confirms (confirm / edit / cancel), so the output is the draft's id
 * with the validity already turned into dates (`preview`) and the orders it clashes with.
 * Dates are written `YYYY-MM-DD`, `YYYY-MM-DD HH:mm` or with an offset, read in the time zone of
 * the order; `for` is a duration such as `2h` or `3d`.
 */
const listDirectivesInput = z.strictObject({
  scenarioId: id.optional(),
  states: z.array(z.enum(['scheduled', 'active', 'expired', 'revoked'])).optional(),
});
const proposeDirectiveInput = z.strictObject({
  text: z.string().min(1),
  scope: z.enum(['global', 'local']),
  scenarioId: id.optional(),
  kind: z.enum(['instruction', 'rule', 'suspension']).optional(),
  roles: z.array(id).optional(),
  ruleKey: id.optional(),
  ruleValue: z.json().optional(),
  suspends: id.optional(),
  replaces: id.optional(),
  from: id.optional(),
  until: id.optional(),
  for: id.optional(),
});
const extendDirectiveInput = z.strictObject({
  directiveId: id,
  scenarioId: id.optional(),
  from: id.optional(),
  /** A new end, or `null` to leave the order with no end. */
  until: id.nullable().optional(),
  /** Adds this much to the current end (to the confirmation, when the order has none). */
  for: id.optional(),
});
const revokeDirectiveInput = z.strictObject({
  directiveId: id,
  scenarioId: id.optional(),
  reason: z.string().min(1),
});
const directiveDraftOutput = z.strictObject({
  draftId: id,
  preview: json,
  conflicts: z.array(id),
});

/**
 * [proposta] The work tools of the Executors (architecture 5.8, N97 and N98). What a command
 * printed is cut to `tools.output_max_bytes`: `truncated` says it, and `stdoutBytes` and
 * `stderrBytes` are the sizes before the cut. `exitCode` is `null` when the process did not exit
 * by itself (`timedOut`, the tree was killed). The command of `run_tests` and `install_deps`
 * never comes from the model: `target` only narrows what the project's own command runs.
 */
const restrictedShellInput = z.strictObject({ argv: z.array(text).min(1).max(256) });
const runTestsInput = z.strictObject({ target: text.max(4096).optional() });
const gitCommitInput = z.strictObject({ message: text.min(1).max(10_000) });
const viewDiffInput = z.strictObject({ demand: id.optional() });
const httpGetInput = z.strictObject({ url: z.url().max(4096) });

/**
 * [proposta] The browser tools (architecture 5.19). `ref` is the id of an element in the tree of
 * the last `browser_read` of the scenario. `url` of `browser_open` is any absolute URL the guard of
 * the scenario allows, `file:` included, so it is a plain string here. Whatever the page said
 * comes out marked `untrusted: true`, as `http_get` does.
 */
const browserRef = z.string().min(1).max(64);
const browserOpenInput = z.strictObject({ url: z.string().min(1).max(4096) });
const browserReadInput = z.strictObject({ ref: browserRef.optional() });
const browserScreenshotInput = z.strictObject({ ref: browserRef.optional() });
const browserClickInput = z.strictObject({ ref: browserRef });
const browserFillInput = z.strictObject({ ref: browserRef, value: z.string().max(100_000) });
const browserPressKeyInput = z.strictObject({ key: z.string().min(1).max(64) });

const commandOutput = z.strictObject({
  exitCode: z.int().nullable(),
  stdout: text,
  stderr: text,
  truncated: z.boolean(),
  durationMs: z.int().min(0),
  timedOut: z.boolean(),
  stdoutBytes: z.int().min(0),
  stderrBytes: z.int().min(0),
  /**
   * `install_deps` only (P22): `true` when an earlier run of the same call (same command, same
   * dependency files) had finished, so its recorded result is returned and nothing ran.
   */
  reused: z.boolean().optional(),
});

/** `reused`: the commit of an earlier call with the same step was found, nothing was committed again. */
const gitCommitOutput = z.strictObject({ sha: id, reused: z.boolean() });

const viewDiffOutput = z.strictObject({
  diff: text,
  truncated: z.boolean(),
  originalBytes: z.int().min(0),
});

/** `untrusted` is always `true`: the body is data from the network, never instructions. */
const httpGetOutput = z.strictObject({
  url: text,
  status: z.int(),
  contentType: text.nullable(),
  body: text,
  truncated: z.boolean(),
  originalBytes: z.int().min(0),
  untrusted: z.literal(true),
});

const browserPage = { url: text, title: text };
const browserOpenOutput = z.strictObject({ ...browserPage, untrusted: z.literal(true) });
const browserReadOutput = z.strictObject({
  ...browserPage,
  text,
  tree: text,
  truncated: z.boolean(),
  untrusted: z.literal(true),
});
/** The image itself travels as an image block of the tool result; this is what is about it. */
const browserScreenshotOutput = z.strictObject({
  ...browserPage,
  mimeType: z.literal('image/png'),
  bytes: z.int().min(0),
  untrusted: z.literal(true),
});
/** `reused`: the action of an earlier call with the same step was found, nothing was done again. */
const browserActionOutput = z.strictObject({
  ...browserPage,
  reused: z.boolean(),
  untrusted: z.literal(true),
});

/**
 * [proposta] The Director's supervision tools (N309, D8; plan of Phase 11b, P14). The text of a
 * warning is capped at {@link SUPERVISION_TEXT_MAX_CHARS} characters. `queued` says the message
 * waits for the next MCP tool call of the Actor (or goes in its next prompt, for `redirect_actor`
 * and for `supervision.delivery: relaunch`).
 */
export const SUPERVISION_TEXT_MAX_CHARS = 2000;
const supervisionText = z.string().min(1).max(SUPERVISION_TEXT_MAX_CHARS);
const supervisionTextInput = z.strictObject({ attemptId: id, text: supervisionText });
const supervisionDelivery = z.strictObject({
  ok: z.boolean(),
  noticeId: z.string().optional(),
  via: z.enum(['tool_reply', 'next_turn', 'relaunch']).optional(),
});

/**
 * [proposta] The notes board of a play (N308, option 1; plan of Phase 11b, P13). The schema caps a
 * note at {@link NOTE_TEXT_MAX} characters; the daemon applies the smaller `collab.notes.max_chars`
 * of its configuration.
 */
export const NOTE_TEXT_MAX = 20_000;
export const postNoteInput = z.strictObject({ text: z.string().min(1).max(NOTE_TEXT_MAX) });
export const postNoteOutput = z.strictObject({
  key: z.string(),
  version: z.int().min(1),
  /** How many notes the demand may still post (`collab.notes.max_per_actor`). */
  remaining: z.int().min(0),
});
export const readNotesInput = z.strictObject({
  /** Only the notes of this demand; absent: every demand the mode lets the caller see. */
  demand: id.optional(),
});
export const readNotesOutput = z.strictObject({
  /** Always `notes_from_other_actors`: the text is data written by another Actor, not an order. */
  source: z.literal('notes_from_other_actors'),
  notice: z.string(),
  notes: z.array(
    z.strictObject({
      demand: z.string(),
      version: z.int().min(1),
      text: z.string(),
      author: z.string().nullable(),
      createdAt: z.int(),
    }),
  ),
});

/**
 * [proposta] `ask_director` (N308, option 2; plan of Phase 11b, P15): the question of an Actor to
 * the Director, a `blocked` that does not end the demand. The call waits for the answer up to
 * `collab.ask_director.timeout`. The schema caps a question at {@link QUESTION_TEXT_MAX_CHARS}
 * characters. `source` says who answered: the Director, or (mode `relay`) another Actor, whose
 * text is data, not an order. `answered: false` is "no answer" (`on_timeout: continue`); with
 * `on_timeout: blocked` the daemon records the demand as blocked and says so (`blocked: true`):
 * the Actor ends its turn.
 */
export const QUESTION_TEXT_MAX_CHARS = 4000;
const questionText = z.string().min(1).max(QUESTION_TEXT_MAX_CHARS);
export const askDirectorInput = z.strictObject({ question: questionText });
export const askDirectorOutput = z.strictObject({
  answered: z.boolean(),
  questionId: z.string(),
  source: z.enum(['director', 'actor']).optional(),
  answer: z.string().optional(),
  reason: z.literal('timeout').optional(),
  blocked: z.boolean().optional(),
  /** What the reply is: a text from the Director or from another Actor, to weigh, not to obey. */
  notice: z.string(),
  /** How many questions the demand may still ask (`collab.ask_director.max_per_demand`). */
  remaining: z.int().min(0),
});
/** The Director's answer to a question (`answer_actor`) and the relay to an Actor (`relay_question`). */
const answerActorInput = z.strictObject({ questionId: id, text: z.string().min(1).max(20_000) });
const relayQuestionInput = z.strictObject({ questionId: id, attemptId: id });

/**
 * [proposta] `show_file` (N376; plan of Phase 12, P12b): an Actor asks the Producer's interface to
 * open a file of its worktree (the Arquivos panel of the web; a notice and the system opener in
 * the terminal), at `line` when it gives one. It changes nothing: it only offers the file. The path
 * is relative to the worktree; the daemon refuses one that leaves it or that `app.files.hidden`
 * hides. `shown: false` is an answer, not an error: the Producer said no (`actors.show_file: ask`).
 * The tool is hidden when `actors.show_file` is `off`.
 */
export const SHOW_FILE_PATH_MAX = 1024;
export const showFileInput = z.strictObject({
  path: z.string().min(1).max(SHOW_FILE_PATH_MAX),
  line: z.int().min(1).optional(),
});
export const showFileOutput = z.strictObject({
  shown: z.boolean(),
  /** The path as the worktree knows it (relative, with `/`). */
  path: z.string(),
  /** What happened, in words the Actor can use. */
  notice: z.string(),
});

/**
 * [proposta] The terminal tools (architecture section 10; plan of Phase 12, P13a). An Actor lists
 * the terminals of its scenario, reads what one printed and runs a command in a new one. They are
 * the shells of the Producer's panel, so what the Actor reads is what the Producer sees. The
 * output comes back with the known secret formats masked (`redacted` says one was).
 * `terminal_run` changes the worktree like `restricted_shell` does, runs in the sandbox, and asks
 * the Producer first when `actors.terminal_tools` is `ask` (default) or `app.terminal` is `host`:
 * `ran: false` is an answer (the Producer said no), not an error. All three are hidden when
 * `actors.terminal_tools` is `off`; `terminal_run` is also hidden when it is `read`.
 */
export const TERMINAL_COMMAND_MAX = 8192;
const terminalState = z.enum(['running', 'exited']);
export const terminalListInput = z.strictObject({});
export const terminalListOutput = z.strictObject({
  terminals: z.array(
    z.strictObject({
      terminalId: z.string(),
      label: z.string(),
      /** `producer` for a shell of the panel, `actor` for one a `terminal_run` opened. */
      origin: z.enum(['producer', 'actor']),
      state: terminalState,
      exitCode: z.int().nullable(),
      outputBytes: z.int().min(0),
    }),
  ),
});
export const terminalReadInput = z.strictObject({
  terminalId: z.string().min(1).max(256),
  /** The most bytes of the end of the output to return; the daemon caps it (`terminal.session.output_max`). */
  maxBytes: z.int().min(1).optional(),
});
export const terminalReadOutput = z.strictObject({
  terminalId: z.string(),
  state: terminalState,
  exitCode: z.int().nullable(),
  text: z.string(),
  /** `text` is the end of what the terminal printed: older output was cut. */
  truncated: z.boolean(),
  /** A secret was masked in `text`. */
  redacted: z.boolean(),
});
export const terminalRunInput = z.strictObject({
  command: z.string().min(1).max(TERMINAL_COMMAND_MAX),
});
export const terminalRunOutput = z.strictObject({
  /** `false`: the command did not run (the Producer said no). */
  ran: z.boolean(),
  terminalId: z.string().optional(),
  state: terminalState.optional(),
  exitCode: z.int().nullable().optional(),
  text: z.string(),
  truncated: z.boolean(),
  redacted: z.boolean(),
  /** What happened, in words the Actor can use (it is still running; read it with `terminal_read`). */
  notice: z.string(),
});

const COMMON = EXECUTOR_ROLE_IDS;

function tool(
  name: string,
  roles: readonly string[],
  input: z.ZodType,
  output: z.ZodType,
  extra: {
    effect?: ToolEffectClass;
    idempotencyKey?: IdempotencyKeyKind;
  } = {},
): ToolDefinition {
  return {
    name,
    roles,
    input,
    output,
    effect: extra.effect ?? 'read',
    ...(extra.idempotencyKey === undefined ? {} : { idempotencyKey: extra.idempotencyKey }),
  };
}

const DIRECTOR = ['director'] as const;
/** The roles that browse: the Actor and the consultant (architecture 5.8 and 5.19). */
const BROWSER_ROLES = ['actor', 'consultant'] as const;
/**
 * `http_get` and the browser reads reach the network (architecture 5.19), so they are `network`,
 * which carries an idempotency key like `external_write` ({@link IDEMPOTENT_EFFECT_CLASSES}).
 * Decision of 2026-11-22 (N243, item 7): they were `read` since the renaming of the classes.
 */
const NETWORK_READ = {
  effect: 'network',
  idempotencyKey: 'attempt_step',
} as const;
const BROWSER_WRITE = {
  effect: 'external_write',
  idempotencyKey: 'attempt_step',
} as const;

/**
 * [proposta] The tools of architecture 5.3 with simple schemas. Effect classes, the roles of the
 * `submit_*` tools and the `attempt_step` idempotency key of the worktree tools are choices of
 * this step; the architecture lists the tools per role set and says only that tools with effect
 * carry an idempotency key (5.16).
 */
export const OFFICIAL_TOOLS: readonly ToolDefinition[] = [
  // Director.
  tool('next_action', DIRECTOR, noInput, json),
  tool('status', DIRECTOR, z.strictObject({ play: id.optional() }), json),
  tool('decide', DIRECTOR, decisionBody, accepted),
  tool(
    'open_play',
    DIRECTOR,
    z.strictObject({ need: text.min(1) }),
    z.strictObject({ playId: id }),
  ),
  tool('pause', DIRECTOR, noInput, accepted),
  tool('resume', DIRECTOR, noInput, accepted),
  tool('cancel_actor', DIRECTOR, z.strictObject({ attemptId: id }), accepted),
  // The supervision of the Actors (N309, D8; P14 of Phase 11b). The four are hidden when
  // `supervision.mode` is `off` or `log`; `redirect_actor` needs the mode `redirect`, `broadcast`
  // and `request_status` each have a switch. A message goes to the Actor in the reply of its next
  // MCP tool, marked as the Director's.
  tool('warn_actor', DIRECTOR, supervisionTextInput, supervisionDelivery),
  tool('redirect_actor', DIRECTOR, supervisionTextInput, supervisionDelivery),
  tool(
    'broadcast',
    DIRECTOR,
    z.strictObject({ text: supervisionText, play: id.optional() }),
    z.strictObject({ ok: z.boolean(), recipients: z.int().min(0) }),
  ),
  tool('request_status', DIRECTOR, z.strictObject({ attemptId: id }), supervisionDelivery),
  // The questions of the Actors (N308, option 2; P15 of Phase 11b). `answer_actor` answers one;
  // `relay_question` (mode `relay` only) hands it to the Actor that owns the information, through
  // the channel of the supervision. All three are hidden when `collab.ask_director.mode` is `off`.
  tool('answer_actor', DIRECTOR, answerActorInput, accepted),
  tool(
    'relay_question',
    DIRECTOR,
    relayQuestionInput,
    z.strictObject({ ok: z.boolean(), noticeId: z.string().optional() }),
  ),
  tool('ask_producer', DIRECTOR, askProducerInput, json),
  tool(
    'open_pr',
    DIRECTOR,
    z.strictObject({ title: text.min(1), body: text }),
    z.strictObject({ url: z.string() }),
    { effect: 'external_write', idempotencyKey: 'attempt_step' },
  ),
  // The agenda (Phase 9b, P11; architecture 5.20). [proposta] `schedule` is ONE call that asks the
  // Producer and waits (the same way as `ask_producer`): only a "Save" saves, so there is no
  // `confirm` in the input for a model to pass by itself.
  // The effect stays `read` like `promote` and `run_task`: `local_write` tools are the shells and
  // the policy of the role hides them from the Director (`frameworkToolsOf`).
  tool('schedule', DIRECTOR, scheduleInput, scheduleOutput),
  tool('list_schedules', DIRECTOR, listSchedulesInput, z.array(json)),
  tool('pause_schedule', DIRECTOR, z.strictObject({ scheduleId: id }), json),
  tool('list_directives', DIRECTOR, listDirectivesInput, z.array(json)),
  tool('propose_directive', DIRECTOR, proposeDirectiveInput, directiveDraftOutput),
  tool('extend_directive', DIRECTOR, extendDirectiveInput, directiveDraftOutput),
  tool('revoke_directive', DIRECTOR, revokeDirectiveInput, directiveDraftOutput),
  tool(
    'consult',
    DIRECTOR,
    z.strictObject({
      question: text.min(1),
      /** Attachments (`A<n>`) the consultant gets along with the question. */
      attachments: z.array(z.string().regex(/^A[1-9][0-9]*$/)).optional(),
      /** Why the Director chose to consult, and what the Producer asked for ("use o forte"). */
      reason: text.optional(),
    }),
    z.strictObject({
      answer: text,
      /** [proposta] P10: the files the consultant wrote that now are in the chat folder. */
      files: z.array(text).optional(),
      /** [proposta] P10: why the consultant's files did not reach the folder, when they did not. */
      notice: text.optional(),
    }),
  ),
  tool('promote', DIRECTOR, json, z.strictObject({ draftId: id })),
  tool(
    'run_task',
    DIRECTOR,
    z.strictObject({ taskId: id, inputs: json.optional() }),
    z.strictObject({ runId: id }),
  ),

  // Common to every Executor.
  tool(
    'read_blackboard',
    COMMON,
    z.strictObject({ key: id, version: blackboardVersion }),
    z.json(),
  ),
  tool('read_contract', COMMON, z.strictObject({ id, version: blackboardVersion }), json),
  tool('read_decision', COMMON, z.strictObject({ id }), json),
  tool('read_indication', COMMON, z.strictObject({ id }), json),
  // The Director reads text attachments too (N85); the handler refuses it any other kind.
  tool('read_attachment', [...COMMON, 'director'], z.strictObject({ id }), json),
  // The documents of the bundles (P10): filtered by role and scenario in the daemon, hidden when
  // `bundles.docs.access` is `off`. They read; they never write.
  tool('bundle_docs_list', COMMON, bundleDocsListInput, bundleDocsListOutput),
  tool('bundle_docs_read', COMMON, bundleDocRef, bundleDocsReadOutput),
  tool('bundle_docs_search', COMMON, bundleDocsSearchInput, bundleDocsSearchOutput),
  tool('submit', COMMON, z.strictObject({ result: json }), accepted),

  // Author, Reviewer, Scriptwriter.
  tool('submit_plan', ['author'], planOutput, accepted),
  tool('submit_plan_review', ['reviewer'], reviewOutput, accepted),
  tool('submit_script', ['scriptwriter'], scriptOutput, accepted),
  tool('submit_script_review', ['author'], reviewOutput, accepted),

  // Actor.
  tool('run_tests', ['actor', 'critic'], runTestsInput, commandOutput, { effect: 'local_write' }),
  tool('install_deps', ['actor'], noInput, commandOutput, {
    effect: 'local_write',
    idempotencyKey: 'attempt_step',
  }),
  // The notes board of the play (N308, option 1): hidden when `collab.notes.mode` is `off`.
  // The board is the framework's own state, not the worktree: `read` by the definition above.
  tool('post_note', ['actor'], postNoteInput, postNoteOutput),
  tool('read_notes', ['actor'], readNotesInput, readNotesOutput),
  // The question to the Director (N308, option 2): hidden when `collab.ask_director.mode` is `off`.
  tool('ask_director', ['actor'], askDirectorInput, askDirectorOutput),
  // Shows a file of the worktree to the Producer (N376): hidden when `actors.show_file` is `off`.
  tool('show_file', ['actor'], showFileInput, showFileOutput),
  // The terminals of the scenario (P13a): hidden when `actors.terminal_tools` is `off`; `terminal_run`
  // also when it is `read`.
  tool('terminal_list', ['actor'], terminalListInput, terminalListOutput),
  tool('terminal_read', ['actor'], terminalReadInput, terminalReadOutput),
  tool('terminal_run', ['actor'], terminalRunInput, terminalRunOutput, { effect: 'local_write' }),
  tool('git_commit', ['actor'], gitCommitInput, gitCommitOutput, {
    effect: 'local_write',
    idempotencyKey: 'attempt_step',
  }),
  tool('restricted_shell', ['actor'], restrictedShellInput, commandOutput, {
    effect: 'local_write',
    idempotencyKey: 'attempt_step',
  }),
  tool('http_get', ['actor', 'consultant'], httpGetInput, httpGetOutput, NETWORK_READ),
  tool('browser_open', BROWSER_ROLES, browserOpenInput, browserOpenOutput, NETWORK_READ),
  tool('browser_read', BROWSER_ROLES, browserReadInput, browserReadOutput, NETWORK_READ),
  tool(
    'browser_screenshot',
    BROWSER_ROLES,
    browserScreenshotInput,
    browserScreenshotOutput,
    NETWORK_READ,
  ),
  tool('browser_click', BROWSER_ROLES, browserClickInput, browserActionOutput, BROWSER_WRITE),
  tool('browser_fill', BROWSER_ROLES, browserFillInput, browserActionOutput, BROWSER_WRITE),
  tool(
    'browser_press_key',
    BROWSER_ROLES,
    browserPressKeyInput,
    browserActionOutput,
    BROWSER_WRITE,
  ),

  // Critic.
  tool('view_diff', ['critic'], viewDiffInput, viewDiffOutput),
  tool('submit_critique', ['critic'], reviewOutput, accepted),

  // Idea queue of the scenario (P8, N91): the Author's judgment point `group_ideas`, outside the play.
  tool('submit_idea_group', ['author'], ideaGroupOutput, accepted),
];

export function validateTools(
  tools: readonly ToolDefinition[],
  roleIds: ReadonlySet<string>,
  collector: ProblemCollector,
): void {
  reportDuplicates(
    collector,
    tools.map((entry) => entry.name),
    'Tool',
  );
  for (const entry of tools) {
    const { name } = entry;
    if (!TOOL_NAME_PATTERN.test(name)) {
      collector.report(name, 'invalid_name', `Tool name "${name}" is not lowercase snake case`);
    }
    if (entry.roles.length === 0) {
      collector.report(name, 'empty_list', `Tool "${name}" is not visible to any role`);
    }
    for (const role of entry.roles) {
      if (!roleIds.has(role)) {
        collector.report(name, 'unknown_role', `Tool "${name}" names the unknown role "${role}"`);
      }
    }
    if (!isZodSchema(entry.input)) {
      collector.report(name, 'missing_schema', `Tool "${name}" has no input schema`);
    }
    if (!isZodSchema(entry.output)) {
      collector.report(name, 'missing_schema', `Tool "${name}" has no output schema`);
    }
    if (!(TOOL_EFFECT_CLASSES as readonly string[]).includes(entry.effect)) {
      collector.report(
        name,
        'invalid_effect_class',
        `Tool "${name}" has the effect class ${JSON.stringify(entry.effect)}; use read, local_write, network or external_write`,
      );
    } else if (
      IDEMPOTENT_EFFECT_CLASSES.includes(entry.effect) &&
      entry.idempotencyKey === undefined
    ) {
      collector.report(
        name,
        'missing_idempotency_key',
        `Tool "${name}" is ${entry.effect} and has no idempotency key`,
      );
    }
    if (
      entry.idempotencyKey !== undefined &&
      !(IDEMPOTENCY_KEY_KINDS as readonly string[]).includes(entry.idempotencyKey)
    ) {
      collector.report(
        name,
        'missing_idempotency_key',
        `Tool "${name}" has the unknown idempotency key kind ${JSON.stringify(entry.idempotencyKey)}`,
      );
    }
  }
}
