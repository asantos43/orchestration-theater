// SPDX-License-Identifier: MPL-2.0

/**
 * The `ui.*` settings the TUI uses (architecture 5.13 N37 and 5.22). The schema of the daemon
 * (`DaemonConfigSchema.ui`) is the source of truth; P7 of the plan adds `ui.render` and `ui.runtime`
 * to it. Until then this module reads them tolerantly: a missing or invalid value falls back to the
 * default here, and nothing throws. This package never imports the daemon, so the defaults are
 * repeated on purpose.
 */
import {
  BundlePluginHashSettingSchema,
  DEFAULT_BUNDLE_PLUGIN_HASH,
  type BundlePluginHashSetting,
} from '@otheater/protocol';
import {
  DEFAULT_INPUT_SETTINGS,
  parseInputSettings,
  type InputSettings,
} from './input/settings.js';
import {
  DEFAULT_OVERVIEW_SETTINGS,
  DEFAULT_USAGE_SETTINGS,
  parseOverviewSettings,
  parseUsageSettings,
  type OverviewSettings,
  type UsageSettings,
} from './tabs/settings.js';

export const KEY_RENDER_MODES = ['flush', 'throttle'] as const;
export type KeyRenderMode = (typeof KEY_RENDER_MODES)[number];

export const INK_PATCHES = ['cache', 'grid'] as const;
export type InkPatchName = (typeof INK_PATCHES)[number];

export const KEYBOARD_PROTOCOLS = ['auto', 'kitty', 'off'] as const;
export type KeyboardProtocol = (typeof KEYBOARD_PROTOCOLS)[number];

export const LOCALE_SETTINGS = ['auto', 'en', 'pt-BR'] as const;
export type LocaleSetting = (typeof LOCALE_SETTINGS)[number];

export interface UiRenderSettings {
  /** `flush`: a key paints the frame at once. `throttle`: it waits for the frame limiter of Ink. */
  readonly keyRender: KeyRenderMode;
  readonly maxFps: number;
  /** Window to merge bursts of stream events into one update (used by the chat view, P11). */
  readonly coalesceMs: number;
  /** Memoize the components that do not depend on what changed. */
  readonly memo: boolean;
  /** Patches of `output.js` of Ink (only applied to the exact version they were made for). */
  readonly inkPatches: readonly InkPatchName[];
  /** How many messages the history view keeps rendered; 0 is all of them (P11). */
  readonly historyWindow: number;
}

/** `ui.keyboard`: the keyboard protocol the TUI asks the terminal for (see `keyboard.ts`). */
export interface UiKeyboardSettings {
  readonly protocol: KeyboardProtocol;
}

export interface UiRuntimeSettings {
  /** V8 `--max-semi-space-size`, in MB. */
  readonly maxSemiSpaceMB: number;
  /** V8 `--max-old-space-size`, in MB (a hard cap); `undefined` leaves V8's default. */
  readonly maxOldSpaceMB: number | undefined;
  /** How long the process waits for its own end before it forces the exit, in ms. */
  readonly exitGraceMs: number;
}

export const KEYMAP_PRESETS = ['agents', 'classic'] as const;
export type KeymapPresetName = (typeof KEYMAP_PRESETS)[number];

export const KEYMAP_ENVIRONMENTS = ['auto', 'none'] as const;
export type KeymapEnvironmentSetting = (typeof KEYMAP_ENVIRONMENTS)[number];

export const SCROLL_STEPS = ['page', 'half', 'line'] as const;
export type ScrollStep = (typeof SCROLL_STEPS)[number];

export const DENSITIES = ['comfortable', 'compact'] as const;
export type Density = (typeof DENSITIES)[number];

/** `ui.tuiLayout.sidebarEdge` (N277): `tab` (drag and a stop of Tab with the arrows), `mouse` (drag only), `off` (fixed width). */
export const SIDEBAR_EDGE_MODES = ['tab', 'mouse', 'off'] as const;
export type SidebarEdgeMode = (typeof SIDEBAR_EDGE_MODES)[number];

/** `ui.tuiLayout.columns` (N403): `three` (default: a context column on the right) or `two` (as it was). */
export const COLUMNS_MODES = ['two', 'three'] as const;
export type ColumnsMode = (typeof COLUMNS_MODES)[number];

/** `ui.tuiLayout.contextColumn` (N403): what the third column shows. */
export const CONTEXT_COLUMN_MODES = ['auto', 'changes', 'attention'] as const;
export type ContextColumnMode = (typeof CONTEXT_COLUMN_MODES)[number];

/** `ui.tuiLayout.diffView` (N403): how a diff is drawn. */
export const DIFF_VIEWS = ['unified', 'side_by_side'] as const;
export type DiffView = (typeof DIFF_VIEWS)[number];

/** `ui.tuiLayout.quotaForecast` (N403): the forecast of the quota table, `linear`, `recent` (last hour) or `off`. */
export const QUOTA_FORECAST_MODES = ['linear', 'recent', 'off'] as const;
export type QuotaForecastMode = (typeof QUOTA_FORECAST_MODES)[number];

/** `ui.keymap`: the preset, whether to follow the environment, and the person's own shortcuts. */
export interface UiKeymapSettings {
  readonly preset: KeymapPresetName;
  readonly environment: KeymapEnvironmentSetting;
  /** `ui.keymap.labels`: how a key is written in the bar, the palette and the help. */
  readonly labels: KeyLabelStyle;
  /** Action id to a combination, a list, or `[]` to take the shortcut away. */
  readonly overrides: Record<string, string | string[]>;
}

/** `ui.tuiLayout` (P9): the sizes of the common layout and how far a scroll key goes. */
export interface UiTuiLayoutSettings {
  readonly sidebarWidth: number;
  readonly railWidth: number;
  /** Columns of the context column of `columns: three` (N403; 40 accepted by the owner, 2026-12-01). */
  readonly contextWidth: number;
  readonly minChatWidth: number;
  readonly minPanelWidth: number;
  readonly chatStep: number;
  readonly scrollStep: ScrollStep;
  /** `density` (N258): `comfortable` draws the margins of the mockup, `compact` the screen without them. */
  readonly density: Density;
  /** `sidebarEdge` (N277): how the border between the side bar and the chat is adjusted. */
  readonly sidebarEdge: SidebarEdgeMode;
  /** `columns` (N403): `two` or `three` columns. */
  readonly columns: ColumnsMode;
  /** `contextColumn` (N403): what the third column shows. */
  readonly contextColumn: ContextColumnMode;
  /** `diffView` (N403): `unified` or `side_by_side`. */
  readonly diffView: DiffView;
  /** `quotaForecast` (N403): the forecast of the quota table, `linear`, `recent` or `off`. */
  readonly quotaForecast: QuotaForecastMode;
}

export const TRAJECTORY_OPEN_MODES = ['none', 'last', 'all'] as const;
export type TrajectoryOpenMode = (typeof TRAJECTORY_OPEN_MODES)[number];

export const TRAJECTORY_FOLLOW_MODES = ['latest', 'play', 'direct'] as const;
export type TrajectoryFollowMode = (typeof TRAJECTORY_FOLLOW_MODES)[number];

/** `ui.trajectories` (P14): which steps of the Trajectories tab start open, how much it keeps and shows of a diff. */
export interface UiTrajectoriesSettings {
  readonly open: TrajectoryOpenMode;
  readonly keep: number;
  readonly diffLines: number;
  /** P27: what the tab follows, a play or a direct session. */
  readonly follow: TrajectoryFollowMode;
}

export const CHAT_QUEUE_MODES = ['daemon', 'hold'] as const;
export type ChatQueueMode = (typeof CHAT_QUEUE_MODES)[number];
export const CHAT_DECISION_FOCUS_MODES = ['auto', 'manual'] as const;
export type ChatDecisionFocus = (typeof CHAT_DECISION_FOCUS_MODES)[number];
export const CHAT_DECISION_CLICK_MODES = ['answer', 'select'] as const;
export type ChatDecisionClick = (typeof CHAT_DECISION_CLICK_MODES)[number];
export const CHAT_DIRECTOR_FOOTER_MODES = ['on', 'off'] as const;
export type ChatDirectorFooter = (typeof CHAT_DIRECTOR_FOOTER_MODES)[number];
export const CHAT_ESC_MODES = ['stop', 'off'] as const;
export type ChatEscMode = (typeof CHAT_ESC_MODES)[number];
export const CHAT_NO_SCENARIO_MODES = ['open', 'notice'] as const;
export type ChatNoScenarioMode = (typeof CHAT_NO_SCENARIO_MODES)[number];
/** `ui.chat.working` (issue #564): the line shown while the Director works. */
export const CHAT_WORKING_MODES = ['spinner', 'text', 'off'] as const;
export type ChatWorkingMode = (typeof CHAT_WORKING_MODES)[number];
/** `ui.chat.markdown` (issue #566): which messages are drawn as markdown. */
export const CHAT_MARKDOWN_MODES = ['director', 'all', 'off'] as const;
export type ChatMarkdownMode = (typeof CHAT_MARKDOWN_MODES)[number];
/** `ui.chat.tools` (issue #570): the tool calls of a live turn of the Director. */
export const CHAT_TOOLS_MODES = ['collapsed', 'expanded', 'hidden'] as const;
export type ChatToolsMode = (typeof CHAT_TOOLS_MODES)[number];
/** `ui.chat.turn_footer` (issue #570): the footer under the reply of a turn of the Director. */
export const CHAT_TURN_FOOTER_MODES = ['full', 'time', 'off'] as const;
export type ChatTurnFooterMode = (typeof CHAT_TURN_FOOTER_MODES)[number];
/** `ui.chat.options` (issue #570, N421): the numbered list at the end of the last reply. */
export const CHAT_OPTIONS_MODES = ['list', 'text'] as const;
export type ChatOptionsMode = (typeof CHAT_OPTIONS_MODES)[number];
/** `ui.chat.colors` (issue #570, N422): the colours of the chat. */
export const CHAT_COLORS_MODES = ['auto', 'mono', 'high-contrast'] as const;
export type ChatColorsMode = (typeof CHAT_COLORS_MODES)[number];
/** `ui.chat.links` (issue #570, N422): what a link of the chat is in the TUI. */
export const CHAT_LINKS_MODES = ['click', 'osc8', 'off'] as const;
export type ChatLinksMode = (typeof CHAT_LINKS_MODES)[number];
/** `ui.chat.diff` (issue #570, N423): the changes an edit tool made, in the open lines of the tool. */
export const CHAT_DIFF_MODES = ['color', 'plain', 'off'] as const;
export type ChatDiffMode = (typeof CHAT_DIFF_MODES)[number];
/** `ui.chat.highlight` (issue #570, N424): syntax colours in code blocks and diffs. */
export const CHAT_HIGHLIGHT_MODES = ['on', 'off'] as const;
export type ChatHighlightMode = (typeof CHAT_HIGHLIGHT_MODES)[number];
/** `ui.chat.bang` (P13c): what `!` does in the TUI. */
export const CHAT_BANG_MODES = ['auto', 'interactive', 'line'] as const;
export type ChatBangMode = (typeof CHAT_BANG_MODES)[number];
/** `ui.chat.bangSession` (P13c): the shell of `!` ends when the Producer leaves it, or stays in the daemon. */
export const CHAT_BANG_SESSION_MODES = ['close', 'keep'] as const;
export type ChatBangSessionMode = (typeof CHAT_BANG_SESSION_MODES)[number];
/** `ui.chat.bangInput` (P13c): how the keys reach the shell of `!`. */
export const CHAT_BANG_INPUT_MODES = ['auto', 'line', 'raw'] as const;
export type ChatBangInputMode = (typeof CHAT_BANG_INPUT_MODES)[number];

/** `ui.chat` (P12): the queue while the Director is in a turn, the `/` list, decisions and Esc. */
export interface UiChatSettings {
  readonly queue: ChatQueueMode;
  /** How many commands the `/` list shows at most; 0 turns it off. */
  readonly suggestions: number;
  readonly decisionFocus: ChatDecisionFocus;
  /** What a click on an option of the decision card does (P14 of docs/19); it needs `ui.mouse: full`. */
  readonly decisionClick: ChatDecisionClick;
  readonly esc: ChatEscMode;
  /** The footer of the Director under the text box (P14 of Phase 9): `on` or `off`. */
  readonly directorFooter: ChatDirectorFooter;
  /** How many of the last events of the scenario the chat shows on opening (P26); 0 opens it empty. */
  readonly history: number;
  /** A message sent with no scenario (N329): `open` opens the prompt and keeps it; `notice` only warns. */
  readonly noScenario: ChatNoScenarioMode;
  /** The line shown while the Director is in a turn (issue #564): `spinner`, `text` or `off`. */
  readonly working: ChatWorkingMode;
  /** Which messages are drawn as markdown (issue #566): `director`, `all` or `off`. */
  readonly markdown: ChatMarkdownMode;
  /** The tool calls of a live turn (issue #570): `collapsed` (one line each), `expanded` or `hidden`. */
  readonly tools: ChatToolsMode;
  /** The footer of a turn (issue #570): `full` (duration, time, tokens, cost), `time` or `off`. */
  readonly turnFooter: ChatTurnFooterMode;
  /** The numbered list at the end of the last reply (issue #570): `list` to pick from, or `text`. */
  readonly options: ChatOptionsMode;
  /** The colours of the chat (issue #570): `auto` (the theme), `mono` or `high-contrast`. */
  readonly colors: ChatColorsMode;
  /** A link of the chat in the TUI (issue #570): `click` opens it, `osc8` is a terminal hyperlink, `off` text. */
  readonly links: ChatLinksMode;
  /** The diff of an edit tool, with `tools: expanded` (issue #570): `color`, `plain` or `off`. */
  readonly diff: ChatDiffMode;
  /** Syntax colours in the code blocks and the diffs (issue #570): `on` or `off`. */
  readonly highlight: ChatHighlightMode;
  /** What `!` does (P13c): `auto` (a bare `!` opens the shell), `interactive` (every `!`) or `line` (one-line run only). */
  readonly bang: ChatBangMode;
  /** The shell of `!` when the Producer leaves it (P13c): `close` ends it, `keep` leaves it running. */
  readonly bangSession: ChatBangSessionMode;
  /** How the keys reach the shell of `!` (P13c): `auto` follows the pseudo-terminal, `line` or `raw`. */
  readonly bangInput: ChatBangInputMode;
}

export const MOUSE_MODES = ['full', 'wheel', 'off'] as const;
export type MouseMode = (typeof MOUSE_MODES)[number];

/**
 * `ui.theme`: `otheater` (the dark palette of the mockup), `otheater-light` (its light twin, N276),
 * `auto` (one of the two, by what the terminal says of its background; dark when it does not say,
 * N403) and `terminal` (the 16 named colours of the terminal).
 */
export const THEME_MODES = ['otheater', 'otheater-light', 'auto', 'terminal'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

/** `ui.themePreview` (N403; accepted by the owner on 2026-12-01 (N409)): the theme picker shows the row under the cursor (`live`) or not (`off`). */
export const THEME_PREVIEW_MODES = ['live', 'off'] as const;
export type ThemePreviewMode = (typeof THEME_PREVIEW_MODES)[number];

/** `ui.focusBorder` (N403; accepted by the owner on 2026-12-01 (N409)): the border of the area with the focus, `thick` (the mockup's) or `round`. */
export const FOCUS_BORDER_MODES = ['thick', 'round'] as const;
export type FocusBorderMode = (typeof FOCUS_BORDER_MODES)[number];

/** `ui.paletteLayout` (N403; accepted by the owner on 2026-12-01 (N409)): the palette by `sections` or as a `flat` list. */
export const PALETTE_LAYOUT_MODES = ['sections', 'flat'] as const;
export type PaletteLayoutMode = (typeof PALETTE_LAYOUT_MODES)[number];

/** `ui.keymap.labels` (N35, N403; accepted by the owner on 2026-12-01 (N409)): `caret` (default) is the mockup's `^B`, `plain` is `Ctrl+B`. */
export const KEY_LABEL_STYLES = ['plain', 'caret'] as const;
export type KeyLabelStyle = (typeof KEY_LABEL_STYLES)[number];

export const CLIPBOARD_COPY_MODES = ['osc52', 'system', 'auto', 'off'] as const;
export type ClipboardCopyMode = (typeof CLIPBOARD_COPY_MODES)[number];

/** `ui.tuiMouse` (P11): the lines a wheel notch moves and the most one selection copies, in bytes. */
export interface UiTuiMouseSettings {
  readonly wheelLines: number;
  readonly copyMaxBytes: number;
}

export const SETUP_OPEN_MODES = ['auto', 'never'] as const;
export type SetupOpenMode = (typeof SETUP_OPEN_MODES)[number];
export const SETUP_REVIEW_NOTES_MODES = ['grouped', 'all'] as const;
export type SetupReviewNotesMode = (typeof SETUP_REVIEW_NOTES_MODES)[number];
export const SETUP_MODEL_PICK_MODES = ['preset', 'all', 'none'] as const;
export type SetupModelPickMode = (typeof SETUP_MODEL_PICK_MODES)[number];
export const SETUP_EFFORT_START_MODES = ['preset', 'medium', 'high'] as const;
export type SetupEffortStartMode = (typeof SETUP_EFFORT_START_MODES)[number];
export const SETUP_EXECUTORS_INPUT_MODES = ['list', 'prompt'] as const;
export type SetupExecutorsInputMode = (typeof SETUP_EXECUTORS_INPUT_MODES)[number];
export const SETUP_EXECUTORS_LAYOUT_MODES = ['table', 'list'] as const;
export type SetupExecutorsLayoutMode = (typeof SETUP_EXECUTORS_LAYOUT_MODES)[number];

/** `ui.setup` (P17): whether the first run opens the assistant, and how long the TUI waits to know. */
export interface UiSetupSettings {
  readonly open: SetupOpenMode;
  readonly readTimeoutMs: number;
  /** How the review shows its notes (N324): folded by family of models, or every one. */
  readonly reviewNotes: SetupReviewNotesMode;
  /** Which models of the list after a login start checked (N324): the preset's, all or none. */
  readonly modelPick: SetupModelPickMode;
  /** The effort a model starts with when checked in that list (N449): the preset's order, `medium` or `high`. */
  readonly effortStart: SetupEffortStartMode;
  /** How the step of the Executors takes them (N333): a list of models to check, or a typed line. */
  readonly executorsInput: SetupExecutorsInputMode;
  /** How the models of that step are drawn (N335): a table edited cell by cell, or the list as before. */
  readonly executorsLayout: SetupExecutorsLayoutMode;
}

export const NEW_PROJECT_REPO_MODES = ['cwd', 'git_root', 'empty'] as const;
export type NewProjectRepoMode = (typeof NEW_PROJECT_REPO_MODES)[number];
export const NEW_PROJECT_TYPE_MODES = ['chat', 'project'] as const;
export type NewProjectTypeMode = (typeof NEW_PROJECT_TYPE_MODES)[number];
export const NEW_PROJECT_PICKER_MODES = ['browser', 'path'] as const;
export type NewProjectPickerMode = (typeof NEW_PROJECT_PICKER_MODES)[number];
export const NEW_PROJECT_HIDDEN_MODES = ['hide', 'show'] as const;
export type NewProjectHiddenMode = (typeof NEW_PROJECT_HIDDEN_MODES)[number];

/** `ui.newProject` (P22, N329): what the prompt of a new scenario starts with. */
export interface UiNewProjectSettings {
  readonly repo: NewProjectRepoMode;
  /** The type the prompt starts on (N329). */
  readonly type: NewProjectTypeMode;
  /** How the folder of a project is asked: the folder browser or a path field (N332). */
  readonly picker: NewProjectPickerMode;
  /** Whether the folder browser starts with the hidden folders (N332). */
  readonly hidden: NewProjectHiddenMode;
  /** The folders the browser keeps at the top (N332). */
  readonly favorites: readonly string[];
}

export const SIDEBAR_FINISHED_MODES = ['collapsed', 'hidden', 'expanded'] as const;
export type SidebarFinishedMode = (typeof SIDEBAR_FINISHED_MODES)[number];

/** `ui.sidebar` (P11 of docs/19): the "Terminadas" section of the side bar. */
export interface UiSidebarSettings {
  readonly finishedPlays: SidebarFinishedMode;
  /** How many finished plays are read and listed at most. */
  readonly finishedLimit: number;
}

export const SETTINGS_TAB_LIMITS_MODES = ['folded', 'open'] as const;
export type SettingsTabLimitsMode = (typeof SETTINGS_TAB_LIMITS_MODES)[number];
export const SETTINGS_TAB_ROLES_MODES = ['line', 'list'] as const;
export type SettingsTabRolesMode = (typeof SETTINGS_TAB_ROLES_MODES)[number];

export const SETTINGS_TAB_MODELS_AFTER_LOGIN_MODES = ['empty', 'added', 'always'] as const;
export type SettingsTabModelsAfterLoginMode =
  (typeof SETTINGS_TAB_MODELS_AFTER_LOGIN_MODES)[number];

/** `ui.settingsTab` [proposta] (2026-11-26): Limits folded or open; the roles on one line or whole. */
export interface UiSettingsTabSettings {
  readonly limits: SettingsTabLimitsMode;
  readonly roles: SettingsTabRolesMode;
  /** When the list of models opens after a login (N330): see `UiSettingsTabConfigSchema`. */
  readonly modelsAfterLogin: SettingsTabModelsAfterLoginMode;
}

export const WORKFLOWS_TAB_VALIDATE_MODES = ['typing', 'save'] as const;
export type WorkflowsTabValidateMode = (typeof WORKFLOWS_TAB_VALIDATE_MODES)[number];
export const WORKFLOWS_TAB_ACTIVATE_MODES = ['confirm', 'direct'] as const;
export type WorkflowsTabActivateMode = (typeof WORKFLOWS_TAB_ACTIVATE_MODES)[number];
export const WORKFLOWS_TAB_ON_LIBRARY_CHANGE_MODES = ['reload', 'notify', 'off'] as const;
export type WorkflowsTabOnLibraryChangeMode =
  (typeof WORKFLOWS_TAB_ON_LIBRARY_CHANGE_MODES)[number];

/**
 * `ui.workflowsTab` [proposta] (P11 of Phase 11b): when the editor checks the text (`typing`, after
 * `validateDelayMs`, or `save`), whether activating asks first (`confirm` or `direct`) and how many
 * spaces Tab writes. `onLibraryChange` (P10e) is what the tab does on `workflow.library.changed`:
 * `reload` the list, `notify` only, or `off`.
 */
export interface UiWorkflowsTabSettings {
  readonly validate: WorkflowsTabValidateMode;
  readonly validateDelayMs: number;
  readonly activate: WorkflowsTabActivateMode;
  readonly indent: number;
  readonly onLibraryChange: WorkflowsTabOnLibraryChangeMode;
}

export const AGENDA_CONFIRM_MODES = ['ask', 'direct'] as const;
export type AgendaConfirmMode = (typeof AGENDA_CONFIRM_MODES)[number];

/** `ui.agenda` [proposta] (P12 of Phase 9b): the rows of the history and whether pause and run now ask. */
export interface UiAgendaSettings {
  readonly historyRows: number;
  readonly confirm: AgendaConfirmMode;
}

export const QUOTA_SHOW_MODES = ['remaining', 'used'] as const;
export type QuotaShowMode = (typeof QUOTA_SHOW_MODES)[number];

/** `ui.quota` [proposta] (N330): the percent of a quota window says what is left or what was used. */
export interface UiQuotaSettings {
  readonly show: QuotaShowMode;
}

export const LOGIN_BROWSER_MODES = ['auto', 'key', 'off'] as const;
export type LoginBrowserMode = (typeof LOGIN_BROWSER_MODES)[number];

/** `ui.login`: whether the sign-in panel opens the address in the browser (`auto`, `key`, `off`). */
export interface UiLoginSettings {
  readonly browser: LoginBrowserMode;
}

export const ABOUT_SPLASH_MODES = ['off', 'first_run', 'always'] as const;
export type AboutSplashMode = (typeof ABOUT_SPLASH_MODES)[number];
export const ABOUT_ART_MODES = ['auto', 'full', 'compact'] as const;
export type AboutArtMode = (typeof ABOUT_ART_MODES)[number];
export const ABOUT_COLOR_MODES = ['auto', 'truecolor', 'ansi16', 'mono'] as const;
export type AboutColorMode = (typeof ABOUT_COLOR_MODES)[number];

/**
 * `ui.about` [proposta] (N404): the splash at the start (`off`, `first_run`, `always`) and for how many
 * seconds, and the art and the colour of the "Sobre o OTheater" window and of the splash.
 */
export interface UiAboutSettings {
  readonly splash: AboutSplashMode;
  readonly art: AboutArtMode;
  readonly color: AboutColorMode;
  readonly splashSeconds: number;
}

export const SECURITY_BANNER_MODES = ['on', 'off'] as const;
export type SecurityBannerMode = (typeof SECURITY_BANNER_MODES)[number];

/** `ui.security` [proposta] (N334): the fixed row about the reduced protection (`on`) or none (`off`). */
export interface UiSecuritySettings {
  readonly banner: SecurityBannerMode;
}

export interface UiSettings {
  readonly locale: LocaleSetting;
  /** `ui.bundle_plugin_hash` (P16d [proposta]): how much of a plugin's manifest hash a bundle preview shows. */
  readonly bundlePluginHash: BundlePluginHashSetting;
  readonly render: UiRenderSettings;
  readonly runtime: UiRuntimeSettings;
  readonly keyboard: UiKeyboardSettings;
  readonly keymap: UiKeymapSettings;
  readonly tuiLayout: UiTuiLayoutSettings;
  readonly trajectories: UiTrajectoriesSettings;
  readonly chat: UiChatSettings;
  /** `ui.input`: the text box (P10). */
  readonly input: InputSettings;
  readonly overview: OverviewSettings;
  readonly usage: UsageSettings;
  /** `ui.mouse` (N34). */
  readonly mouse: MouseMode;
  /** `ui.theme`: the colours of the screen, the palette of the mockup or the terminal's own 16. */
  readonly theme: ThemeMode;
  /** `ui.themePreview`: the theme picker applies the row under the cursor at once. */
  readonly themePreview: ThemePreviewMode;
  /** `ui.focusBorder`: the border of the area with the focus. */
  readonly focusBorder: FocusBorderMode;
  /** `ui.paletteLayout`: the palette by sections or flat. */
  readonly paletteLayout: PaletteLayoutMode;
  /** `ui.clipboard.copy` (N36). */
  readonly clipboardCopy: ClipboardCopyMode;
  readonly tuiMouse: UiTuiMouseSettings;
  readonly setup: UiSetupSettings;
  readonly newProject: UiNewProjectSettings;
  readonly sidebar: UiSidebarSettings;
  readonly login: UiLoginSettings;
  readonly settingsTab: UiSettingsTabSettings;
  readonly workflowsTab: UiWorkflowsTabSettings;
  readonly agenda: UiAgendaSettings;
  readonly quota: UiQuotaSettings;
  readonly security: UiSecuritySettings;
  /** `ui.about` [proposta] (N404): the splash and the art of the "Sobre o OTheater" window. */
  readonly about: UiAboutSettings;
}

export const DEFAULT_RENDER: UiRenderSettings = {
  keyRender: 'flush',
  maxFps: 30,
  coalesceMs: 16,
  memo: true,
  inkPatches: ['cache', 'grid'],
  historyWindow: 0,
};

export const DEFAULT_RUNTIME: UiRuntimeSettings = {
  maxSemiSpaceMB: 2,
  maxOldSpaceMB: undefined,
  exitGraceMs: 2000,
};

export const DEFAULT_KEYBOARD: UiKeyboardSettings = { protocol: 'auto' };

export const DEFAULT_KEYMAP: UiKeymapSettings = {
  preset: 'classic',
  environment: 'auto',
  labels: 'caret',
  overrides: {},
};

export const DEFAULT_TUI_LAYOUT: UiTuiLayoutSettings = {
  sidebarWidth: 30,
  railWidth: 5,
  contextWidth: 40,
  minChatWidth: 30,
  minPanelWidth: 30,
  chatStep: 2,
  scrollStep: 'half',
  density: 'comfortable',
  sidebarEdge: 'tab',
  columns: 'three',
  contextColumn: 'auto',
  diffView: 'unified',
  quotaForecast: 'linear',
};

export const DEFAULT_TRAJECTORIES: UiTrajectoriesSettings = {
  open: 'last',
  keep: 5000,
  diffLines: 200,
  follow: 'latest',
};

export const DEFAULT_CHAT: UiChatSettings = {
  queue: 'daemon',
  suggestions: 6,
  decisionFocus: 'auto',
  decisionClick: 'answer',
  esc: 'stop',
  directorFooter: 'on',
  history: 40,
  noScenario: 'open',
  working: 'spinner',
  markdown: 'director',
  tools: 'collapsed',
  turnFooter: 'full',
  options: 'list',
  colors: 'auto',
  links: 'click',
  diff: 'color',
  highlight: 'on',
  bang: 'auto',
  bangSession: 'close',
  bangInput: 'auto',
};

export const DEFAULT_TUI_MOUSE: UiTuiMouseSettings = {
  wheelLines: 3,
  copyMaxBytes: 100_000,
};

export const DEFAULT_SETUP: UiSetupSettings = {
  open: 'auto',
  readTimeoutMs: 5000,
  reviewNotes: 'grouped',
  modelPick: 'preset',
  effortStart: 'preset',
  executorsInput: 'list',
  executorsLayout: 'table',
};

export const DEFAULT_NEW_PROJECT: UiNewProjectSettings = {
  repo: 'cwd',
  type: 'chat',
  picker: 'browser',
  hidden: 'hide',
  favorites: [],
};

export const DEFAULT_SIDEBAR: UiSidebarSettings = { finishedPlays: 'collapsed', finishedLimit: 20 };

export const DEFAULT_LOGIN: UiLoginSettings = { browser: 'auto' };

export const DEFAULT_SETTINGS_TAB: UiSettingsTabSettings = {
  limits: 'folded',
  roles: 'line',
  modelsAfterLogin: 'empty',
};

export const DEFAULT_WORKFLOWS_TAB: UiWorkflowsTabSettings = {
  validate: 'typing',
  validateDelayMs: 250,
  activate: 'confirm',
  indent: 2,
  onLibraryChange: 'reload',
};

export const DEFAULT_AGENDA: UiAgendaSettings = { historyRows: 10, confirm: 'ask' };

export const DEFAULT_QUOTA: UiQuotaSettings = { show: 'remaining' };

export const DEFAULT_SECURITY: UiSecuritySettings = { banner: 'on' };
export const DEFAULT_ABOUT: UiAboutSettings = {
  splash: 'first_run',
  art: 'auto',
  color: 'auto',
  splashSeconds: 3,
};

export const DEFAULT_UI_SETTINGS: UiSettings = {
  locale: 'auto',
  bundlePluginHash: DEFAULT_BUNDLE_PLUGIN_HASH,
  render: DEFAULT_RENDER,
  runtime: DEFAULT_RUNTIME,
  keyboard: DEFAULT_KEYBOARD,
  keymap: DEFAULT_KEYMAP,
  tuiLayout: DEFAULT_TUI_LAYOUT,
  trajectories: DEFAULT_TRAJECTORIES,
  chat: DEFAULT_CHAT,
  input: DEFAULT_INPUT_SETTINGS,
  overview: DEFAULT_OVERVIEW_SETTINGS,
  usage: DEFAULT_USAGE_SETTINGS,
  mouse: 'full',
  theme: 'otheater',
  themePreview: 'live',
  focusBorder: 'thick',
  paletteLayout: 'sections',
  clipboardCopy: 'osc52',
  tuiMouse: DEFAULT_TUI_MOUSE,
  setup: DEFAULT_SETUP,
  newProject: DEFAULT_NEW_PROJECT,
  sidebar: DEFAULT_SIDEBAR,
  login: DEFAULT_LOGIN,
  settingsTab: DEFAULT_SETTINGS_TAB,
  workflowsTab: DEFAULT_WORKFLOWS_TAB,
  agenda: DEFAULT_AGENDA,
  quota: DEFAULT_QUOTA,
  security: DEFAULT_SECURITY,
  about: DEFAULT_ABOUT,
};

/** `value` as an object (an empty one when it is not an object). */
function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function field(source: Readonly<Record<string, unknown>>, key: string): unknown {
  return source[key];
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function integer(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

/** A list of non-empty texts; what is not a text is dropped, and anything but a list is the fallback. */
function strings(value: unknown, fallback: readonly string[]): readonly string[] {
  if (!Array.isArray(value)) return fallback;
  return value.filter((item): item is string => typeof item === 'string' && item !== '');
}

function patches(value: unknown, fallback: readonly InkPatchName[]): readonly InkPatchName[] {
  if (!Array.isArray(value)) return fallback;
  const valid = value.filter((item): item is InkPatchName =>
    (INK_PATCHES as readonly unknown[]).includes(item),
  );
  // An unknown name is dropped, but the list was written on purpose: `[]` turns the patches off.
  return [...new Set(valid)];
}

function overrides(value: unknown): UiKeymapSettings['overrides'] {
  const source = record(value);
  const result: Record<string, string | string[]> = {};
  for (const [action, combos] of Object.entries(source)) {
    if (typeof combos === 'string') result[action] = combos;
    else if (Array.isArray(combos) && combos.every((item) => typeof item === 'string')) {
      result[action] = combos;
    }
  }
  return result;
}

/** `ui.bundle_plugin_hash`: a mode or a number of characters; anything else is the default. */
function pluginHash(value: unknown): BundlePluginHashSetting {
  const parsed = BundlePluginHashSettingSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_BUNDLE_PLUGIN_HASH;
}

/**
 * The keys of `ui.about` whose value is there but is not one the TUI knows (a daemon that is newer, or a
 * file written by hand): they fall back to the default, and this says which, so the screen can warn
 * (`ui.about.splash`, and so on). A key that is not there is no problem.
 */
export function aboutProblems(ui: unknown): readonly string[] {
  const about = record(field(record(ui), 'about'));
  const problems: string[] = [];
  const check = (key: string, valid: boolean): void => {
    if (field(about, key) !== undefined && !valid) problems.push(`ui.about.${key}`);
  };
  const isOne = (value: unknown, list: readonly string[]): boolean =>
    typeof value === 'string' && list.includes(value);
  check('splash', isOne(field(about, 'splash'), ABOUT_SPLASH_MODES));
  check('art', isOne(field(about, 'art'), ABOUT_ART_MODES));
  check('color', isOne(field(about, 'color'), ABOUT_COLOR_MODES));
  const seconds = field(about, 'splashSeconds');
  check(
    'splashSeconds',
    typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 1 && seconds <= 30,
  );
  return problems;
}

/** Reads `ui` (the object under the `ui` key of the configuration), never throwing. */
export function parseUiSettings(ui: unknown): UiSettings {
  const source = record(ui);
  const render = record(field(source, 'render'));
  const runtime = record(field(source, 'runtime'));
  const oldSpace = integer(field(runtime, 'maxOldSpaceMB'), 16, 65_536, 0);
  const keyboard = record(field(source, 'keyboard'));
  const keymap = record(field(source, 'keymap'));
  const tuiLayout = record(field(source, 'tuiLayout'));
  const trajectories = record(field(source, 'trajectories'));
  const chat = record(field(source, 'chat'));
  const clipboard = record(field(source, 'clipboard'));
  const tuiMouse = record(field(source, 'tuiMouse'));
  const setup = record(field(source, 'setup'));
  const newProject = record(field(source, 'newProject'));
  const sidebar = record(field(source, 'sidebar'));
  const login = record(field(source, 'login'));
  const settingsTab = record(field(source, 'settingsTab'));
  const workflowsTab = record(field(source, 'workflowsTab'));
  const agenda = record(field(source, 'agenda'));
  const quota = record(field(source, 'quota'));
  const security = record(field(source, 'security'));
  const about = record(field(source, 'about'));
  return {
    locale: oneOf(field(source, 'locale'), LOCALE_SETTINGS, DEFAULT_UI_SETTINGS.locale),
    bundlePluginHash: pluginHash(field(source, 'bundle_plugin_hash')),
    render: {
      keyRender: oneOf(field(render, 'keyRender'), KEY_RENDER_MODES, DEFAULT_RENDER.keyRender),
      maxFps: integer(field(render, 'maxFps'), 1, 240, DEFAULT_RENDER.maxFps),
      coalesceMs: integer(field(render, 'coalesceMs'), 0, 1000, DEFAULT_RENDER.coalesceMs),
      memo:
        typeof field(render, 'memo') === 'boolean'
          ? (field(render, 'memo') as boolean)
          : DEFAULT_RENDER.memo,
      inkPatches: patches(field(render, 'inkPatches'), DEFAULT_RENDER.inkPatches),
      historyWindow: integer(
        field(render, 'historyWindow'),
        0,
        1_000_000,
        DEFAULT_RENDER.historyWindow,
      ),
    },
    runtime: {
      maxSemiSpaceMB: integer(
        field(runtime, 'maxSemiSpaceMB'),
        1,
        256,
        DEFAULT_RUNTIME.maxSemiSpaceMB,
      ),
      // 0 means "not set or not valid": V8 keeps its own limit.
      maxOldSpaceMB: oldSpace === 0 ? DEFAULT_RUNTIME.maxOldSpaceMB : oldSpace,
      exitGraceMs: integer(field(runtime, 'exitGraceMs'), 0, 60_000, DEFAULT_RUNTIME.exitGraceMs),
    },
    keyboard: {
      protocol: oneOf(field(keyboard, 'protocol'), KEYBOARD_PROTOCOLS, DEFAULT_KEYBOARD.protocol),
    },
    keymap: {
      preset: oneOf(field(keymap, 'preset'), KEYMAP_PRESETS, DEFAULT_KEYMAP.preset),
      environment: oneOf(
        field(keymap, 'environment'),
        KEYMAP_ENVIRONMENTS,
        DEFAULT_KEYMAP.environment,
      ),
      labels: oneOf(field(keymap, 'labels'), KEY_LABEL_STYLES, DEFAULT_KEYMAP.labels),
      overrides: overrides(field(keymap, 'overrides')),
    },
    tuiLayout: {
      sidebarWidth: integer(
        field(tuiLayout, 'sidebarWidth'),
        16,
        80,
        DEFAULT_TUI_LAYOUT.sidebarWidth,
      ),
      railWidth: integer(field(tuiLayout, 'railWidth'), 3, 16, DEFAULT_TUI_LAYOUT.railWidth),
      contextWidth: integer(
        field(tuiLayout, 'contextWidth'),
        24,
        80,
        DEFAULT_TUI_LAYOUT.contextWidth,
      ),
      minChatWidth: integer(
        field(tuiLayout, 'minChatWidth'),
        20,
        200,
        DEFAULT_TUI_LAYOUT.minChatWidth,
      ),
      minPanelWidth: integer(
        field(tuiLayout, 'minPanelWidth'),
        20,
        200,
        DEFAULT_TUI_LAYOUT.minPanelWidth,
      ),
      chatStep: integer(field(tuiLayout, 'chatStep'), 1, 20, DEFAULT_TUI_LAYOUT.chatStep),
      scrollStep: oneOf(
        field(tuiLayout, 'scrollStep'),
        SCROLL_STEPS,
        DEFAULT_TUI_LAYOUT.scrollStep,
      ),
      density: oneOf(field(tuiLayout, 'density'), DENSITIES, DEFAULT_TUI_LAYOUT.density),
      sidebarEdge: oneOf(
        field(tuiLayout, 'sidebarEdge'),
        SIDEBAR_EDGE_MODES,
        DEFAULT_TUI_LAYOUT.sidebarEdge,
      ),
      columns: oneOf(field(tuiLayout, 'columns'), COLUMNS_MODES, DEFAULT_TUI_LAYOUT.columns),
      contextColumn: oneOf(
        field(tuiLayout, 'contextColumn'),
        CONTEXT_COLUMN_MODES,
        DEFAULT_TUI_LAYOUT.contextColumn,
      ),
      diffView: oneOf(field(tuiLayout, 'diffView'), DIFF_VIEWS, DEFAULT_TUI_LAYOUT.diffView),
      quotaForecast: oneOf(
        field(tuiLayout, 'quotaForecast'),
        QUOTA_FORECAST_MODES,
        DEFAULT_TUI_LAYOUT.quotaForecast,
      ),
    },
    trajectories: {
      open: oneOf(field(trajectories, 'open'), TRAJECTORY_OPEN_MODES, DEFAULT_TRAJECTORIES.open),
      keep: integer(field(trajectories, 'keep'), 100, 100_000, DEFAULT_TRAJECTORIES.keep),
      diffLines: integer(
        field(trajectories, 'diff_lines'),
        10,
        10_000,
        DEFAULT_TRAJECTORIES.diffLines,
      ),
      follow: oneOf(
        field(trajectories, 'follow'),
        TRAJECTORY_FOLLOW_MODES,
        DEFAULT_TRAJECTORIES.follow,
      ),
    },
    chat: {
      queue: oneOf(field(chat, 'queue'), CHAT_QUEUE_MODES, DEFAULT_CHAT.queue),
      suggestions: integer(field(chat, 'suggestions'), 0, 30, DEFAULT_CHAT.suggestions),
      decisionFocus: oneOf(
        field(chat, 'decisionFocus'),
        CHAT_DECISION_FOCUS_MODES,
        DEFAULT_CHAT.decisionFocus,
      ),
      decisionClick: oneOf(
        field(chat, 'decisionClick'),
        CHAT_DECISION_CLICK_MODES,
        DEFAULT_CHAT.decisionClick,
      ),
      esc: oneOf(field(chat, 'esc'), CHAT_ESC_MODES, DEFAULT_CHAT.esc),
      directorFooter: oneOf(
        field(chat, 'directorFooter'),
        CHAT_DIRECTOR_FOOTER_MODES,
        DEFAULT_CHAT.directorFooter,
      ),
      history: integer(field(chat, 'history'), 0, 200, DEFAULT_CHAT.history),
      noScenario: oneOf(field(chat, 'noScenario'), CHAT_NO_SCENARIO_MODES, DEFAULT_CHAT.noScenario),
      working: oneOf(field(chat, 'working'), CHAT_WORKING_MODES, DEFAULT_CHAT.working),
      markdown: oneOf(field(chat, 'markdown'), CHAT_MARKDOWN_MODES, DEFAULT_CHAT.markdown),
      tools: oneOf(field(chat, 'tools'), CHAT_TOOLS_MODES, DEFAULT_CHAT.tools),
      turnFooter: oneOf(field(chat, 'turnFooter'), CHAT_TURN_FOOTER_MODES, DEFAULT_CHAT.turnFooter),
      options: oneOf(field(chat, 'options'), CHAT_OPTIONS_MODES, DEFAULT_CHAT.options),
      colors: oneOf(field(chat, 'colors'), CHAT_COLORS_MODES, DEFAULT_CHAT.colors),
      links: oneOf(field(chat, 'links'), CHAT_LINKS_MODES, DEFAULT_CHAT.links),
      diff: oneOf(field(chat, 'diff'), CHAT_DIFF_MODES, DEFAULT_CHAT.diff),
      highlight: oneOf(field(chat, 'highlight'), CHAT_HIGHLIGHT_MODES, DEFAULT_CHAT.highlight),
      bang: oneOf(field(chat, 'bang'), CHAT_BANG_MODES, DEFAULT_CHAT.bang),
      bangSession: oneOf(
        field(chat, 'bangSession'),
        CHAT_BANG_SESSION_MODES,
        DEFAULT_CHAT.bangSession,
      ),
      bangInput: oneOf(field(chat, 'bangInput'), CHAT_BANG_INPUT_MODES, DEFAULT_CHAT.bangInput),
    },
    input: parseInputSettings(field(source, 'input')),
    overview: parseOverviewSettings(field(source, 'overview')),
    usage: parseUsageSettings(field(source, 'usage')),
    mouse: oneOf(field(source, 'mouse'), MOUSE_MODES, DEFAULT_UI_SETTINGS.mouse),
    theme: oneOf(field(source, 'theme'), THEME_MODES, DEFAULT_UI_SETTINGS.theme),
    themePreview: oneOf(
      field(source, 'themePreview'),
      THEME_PREVIEW_MODES,
      DEFAULT_UI_SETTINGS.themePreview,
    ),
    focusBorder: oneOf(
      field(source, 'focusBorder'),
      FOCUS_BORDER_MODES,
      DEFAULT_UI_SETTINGS.focusBorder,
    ),
    paletteLayout: oneOf(
      field(source, 'paletteLayout'),
      PALETTE_LAYOUT_MODES,
      DEFAULT_UI_SETTINGS.paletteLayout,
    ),
    clipboardCopy: oneOf(
      field(clipboard, 'copy'),
      CLIPBOARD_COPY_MODES,
      DEFAULT_UI_SETTINGS.clipboardCopy,
    ),
    tuiMouse: {
      wheelLines: integer(field(tuiMouse, 'wheelLines'), 1, 50, DEFAULT_TUI_MOUSE.wheelLines),
      copyMaxBytes: integer(
        field(tuiMouse, 'copyMaxBytes'),
        1,
        10_000_000,
        DEFAULT_TUI_MOUSE.copyMaxBytes,
      ),
    },
    setup: {
      open: oneOf(field(setup, 'open'), SETUP_OPEN_MODES, DEFAULT_SETUP.open),
      readTimeoutMs: integer(
        field(setup, 'readTimeoutMs'),
        100,
        60_000,
        DEFAULT_SETUP.readTimeoutMs,
      ),
      reviewNotes: oneOf(
        field(setup, 'reviewNotes'),
        SETUP_REVIEW_NOTES_MODES,
        DEFAULT_SETUP.reviewNotes,
      ),
      modelPick: oneOf(field(setup, 'modelPick'), SETUP_MODEL_PICK_MODES, DEFAULT_SETUP.modelPick),
      effortStart: oneOf(
        field(setup, 'effortStart'),
        SETUP_EFFORT_START_MODES,
        DEFAULT_SETUP.effortStart,
      ),
      executorsInput: oneOf(
        field(setup, 'executorsInput'),
        SETUP_EXECUTORS_INPUT_MODES,
        DEFAULT_SETUP.executorsInput,
      ),
      executorsLayout: oneOf(
        field(setup, 'executorsLayout'),
        SETUP_EXECUTORS_LAYOUT_MODES,
        DEFAULT_SETUP.executorsLayout,
      ),
    },
    newProject: {
      repo: oneOf(field(newProject, 'repo'), NEW_PROJECT_REPO_MODES, DEFAULT_NEW_PROJECT.repo),
      type: oneOf(field(newProject, 'type'), NEW_PROJECT_TYPE_MODES, DEFAULT_NEW_PROJECT.type),
      picker: oneOf(
        field(newProject, 'picker'),
        NEW_PROJECT_PICKER_MODES,
        DEFAULT_NEW_PROJECT.picker,
      ),
      hidden: oneOf(
        field(newProject, 'hidden'),
        NEW_PROJECT_HIDDEN_MODES,
        DEFAULT_NEW_PROJECT.hidden,
      ),
      favorites: strings(field(newProject, 'favorites'), DEFAULT_NEW_PROJECT.favorites),
    },
    sidebar: {
      finishedPlays: oneOf(
        field(sidebar, 'finishedPlays'),
        SIDEBAR_FINISHED_MODES,
        DEFAULT_SIDEBAR.finishedPlays,
      ),
      finishedLimit: integer(
        field(sidebar, 'finishedLimit'),
        1,
        500,
        DEFAULT_SIDEBAR.finishedLimit,
      ),
    },
    login: {
      browser: oneOf(field(login, 'browser'), LOGIN_BROWSER_MODES, DEFAULT_LOGIN.browser),
    },
    settingsTab: {
      limits: oneOf(
        field(settingsTab, 'limits'),
        SETTINGS_TAB_LIMITS_MODES,
        DEFAULT_SETTINGS_TAB.limits,
      ),
      roles: oneOf(
        field(settingsTab, 'roles'),
        SETTINGS_TAB_ROLES_MODES,
        DEFAULT_SETTINGS_TAB.roles,
      ),
      modelsAfterLogin: oneOf(
        field(settingsTab, 'modelsAfterLogin'),
        SETTINGS_TAB_MODELS_AFTER_LOGIN_MODES,
        DEFAULT_SETTINGS_TAB.modelsAfterLogin,
      ),
    },
    workflowsTab: {
      validate: oneOf(
        field(workflowsTab, 'validate'),
        WORKFLOWS_TAB_VALIDATE_MODES,
        DEFAULT_WORKFLOWS_TAB.validate,
      ),
      validateDelayMs: integer(
        field(workflowsTab, 'validateDelayMs'),
        0,
        5000,
        DEFAULT_WORKFLOWS_TAB.validateDelayMs,
      ),
      activate: oneOf(
        field(workflowsTab, 'activate'),
        WORKFLOWS_TAB_ACTIVATE_MODES,
        DEFAULT_WORKFLOWS_TAB.activate,
      ),
      indent: integer(field(workflowsTab, 'indent'), 1, 8, DEFAULT_WORKFLOWS_TAB.indent),
      onLibraryChange: oneOf(
        field(workflowsTab, 'onLibraryChange'),
        WORKFLOWS_TAB_ON_LIBRARY_CHANGE_MODES,
        DEFAULT_WORKFLOWS_TAB.onLibraryChange,
      ),
    },
    agenda: {
      historyRows: integer(field(agenda, 'historyRows'), 1, 100, DEFAULT_AGENDA.historyRows),
      confirm: oneOf(field(agenda, 'confirm'), AGENDA_CONFIRM_MODES, DEFAULT_AGENDA.confirm),
    },
    quota: {
      show: oneOf(field(quota, 'show'), QUOTA_SHOW_MODES, DEFAULT_QUOTA.show),
    },
    security: {
      banner: oneOf(field(security, 'banner'), SECURITY_BANNER_MODES, DEFAULT_SECURITY.banner),
    },
    about: {
      splash: oneOf(field(about, 'splash'), ABOUT_SPLASH_MODES, DEFAULT_ABOUT.splash),
      art: oneOf(field(about, 'art'), ABOUT_ART_MODES, DEFAULT_ABOUT.art),
      color: oneOf(field(about, 'color'), ABOUT_COLOR_MODES, DEFAULT_ABOUT.color),
      splashSeconds: integer(field(about, 'splashSeconds'), 1, 30, DEFAULT_ABOUT.splashSeconds),
    },
  };
}
