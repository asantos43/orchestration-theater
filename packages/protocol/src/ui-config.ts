// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { isKeyCombo } from './key-combo.js';

/**
 * Schemas of the `ui.*` keys the terminal interface reads (architecture 5.13: keymap N35,
 * clipboard N36, mouse N34, render and runtime N37; P7 of docs/18). `ui.locale` and `ui.layout`
 * stay in the daemon's `config.ts`. The defaults are the ones the architecture states; what it
 * does not state is marked [proposta]. The schemas are here, and not in the daemon, so the
 * interfaces read the same shape (`GET /v1/config`) and the daemon validates it at start-up.
 * The rule of the keys (N443, 2026-12-06): a `ui.*` key holds for the terminal interface and for the
 * web when both have the behavior (`ui.quota.show`, `ui.settingsTab.modelsAfterLogin`,
 * `ui.setup.modelPick`); a `web.*` key is only for what the web has alone.
 */

/**
 * `classic` (the default: the Ctrl keys of the mockup and of v0.7, accepted by the owner on 2026-12-01, N409;
 * inside the text box `Ctrl+B` and `Ctrl+←/→` still edit the text, N35) or `agents` (the text box keeps
 * the editing keys and the layout takes `Alt` keys).
 */
export const UI_KEYMAP_PRESETS = ['agents', 'classic'] as const;
/**
 * [proposta] `auto` applies the defaults of the environment the interface detects (macOS, `TMUX`,
 * `TERM_PROGRAM=vscode`); `none` ignores them and uses the preset as it is.
 */
export const UI_KEYMAP_ENVIRONMENTS = ['auto', 'none'] as const;
/**
 * How a key is written in the bar, the palette and the help (N35, N403; the default is accepted by
 * the owner on 2026-12-01, N409): `caret` (default) is the mockup's `^B` for Ctrl and `^←/^→` for the
 * arrows (Alt stays `Alt+S`), `plain` is `Ctrl+B` and `Alt+S`.
 */
export const UI_KEY_LABEL_STYLES = ['plain', 'caret'] as const;
export type UiKeyLabelStyle = (typeof UI_KEY_LABEL_STYLES)[number];
export const UI_CLIPBOARD_COPY_MODES = ['osc52', 'system', 'auto', 'off'] as const;
export const UI_MOUSE_MODES = ['full', 'wheel', 'off'] as const;
export const UI_KEY_RENDER_MODES = ['flush', 'throttle'] as const;
export const UI_SETUP_OPEN_MODES = ['auto', 'never'] as const;
/** `ui.setup.reviewNotes` (N324): the notes of the review folded by family of models, or all of them. */
export const UI_SETUP_REVIEW_NOTES_MODES = ['grouped', 'all'] as const;
/** `ui.setup.modelPick` (N324) [proposta]: which models of the list after a login start checked. */
export const UI_SETUP_MODEL_PICK_MODES = ['preset', 'all', 'none'] as const;
/**
 * `ui.setup.effortStart` (N449) [proposta]: the effort a model starts with when it is checked in the
 * list of models. `preset` (default) the order the client always had: the effort the preset gives
 * the model, then the one the catalog suggests, then `medium`, then the first the model takes;
 * `medium` and `high` come right after the preset's effort: a model the preset does not name starts
 * at that effort when it takes it, and one that does not take it follows the order of `preset`.
 */
export const UI_SETUP_EFFORT_START_MODES = ['preset', 'medium', 'high'] as const;
/**
 * `ui.setup.executorsInput` (N333) [proposta]: how the step "Executores" of the assistant takes the
 * Executors: `list` (default) a list of the models of each account to check, with the effort on the
 * arrow keys; `prompt` the line `<conta> <modelo> [esforço]` typed, as before.
 */
export const UI_SETUP_EXECUTORS_INPUT_MODES = ['list', 'prompt'] as const;
/**
 * `ui.setup.executorsLayout` (N335): how the step "Executores" draws the models it lists: `table`
 * (default) one row per model with the columns Marca, Modelo, Esforço, Papéis, Posição and Situação,
 * edited cell by cell; `list` the list as before, with the effort on the arrow keys.
 */
export const UI_SETUP_EXECUTORS_LAYOUT_MODES = ['table', 'list'] as const;
export const UI_INK_PATCHES = ['cache', 'grid'] as const;
export const UI_SCROLL_STEPS = ['page', 'half', 'line'] as const;
export const UI_DENSITIES = ['comfortable', 'compact'] as const;
export const UI_SIDEBAR_EDGE_MODES = ['tab', 'mouse', 'off'] as const;
/** `ui.tuiLayout.columns` (N403): `three` (default: a context column on the right) or `two` (side bar and chat, the panel on demand). */
export const UI_COLUMNS_MODES = ['two', 'three'] as const;
/** `ui.tuiLayout.contextColumn` (N403): what the third column shows. */
export const UI_CONTEXT_COLUMN_MODES = ['auto', 'changes', 'attention'] as const;
/** `ui.tuiLayout.diffView` (N403): how a diff is drawn, in the permission card and in the chat. */
export const UI_DIFF_VIEWS = ['unified', 'side_by_side'] as const;
/**
 * `ui.tuiLayout.quotaForecast` (N403, 2026-12-01): the forecast of the quota table. `linear` (default:
 * the use of the window so far, projected at the same pace), `recent` (the pace of the last hour only)
 * or `off` (no forecast: no column, no warning).
 */
export const UI_QUOTA_FORECAST_MODES = ['linear', 'recent', 'off'] as const;
export const UI_KEYBOARD_PROTOCOLS = ['auto', 'kitty', 'off'] as const;

export type UiKeymapPreset = (typeof UI_KEYMAP_PRESETS)[number];
export type UiKeymapEnvironmentMode = (typeof UI_KEYMAP_ENVIRONMENTS)[number];

/** One key combination (`Alt+S`), written as `parseKeyCombo` reads it. */
export const KeyComboTextSchema = z.string().refine(isKeyCombo, {
  message: 'expected a key combination such as Alt+S, Ctrl+Shift+Left or F1',
});

/**
 * `ui.keymap` (architecture 5.13, N35).
 * - `preset`: `classic` (default, the keys of the mockup) or `agents`;
 * - `overrides`: action id to the combination or list of combinations that replaces the preset's
 *   for that action; an empty list takes the shortcut away (the command stays in the palette).
 *   The ids belong to the registry of `@otheater/client`, which also refuses a repeated
 *   combination and warns about the list of collisions;
 * - `environment`: see {@link UI_KEYMAP_ENVIRONMENTS};
 * - `labels`: see {@link UI_KEY_LABEL_STYLES} (accepted by the owner on 2026-12-01, N409).
 */
export const UiKeymapConfigSchema = z.strictObject({
  preset: z.enum(UI_KEYMAP_PRESETS).default('classic'),
  environment: z.enum(UI_KEYMAP_ENVIRONMENTS).default('auto'),
  labels: z.enum(UI_KEY_LABEL_STYLES).default('caret'),
  overrides: z
    .record(z.string().min(1), z.union([KeyComboTextSchema, z.array(KeyComboTextSchema)]))
    .default({}),
});
export type UiKeymapConfig = z.output<typeof UiKeymapConfigSchema>;

/**
 * The presets of the keymap of the web (N39, P10 of docs/32): `claude` (new: the keys of the Claude
 * app, with Cmd on macOS), and `agents` and `classic` (the terminal's, where they make sense in a
 * browser; the actions only the web has stay in the palette there).
 */
export const APP_KEYMAP_PRESETS = ['claude', 'agents', 'classic'] as const;
export type AppKeymapPreset = (typeof APP_KEYMAP_PRESETS)[number];

/**
 * `app.keymap` (N39, P10 of docs/32): the keymap of the web and of the desktop. `preset`
 * [proposta: `claude` is the default of the web, since it is the one that follows the table of N39 to
 * the letter]; `overrides` is the same as `ui.keymap.overrides` (an action id to a combination or a
 * list, empty list takes the shortcut away), checked by the daemon against the registry of the
 * interface with the same conflict check as the terminal's.
 */
/**
 * `app.keymap.digits` (P10b, N416) [proposta]: `on` (default) keeps the keys that go to the scenario
 * of a position (Ctrl+1 to Ctrl+9, Alt+1 to Alt+9 in `agents`); `off` takes them away in every preset,
 * for a browser that keeps them for its own tabs [N: only a real browser confirms which ones do].
 */
export const APP_KEYMAP_DIGITS_MODES = ['on', 'off'] as const;
export type AppKeymapDigitsMode = (typeof APP_KEYMAP_DIGITS_MODES)[number];

export const AppKeymapConfigSchema = z.strictObject({
  preset: z.enum(APP_KEYMAP_PRESETS).default('claude'),
  digits: z.enum(APP_KEYMAP_DIGITS_MODES).default('on'),
  overrides: z
    .record(z.string().min(1), z.union([KeyComboTextSchema, z.array(KeyComboTextSchema)]))
    .default({}),
});
export type AppKeymapConfig = z.output<typeof AppKeymapConfigSchema>;

/**
 * `ui.clipboard.copy` (N36): `osc52` (default), `system` (pbcopy, wl-copy, clip.exe), `auto`
 * [proposta] (the system tool when the interface runs on this machine and finds one, OSC 52
 * otherwise, as over SSH) or `off`.
 */
export const UiClipboardConfigSchema = z.strictObject({
  copy: z.enum(UI_CLIPBOARD_COPY_MODES).default('osc52'),
});

/**
 * `ui.mouse` (N34): `full` (default), `wheel` (only the wheel) or `off`. Only `off` gives the
 * normal selection of the terminal back; in `wheel` the interface still tracks the mouse, and the
 * terminal keeps its own selection under Shift.
 */
export const UiMouseModeSchema = z.enum(UI_MOUSE_MODES);

/**
 * `ui.render` (N37). `keyRender`: `flush` (default, each key draws a frame at once) or `throttle`;
 * `maxFps`: 30, for the stream only; `coalesceMs`: 16; `memo`: on; `inkPatches`: `[cache, grid]`
 * (default) or empty; `historyWindow`: 0, off (otherwise the number of messages drawn). The ranges
 * are [proposta].
 */
export const UiRenderConfigSchema = z.strictObject({
  keyRender: z.enum(UI_KEY_RENDER_MODES).default('flush'),
  maxFps: z.int().min(1).max(240).default(30),
  coalesceMs: z.int().min(0).max(1000).default(16),
  memo: z.boolean().default(true),
  inkPatches: z
    .array(z.enum(UI_INK_PATCHES))
    .refine((list) => new Set(list).size === list.length, { message: 'repeated patch' })
    .default(['cache', 'grid']),
  historyWindow: z.int().min(0).default(0),
});

/**
 * `ui.keyboard` [proposta]: how the interface asks the terminal for a keyboard that tells more keys
 * apart. `protocol`: `auto` (default) asks the terminal if it speaks the kitty keyboard protocol
 * and turns it on only when it answers, so Shift+Enter is told from Enter; `kitty` turns it on
 * without asking (a terminal that does not know it ignores the request); `off` asks for nothing,
 * and the new line stays on Ctrl+J and Alt+Enter. The protocol is turned off again when the
 * interface ends or hands the terminal to another program.
 */
export const UiKeyboardConfigSchema = z.strictObject({
  protocol: z.enum(UI_KEYBOARD_PROTOCOLS).default('auto'),
});
export type UiKeyboardConfig = z.output<typeof UiKeyboardConfigSchema>;
export type UiKeyboardProtocol = (typeof UI_KEYBOARD_PROTOCOLS)[number];

/**
 * `ui.runtime` (N37). `maxSemiSpaceMB`: 2, the young heap of V8 (`--max-semi-space-size`).
 * `maxOldSpaceMB`: a hard cap (the process dies above it); absent by default, until the
 * measurement with the real client (P8) gives a number [proposta]. `exitGraceMs`: 2000, how long
 * the TUI process waits for its own end (the layout save on unmount) before it forces the exit; 0
 * exits at once [proposta].
 */
export const UiRuntimeConfigSchema = z.strictObject({
  maxSemiSpaceMB: z.int().min(1).default(2),
  maxOldSpaceMB: z.int().min(1).optional(),
  exitGraceMs: z.int().min(0).max(60_000).default(2000),
});

/**
 * `ui.tuiLayout` (architecture 5.13, P9 of docs/18): the measures of the screen of the terminal.
 * `sidebarWidth`: columns of the side bar open (30, as in the mockup); since N277 it is the width
 * the TUI starts with, and the one the person drags or steps to is kept in the layout preferences
 * (`LayoutPreferences.sidebarWidth`); `railWidth`: columns of the
 * rail it becomes (5); `minChatWidth` and `minPanelWidth`: the least the chat and the work panel
 * keep when the window is narrow (30 each); `chatStep`: columns one press of the width keys moves
 * the edge of the chat (2); `scrollStep`: how far the scroll keys of a list go, `page`, `half`
 * (default) or `line`; `density` (N258): `comfortable` (default) draws the margins and the alignment
 * of the mockup (a column of margin inside each frame, the sections of the panel with a blank row
 * and an indent, the tab bar and the hints in the places of the mockup), `compact` is the screen
 * as it was before (no margin); `sidebarEdge` (N277, 2026-11-22): how the border between the side bar
 * and the chat is adjusted, `tab` (default: the mouse drags it, and it is a stop of Tab where the
 * arrows change the width, as the border of the chat), `mouse` (only the drag: no stop of Tab) or
 * `off` (the width is fixed: neither drag nor keys); `columns` (N403, 2026-12-01): `three` (default:
 * the mockup's three columns: scenarios, the chat with its tab strip, and a context column; a
 * terminal too narrow for it falls back to two) or `two` (the screen as it was); `contextColumn`: what the third column shows, `changes` (the files
 * changed by the demand), `attention` (the attention queue) or `auto` (default: the queue while
 * something waits for the person, the changed files otherwise); `diffView`: `unified` (default) or
 * `side_by_side`, how a diff is drawn; `contextWidth`: columns of the context column (40); `quotaForecast`
 * (N403, 2026-12-01): `linear` (default), `recent` or `off`, the forecast of the quota table. The
 * defaults of `columns` (`three`), `contextColumn` (`auto`), `diffView` (`unified`), `contextWidth` (40)
 * and `quotaForecast` were accepted by the owner on 2026-12-01; the other ranges are [proposta].
 */
export const UiTuiLayoutConfigSchema = z.strictObject({
  sidebarWidth: z.int().min(16).max(80).default(30),
  railWidth: z.int().min(3).max(16).default(5),
  contextWidth: z.int().min(24).max(80).default(40),
  minChatWidth: z.int().min(20).max(200).default(30),
  minPanelWidth: z.int().min(20).max(200).default(30),
  chatStep: z.int().min(1).max(20).default(2),
  scrollStep: z.enum(UI_SCROLL_STEPS).default('half'),
  density: z.enum(UI_DENSITIES).default('comfortable'),
  sidebarEdge: z.enum(UI_SIDEBAR_EDGE_MODES).default('tab'),
  columns: z.enum(UI_COLUMNS_MODES).default('three'),
  contextColumn: z.enum(UI_CONTEXT_COLUMN_MODES).default('auto'),
  diffView: z.enum(UI_DIFF_VIEWS).default('unified'),
  quotaForecast: z.enum(UI_QUOTA_FORECAST_MODES).default('linear'),
});
export type UiTuiLayoutConfig = z.output<typeof UiTuiLayoutConfigSchema>;
export type UiScrollStep = (typeof UI_SCROLL_STEPS)[number];
export type UiDensity = (typeof UI_DENSITIES)[number];
export type UiSidebarEdgeMode = (typeof UI_SIDEBAR_EDGE_MODES)[number];
export type UiColumnsMode = (typeof UI_COLUMNS_MODES)[number];
export type UiContextColumnMode = (typeof UI_CONTEXT_COLUMN_MODES)[number];
export type UiDiffView = (typeof UI_DIFF_VIEWS)[number];
export type UiQuotaForecastMode = (typeof UI_QUOTA_FORECAST_MODES)[number];
// ---- The text box (N35; P10 of docs/18) ---------------------------------------------------------

/** `marker`: a long paste becomes `[Pasted text #n]` plus an attachment; `inline`: it stays in the text. */
export const UI_PASTE_MODES = ['marker', 'inline'] as const;
/** `attach`: a pasted path of an existing file becomes an attachment; `text`: it stays as text. */
export const UI_DROP_PATH_MODES = ['attach', 'text'] as const;
/** `file`: the history of the box lives in the data folder; `memory`: only while the TUI runs. */
export const UI_HISTORY_STORES = ['file', 'memory'] as const;
/** `auto`: `$VISUAL`, then `$EDITOR`; `off`: Ctrl+G does nothing but say so. */
export const UI_EDITOR_MODES = ['auto', 'off'] as const;
/**
 * The tool Ctrl+V reads an image with. `auto` picks by the system (`wl-paste` or `xclip` on Linux,
 * `osascript` on macOS, PowerShell on Windows); `off` turns the image paste off.
 */
export const UI_IMAGE_TOOLS = [
  'auto',
  'wl-paste',
  'xclip',
  'osascript',
  'powershell',
  'off',
] as const;

export type UiImageTool = (typeof UI_IMAGE_TOOLS)[number];

/**
 * `ui.input` (N35; P10). Every default and range here is [proposta], since the architecture fixes
 * the keys of the box and not these limits:
 * - `paste`: `mode` (`marker`, default), and the limit of a long paste, `lines` (10) or `chars`
 *   (2000), whichever is passed first;
 * - `dropPaths`: `attach` (default) or `text`;
 * - `history`: `store` (`file`, default) and `size`, the messages kept (500);
 * - `editor`: `auto` (default) or `off`;
 * - `maxVisibleLines`: the height of the box before it scrolls (8);
 * - `image`: the clipboard image of Ctrl+V: `tool` (`auto`), `timeoutMs` (3000) and `maxBytes`
 *   (20 MiB).
 */
export const UiInputConfigSchema = z.strictObject({
  paste: z
    .strictObject({
      mode: z.enum(UI_PASTE_MODES).default('marker'),
      lines: z.int().min(1).default(10),
      chars: z.int().min(1).default(2000),
    })
    .prefault({}),
  dropPaths: z.enum(UI_DROP_PATH_MODES).default('attach'),
  history: z
    .strictObject({
      store: z.enum(UI_HISTORY_STORES).default('file'),
      size: z.int().min(1).max(100_000).default(500),
    })
    .prefault({}),
  editor: z.enum(UI_EDITOR_MODES).default('auto'),
  maxVisibleLines: z.int().min(1).max(100).default(8),
  image: z
    .strictObject({
      tool: z.enum(UI_IMAGE_TOOLS).default('auto'),
      timeoutMs: z.int().min(100).max(60_000).default(3000),
      maxBytes: z
        .int()
        .min(1)
        .default(20 * 1024 * 1024),
    })
    .prefault({}),
});
export type UiInputConfig = z.output<typeof UiInputConfigSchema>;

// ---- The Trajectories tab (P14 of docs/18) -------------------------------------------------------

/** `none`: every step starts closed; `last`: the last step of the play starts open; `all`: every step starts open. */
export const UI_TRAJECTORY_OPEN_MODES = ['none', 'last', 'all'] as const;
export type UiTrajectoryOpenMode = (typeof UI_TRAJECTORY_OPEN_MODES)[number];

/**
 * What the Trajectories tab follows (P27 of docs/18). `latest`: whichever of the latest play and the
 * latest direct session of the scenario moved last; `play`: always the latest play; `direct`: the
 * latest direct session, and the latest play when the scenario has none. [proposta]
 */
export const UI_TRAJECTORY_FOLLOW_MODES = ['latest', 'play', 'direct'] as const;
export type UiTrajectoryFollowMode = (typeof UI_TRAJECTORY_FOLLOW_MODES)[number];

/**
 * `ui.trajectories` (architecture 5.13, P14 of docs/18): the Trajectories tab. `open`: which steps
 * (the attempts and their turns) start open, `last` by default, and a press of Enter on a step
 * flips what it started as; `keep`: how many events of a play the interface keeps to draw its
 * trajectory (5000), the oldest go first; `diff_lines`: how many lines of a demand diff the tab
 * shows (200); `follow`: what the tab follows, a play or a direct session (`latest`). The ranges and
 * defaults are [proposta].
 */
export const UiTrajectoriesConfigSchema = z.strictObject({
  open: z.enum(UI_TRAJECTORY_OPEN_MODES).default('last'),
  keep: z.int().min(100).max(100_000).default(5000),
  diff_lines: z.int().min(10).max(10_000).default(200),
  follow: z.enum(UI_TRAJECTORY_FOLLOW_MODES).default('latest'),
});
export type UiTrajectoriesConfig = z.output<typeof UiTrajectoriesConfigSchema>;

// ---- The chat of the terminal interface (P12 of docs/18) ----------------------------------------

/**
 * What the TUI does with a message the Producer sends while the Director is in a turn. `daemon`: it
 * goes at once and the daemon holds it in the prompt queue of the scenario (5.13, "Enfileirar");
 * `hold`: the TUI keeps it, shown as waiting, and sends it when the turn ends.
 */
export const UI_CHAT_QUEUE_MODES = ['daemon', 'hold'] as const;
/**
 * How a decision of the Producer takes the keyboard. `auto`: the list opens in the chat as soon as
 * it arrives and the arrows, Space and Enter answer it; `manual`: the chat only says there is a
 * decision, and a key opens the list.
 */
export const UI_CHAT_DECISION_FOCUS_MODES = ['auto', 'manual'] as const;
/**
 * What a click on an option of the decision card does (P14 of docs/19, N34; it needs `ui.mouse:
 * full`). `answer`: the click does what the keys do on that option, so it answers a simple choice
 * and marks or unmarks one of a multiple choice; `select`: the click only moves the cursor to the
 * option, and a second click on it does what `answer` does.
 */
export const UI_CHAT_DECISION_CLICK_MODES = ['answer', 'select'] as const;
/**
 * Whether the chat draws the footer of the Director under its text box (P14 of Phase 9, N242): the
 * Executor, the model and the effort the Director runs with, and the key that opens the picker.
 * `on` (default) or `off`; with `off` the shortcut and `/director` still work.
 */
export const UI_CHAT_DIRECTOR_FOOTER_MODES = ['on', 'off'] as const;
/** What Esc does while the Director is replying: `stop` asks the daemon to stop the reply (`/stop`); `off` does nothing. */
export const UI_CHAT_ESC_MODES = ['stop', 'off'] as const;
/**
 * What the chat does when the person sends a message with no scenario open (N329): `open` (default)
 * opens the prompt of a new scenario and keeps the message, which goes to the Director once the
 * scenario opens; `notice` only says that there is no scenario and keeps the text in the box.
 */
export const UI_CHAT_NO_SCENARIO_MODES = ['open', 'notice'] as const;
/**
 * The line the chat shows while the Director is in a turn or waits to open (issue #564):
 * `spinner` (default) turns and counts the seconds, `text` says the same without turning, `off`
 * shows nothing (only the state line of the header says it).
 */
export const UI_CHAT_WORKING_MODES = ['spinner', 'text', 'off'] as const;
/**
 * Which messages of the chat are drawn as markdown (issue #566): `director` (default) styles the
 * replies of the Director, `all` also the messages of the Producer, `off` shows the text as it came.
 */
export const UI_CHAT_MARKDOWN_MODES = ['director', 'all', 'off'] as const;
/**
 * The tool calls of a live turn of the Director in the chat (issue #570): `collapsed` (default) one
 * line each, with the state and the place; `expanded` with what the tool read or wrote; `hidden`
 * none (the text and the thoughts still show).
 */
export const UI_CHAT_TOOLS_MODES = ['collapsed', 'expanded', 'hidden'] as const;
/**
 * The footer under the reply of a turn of the Director (issue #570): `full` (default) the duration,
 * the time it ended, the tokens and the cost, each only when known; `time` the duration and the time;
 * `off` none.
 */
export const UI_CHAT_TURN_FOOTER_MODES = ['full', 'time', 'off'] as const;
/** `list`: a numbered list at the end of the last reply of the Director is offered to pick from; `text`: it stays text (#570, N421). */
export const UI_CHAT_OPTIONS_MODES = ['list', 'text'] as const;
/**
 * The colours of the chat (#570, N422): `auto` (default) follows `ui.theme`, `mono` draws no colour
 * and no background (bold, italic and underline stay), `high-contrast` drops the faded text and
 * draws the roles in their strongest colour [proposta].
 */
export const UI_CHAT_COLORS_MODES = ['auto', 'mono', 'high-contrast'] as const;
/**
 * The links of the chat in the TUI (#570, N422): `click` (default) opens the address of a link in
 * the browser of the system on a click of the mouse, `osc8` makes it a hyperlink of the terminal,
 * `off` leaves it as text [proposta]. The web always opens them.
 */
export const UI_CHAT_LINKS_MODES = ['click', 'osc8', 'off'] as const;
/**
 * The changes an edit tool made to a file, in the open lines of a tool call of the chat (#570,
 * N423): `color` (default) paints the added lines green, the removed ones red and the `@@` heads in
 * the accent; `plain` shows the lines without colour; `off` leaves them out [proposta]. They show only
 * with `ui.chat.tools: expanded`.
 */
export const UI_CHAT_DIFF_MODES = ['color', 'plain', 'off'] as const;
/**
 * Syntax colours in the chat (#570, N424): `on` (default) colours the code blocks of the markdown
 * and the lines of a diff by the language (Lezer grammars, colours of the theme); `off` leaves them
 * in one colour [proposta].
 */
export const UI_CHAT_HIGHLIGHT_MODES = ['on', 'off'] as const;
/**
 * What `!` does in the TUI (P13c of docs/32) [proposta]: `auto` (default) opens the interactive
 * shell of the `TerminalSession` port (the same one the Terminal tab of the web uses) on a bare `!`
 * and keeps the one-line run of `!comando` in the chat; `interactive` opens the shell for every `!`
 * and types the command as its first line; `line` keeps only the one-line run (before P13c).
 */
export const UI_CHAT_BANG_MODES = ['auto', 'interactive', 'line'] as const;
/**
 * What happens to the shell of `!` when the Producer leaves it (P13c) [proposta]: `close` (default)
 * ends it; `keep` only detaches, and the next `!` of the scenario attaches to the shell that is
 * still running in the daemon.
 */
export const UI_CHAT_BANG_SESSION_MODES = ['close', 'keep'] as const;
/**
 * How the keys of the Producer reach the shell of `!` (P13c) [proposta], as `web.terminal.input`
 * does for the web: `auto` (default) sends each key when the session has a pseudo-terminal and edits
 * a line in the TUI when it has none; `line` always edits a line; `raw` always sends each key.
 */
export const UI_CHAT_BANG_INPUT_MODES = ['auto', 'line', 'raw'] as const;

/**
 * `ui.chat` (P12). Every default is [proposta], since the architecture fixes the behavior and not
 * these choices:
 * - `queue`: `daemon` (default) or `hold`;
 * - `suggestions`: how many commands the list of `/` shows at most (6); 0 turns the list off;
 * - `decisionFocus`: `auto` (default) or `manual`;
 * - `decisionClick` (P14 of docs/19): `answer` (default) or `select`;
 * - `esc`: `stop` (default) or `off`;
 * - `directorFooter` (P14 of Phase 9): `on` (default) or `off`;
 * - `history` (P26, N203 item 2): how many of the last events of the scenario the chat shows when it
 *   opens on a scenario that already talked (40); `0` opens it empty, as before. The most is
 *   `CHAT_HISTORY_MAX` (200), the limit of the `history` message of the socket;
 * - `noScenario` (N329): `open` (default) or `notice`;
 * - `working` (issue #564): `spinner` (default), `text` or `off`;
 * - `markdown` (issue #566): `director` (default), `all` or `off`;
 * - `tools` (issue #570): `collapsed` (default), `expanded` or `hidden`;
 * - `turnFooter` (issue #570): `full` (default), `time` or `off`;
 * - `options` (issue #570, N421): `list` (default) or `text`;
 * - `colors` (issue #570, N422): `auto` (default), `mono` or `high-contrast`;
 * - `links` (issue #570, N422): `click` (default), `osc8` or `off`;
 * - `diff` (issue #570, N423): `color` (default), `plain` or `off`;
 * - `highlight` (issue #570, N424): `on` (default) or `off`;
 * - `bang` (P13c): `auto` (default), `interactive` or `line`;
 * - `bangSession` (P13c): `close` (default) or `keep`;
 * - `bangInput` (P13c): `auto` (default), `line` or `raw`.
 */
export const UiChatConfigSchema = z.strictObject({
  queue: z.enum(UI_CHAT_QUEUE_MODES).default('daemon'),
  suggestions: z.int().min(0).max(30).default(6),
  decisionFocus: z.enum(UI_CHAT_DECISION_FOCUS_MODES).default('auto'),
  decisionClick: z.enum(UI_CHAT_DECISION_CLICK_MODES).default('answer'),
  esc: z.enum(UI_CHAT_ESC_MODES).default('stop'),
  directorFooter: z.enum(UI_CHAT_DIRECTOR_FOOTER_MODES).default('on'),
  history: z.int().min(0).max(200).default(40),
  noScenario: z.enum(UI_CHAT_NO_SCENARIO_MODES).default('open'),
  working: z.enum(UI_CHAT_WORKING_MODES).default('spinner'),
  markdown: z.enum(UI_CHAT_MARKDOWN_MODES).default('director'),
  tools: z.enum(UI_CHAT_TOOLS_MODES).default('collapsed'),
  turnFooter: z.enum(UI_CHAT_TURN_FOOTER_MODES).default('full'),
  options: z.enum(UI_CHAT_OPTIONS_MODES).default('list'),
  colors: z.enum(UI_CHAT_COLORS_MODES).default('auto'),
  links: z.enum(UI_CHAT_LINKS_MODES).default('click'),
  diff: z.enum(UI_CHAT_DIFF_MODES).default('color'),
  highlight: z.enum(UI_CHAT_HIGHLIGHT_MODES).default('on'),
  bang: z.enum(UI_CHAT_BANG_MODES).default('auto'),
  bangSession: z.enum(UI_CHAT_BANG_SESSION_MODES).default('close'),
  bangInput: z.enum(UI_CHAT_BANG_INPUT_MODES).default('auto'),
});
export type UiChatConfig = z.output<typeof UiChatConfigSchema>;

// ---- The Overview and Usage tabs (P13 of docs/18) -----------------------------------------------

/** `always`: pausing or resuming asks `y` first; `off`: the key acts at once. */
export const UI_CONFIRM_MODES = ['always', 'off'] as const;
/** What the Usage tab splits the totals by (`none`: only the totals). */
export const UI_USAGE_GROUPS = ['profile', 'executor', 'play', 'session', 'none'] as const;

/**
 * `ui.overview` (P13). `confirm`: `always` (default) asks before pausing or resuming a play or an
 * Actor, `off` acts at once; `recentEvents`: how many recent events the tab lists (8);
 * `hiddenEvents`: the event types it leaves out of that list because they come in floods
 * (`session.update` by default). The ranges and defaults are [proposta].
 */
export const UiOverviewConfigSchema = z.strictObject({
  confirm: z.enum(UI_CONFIRM_MODES).default('always'),
  recentEvents: z.int().min(1).max(100).default(8),
  hiddenEvents: z.array(z.string().min(1)).default(['session.update']),
});
export type UiOverviewConfig = z.output<typeof UiOverviewConfigSchema>;

/**
 * The sections of the Usage tab, by the name `ui.usage.sections` takes (the id of a section is
 * `usage.<name>`). The first three are P13 of docs/18; the others are the telemetry panels of
 * Phase 8, P10 [proposta]: `trend` (tokens and cost by day), `bottlenecks` (where the time goes and
 * what is waited for), `play` (the tree of spans of the play followed by the Trajectories tab) and
 * `telemetry` (the receiver, the base and the export). `quotas` (the table of the quota windows of
 * the accounts, P22d, N403, accepted by the owner on 2026-12-01) sits after `budget`.
 */
export const UI_USAGE_SECTIONS = [
  'totals',
  'groups',
  'budget',
  'quotas',
  'trend',
  'bottlenecks',
  'play',
  'telemetry',
] as const;
export type UiUsageSection = (typeof UI_USAGE_SECTIONS)[number];

/**
 * `ui.usage` (P13). `groupBy`: what the totals of `/v1/usage` are split by (`profile`, default).
 * `refreshSeconds`: how often the tab reads its routes again while it is open (30; `0` reads only
 * when it opens and on the refresh key). The defaults are [proposta].
 *
 * Phase 8, P10 (all [proposta]):
 * - `sections`: which sections the tab draws and in what order (default: all eight, in the order of
 *   {@link UI_USAGE_SECTIONS}). A section left out is not drawn and its route is not read, so a
 *   person who wants only the totals pays for no other read.
 * - `trendDays`: how many days the `trend` section lists, counting back from yesterday (14; 1 to
 *   90). Today is not in it: the aggregates only hold the days that are over.
 * - `spanRows`: the most lines the tree of the `play` section draws (40; 5 to 500); the rest is
 *   said in a last line.
 */
export const UiUsageConfigSchema = z.strictObject({
  groupBy: z.enum(UI_USAGE_GROUPS).default('profile'),
  refreshSeconds: z.int().min(0).max(3600).default(30),
  sections: z
    .array(z.enum(UI_USAGE_SECTIONS))
    .refine((list) => new Set(list).size === list.length, {
      message: 'ui.usage.sections lists a section twice',
    })
    .default([...UI_USAGE_SECTIONS]),
  trendDays: z.int().min(1).max(90).default(14),
  spanRows: z.int().min(5).max(500).default(40),
});
export type UiUsageConfig = z.output<typeof UiUsageConfigSchema>;

// ---- The mouse of the terminal interface (N34, N36; P11 of docs/18) -----------------------------

/**
 * `ui.tuiMouse` (P11). Both keys are [proposta], since the architecture fixes the modes of
 * `ui.mouse` and `ui.clipboard.copy` and not these numbers:
 * - `wheelLines`: the lines a notch of the wheel moves a list (3);
 * - `copyMaxBytes`: the most the interface copies from one selection, in bytes of the text before
 *   the encoding (100000; many terminals drop an OSC 52 payload bigger than about 100 KB).
 */
export const UiTuiMouseConfigSchema = z.strictObject({
  wheelLines: z.int().min(1).max(50).default(3),
  copyMaxBytes: z.int().min(1).max(10_000_000).default(100_000),
});
export type UiTuiMouseConfig = z.output<typeof UiTuiMouseConfigSchema>;

// ---- The setup assistant of the terminal interface (N121; P17 of docs/18) -----------------------

/**
 * `ui.setup` (P17), [proposta]: the architecture fixes that the first run opens straight in the
 * assistant and does not name a way to turn that off, so the pattern is a key with modes:
 * - `open`: `auto` (default) opens the assistant when the daemon says there is no configuration yet
 *   (`firstRunNeeded` of `GET /v1/setup`), and resumes the run the daemon kept; `never` leaves the
 *   assistant to the tab Settings and to the person.
 * - `readTimeoutMs`: how long the TUI waits for that answer before it gives up and goes on with the
 *   normal screen (a daemon that does not answer must not hold the interface), in milliseconds.
 * - `reviewNotes` (N324): `grouped` (default) folds the notes of the review that say no account has
 *   a model of the preset into one line per family of models, and the roles left with no Executor
 *   into one line; a key of the screen shows the detail. `all` shows every note, one per line.
 * - `modelPick` (N324; the web reads it too, N443): after the login of an account, which models of the list start checked:
 *   `preset` (default) the ones the preset names, `all` every model the client lists, `none` none.
 * - `effortStart` (N449): the effort a model starts with when checked in that list: `preset` (default) the
 *   effort of the preset, then the catalog's, then `medium`, then the first of the model; `medium` or `high`
 *   that effort, after the preset's, for a model the preset does not name and that takes it (else the order of `preset`).
 * - `executorsInput` (N333): how the step of the Executors takes them: `list` (default) a list of
 *   the models of each account, with the preset's already checked and the effort on the arrows;
 *   `prompt` the typed line `<account> <model> [effort]`.
 * - `executorsLayout` (N335): how that list is drawn: `table` (default) a table with one row per
 *   model, edited cell by cell; `list` the list as before.
 */
export const UiSetupConfigSchema = z.strictObject({
  open: z.enum(UI_SETUP_OPEN_MODES).default('auto'),
  readTimeoutMs: z.int().min(100).max(60_000).default(5000),
  reviewNotes: z.enum(UI_SETUP_REVIEW_NOTES_MODES).default('grouped'),
  modelPick: z.enum(UI_SETUP_MODEL_PICK_MODES).default('preset'),
  effortStart: z.enum(UI_SETUP_EFFORT_START_MODES).default('preset'),
  executorsInput: z.enum(UI_SETUP_EXECUTORS_INPUT_MODES).default('list'),
  executorsLayout: z.enum(UI_SETUP_EXECUTORS_LAYOUT_MODES).default('table'),
});
export type UiSetupConfig = z.output<typeof UiSetupConfigSchema>;

// ---- The warning about the layers of guarantee (N334) -------------------------------------------

/** `ui.security.banner`: whether the fixed warning about the missing layer 3 is drawn (`on`) or not (`off`). */
export const UI_SECURITY_BANNER_MODES = ['on', 'off'] as const;
export type UiSecurityBannerMode = (typeof UI_SECURITY_BANNER_MODES)[number];

/**
 * `ui.security` (N334, 2026-11-26), [proposta]: `banner` is `on` (default) or `off`. With `on` the
 * interface draws a fixed row under the header while layer 3 (the sandbox) is missing: "protection
 * reduced" when `security.unenforced` is `warn` or `allow`, and "the Director will not open, here
 * is how to fix it" when it is `refuse`.
 */
export const UiSecurityConfigSchema = z.strictObject({
  banner: z.enum(UI_SECURITY_BANNER_MODES).default('on'),
});
export type UiSecurityConfig = z.output<typeof UiSecurityConfigSchema>;

// ---- The "Sobre o OTheater" window and the splash (N404) ----------------------------------------

/** `ui.about.splash`: when the splash with the curtain is drawn at the start: never, only the first run of the profile, or every start. */
export const UI_ABOUT_SPLASH_MODES = ['off', 'first_run', 'always'] as const;
export type UiAboutSplashMode = (typeof UI_ABOUT_SPLASH_MODES)[number];
/** `ui.about.art`: the wide curtain (80 columns), the compact one (56), or the one the width of the terminal asks for. */
export const UI_ABOUT_ART_MODES = ['auto', 'full', 'compact'] as const;
export type UiAboutArtMode = (typeof UI_ABOUT_ART_MODES)[number];
/**
 * `ui.about.color`: how the art is painted. `auto` takes the gradient in a terminal with true colour, the 16
 * colours of the theme in one without it, and no colour with `NO_COLOR`; the other modes force it.
 */
export const UI_ABOUT_COLOR_MODES = ['auto', 'truecolor', 'ansi16', 'mono'] as const;
export type UiAboutColorMode = (typeof UI_ABOUT_COLOR_MODES)[number];

/**
 * `ui.about` (N404, 2026-12-01), [proposta]: `splash` is `first_run` (default); `art` and `color` are
 * `auto` (default); `splashSeconds` is how long the splash stays (3 by default), and any key ends it.
 */
export const UiAboutConfigSchema = z.strictObject({
  splash: z.enum(UI_ABOUT_SPLASH_MODES).default('first_run'),
  art: z.enum(UI_ABOUT_ART_MODES).default('auto'),
  color: z.enum(UI_ABOUT_COLOR_MODES).default('auto'),
  splashSeconds: z.int().min(1).max(30).default(3),
});
export type UiAboutConfig = z.output<typeof UiAboutConfigSchema>;

// ---- A new project from the terminal interface (N208; P22 of docs/18) ---------------------------

/**
 * Where the repository of a new project comes from when the person does not type one.
 * `cwd`: the folder the TUI was opened in; `git_root`: the root of the Git repository that folder
 * belongs to (the folder itself when it is in none); `empty`: nothing, the person types it.
 */
export const UI_NEW_PROJECT_REPO_MODES = ['cwd', 'git_root', 'empty'] as const;
export type UiNewProjectRepoMode = (typeof UI_NEW_PROJECT_REPO_MODES)[number];
/**
 * The type the prompt of a new scenario starts on (N329). The prompt shows the three official types
 * (project, task and chat); a type the daemon cannot create yet is shown off and skipped.
 */
export const UI_NEW_PROJECT_TYPE_MODES = ['chat', 'project'] as const;
export type UiNewProjectTypeMode = (typeof UI_NEW_PROJECT_TYPE_MODES)[number];
/**
 * How the prompt asks for the folder of a project (N332): `browser` (default) opens the folder
 * browser of the TUI as soon as the type is the project; `path` is the field of a path alone.
 */
export const UI_NEW_PROJECT_PICKER_MODES = ['browser', 'path'] as const;
export type UiNewProjectPickerMode = (typeof UI_NEW_PROJECT_PICKER_MODES)[number];
/** Whether the folder browser starts showing the hidden folders (N332, [proposta]): `hide` (default) or `show`. */
export const UI_NEW_PROJECT_HIDDEN_MODES = ['hide', 'show'] as const;
export type UiNewProjectHiddenMode = (typeof UI_NEW_PROJECT_HIDDEN_MODES)[number];

/**
 * `ui.newProject` (P22), [proposta]: the architecture fixes that the TUI creates a project and asks
 * for the repository, and not what the prompt starts with, so the pattern is a key with modes:
 * `repo` is `cwd` (default), `git_root` or `empty`. Since N329 the prompt opens any official type,
 * and `type` is the one it starts on: `chat` (default) or `project`. Since N332 `picker` says how
 * the folder is asked (`browser`, default, or `path`), `hidden` whether the browser starts with the
 * hidden folders (`hide`, default, or `show`) and `favorites` is the list of folders the browser
 * keeps at the top, which the browser itself edits ([proposta]: at most 64, each up to 4096 characters).
 */
export const UiNewProjectConfigSchema = z.strictObject({
  repo: z.enum(UI_NEW_PROJECT_REPO_MODES).default('cwd'),
  type: z.enum(UI_NEW_PROJECT_TYPE_MODES).default('chat'),
  picker: z.enum(UI_NEW_PROJECT_PICKER_MODES).default('browser'),
  hidden: z.enum(UI_NEW_PROJECT_HIDDEN_MODES).default('hide'),
  favorites: z.array(z.string().min(1).max(4096)).max(64).default([]),
});
export type UiNewProjectConfig = z.output<typeof UiNewProjectConfigSchema>;

// ---- The finished plays in the side bar (N200 item 5; P11 of docs/19) ---------------------------

/**
 * How the side bar shows the plays that are finished: `collapsed` (default) a "Terminadas" section
 * that starts folded, `expanded` the same section starting open, `hidden` no section (and no read
 * of the finished plays).
 */
export const UI_SIDEBAR_FINISHED_MODES = ['collapsed', 'hidden', 'expanded'] as const;
export type UiSidebarFinishedMode = (typeof UI_SIDEBAR_FINISHED_MODES)[number];

/**
 * `ui.sidebar` (P11 of docs/19), [proposta]: `finishedPlays` is {@link UI_SIDEBAR_FINISHED_MODES}
 * (default `collapsed`); `finishedLimit` is how many finished plays the interface reads and lists
 * at most, the most recent ones (default 20, 1 to 500).
 */
export const UiSidebarConfigSchema = z.strictObject({
  finishedPlays: z.enum(UI_SIDEBAR_FINISHED_MODES).default('collapsed'),
  finishedLimit: z.int().min(1).max(500).default(20),
});
export type UiSidebarConfig = z.output<typeof UiSidebarConfigSchema>;

// ---- The sign-in panel of the terminal interface (the address of the login) ---------------------

/**
 * Whether the terminal interface opens the address of an official login in the browser:
 * `auto` (default) opens it by itself when the sign-in starts, unless the interface runs over SSH
 * (there the browser would open on the other machine); `key` opens it only when the person presses
 * the key of the panel; `off` never opens it (the address is shown and can be copied).
 */
export const UI_LOGIN_BROWSER_MODES = ['auto', 'key', 'off'] as const;
export type UiLoginBrowserMode = (typeof UI_LOGIN_BROWSER_MODES)[number];

/** `ui.login` [proposta]: `browser` is {@link UI_LOGIN_BROWSER_MODES}. */
export const UiLoginConfigSchema = z.strictObject({
  browser: z.enum(UI_LOGIN_BROWSER_MODES).default('auto'),
});
export type UiLoginConfig = z.output<typeof UiLoginConfigSchema>;

// ---- The tab Settings of the terminal interface ------------------------------------------------

/** `ui.settingsTab.limits` [proposta] (2026-11-26): the section Limits starts folded or open. */
export const UI_SETTINGS_TAB_LIMITS_MODES = ['folded', 'open'] as const;
/**
 * `ui.settingsTab.roles` [proposta] (2026-11-26): `line` shows each role on one line (its first
 * Executor and what happens when it runs out) and opens the list of the role under the cursor, to
 * reorder it; `list` shows every list whole, as before.
 */
export const UI_SETTINGS_TAB_ROLES_MODES = ['line', 'list'] as const;

/**
 * `ui.settingsTab.modelsAfterLogin` [proposta] (N330, the owner's test on Windows: "Fiz o login e
 * nada"): when the list of models opens after a login. The web reads it too (issue #619, N443). `empty` (default) opens it after the login
 * of an account added with A and after any login of an account with no Executor; `added` only after
 * the login of an account added with A (as before); `always` after every login (the list shows only
 * the models that are not Executors yet, so it opens only when there is one).
 */
export const UI_SETTINGS_TAB_MODELS_AFTER_LOGIN_MODES = ['empty', 'added', 'always'] as const;

/** `ui.settingsTab` [proposta] (2026-11-26, the owner's "Seções de hoje, em tabela"). */
export const UiSettingsTabConfigSchema = z.strictObject({
  limits: z.enum(UI_SETTINGS_TAB_LIMITS_MODES).default('folded'),
  roles: z.enum(UI_SETTINGS_TAB_ROLES_MODES).default('line'),
  modelsAfterLogin: z.enum(UI_SETTINGS_TAB_MODELS_AFTER_LOGIN_MODES).default('empty'),
});
export type UiSettingsTabConfig = z.output<typeof UiSettingsTabConfigSchema>;

// ---- The tab Workflows of the terminal interface -----------------------------------------------

/**
 * `ui.workflowsTab.validate` [proposta] (P11 of Phase 11b): when the editor checks the text with the
 * validator of the library (D9, the same one of the daemon and of `ot flow validate`). `typing`
 * (default) checks a moment after the last key; `save` checks only when the person saves.
 */
export const UI_WORKFLOWS_TAB_VALIDATE_MODES = ['typing', 'save'] as const;
/**
 * `ui.workflowsTab.activate` [proposta]: whether activating a version asks first. `confirm`
 * (default) shows what activating does and waits for Enter; `direct` activates at once and shows
 * what the daemon answered (`workflows.running_on_change`, N295).
 */
export const UI_WORKFLOWS_TAB_ACTIVATE_MODES = ['confirm', 'direct'] as const;
/**
 * `ui.workflowsTab.onLibraryChange` [proposta] (P10e): what the tab does when the daemon says the
 * library changed (`workflow.library.changed`: an API call, a package, a rollback). `reload`
 * (default) reloads the list on its own; `notify` only says "the library changed, press R" and
 * leaves the list as it is; `off` leaves the list alone. In every mode an open editor keeps its text
 * and, when the workflow under edit is the one that changed, shows a warning.
 */
export const UI_WORKFLOWS_TAB_ON_LIBRARY_CHANGE_MODES = ['reload', 'notify', 'off'] as const;

/** `ui.workflowsTab` [proposta] (P11 of Phase 11b). */
export const UiWorkflowsTabConfigSchema = z.strictObject({
  validate: z.enum(UI_WORKFLOWS_TAB_VALIDATE_MODES).default('typing'),
  /** How long after the last key the text is checked (ms), when `validate` is `typing`. */
  validateDelayMs: z.int().min(0).max(5000).default(250),
  activate: z.enum(UI_WORKFLOWS_TAB_ACTIVATE_MODES).default('confirm'),
  /** How many spaces the Tab key writes in the editor. */
  indent: z.int().min(1).max(8).default(2),
  onLibraryChange: z.enum(UI_WORKFLOWS_TAB_ON_LIBRARY_CHANGE_MODES).default('reload'),
});
export type UiWorkflowsTabConfig = z.output<typeof UiWorkflowsTabConfigSchema>;

// ---- The Workflows tab of the web (P15b of Phase 12) --------------------------------------------

/**
 * `web.workflows.editor` (N393, the modes were decided by the owner): how the graph and the YAML of
 * the Workflows tab of the web edit the same workflow. `sync` (default) edits in both ways (editing
 * the graph rewrites the YAML, editing the YAML redraws the graph); `graph` edits only in the graph
 * (the YAML is for reading); `yaml` edits only in the YAML (the graph is for reading, selecting and
 * simulating).
 */
export const WEB_WORKFLOWS_EDITOR_MODES = ['sync', 'graph', 'yaml'] as const;
export type WebWorkflowsEditorMode = (typeof WEB_WORKFLOWS_EDITOR_MODES)[number];

/**
 * `web.workflows.graph_fit` (P21e of Phase 12, N441, the modes were decided by the owner): how the
 * graph of the Workflows tab sits in its box. `mockup` (default) draws it at its natural size (zoom
 * 1) from the top left corner of the box, as the mockup does, and puts it back there when the layout
 * changes (what does not fit is cut, and the person can pan and zoom from there); `fit` shrinks it
 * to fit the box (the `fitView` of React Flow) and fits it again when the layout changes.
 */
export const WEB_WORKFLOWS_GRAPH_FIT_MODES = ['mockup', 'fit'] as const;
export type WebWorkflowsGraphFitMode = (typeof WEB_WORKFLOWS_GRAPH_FIT_MODES)[number];

/**
 * `web.workflows.graph_max_height` (P21e, N441): the tallest the box of the graph grows, in pixels.
 * The default (430) is the `max-height` of `.gbox` in the mockup. The floor (120) keeps one row of
 * nodes with room around it, so the box never hides the graph; the ceiling (2000) is taller than any
 * screen the tab is shown on, so it is "no limit" in practice. A value outside the range is a
 * validation error.
 */
export const WEB_WORKFLOWS_GRAPH_MAX_HEIGHT = { min: 120, max: 2000, default: 430 } as const;

/** `web.workflows` (P15b of Phase 12; `graph_fit` and `graph_max_height` by P21e). */
export const WebWorkflowsConfigSchema = z.strictObject({
  editor: z.enum(WEB_WORKFLOWS_EDITOR_MODES).default('sync'),
  graph_fit: z.enum(WEB_WORKFLOWS_GRAPH_FIT_MODES).default('mockup'),
  graph_max_height: z
    .int()
    .min(WEB_WORKFLOWS_GRAPH_MAX_HEIGHT.min)
    .max(WEB_WORKFLOWS_GRAPH_MAX_HEIGHT.max)
    .default(WEB_WORKFLOWS_GRAPH_MAX_HEIGHT.default),
});
export type WebWorkflowsConfig = z.output<typeof WebWorkflowsConfigSchema>;

// ---- The setup assistant, the new project and the side chat of the web (P9b of Phase 12) --------

/**
 * `web.setup.git_init` [proposta] (P9b): what the new-project dialog does when the chosen folder has
 * no git. `ask` (default) shows the "start a git repository" switch, on; `always` starts the
 * repository without asking; `never` does not start it (the daemon then answers `needs_init` if it
 * needs one, and the dialog says so).
 */
export const WEB_SETUP_GIT_INIT_MODES = ['ask', 'always', 'never'] as const;
export type WebSetupGitInitMode = (typeof WEB_SETUP_GIT_INIT_MODES)[number];

/**
 * `web.setup.first_run` [proposta] (P9b): what the web does when the daemon says a first run is
 * needed (`GET /v1/setup`, `firstRunNeeded`). `auto` (default) opens the setup assistant by itself;
 * `manual` leaves it to the palette entry ("Setup assistant").
 */
export const WEB_SETUP_FIRST_RUN_MODES = ['auto', 'manual'] as const;
export type WebSetupFirstRunMode = (typeof WEB_SETUP_FIRST_RUN_MODES)[number];

/**
 * `web.setup.project` [proposta] (N442, issue #620): whether the step "Projeto" of the setup assistant
 * of the web asks for a project. `optional` (default, the owner's request of 2026-12-06) adds the
 * button Pular, which goes on with no project and confirms only the run; `required` has no Pular and
 * keeps the step shut until a folder is chosen, as it was.
 */
export const WEB_SETUP_PROJECT_MODES = ['optional', 'required'] as const;
export type WebSetupProjectMode = (typeof WEB_SETUP_PROJECT_MODES)[number];

/** `web.setup` (P9b of Phase 12). */
export const WebSetupConfigSchema = z.strictObject({
  git_init: z.enum(WEB_SETUP_GIT_INIT_MODES).default('ask'),
  first_run: z.enum(WEB_SETUP_FIRST_RUN_MODES).default('auto'),
  project: z.enum(WEB_SETUP_PROJECT_MODES).default('optional'),
});
export type WebSetupConfig = z.output<typeof WebSetupConfigSchema>;

/**
 * `web.roles.add_at` [proposta] (N448, issue #630): where "+ Adicionar" of the role editor puts a new
 * item in the list. `end` (default) after the last; `start` before the first (it becomes the head).
 */
export const WEB_ROLES_ADD_AT_MODES = ['end', 'start'] as const;
export type WebRolesAddAtMode = (typeof WEB_ROLES_ADD_AT_MODES)[number];

/**
 * `web.roles.add_accounts` [proposta] (N448): which accounts "+ Adicionar" offers. `signed_in`
 * (default) only the ones that can serve now (a key in the vault or a valid login); `all` every
 * account, the ones with no login included (the list of models of such an account may be empty).
 */
export const WEB_ROLES_ADD_ACCOUNTS_MODES = ['signed_in', 'all'] as const;
export type WebRolesAddAccountsMode = (typeof WEB_ROLES_ADD_ACCOUNTS_MODES)[number];

/**
 * `web.roles.new_executor` [proposta] (N448): what an Executor the editor creates does besides
 * entering the list. `only_here` (default) keeps it out of the presets of the other roles
 * (`preset_expand: false`); `presets` lets the presets use it, as `ot executor add` does.
 */
export const WEB_ROLES_NEW_EXECUTOR_MODES = ['only_here', 'presets'] as const;
export type WebRolesNewExecutorMode = (typeof WEB_ROLES_NEW_EXECUTOR_MODES)[number];

/** `web.roles` (N448): the role editor of the Roles tab and of the step Confirmar. */
export const WebRolesConfigSchema = z.strictObject({
  add_at: z.enum(WEB_ROLES_ADD_AT_MODES).default('end'),
  add_accounts: z.enum(WEB_ROLES_ADD_ACCOUNTS_MODES).default('signed_in'),
  new_executor: z.enum(WEB_ROLES_NEW_EXECUTOR_MODES).default('only_here'),
});
export type WebRolesConfig = z.output<typeof WebRolesConfigSchema>;

/**
 * `web.side_chat.dock` [proposta] (P9b): where the side chat (the conversation that runs beside the
 * main one, with no effect on it) opens. `auto` (default) docks it beside the work panel when the
 * width allows and opens it as a tab when not; `tab` always as a tab; `off` has no side chat.
 */
export const WEB_SIDE_CHAT_DOCK_MODES = ['auto', 'tab', 'off'] as const;
export type WebSideChatDockMode = (typeof WEB_SIDE_CHAT_DOCK_MODES)[number];

/**
 * `web.side_chat.context` [proposta] (P9b): what the side chat carries. `active_tab` (default) the
 * context of the tab that is active; `none` only what the person types.
 */
export const WEB_SIDE_CHAT_CONTEXT_MODES = ['active_tab', 'none'] as const;
export type WebSideChatContextMode = (typeof WEB_SIDE_CHAT_CONTEXT_MODES)[number];

/** `web.side_chat` (P9b of Phase 12). */
export const WebSideChatConfigSchema = z.strictObject({
  dock: z.enum(WEB_SIDE_CHAT_DOCK_MODES).default('auto'),
  context: z.enum(WEB_SIDE_CHAT_CONTEXT_MODES).default('active_tab'),
});
export type WebSideChatConfig = z.output<typeof WebSideChatConfigSchema>;

// ---- The window "Sobre o OTheater" of the web (P12 of Phase 13) ---------------------------------------

/**
 * `web.about.curtain` [proposta] (P12): the curtain of the screen "Sobre o OTheater" (HTML and CSS, it
 * opens when the screen is shown). `auto` (default) opens it every time the screen is shown, and with
 * `prefers-reduced-motion` the screen appears already open; `once` animates it only the first time in
 * the session (the browser tab or the window); `off` always shows it open.
 */
export const WEB_ABOUT_CURTAIN_MODES = ['auto', 'once', 'off'] as const;
export type WebAboutCurtainMode = (typeof WEB_ABOUT_CURTAIN_MODES)[number];

/** `web.about` (P12 of Phase 13). */
export const WebAboutConfigSchema = z.strictObject({
  curtain: z.enum(WEB_ABOUT_CURTAIN_MODES).default('auto'),
});
export type WebAboutConfig = z.output<typeof WebAboutConfigSchema>;

// ---- The dictation of the composer of the web (P14 of Phase 12) ---------------------------------

/**
 * `web.dictation.partial` [proposta] (P14): whether the "Gravando" bar shows what the engine heard
 * so far (the interim text). `show` (default, the mockup's) shows it; `hide` shows only the timer.
 */
export const WEB_DICTATION_PARTIAL_MODES = ['show', 'hide'] as const;
export type WebDictationPartialMode = (typeof WEB_DICTATION_PARTIAL_MODES)[number];

/**
 * `web.dictation.on_stop` [proposta] (P14): what "stop" does with the text. `insert` (default, the
 * mockup's) puts it in the composer for the person to review; `send` puts it in and sends the
 * message; `discard` throws it away (a stop that only closes the bar).
 */
export const WEB_DICTATION_ON_STOP_MODES = ['insert', 'send', 'discard'] as const;
export type WebDictationOnStopMode = (typeof WEB_DICTATION_ON_STOP_MODES)[number];

/** `web.dictation` (P14 of Phase 12). */
export const WebDictationConfigSchema = z.strictObject({
  partial: z.enum(WEB_DICTATION_PARTIAL_MODES).default('show'),
  on_stop: z.enum(WEB_DICTATION_ON_STOP_MODES).default('insert'),
});
export type WebDictationConfig = z.output<typeof WebDictationConfigSchema>;

// ---- The tab Agenda ------------------------------------------------------------------------------

/**
 * `ui.agenda.confirm` [proposta] (P12 of Phase 9b): whether pausing a task and running it now ask
 * first. `ask` (default) is the rule of the other tabs (`y` confirms, any other key cancels);
 * `direct` acts at once. Resuming never asks: it only gives the task back its schedule.
 */
export const UI_AGENDA_CONFIRM_MODES = ['ask', 'direct'] as const;
export type UiAgendaConfirmMode = (typeof UI_AGENDA_CONFIRM_MODES)[number];

/**
 * `ui.agenda` [proposta] (P12 of Phase 9b): `historyRows` is how many runs of the selected task the
 * history section lists (1 to 100, default 10); `confirm` is {@link UI_AGENDA_CONFIRM_MODES}.
 */
export const UiAgendaConfigSchema = z.strictObject({
  historyRows: z.int().min(1).max(100).default(10),
  confirm: z.enum(UI_AGENDA_CONFIRM_MODES).default('ask'),
});
export type UiAgendaConfig = z.output<typeof UiAgendaConfigSchema>;

// ---- The quota of the accounts, in the terminal interface and in the web (N443) ----------------------------------------

/**
 * `ui.quota.show` [proposta] (N330, the owner on 2026-11-26: "melhor seria ver quanto falta para
 * 0"): what the percent of a quota window says, in the side bar, the Overview and the tab Settings.
 * The key is read by the terminal interface and by the web (N443: a `ui.*` key holds when both have
 * the behavior; `web.*` is only for what the web has alone).
 * `remaining` (default) is what is left of the window (100 minus the used part); `used` is the part
 * used, as before.
 */
export const UI_QUOTA_SHOW_MODES = ['remaining', 'used'] as const;

/** `ui.quota` [proposta] (N330). */
export const UiQuotaConfigSchema = z.strictObject({
  show: z.enum(UI_QUOTA_SHOW_MODES).default('remaining'),
});
export type UiQuotaConfig = z.output<typeof UiQuotaConfigSchema>;

// ---- The colours of the terminal interface ------------------------------------------------------

/**
 * Which colours the terminal interface draws with: `otheater` (default) is the palette of the
 * mockup, in true colour (a terminal with fewer colours gets the nearest ones); `terminal` is the
 * 16 named colours, which follow the theme of the terminal the person uses.
 */
export const UI_THEME_MODES = ['otheater', 'otheater-light', 'auto', 'terminal'] as const;
export type UiThemeMode = (typeof UI_THEME_MODES)[number];

/**
 * `ui.themePreview` (N403, `drawTema` of the mockup; accepted by the owner on 2026-12-01 (N409)): `live` (default) shows the theme
 * of the row under the cursor in the theme picker at once (Enter keeps it, Esc goes back to the
 * one in force); `off` changes nothing until Enter.
 */
export const UI_THEME_PREVIEW_MODES = ['live', 'off'] as const;
export type UiThemePreviewMode = (typeof UI_THEME_PREVIEW_MODES)[number];
export const UiThemePreviewSchema = z.enum(UI_THEME_PREVIEW_MODES);

/**
 * `ui.focusBorder` (N403; accepted by the owner on 2026-12-01 (N409)): the border of the area that has the focus. `thick` (default)
 * is the mockup's highlight (`┏━┓` in the accent colour of the theme); `round` keeps the rounded
 * border and only changes its colour.
 */
export const UI_FOCUS_BORDER_MODES = ['thick', 'round'] as const;
export type UiFocusBorderMode = (typeof UI_FOCUS_BORDER_MODES)[number];
export const UiFocusBorderSchema = z.enum(UI_FOCUS_BORDER_MODES);

/**
 * `ui.paletteLayout` (N403, `drawPaleta`; accepted by the owner on 2026-12-01 (N409)): `sections` (default) lists the palette by
 * section (screens, commands, scenarios, agents) and Tab jumps to the next; `flat` is one list.
 */
export const UI_PALETTE_LAYOUT_MODES = ['sections', 'flat'] as const;
export type UiPaletteLayoutMode = (typeof UI_PALETTE_LAYOUT_MODES)[number];
export const UiPaletteLayoutSchema = z.enum(UI_PALETTE_LAYOUT_MODES);

/** `ui.theme` (accepted by the owner on 2026-12-01 (N409)): {@link UI_THEME_MODES}. */
export const UiThemeModeSchema = z.enum(UI_THEME_MODES);
