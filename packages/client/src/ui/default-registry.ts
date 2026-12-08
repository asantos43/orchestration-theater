// SPDX-License-Identifier: MPL-2.0
import { APP_KEYMAP_PRESETS } from '@otheater/protocol';
import { createUiRegistry, type UiRegistryDefinition } from './registry.js';

/**
 * The keys of the terminal in the two presets of 5.13 (N35): `agents`, the default, where the
 * text box keeps the editing keys and the layout uses Alt with a free letter, and `classic`, the
 * Ctrl keys of v0.7. When one list is given, both presets share it. The table of 5.13 has no
 * separate macOS column (the Alt is the Option), so `mac` stays free for a future difference.
 */
function terminalKeys(agents: readonly string[], classic: readonly string[] = agents) {
  return {
    tui: { agents: { default: [...agents] }, classic: { default: [...classic] } },
  };
}

/** The combinations of a preset of the web and of the desktop (the Ctrl ones; the macOS list comes from them). */
type WebCombos = readonly string[];

/**
 * N39, "Na web": on macOS the Ctrl of the `claude` preset becomes Cmd, except in Ctrl+Tab and
 * Ctrl+` (the ones macOS keeps for the window and the app). Written once, here, so the table of the
 * preset has a single column.
 */
export function claudeMacCombo(combo: string): string {
  const parts = combo.split('+');
  const key = parts[parts.length - 1];
  if (key === 'Tab' || key === '`') return combo;
  return parts.map((part) => (part === 'Ctrl' ? 'Cmd' : part)).join('+');
}

/** The preset to its combinations, for one surface (`mac` is the `claudeMacCombo` of the `claude` preset). */
type PresetCombos = Record<string, { default: string[]; mac: string[] }>;

function presetCombos(spec: WebSpec): PresetCombos {
  const presets: PresetCombos = {};
  for (const [name, combos] of Object.entries(spec) as [string, WebCombos | undefined][]) {
    if (combos === undefined) continue;
    presets[name] = {
      default: [...combos],
      mac: name === 'claude' ? combos.map(claudeMacCombo) : [...combos],
    };
  }
  return presets;
}

/** The combinations of an entry, by preset. */
interface WebSpec {
  readonly claude?: WebCombos;
  readonly agents?: WebCombos;
  readonly classic?: WebCombos;
}

/**
 * The keys of the web in the three presets of `app.keymap.preset` (N39, P10 of docs/32). `claude`
 * is the table of N39 without what a browser reserves (Ctrl+N, Ctrl+W, Ctrl+T, Ctrl+Tab). The two
 * others start from the terminal's. The actions only the web has (P10b, N416, the owner's table of
 * 2026-12-03): `classic` takes the keys of `claude`, which do not collide with its own; `agents`
 * takes the Alt family (Alt+N, Alt+R, Alt+L, Alt+O, Alt+[ and Alt+], Alt+1 to Alt+9, and Alt+Shift
 * for the rest), away from Alt+D, Alt+E and Alt+F, which a browser may keep for its menus [N].
 *
 * The desktop (P3 of Phase 13) is the same app in a window of its own, so it has the keys of the
 * web too. What a browser reserves, and the desktop does not, goes in `desktop`: per preset, those
 * combinations take the place of the web's (a preset the argument leaves out keeps the web's).
 */
function webKeys(spec: WebSpec, desktop: WebSpec = {}) {
  return {
    web: presetCombos(spec),
    desktop: presetCombos({ ...spec, ...desktop }),
  };
}

/** The keys of an entry only the desktop has (`desktop`, as in {@link webKeys}). */
function desktopKeys(spec: WebSpec) {
  return { desktop: presetCombos(spec) };
}

/**
 * The keys of the system on the desktop (zoom, reload, full screen, quit, the editing of the text):
 * the same in the three presets, since they are the operating system's and not the app's. Ctrl
 * becomes Cmd on macOS in every preset, as in the menus of the system; `mac` gives the ones that
 * differ (the full screen is Ctrl+Cmd+F there) [N: not checked on a Mac].
 */
function systemKeys(combos: WebCombos, mac: WebCombos = combos.map(claudeMacCombo)) {
  const presets: PresetCombos = {};
  for (const name of APP_KEYMAP_PRESETS) presets[name] = { default: [...combos], mac: [...mac] };
  return { desktop: presets };
}

/** The keys of one entry in the terminal and on the web. */
function bothKeys(
  tui: { agents: readonly string[]; classic?: readonly string[] },
  web: Parameters<typeof webKeys>[0],
) {
  return { ...terminalKeys(tui.agents, tui.classic), ...webKeys(web) };
}

const WEB_AND_DESKTOP = ['web', 'desktop'] as const;

/**
 * `Ctrl+1` to `Ctrl+9` (`claude`, `classic`) and `Alt+1` to `Alt+9` (`agents`, P10b, N416): go to the
 * scenario of that position in the side bar (N39). A browser may keep these for its own tabs [N]:
 * `app.keymap.digits: off` takes them away in every preset.
 */
const GO_TO_SCENARIOS = Array.from({ length: 9 }, (_, index) => ({
  id: `scenarios.go${String(index + 1)}`,
  textKey: `actions.scenarios.go${String(index + 1)}`,
  group: 'scenarios',
  surfaces: [...WEB_AND_DESKTOP],
  // [proposta] Nine lines in the palette would only repeat the scenarios section, which already lists them.
  palette: false,
  keys: webKeys({
    claude: [`Ctrl+${String(index + 1)}`],
    agents: [`Alt+${String(index + 1)}`],
    classic: [`Ctrl+${String(index + 1)}`],
  }),
}));

/** The text box actions: id, keys in `agents` and keys in `classic`. */
type TextBoxRow = readonly [name: string, agents: readonly string[], classic?: readonly string[]];
const TEXT_BOX_KEYS: readonly TextBoxRow[] = [
  ['submit', ['Enter']],
  ['newline', ['Ctrl+J', 'Shift+Enter', 'Alt+Enter'], ['Shift+Enter', 'Alt+Enter']],
  ['left', ['Left', 'Ctrl+B'], ['Left']],
  ['right', ['Right', 'Ctrl+F'], ['Right']],
  ['wordLeft', ['Ctrl+Left', 'Alt+B'], ['Alt+B']],
  ['wordRight', ['Ctrl+Right', 'Alt+F'], ['Alt+F']],
  ['lineStart', ['Home', 'Ctrl+A']],
  ['lineEnd', ['End', 'Ctrl+E']],
  ['up', ['Up']],
  ['down', ['Down']],
  ['backspace', ['Backspace']],
  ['delete', ['Delete']],
  ['killToEnd', ['Ctrl+K'], []],
  ['killToStart', ['Ctrl+U']],
  ['killWordBack', ['Ctrl+W', 'Alt+Backspace'], ['Alt+Backspace']],
  ['killWordForward', ['Alt+D']],
  ['yank', ['Ctrl+Y']],
  ['historySearch', ['Ctrl+R']],
  ['externalEditor', ['Ctrl+G']],
  ['pasteImage', ['Ctrl+V']],
  ['cancel', ['Esc']],
];

function textBoxActions(): NonNullable<UiRegistryDefinition['actions']> {
  return TEXT_BOX_KEYS.map(([name, agents, classic]) => ({
    id: `input.${name}`,
    textKey: `actions.input.${name}`,
    group: 'input',
    context: 'textBox' as const,
    surfaces: ['tui' as const],
    // The editing keys are not commands of the palette: they act on the text the cursor is in.
    palette: false,
    keys: terminalKeys(agents, classic),
  }));
}

/**
 * The actions of the tab Settings (P16 of docs/18): the keys of its items, in the context `settings`
 * (alive with `panel`, so the arrows and Enter keep walking and folding the sections; the tab
 * Directives may take the same letters). [proposta] The letters are bare
 * because the tab has no text field open while they act; with a field open the shell hands every
 * key to it. They are not commands of the palette: they act on the item under the cursor.
 */
const SETTINGS_KEYS: readonly (readonly [
  name: string,
  keys: readonly string[],
  bar?: readonly [textKey: string, order: number],
])[] = [
  ['itemPrev', ['K']],
  ['itemNext', ['J']],
  ['moveUp', ['Shift+Up']],
  ['moveDown', ['Shift+Down']],
  // In the bar (N324, the owner's test on Windows: "L" did nothing on an empty list and no key
  // said how to add an account). [proposta] Which keys go to the bar, and their order.
  ['login', ['L'], ['bar.settings.login', 17]],
  // N330 [proposta] (the owner on Windows: the Codex account had no Executor and no key listed its
  // models): the list of models of the account under the cursor. `M` for models.
  ['models', ['M'], ['bar.settings.models', 19]],
  ['add', ['A'], ['bar.settings.add', 16]],
  ['remove', ['X']],
  ['edit', ['E']],
  ['unset', ['U']],
  ['scope', ['S']],
  // The setup assistant (P17), opened from the tab: add an account, change the preset, or resume
  // (or redo) the first run. [proposta] `W` for the wizard; no tab key takes it.
  ['assistantAccount', ['W'], ['bar.settings.assistant', 18]],
  ['assistantPreset', ['P']],
  ['assistantFirstRun', ['Shift+W']],
];

function settingsActions(): NonNullable<UiRegistryDefinition['actions']> {
  return SETTINGS_KEYS.map(([name, keys, bar]) => ({
    id: `settings.${name}`,
    textKey: `actions.settings.${name}`,
    group: 'settings',
    context: 'settings' as const,
    surfaces: ['tui' as const],
    palette: false,
    keys: terminalKeys(keys),
    ...(bar === undefined ? {} : { bar: { textKey: bar[0], order: bar[1] } }),
  }));
}

/**
 * The actions of the tab Plugins (P11 of Phase 9), in the context `plugins`: alive with `panel`, so
 * the arrows and Enter keep walking and folding the sections. [proposta] Bare letters, like the
 * tab Settings: the tab has no text field (the secrets are set with `ot plugin secret set`, there
 * is no route to write one), and the confirmation of a command takes the keyboard while it is
 * open. They are not commands of the palette: they act on the plugin under the cursor.
 */
const PLUGINS_KEYS: readonly (readonly [name: string, keys: readonly string[]])[] = [
  ['itemPrev', ['K']],
  ['itemNext', ['J']],
  ['enable', ['E']],
  ['disable', ['D']],
  // Picks the next action block of the panel (it wraps), and runs the one picked.
  ['actionNext', ['N']],
  ['action', ['A']],
  ['reload', ['R']],
];

function pluginsActions(): NonNullable<UiRegistryDefinition['actions']> {
  return PLUGINS_KEYS.map(([name, keys]) => ({
    id: `plugins.${name}`,
    textKey: `actions.plugins.${name}`,
    group: 'plugins',
    context: 'plugins' as const,
    surfaces: ['tui' as const],
    palette: false,
    keys: terminalKeys(keys),
  }));
}

/**
 * The actions of the tab Workflows (P11 of Phase 11b), in the context `workflows`. [proposta] In
 * the list they are bare letters, like the tabs Settings and Plugins (`K`/`J` walk the versions,
 * `E` edits the one under the cursor, `N` starts a new definition, `A` activates, `D` turns the
 * active version off, `R` reads the library again). The editor takes the keyboard (the text is
 * typed there), so its commands are Ctrl keys: `Ctrl+N` goes to the next problem the validator
 * found, `Ctrl+S` saves, `Ctrl+G` saves what is unsaved and activates, `Esc` leaves. They are not commands of the palette: they act on the version on screen.
 */
const WORKFLOWS_KEYS: readonly (readonly [name: string, keys: readonly string[]])[] = [
  ['itemPrev', ['K']],
  ['itemNext', ['J']],
  ['edit', ['E']],
  ['new', ['N']],
  ['activate', ['A']],
  ['deactivate', ['D']],
  ['reload', ['R']],
  ['nextIssue', ['Ctrl+N']],
  ['save', ['Ctrl+S']],
  ['saveActivate', ['Ctrl+G']],
  ['close', ['Esc']],
];

function workflowsActions(): NonNullable<UiRegistryDefinition['actions']> {
  return WORKFLOWS_KEYS.map(([name, keys]) => ({
    id: `workflows.${name}`,
    textKey: `actions.workflows.${name}`,
    group: 'workflows',
    context: 'workflows' as const,
    surfaces: ['tui' as const],
    palette: false,
    keys: terminalKeys(keys),
  }));
}

/**
 * The actions of the tab Bundles (P14 of Phase 11c), in the context `bundles`. [proposta] Bare
 * letters, like the tabs Settings, Plugins and Workflows: `K`/`J` walk the list, `I` installs (asks
 * for the origin, then shows the full preview), `U` updates the one under the cursor (reads its
 * origin again and shows what changed), `E` and `D` turn the plugins it brought on and off in the
 * project selected in the side bar, `O` and `F` turn the whole bundle on and off (all projects),
 * `X` removes it and `R` reads the list again. The origin is typed in a line that takes the
 * keyboard while it is open, and every confirmation takes it too. They are not commands of the
 * palette: they act on the bundle under the cursor.
 */
const BUNDLES_KEYS: readonly (readonly [name: string, keys: readonly string[]])[] = [
  ['itemPrev', ['K']],
  ['itemNext', ['J']],
  ['install', ['I']],
  ['update', ['U']],
  ['enable', ['E']],
  ['disable', ['D']],
  ['turnOn', ['O']],
  ['turnOff', ['F']],
  ['remove', ['X']],
  ['reload', ['R']],
];

function bundlesActions(): NonNullable<UiRegistryDefinition['actions']> {
  return BUNDLES_KEYS.map(([name, keys]) => ({
    id: `bundles.${name}`,
    textKey: `actions.bundles.${name}`,
    group: 'bundles',
    context: 'bundles' as const,
    surfaces: ['tui' as const],
    palette: false,
    keys: terminalKeys(keys),
  }));
}

/**
 * The actions of the tab Agenda (P12 of Phase 9b), in the context `agenda`. [proposta] Bare letters,
 * like the tabs Settings, Plugins, Workflows and Bundles: `K`/`J` walk the scheduled tasks, `P`
 * pauses the one under the cursor (it stops firing), `E` resumes it, `N` runs it now (one run that
 * does not move its schedule) and `R` reads the list again. A pause and a run now ask first
 * (`ui.agenda.confirm`); the question takes the keyboard while it is open. They are not commands of
 * the palette: they act on the task under the cursor.
 */
const AGENDA_KEYS: readonly (readonly [name: string, keys: readonly string[]])[] = [
  ['itemPrev', ['K']],
  ['itemNext', ['J']],
  ['pause', ['P']],
  ['resume', ['E']],
  ['runNow', ['N']],
  ['reload', ['R']],
];

function agendaActions(): NonNullable<UiRegistryDefinition['actions']> {
  return AGENDA_KEYS.map(([name, keys]) => ({
    id: `agenda.${name}`,
    textKey: `actions.agenda.${name}`,
    group: 'agenda',
    context: 'agenda' as const,
    surfaces: ['tui' as const],
    palette: false,
    keys: terminalKeys(keys),
  }));
}

/**
 * The actions of the setup assistant (P17 of docs/18), in the context `setup`: the screen of the
 * assistant is not an area of the layout, so these keys are alive only while it is open. [proposta]
 * The letters are bare because a field is read by the screen itself, which takes every key while a
 * line is being typed. They are not commands of the palette: they act on the step on screen.
 * `advance` is Enter on every step (answer the step, or confirm at the review); `back` is Esc (go
 * back one step, or leave the assistant at the first one, keeping the run to resume).
 */
const SETUP_KEYS: readonly (readonly [
  name: string,
  keys: readonly string[],
  bar?: readonly [textKey: string, order: number],
])[] = [
  ['advance', ['Enter'], ['bar.setup.advance', 10]],
  ['back', ['Esc'], ['bar.setup.back', 12]],
  ['itemPrev', ['Up', 'K']],
  ['itemNext', ['Down', 'J']],
  ['toggle', ['Space'], ['bar.setup.toggle', 14]],
  ['moveUp', ['Shift+Up']],
  ['moveDown', ['Shift+Down']],
  ['add', ['A'], ['bar.setup.add', 16]],
  ['edit', ['E'], ['bar.setup.edit', 18]],
  ['remove', ['X']],
  ['install', ['I'], ['bar.setup.install', 17]],
  ['reload', ['R']],
  ['cancel', ['C'], ['bar.setup.cancel', 20]],
  // N324: at the review, the detail of the notes the screen folds (`ui.setup.reviewNotes`). [proposta] D.
  ['details', ['D'], ['bar.setup.details', 19]],
  // N326: at the step that adds an account, continue without one. [proposta] S.
  ['skip', ['S'], ['bar.setup.skip', 15]],
  // N333: at the step of the Executors, the effort of the row under the cursor ([proposta] ←/→); `/`
  // opens the typed line `<account> <model> [effort]`. N335: in the table ←/→ walk the editable
  // cells; at the review, P changes the roles of any Executor of the plan.
  ['effortPrev', ['Left']],
  ['effortNext', ['Right'], ['bar.setup.effort', 13]],
  ['type', ['/'], ['bar.setup.type', 16]],
  ['role', ['P'], ['bar.setup.role', 18]],
];

function setupActions(): NonNullable<UiRegistryDefinition['actions']> {
  return SETUP_KEYS.map(([name, keys, bar]) => ({
    id: `setup.${name}`,
    textKey: `actions.setup.${name}`,
    group: 'setup',
    context: 'setup' as const,
    surfaces: ['tui' as const],
    palette: false,
    keys: terminalKeys(keys),
    ...(bar === undefined ? {} : { bar: { textKey: bar[0], order: bar[1] } }),
  }));
}

/**
 * The actions of the system the desktop has and the web and the terminal do not (the table of N39,
 * group "Janela"): zoom, reload, full screen and the editing of the text. The shell gives each one
 * the behaviour of the system through its `role` in the native menu; the keys are the table's, the
 * same in the three presets (they are the system's, not the app's). The web never lists them: it
 * answers none of them. [proposta] The text of `F10` (application menu) and Find (Ctrl+F, F3) of
 * the table are not here: they need a screen of their own, which Phase 13 does not have.
 */
function desktopSystemActions(): NonNullable<UiRegistryDefinition['actions']> {
  const window = (
    name: string,
    role: 'zoomIn' | 'zoomOut' | 'resetZoom' | 'reload' | 'togglefullscreen',
    order: number,
    keys: WebCombos,
    mac?: WebCombos,
  ) => ({
    id: `window.${name}`,
    textKey: `actions.window.${name}`,
    group: 'window',
    surfaces: ['desktop' as const],
    keys: systemKeys(keys, mac),
    menu: { group: 'view' as const, order, role },
  });
  const edit = (
    name: string,
    role: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll',
    order: number,
    keys: WebCombos,
  ) => ({
    id: `edit.${name}`,
    textKey: `actions.edit.${name}`,
    group: 'edit',
    surfaces: ['desktop' as const],
    // The editing keys act on the text under the cursor, they are not commands of the palette.
    palette: false,
    keys: systemKeys(keys),
    menu: { group: 'edit' as const, order, role },
  });
  return [
    // N39: Ctrl+0, Ctrl+= and Ctrl+- (actual size, zoom in and zoom out), F5, F11.
    window('zoomReset', 'resetZoom', 30, ['Ctrl+0']),
    window('zoomIn', 'zoomIn', 31, ['Ctrl+=']),
    window('zoomOut', 'zoomOut', 32, ['Ctrl+-']),
    window('fullscreen', 'togglefullscreen', 40, ['F11'], ['Ctrl+Cmd+F']),
    window('reload', 'reload', 50, ['F5'], ['Cmd+R']),
    edit('undo', 'undo', 10, ['Ctrl+Z']),
    edit('redo', 'redo', 11, ['Ctrl+Shift+Z']),
    edit('cut', 'cut', 20, ['Ctrl+X']),
    edit('copy', 'copy', 21, ['Ctrl+C']),
    edit('paste', 'paste', 22, ['Ctrl+V']),
    edit('selectAll', 'selectAll', 30, ['Ctrl+A']),
  ];
}

/**
 * The entries of the registry for the terminal, from the table of 5.13 ("Mapa de teclas") and the
 * tabs of the work panel. The tab Agenda (P12 of Phase 9b) is the last one, on F9.
 */
const REGISTRY_DEFINITION: UiRegistryDefinition = {
  groups: [
    { id: 'layout', textKey: 'groups.layout', order: 10 },
    { id: 'tabs', textKey: 'groups.tabs', order: 20 },
    { id: 'scenarios', textKey: 'groups.scenarios', order: 22 },
    { id: 'navigation', textKey: 'groups.navigation', order: 25 },
    { id: 'decision', textKey: 'groups.decision', order: 30 },
    { id: 'input', textKey: 'groups.input', order: 35 },
    { id: 'settings', textKey: 'groups.settings', order: 37 },
    { id: 'plugins', textKey: 'groups.plugins', order: 39 },
    { id: 'workflows', textKey: 'groups.workflows', order: 39 },
    { id: 'bundles', textKey: 'groups.bundles', order: 39 },
    { id: 'agenda', textKey: 'groups.agenda', order: 39 },
    { id: 'setup', textKey: 'groups.setup', order: 38 },
    { id: 'general', textKey: 'groups.general', order: 40 },
    { id: 'window', textKey: 'groups.window', order: 41 },
    { id: 'edit', textKey: 'groups.edit', order: 42 },
  ],
  tabs: [
    {
      id: 'overview',
      textKey: 'tabs.overview',
      order: 10,
      keys: webKeys({ claude: ['Ctrl+Alt+N'], agents: ['Alt+O'], classic: ['Ctrl+Alt+N'] }),
      menu: { group: 'panels', order: 10 },
    },
    {
      id: 'trajectories',
      textKey: 'tabs.trajectories',
      order: 20,
      keys: {},
      menu: { group: 'panels', order: 11 },
    },
    {
      id: 'usage',
      textKey: 'tabs.usage',
      order: 30,
      keys: {},
      menu: { group: 'panels', order: 12 },
    },
    {
      id: 'direct',
      textKey: 'tabs.direct',
      order: 40,
      keys: {},
      menu: { group: 'panels', order: 13 },
    },
    { id: 'directives', textKey: 'tabs.directives', order: 50, keys: {} },
    {
      id: 'settings',
      textKey: 'tabs.settings',
      order: 60,
      keys: bothKeys(
        { agents: ['F5'] },
        { claude: ['Ctrl+,'], agents: ['Ctrl+,'], classic: ['Ctrl+,'] },
      ),
      menu: { group: 'panels', order: 20 },
    },
    {
      id: 'plugins',
      textKey: 'tabs.plugins',
      order: 70,
      keys: terminalKeys(['F6']),
      menu: { group: 'panels', order: 21 },
    },
    { id: 'workflows', textKey: 'tabs.workflows', order: 80, keys: terminalKeys(['F7']) },
    {
      id: 'bundles',
      textKey: 'tabs.bundles',
      order: 90,
      keys: terminalKeys(['F8']),
      menu: { group: 'panels', order: 22 },
    },
    {
      id: 'agenda',
      textKey: 'tabs.agenda',
      order: 100,
      keys: terminalKeys(['F9']),
      menu: { group: 'panels', order: 23 },
    },
  ],
  actions: [
    {
      id: 'layout.toggleSidebar',
      textKey: 'actions.layout.toggleSidebar',
      group: 'layout',
      keys: bothKeys(
        { agents: ['Alt+S'], classic: ['Ctrl+B'] },
        { claude: ['Ctrl+B'], agents: ['Alt+S'], classic: ['Ctrl+B'] },
      ),
      bar: { textKey: 'bar.layout.toggleSidebar', order: 10 },
      menu: { group: 'view', order: 20 },
    },
    {
      id: 'layout.togglePanel',
      textKey: 'actions.layout.togglePanel',
      group: 'layout',
      keys: bothKeys(
        { agents: ['Alt+J'], classic: ['Ctrl+J'] },
        { claude: ['Ctrl+.'], agents: ['Alt+J'], classic: ['Ctrl+J'] },
      ),
      bar: { textKey: 'bar.layout.togglePanel', order: 20 },
      menu: { group: 'view', order: 21 },
    },
    {
      // N39: Ctrl+\ closes the panel (the mockup's, and what the web did before the keymap).
      id: 'layout.closePanel',
      textKey: 'actions.layout.closePanel',
      group: 'layout',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({ claude: ['Ctrl+\\'], agents: ['Alt+Shift+J'], classic: ['Ctrl+\\'] }),
      menu: { group: 'view', order: 22 },
    },
    {
      id: 'layout.narrowChat',
      textKey: 'actions.layout.narrowChat',
      group: 'layout',
      surfaces: ['tui'],
      keys: terminalKeys(['Ctrl+Shift+Left'], ['Ctrl+Left']),
    },
    {
      id: 'layout.widenChat',
      textKey: 'actions.layout.widenChat',
      group: 'layout',
      surfaces: ['tui'],
      keys: terminalKeys(['Ctrl+Shift+Right'], ['Ctrl+Right']),
    },
    {
      // Tab moves the focus between the chat, its edge, the work panel, the side bar and the edge of the side bar (N277); P9.
      id: 'layout.focusNext',
      textKey: 'actions.layout.focusNext',
      group: 'layout',
      // N39: F6 and Shift+F6 go to the next and the previous region (the web does not take Tab).
      keys: bothKeys({ agents: ['Tab'] }, { claude: ['F6'], agents: ['F6'], classic: ['F6'] }),
      bar: { textKey: 'bar.layout.focusNext', order: 25 },
      menu: { group: 'view', order: 23 },
    },
    {
      id: 'layout.focusPrev',
      textKey: 'actions.layout.focusPrev',
      group: 'layout',
      keys: bothKeys(
        { agents: ['Shift+Tab'] },
        { claude: ['Shift+F6'], agents: ['Shift+F6'], classic: ['Shift+F6'] },
      ),
      menu: { group: 'view', order: 24 },
    },
    {
      id: 'tabs.add',
      textKey: 'actions.tabs.add',
      group: 'tabs',
      // Ctrl+T is the mockup's key (N403). The text box of the terminal has no use for it, so it is a
      // second key in `agents`; Alt+A stays the first one (the one the bar shows).
      // On the web Ctrl+T is the browser's: the command stays in the palette (N39). The desktop has no
      // browser to take it (the table of N39: "Nova aba do navegador"). [proposta] In `agents` it takes
      // the key of the terminal, Alt+A.
      keys: {
        ...terminalKeys(['Alt+A', 'Ctrl+T'], ['Ctrl+T']),
        ...desktopKeys({ claude: ['Ctrl+T'], agents: ['Alt+A'], classic: ['Ctrl+T'] }),
      },
      bar: { textKey: 'bar.tabs.add', order: 22 },
      menu: { group: 'file', order: 20 },
    },
    {
      id: 'tabs.close',
      textKey: 'actions.tabs.close',
      group: 'tabs',
      // On the web Ctrl+W is the browser's: the command stays in the palette (N39). On the desktop it
      // closes the tab (the table of N39: "fechar aba, painel ou cenário"); [proposta] `agents` takes
      // the terminal's Alt+W.
      keys: {
        ...terminalKeys(['Alt+W'], ['Ctrl+W']),
        ...desktopKeys({ claude: ['Ctrl+W'], agents: ['Alt+W'], classic: ['Ctrl+W'] }),
      },
      bar: { textKey: 'bar.tabs.close', order: 24 },
      menu: { group: 'file', order: 21 },
    },
    {
      id: 'tabs.openOrders',
      textKey: 'actions.tabs.openOrders',
      group: 'tabs',
      surfaces: [...WEB_AND_DESKTOP],
      section: 'screens',
      menu: { group: 'panels', order: 30 },
    },
    {
      id: 'tabs.openFiles',
      textKey: 'actions.tabs.openFiles',
      group: 'tabs',
      surfaces: [...WEB_AND_DESKTOP],
      section: 'screens',
      keys: webKeys({
        claude: ['Ctrl+Shift+F'],
        agents: ['Alt+Shift+F'],
        classic: ['Ctrl+Shift+F'],
      }),
      menu: { group: 'panels', order: 31 },
    },
    {
      id: 'scenarios.new',
      textKey: 'actions.scenarios.new',
      group: 'scenarios',
      surfaces: [...WEB_AND_DESKTOP],
      // N39: Ctrl+N is the browser's; on the web a new scenario is Ctrl+Shift+O. The desktop has both.
      keys: webKeys(
        { claude: ['Ctrl+Shift+O'], agents: ['Alt+N'], classic: ['Ctrl+Shift+O'] },
        { claude: ['Ctrl+N', 'Ctrl+Shift+O'], classic: ['Ctrl+N', 'Ctrl+Shift+O'] },
      ),
      menu: { group: 'file', order: 10 },
    },
    {
      id: 'scenarios.next',
      textKey: 'actions.scenarios.next',
      group: 'scenarios',
      surfaces: [...WEB_AND_DESKTOP],
      // N39: Ctrl+Tab is the browser's; on the web, Ctrl+Shift+] and Ctrl+Shift+[. The desktop has both.
      keys: webKeys(
        { claude: ['Ctrl+Shift+]'], agents: ['Alt+]'], classic: ['Ctrl+Shift+]'] },
        { claude: ['Ctrl+Tab', 'Ctrl+Shift+]'], classic: ['Ctrl+Tab', 'Ctrl+Shift+]'] },
      ),
      menu: { group: 'scenarios', order: 10 },
    },
    {
      id: 'scenarios.prev',
      textKey: 'actions.scenarios.prev',
      group: 'scenarios',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys(
        { claude: ['Ctrl+Shift+['], agents: ['Alt+['], classic: ['Ctrl+Shift+['] },
        { claude: ['Ctrl+Shift+Tab', 'Ctrl+Shift+['], classic: ['Ctrl+Shift+Tab', 'Ctrl+Shift+['] },
      ),
      menu: { group: 'scenarios', order: 11 },
    },
    ...GO_TO_SCENARIOS,
    {
      // N39: Ctrl+Shift+T reopens the last archived scenario [N: a browser may take the key first].
      id: 'scenarios.reopen',
      textKey: 'actions.scenarios.reopen',
      group: 'scenarios',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({
        claude: ['Ctrl+Shift+T'],
        agents: ['Alt+Shift+T'],
        classic: ['Ctrl+Shift+T'],
      }),
      menu: { group: 'file', order: 11 },
    },
    {
      id: 'scenarios.rename',
      textKey: 'actions.scenarios.rename',
      group: 'scenarios',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({ claude: ['Ctrl+Alt+R'], agents: ['Alt+R'], classic: ['Ctrl+Alt+R'] }),
      menu: { group: 'scenarios', order: 30 },
    },
    {
      id: 'scenarios.archive',
      textKey: 'actions.scenarios.archive',
      group: 'scenarios',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({
        claude: ['Ctrl+Shift+Backspace', 'Ctrl+Alt+A'],
        agents: ['Alt+Shift+A'],
        classic: ['Ctrl+Shift+Backspace', 'Ctrl+Alt+A'],
      }),
      menu: { group: 'scenarios', order: 31 },
    },
    {
      id: 'scenarios.copyLink',
      textKey: 'actions.scenarios.copyLink',
      group: 'scenarios',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({ claude: ['Ctrl+Alt+L'], agents: ['Alt+L'], classic: ['Ctrl+Alt+L'] }),
      menu: { group: 'scenarios', order: 32 },
    },
    {
      id: 'navigation.search',
      textKey: 'actions.navigation.search',
      group: 'navigation',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({
        claude: ['Ctrl+Shift+K'],
        agents: ['Alt+Shift+K'],
        classic: ['Ctrl+Shift+K'],
      }),
      menu: { group: 'view', order: 11 },
    },
    {
      id: 'navigation.back',
      textKey: 'actions.navigation.back',
      group: 'navigation',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({ claude: ['Alt+Left'], agents: ['Alt+Left'], classic: ['Alt+Left'] }),
      menu: { group: 'scenarios', order: 20 },
    },
    {
      id: 'navigation.forward',
      textKey: 'actions.navigation.forward',
      group: 'navigation',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({ claude: ['Alt+Right'], agents: ['Alt+Right'], classic: ['Alt+Right'] }),
      menu: { group: 'scenarios', order: 21 },
    },
    {
      id: 'chat.scrollUp',
      textKey: 'actions.chat.scrollUp',
      group: 'navigation',
      context: 'chat',
      palette: false,
      keys: terminalKeys(['PageUp']),
      bar: { textKey: 'bar.chat.scroll', order: 12 },
    },
    {
      id: 'chat.scrollDown',
      textKey: 'actions.chat.scrollDown',
      group: 'navigation',
      context: 'chat',
      palette: false,
      keys: terminalKeys(['PageDown']),
    },
    {
      id: 'chat.scrollTop',
      textKey: 'actions.chat.scrollTop',
      group: 'navigation',
      context: 'chat',
      palette: false,
      keys: terminalKeys(['Ctrl+Home']),
    },
    {
      id: 'chat.scrollBottom',
      textKey: 'actions.chat.scrollBottom',
      group: 'navigation',
      context: 'chat',
      palette: false,
      keys: terminalKeys(['Ctrl+End']),
    },
    {
      id: 'edge.narrow',
      textKey: 'actions.edge.narrow',
      group: 'navigation',
      context: 'edge',
      palette: false,
      keys: terminalKeys(['Left']),
      bar: { textKey: 'bar.edge.resize', order: 12 },
    },
    {
      id: 'edge.widen',
      textKey: 'actions.edge.widen',
      group: 'navigation',
      context: 'edge',
      palette: false,
      keys: terminalKeys(['Right']),
    },
    {
      // [proposta] The border between the side bar and the chat (N277): the same keys as the one of
      // the chat, in a context of its own so each border has its own bar of shortcuts.
      id: 'sidebarEdge.narrow',
      textKey: 'actions.sidebarEdge.narrow',
      group: 'navigation',
      context: 'sidebarEdge',
      palette: false,
      keys: terminalKeys(['Left']),
      bar: { textKey: 'bar.sidebarEdge.resize', order: 12 },
    },
    {
      id: 'sidebarEdge.widen',
      textKey: 'actions.sidebarEdge.widen',
      group: 'navigation',
      context: 'sidebarEdge',
      palette: false,
      keys: terminalKeys(['Right']),
    },
    {
      id: 'sidebar.up',
      textKey: 'actions.sidebar.up',
      group: 'navigation',
      context: 'sidebar',
      palette: false,
      keys: terminalKeys(['Up']),
    },
    {
      id: 'sidebar.down',
      textKey: 'actions.sidebar.down',
      group: 'navigation',
      context: 'sidebar',
      palette: false,
      keys: terminalKeys(['Down']),
    },
    {
      id: 'sidebar.activate',
      textKey: 'actions.sidebar.activate',
      group: 'navigation',
      context: 'sidebar',
      palette: false,
      keys: terminalKeys(['Enter']),
      bar: { textKey: 'bar.sidebar.activate', order: 12 },
    },
    {
      // [proposta] `N` in the side bar; the palette reaches it from any area (P22 of docs/18).
      id: 'sidebar.newProject',
      textKey: 'actions.sidebar.newProject',
      group: 'navigation',
      context: 'sidebar',
      keys: terminalKeys(['N']),
      bar: { textKey: 'bar.sidebar.newProject', order: 14 },
    },
    {
      // [proposta] `F` in the side bar opens and closes the "Terminadas" section (P11 of docs/19).
      id: 'sidebar.toggleFinished',
      textKey: 'actions.sidebar.toggleFinished',
      group: 'navigation',
      context: 'sidebar',
      keys: terminalKeys(['F']),
      bar: { textKey: 'bar.sidebar.toggleFinished', order: 15 },
    },
    {
      id: 'panel.prevTab',
      textKey: 'actions.panel.prevTab',
      group: 'navigation',
      context: 'panel',
      palette: false,
      keys: terminalKeys(['Left']),
      bar: { textKey: 'bar.panel.tabs', order: 12 },
    },
    {
      id: 'panel.nextTab',
      textKey: 'actions.panel.nextTab',
      group: 'navigation',
      context: 'panel',
      palette: false,
      keys: terminalKeys(['Right']),
    },
    {
      id: 'panel.up',
      textKey: 'actions.panel.up',
      group: 'navigation',
      context: 'panel',
      palette: false,
      keys: terminalKeys(['Up']),
    },
    {
      id: 'panel.down',
      textKey: 'actions.panel.down',
      group: 'navigation',
      context: 'panel',
      palette: false,
      keys: terminalKeys(['Down']),
    },
    {
      id: 'panel.pageUp',
      textKey: 'actions.panel.pageUp',
      group: 'navigation',
      context: 'panel',
      palette: false,
      keys: terminalKeys(['PageUp']),
    },
    {
      id: 'panel.pageDown',
      textKey: 'actions.panel.pageDown',
      group: 'navigation',
      context: 'panel',
      palette: false,
      keys: terminalKeys(['PageDown']),
    },
    {
      id: 'panel.activate',
      textKey: 'actions.panel.activate',
      group: 'navigation',
      context: 'panel',
      palette: false,
      keys: terminalKeys(['Enter']),
      bar: { textKey: 'bar.panel.activate', order: 14 },
    },
    // The tab Direct session (P19 of docs/18, 5.20): the panel is focused and the tab is the open one
    // (the context `direct`). Bare letters, like the tab Directives; the text of the conversation is
    // typed after `direct.talk`, which takes the keyboard. [proposta]
    {
      id: 'direct.new',
      textKey: 'actions.direct.new',
      group: 'navigation',
      context: 'direct',
      palette: false,
      keys: terminalKeys(['N']),
    },
    {
      id: 'direct.talk',
      textKey: 'actions.direct.talk',
      group: 'navigation',
      context: 'direct',
      palette: false,
      keys: terminalKeys(['T']),
    },
    {
      id: 'direct.cancel',
      textKey: 'actions.direct.cancel',
      group: 'navigation',
      context: 'direct',
      palette: false,
      keys: terminalKeys(['C']),
    },
    {
      id: 'direct.close',
      textKey: 'actions.direct.close',
      group: 'navigation',
      context: 'direct',
      palette: false,
      keys: terminalKeys(['X']),
    },
    {
      id: 'direct.promoteDemand',
      textKey: 'actions.direct.promoteDemand',
      group: 'navigation',
      context: 'direct',
      palette: false,
      keys: terminalKeys(['D']),
    },
    {
      id: 'direct.promotePiece',
      textKey: 'actions.direct.promotePiece',
      group: 'navigation',
      context: 'direct',
      palette: false,
      keys: terminalKeys(['P']),
    },
    {
      id: 'direct.previous',
      textKey: 'actions.direct.previous',
      group: 'navigation',
      context: 'direct',
      palette: false,
      keys: terminalKeys(['Shift+Up', 'K']),
    },
    {
      id: 'direct.next',
      textKey: 'actions.direct.next',
      group: 'navigation',
      context: 'direct',
      palette: false,
      keys: terminalKeys(['Shift+Down', 'J']),
    },
    // The tab Directives (P15 of docs/18, 5.17): the panel is focused and the tab is the open one
    // (the context `directives`). The keys are bare letters, which a tab context allows (the text box
    // is not in focus); another tab may take the same letters.
    // They are not commands of the palette: each one acts on the order the tab has selected.
    {
      id: 'directives.new',
      textKey: 'actions.directives.new',
      group: 'navigation',
      context: 'directives',
      palette: false,
      keys: terminalKeys(['N']),
    },
    {
      id: 'directives.extend',
      textKey: 'actions.directives.extend',
      group: 'navigation',
      context: 'directives',
      palette: false,
      keys: terminalKeys(['E']),
    },
    {
      id: 'directives.suspend',
      textKey: 'actions.directives.suspend',
      group: 'navigation',
      context: 'directives',
      palette: false,
      keys: terminalKeys(['S']),
    },
    {
      id: 'directives.revoke',
      textKey: 'actions.directives.revoke',
      group: 'navigation',
      context: 'directives',
      palette: false,
      keys: terminalKeys(['R']),
    },
    {
      id: 'directives.previous',
      textKey: 'actions.directives.previous',
      group: 'navigation',
      context: 'directives',
      palette: false,
      keys: terminalKeys(['Shift+Up', 'K']),
    },
    {
      id: 'directives.next',
      textKey: 'actions.directives.next',
      group: 'navigation',
      context: 'directives',
      palette: false,
      keys: terminalKeys(['Shift+Down', 'J']),
    },
    {
      id: 'overlay.close',
      textKey: 'actions.overlay.close',
      group: 'navigation',
      context: 'overlay',
      palette: false,
      keys: terminalKeys(['Esc']),
      bar: { textKey: 'bar.overlay.close', order: 12 },
    },
    {
      id: 'overlay.pageUp',
      textKey: 'actions.overlay.pageUp',
      group: 'navigation',
      context: 'overlay',
      palette: false,
      keys: terminalKeys(['PageUp']),
    },
    {
      id: 'overlay.pageDown',
      textKey: 'actions.overlay.pageDown',
      group: 'navigation',
      context: 'overlay',
      palette: false,
      keys: terminalKeys(['PageDown']),
    },
    {
      id: 'decision.answer',
      textKey: 'actions.decision.answer',
      group: 'decision',
      context: 'decision',
      keys: terminalKeys(['Enter']),
      bar: { textKey: 'bar.decision.answer', order: 15 },
    },
    // The other keys of the decision card (P26 of docs/18, N203): the card reads them from the keymap,
    // so `ui.keymap.overrides` reaches them. The number of an option stays the digit itself.
    {
      id: 'decision.up',
      textKey: 'actions.decision.up',
      group: 'decision',
      context: 'decision',
      palette: false,
      keys: terminalKeys(['Up']),
    },
    {
      id: 'decision.down',
      textKey: 'actions.decision.down',
      group: 'decision',
      context: 'decision',
      palette: false,
      keys: terminalKeys(['Down']),
    },
    {
      id: 'decision.mark',
      textKey: 'actions.decision.mark',
      group: 'decision',
      context: 'decision',
      palette: false,
      keys: terminalKeys(['Space']),
    },
    // The chat of the Producer (P12 of docs/18): the Director's decision card, the / suggestions and
    // the stop of the Director's reply.
    {
      id: 'decision.aside',
      textKey: 'actions.decision.aside',
      group: 'decision',
      context: 'decision',
      palette: false,
      keys: terminalKeys(['Esc']),
      bar: { textKey: 'bar.decision.aside', order: 16 },
    },
    {
      id: 'decision.open',
      textKey: 'actions.decision.open',
      group: 'decision',
      context: 'chat',
      keys: terminalKeys(['Ctrl+O']),
    },
    {
      id: 'chat.suggestNext',
      textKey: 'actions.chat.suggestNext',
      group: 'navigation',
      context: 'chat',
      palette: false,
      keys: terminalKeys(['Ctrl+N']),
    },
    {
      id: 'chat.suggestPrev',
      textKey: 'actions.chat.suggestPrev',
      group: 'navigation',
      context: 'chat',
      palette: false,
      keys: terminalKeys(['Ctrl+P']),
    },
    {
      id: 'chat.stop',
      textKey: 'actions.chat.stop',
      group: 'navigation',
      context: 'chat',
      keys: terminalKeys(['Esc']),
    },
    // The picker of the Director of the scenario (P14 of Phase 9, N242): the footer under the text box
    // shows it and a click opens it too. [proposta] `Alt+M` (M of model) in both presets: no other
    // action of the chat, the text box or the layout takes it.
    {
      id: 'chat.director',
      textKey: 'actions.chat.director',
      group: 'navigation',
      context: 'chat',
      keys: terminalKeys(['Alt+M']),
    },
    // Dictation (P14 of docs/32): starts it, and stops it and inserts the text. The web and the
    // desktop only: the terminal has no microphone. [proposta] `Alt+Shift+D` in every preset: the
    // mockup's Ctrl+D is a browser's bookmark key (BROWSER_RESERVED), and Alt+D may be kept for a
    // browser's menus [N]. `ui.keymap.overrides` can bind Ctrl+D on the desktop.
    {
      id: 'chat.dictate',
      textKey: 'actions.chat.dictate',
      group: 'input',
      surfaces: [...WEB_AND_DESKTOP],
      keys: webKeys({
        claude: ['Alt+Shift+D'],
        agents: ['Alt+Shift+D'],
        classic: ['Alt+Shift+D'],
      }),
    },
    // The Overview and Usage tabs (P13 of docs/18), each in the context of its tab. None shows in the
    // palette: the tab draws the keys it offers. Each can be rebound in `ui.keymap.overrides`.
    {
      id: 'overview.pausePlay',
      textKey: 'actions.overview.pausePlay',
      group: 'general',
      context: 'overview',
      palette: false,
      keys: terminalKeys(['Shift+P']),
    },
    {
      id: 'overview.resumePlay',
      textKey: 'actions.overview.resumePlay',
      group: 'general',
      context: 'overview',
      palette: false,
      keys: terminalKeys(['Shift+R']),
    },
    {
      id: 'overview.nextActor',
      textKey: 'actions.overview.nextActor',
      group: 'general',
      context: 'overview',
      palette: false,
      keys: terminalKeys(['Shift+N']),
    },
    {
      id: 'overview.pauseActor',
      textKey: 'actions.overview.pauseActor',
      group: 'general',
      context: 'overview',
      palette: false,
      keys: terminalKeys(['Shift+A']),
    },
    {
      id: 'overview.resumeActor',
      textKey: 'actions.overview.resumeActor',
      group: 'general',
      context: 'overview',
      palette: false,
      keys: terminalKeys(['Shift+U']),
    },
    {
      id: 'usage.refresh',
      textKey: 'actions.usage.refresh',
      group: 'general',
      context: 'usage',
      palette: false,
      keys: terminalKeys(['Shift+L']),
    },
    // The text box of the Producer (N35, P10 of docs/18). In `agents` it has the editing keys of the
    // coding agents and of the readline; in `classic` the Ctrl keys the layout used in v0.7 stay with
    // the layout (Ctrl+B, J, K, T, W and Ctrl+←/→), so the box gives those up.
    ...textBoxActions(),
    ...settingsActions(),
    ...pluginsActions(),
    ...workflowsActions(),
    ...bundlesActions(),
    ...agendaActions(),
    ...setupActions(),
    {
      id: 'palette.open',
      textKey: 'actions.palette.open',
      group: 'general',
      keys: bothKeys(
        { agents: ['Alt+K', 'F1'], classic: ['Ctrl+K', 'F1'] },
        { claude: ['Ctrl+K'], agents: ['Alt+K', 'F1'], classic: ['Ctrl+K', 'F1'] },
      ),
      bar: { textKey: 'bar.palette.open', order: 30 },
      menu: { group: 'view', order: 10 },
    },
    {
      // The theme picker (N403, `drawTema` of the mockup): palette only, as the mockup lists it.
      id: 'theme.open',
      textKey: 'actions.theme.open',
      group: 'general',
      surfaces: ['tui'],
    },
    {
      // The help is the palette's own screen of shortcuts; it has no key of its own in the terminal.
      // On the web it opens the tab of shortcuts (N39: Ctrl+/, and F1 in the `claude` preset, where
      // the palette has Ctrl+K only).
      id: 'help.show',
      textKey: 'actions.help.show',
      group: 'general',
      keys: webKeys({
        claude: ['Ctrl+/', 'F1'],
        agents: ['Ctrl+/'],
        classic: ['Ctrl+/'],
      }),
      menu: { group: 'help', order: 10 },
    },
    {
      // The window "Sobre o OTheater" (N404): from the palette, from the footer of the help (the
      // key `a` there is the help's own) and from the splash. It has no key of its own.
      // [proposta] (P12 of Phase 13): it is also on the web (an overlay, and the route `#/about`) and
      // on the desktop (the Help menu, and the app menu on macOS, with the role `about`: the app
      // opens its own small window instead of the panel of the system).
      id: 'help.about',
      textKey: 'actions.help.about',
      group: 'general',
      surfaces: ['tui', 'web', 'desktop'],
      menu: { group: 'help', order: 90, role: 'about' },
    },
    {
      // On the desktop it closes the app (the daemon stays on, D4 of Phase 13); Cmd+Q on macOS.
      id: 'app.quit',
      textKey: 'actions.app.quit',
      group: 'general',
      surfaces: ['tui', 'desktop'],
      keys: { ...terminalKeys(['Ctrl+Q']), ...systemKeys(['Ctrl+Q']) },
      bar: { textKey: 'bar.app.quit', order: 40 },
      menu: { group: 'file', order: 90, role: 'quit' },
    },
    ...desktopSystemActions(),
  ],
};

/**
 * [proposta] The actions of an area of the terminal (`chat`, `sidebar`, `panel`, a tab...) are the
 * terminal's unless the entry says otherwise: the web draws those areas with the mouse and the
 * browser's own keys, and its own actions say `surfaces` on their own.
 */
export const DEFAULT_UI_REGISTRY_DEFINITION: UiRegistryDefinition = {
  ...REGISTRY_DEFINITION,
  actions: REGISTRY_DEFINITION.actions.map((action) =>
    action.surfaces === undefined && (action.context ?? 'global') !== 'global'
      ? { ...action, surfaces: ['tui'] }
      : action,
  ),
};

/** The registry of the OTheater, built when the module loads (a mistake fails at the start-up). */
export const DEFAULT_UI_REGISTRY = createUiRegistry(DEFAULT_UI_REGISTRY_DEFINITION);
