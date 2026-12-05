// SPDX-License-Identifier: MPL-2.0
import { API_ROUTES, type ApiSlashCommand } from '@otheater/protocol';
import type { ApiClient, DaemonStores } from '@otheater/client';
import { Box } from 'ink';
import { randomUUID } from 'node:crypto';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useDensity } from '../layout/density-context.js';
import { TOKEN } from '../layout/theme.js';
import { Text } from '../layout/themed-text.js';
import {
  answerPermissionCard,
  permissionCards,
  selectScenarioPermissions,
  bindAttachments,
  type InputSettings,
  clip,
  type UiChatSettings,
  createChatState,
  newProjectLine,
  isShellLine,
  replyOptionsModel,
  replyOptionsOf,
  oneLine,
  bangPlanFor,
  SHELL_COMMAND_SHOWN,
  ChatSession,
  type ChatSocketLike,
  completionOf,
  suggestionsFor,
  typingCommandName,
} from '@otheater/client';
import { TextBox, type HistoryStore } from '../input/index.js';
import type { KeyEvent, TuiKeymap } from '../keys/use-keymap.js';
import { keyLabel } from '../keys/labels.js';
import type { ChatMessage } from '../layout/chat.js';
import { resolveRepo } from '../layout/new-project.js';
import { ClickTarget, useSuspendTerminal } from '../mouse/index.js';
import {
  BangShell,
  bangTexts,
  createBangTerminal,
  type BangEnd,
  type BangTerminal,
} from '../terminal-shell/index.js';
import { useNow } from '../tabs/use-now.js';
import { useStoreValue } from '../use-store-value.js';
import { StyledLines, useSay } from '../variants/lines.js';
import { permissionRequestLines, permissionRequestOf } from '../variants/permission.js';
import {
  buildCard,
  cardClick,
  cardKey,
  cardKeyOf,
  cardKeyOrOther,
  cardLines,
  createCardState,
  type CardKeymap,
  type CardModel,
  type CardState,
  type CardStepResult,
  type CardTexts,
} from './card.js';
import {
  directorCommandOf,
  directorFooter,
  directorPickerModel,
  directorViewOf,
  type DirectorPickView,
} from './director-picker.js';
import { messagesOf, waitReason, type Translate } from './lines.js';
import { useWorkingClock, workingText, type WorkingPhase } from './working.js';
import { chatColor } from './chat-colors.js';

/** What the shell hands to the chat: the connection and the settings. */
export interface ChatPanelConfig {
  /** The client of the daemon; without it the chat has nothing to talk to and says so. */
  readonly client: ApiClient | undefined;
  /** How the sockets of the chat are made (tests give a fake `WebSocket` and fast retries). */
  readonly socket?: Parameters<ApiClient['chat']>[1] | undefined;
  readonly chat: UiChatSettings;
  readonly input: InputSettings;
  /** Where the history of messages lives; in memory when absent. */
  readonly history?: HistoryStore | undefined;
  /** The terminal the shell of `!` takes over (the real one is `process.stdin` and `process.stdout`; tests give a fake). */
  readonly bangTerminal?: BangTerminal | undefined;
}

export interface ChatPanelProps {
  readonly stores: DaemonStores;
  readonly config: ChatPanelConfig;
  readonly scenarioId: string | undefined;
  readonly keymap: TuiKeymap;
  /** Width of the chat inside its frame. */
  readonly width: number;
  /** Rows of the body of the screen (the chat takes all of them). */
  readonly height: number;
  /** The chat has the keyboard: it is the focused area and no overlay is open. */
  readonly active: boolean;
  /** [P22] What `/new project` needs from the shell: where the TUI was opened and the way to the prompt. */
  readonly newProject?: ChatNewProject | undefined;
  /** The clock of the screen (epoch ms); the deadline of a permission asked counts on it. */
  readonly now?: (() => number) | undefined;
}

/** A message of the text box, with its attachments. */
type ChatSubmission = Parameters<typeof bindAttachments>[0];

/** What the prompt of a new scenario starts with, when the chat opens it (N329). */
export interface NewScenarioPromptOptions {
  /** The type it starts on; without it, `ui.newProject.type`. */
  readonly type?: 'project' | 'chat';
  /** The repository the field starts with (an absolute path); without it, `ui.newProject.repo`. */
  readonly repo?: string;
  /** The prompt opened the scenario `scenarioId`. */
  readonly onOpened?: (scenarioId: string) => void;
}

/** The shell's side of `/new project` (P22 of Phase 7) and of a message with no scenario (N329). */
export interface ChatNewProject {
  /** The folder the TUI was opened in: a relative repository starts here. */
  readonly cwd: string;
  /** Opens the prompt of a new scenario (the line had no repository, or there is no scenario). */
  readonly prompt: (options?: NewScenarioPromptOptions) => void;
  /** The command opened the project scenario `scenarioId`: the screen goes to it. */
  readonly opened: (scenarioId: string) => void;
}

export interface ChatPanel {
  readonly messages: readonly ChatMessage[];
  /** What the chat adds to its state line (stage, decisions, Director, waits, connection). */
  readonly stateParts: readonly string[];
  /** The decision card or the confirmation has the keyboard: keys come from the context `decision`. */
  readonly decisionFocused: boolean;
  /** Rows the input region takes (card, suggestions and box). */
  readonly inputRows: number;
  readonly input: ReactNode;
  /** A key of the card or of the confirmation; true when it was theirs. */
  readonly onKey: (event: KeyEvent) => boolean;
  /** An action of the registry that belongs to the chat; true when it was handled. */
  readonly onAction: (actionId: string) => boolean;
}

const NO_STATE = createChatState();
const NO_SUBSCRIBE = (): (() => void) => () => undefined;
const NO_COMMANDS: readonly ApiSlashCommand[] = [];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What the chat says once the shell of `!` is over (the screen was already given back to the TUI). */
function bangEnded(to: ChatSession, end: BangEnd): void {
  switch (end.kind) {
    case 'exited':
      if (end.signal !== null) to.local('bangSignal', { signal: end.signal });
      else to.local('bangExited', { code: end.exitCode ?? '?' });
      return;
    case 'left':
      if (end.closed) to.local('bangLeft');
      else if (end.detached) to.local('bangKept');
      else to.local('bangNotClosed');
      return;
    case 'error':
      to.local('bangError', { message: end.message });
      return;
    case 'lost':
      to.local('bangLost', { message: end.message });
      return;
  }
}

export function useChatPanel(props: ChatPanelProps): ChatPanel {
  const { stores, config, scenarioId, keymap } = props;
  const { client } = config;
  const spaced = useDensity().sections;
  const { t: translate, i18n } = useTranslation();
  const t = translate as unknown as Translate;
  const [, setTick] = useState(0);
  const redraw = useCallback((): void => {
    setTick((n) => n + 1);
  }, []);

  // ---- The sessions: one per scenario, kept while the TUI runs --------------------------------
  const sessions = useRef(new Map<string, ChatSession>());
  const owner = useRef<ApiClient | undefined>(undefined);
  const socketOptions = config.socket;
  const queueMode = config.chat.queue;
  // The sessions outlive a render: they call the latest `opened` of the shell through this ref.
  const newProject = props.newProject;
  const projectOpened = useRef(newProject?.opened);
  projectOpened.current = newProject?.opened;
  const historyCount = config.chat.history;
  const session = useMemo((): ChatSession | undefined => {
    if (scenarioId === undefined || client === undefined) return undefined;
    if (owner.current !== client) {
      for (const old of sessions.current.values()) old.dispose();
      sessions.current.clear();
      owner.current = client;
    }
    const known = sessions.current.get(scenarioId);
    if (known !== undefined) return known;
    const made = new ChatSession({
      open: (resumeFrom): ChatSocketLike =>
        client.chat(scenarioId, {
          ...socketOptions,
          // Reopened on a scenario that already talked, the chat shows its last events (P26); with a
          // cursor in hand it resumes from it and asks for no history.
          ...(resumeFrom === undefined ? { history: historyCount } : { resumeFrom }),
        }),
      now: () => Date.now(),
      queue: queueMode,
      onProjectOpened: (opened) => {
        projectOpened.current?.(opened);
      },
    });
    sessions.current.set(scenarioId, made);
    return made;
  }, [client, scenarioId, socketOptions, queueMode, historyCount]);
  useEffect(() => {
    session?.setQueueMode(queueMode);
  }, [session, queueMode]);
  useEffect(() => {
    if (session === undefined) return undefined;
    session.connect();
    return () => {
      session.disconnect();
    };
  }, [session]);
  useEffect(
    () => () => {
      for (const old of sessions.current.values()) old.dispose();
      sessions.current.clear();
    },
    [],
  );

  const subscribe = useCallback(
    (listener: () => void) => session?.subscribe(listener) ?? NO_SUBSCRIBE(),
    [session],
  );
  const state = useSyncExternalStore(subscribe, () => session?.state ?? NO_STATE);

  const tools = config.chat.tools;
  const turnFooter = config.chat.turnFooter;
  const diff = config.chat.diff;
  const highlight = config.chat.highlight === 'on';
  const messages = useMemo(
    () => messagesOf(t, state.entries, { tools, turnFooter, diff, highlight }),
    [t, state.entries, tools, turnFooter, diff, highlight],
  );

  // ---- The decision card ----------------------------------------------------------------------
  const ask = state.asks[0];
  const answering = ask !== undefined && state.answering === ask.decisionId;
  const model = useMemo((): CardModel | undefined => {
    if (ask === undefined) return undefined;
    const texts: CardTexts = {
      title: t(`layout.chat.card.title.${ask.kind.replace(/\./gu, '_')}`, {
        defaultValue: t('layout.chat.card.title.default'),
      }),
      other: t('layout.chat.card.other'),
      keepPrompt: t('layout.chat.card.keepPrompt'),
      option: (id) => t(`layout.chat.card.option.${id}`, { defaultValue: id }),
      idea: (id, text) => t('layout.chat.card.idea', { id, text }),
      leftOut: (id, reason, question) =>
        t('layout.chat.card.leftOut', {
          id,
          reason,
          question: question === '' ? '' : ` - ${question}`,
        }),
      need: (need) => t('layout.chat.card.need', { need }),
      shell: (shell) => ({
        prompt: t('layout.chat.card.shell.prompt', {
          command: oneLine(shell.command, SHELL_COMMAND_SHOWN),
        }),
        lines: [
          t('layout.chat.card.shell.result', {
            code: shell.exitCode ?? '?',
            lines: shell.lines,
            count: shell.lines,
          }),
        ],
        send: t('layout.chat.card.shell.send'),
        sendDescription: t('layout.chat.card.shell.sendDescription'),
        keep: t('layout.chat.card.shell.keep'),
        keepDescription: t('layout.chat.card.shell.keepDescription'),
      }),
    };
    return buildCard(ask, texts);
    // The card is rebuilt when the ask changes or the language does.
  }, [ask?.decisionId, t]);
  const card = useRef<{ id: string; state: CardState } | undefined>(undefined);
  if (model !== undefined && card.current?.id !== model.decisionId) {
    card.current = { id: model.decisionId, state: createCardState(model) };
  }
  if (model === undefined) card.current = undefined;
  const cardState = card.current?.state;

  // Auto: the card has the keyboard until set aside. Manual: it has it only after being opened.
  const toggled = useRef(new Set<string>());
  const auto = config.chat.decisionFocus === 'auto';
  const isAside = (id: string): boolean =>
    auto ? toggled.current.has(id) : !toggled.current.has(id);

  // ---- The permission asked by an Actor (Phase 12, P15, parte 2) ---------------------------------
  // [proposta] It comes before the decision card: an Actor waits, with a deadline. The card has the
  // keyboard as the decision card does (`ui.chat.decisionFocus`): `a` or `1` approves once, `r` or `2`
  // denies, the key `decision.aside` sets it aside and `decision.open` brings it back. It goes away by
  // itself when the deadline comes or another client answers (the events `permission.*`).
  const say = useSay();
  const permissionItems = useStoreValue(stores.permissions, (s) =>
    selectScenarioPermissions(s, scenarioId),
  );
  useEffect(() => {
    if (scenarioId === undefined) return;
    stores.loadPermissions(scenarioId).catch(() => undefined);
  }, [stores, scenarioId]);
  const screenClock = props.now ?? Date.now;
  const ticked = useNow(screenClock, permissionItems.length > 0);
  const permNow = permissionItems.length > 0 ? Math.max(ticked, screenClock()) : ticked;
  const permCards = useMemo(
    () => permissionCards(permissionItems, permNow),
    [permissionItems, permNow],
  );
  const permCard = permCards[0];
  const permKey = permCard === undefined ? undefined : `permission:${permCard.id}`;
  const permShown = permKey !== undefined && !isAside(permKey);
  const permSending = useRef(new Set<string>());
  const showCard = model !== undefined && !answering && !permShown;
  const cardFocused = showCard && props.active && !isAside(model.decisionId);
  const confirmFocused = state.confirm !== undefined && props.active;

  // ---- The box, the / suggestions --------------------------------------------------------------
  const [text, setText] = useState('');
  const [boxRows, setBoxRows] = useState(1);
  const [commands, setCommands] = useState<readonly ApiSlashCommand[]>(NO_COMMANDS);
  const [picked, setPicked] = useState(0);
  const lang = i18n.language.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';
  const suggesting =
    config.chat.suggestions > 0 &&
    client !== undefined &&
    scenarioId !== undefined &&
    typingCommandName(text);
  useEffect(() => {
    if (!suggesting) return undefined;
    let live = true;
    client
      .call(API_ROUTES.listCommands, { query: { scenario: scenarioId, lang } })
      .then((result) => {
        if (live) setCommands(result.commands);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [suggesting, client, scenarioId, lang]);
  const suggestions = useMemo(
    () => (suggesting ? suggestionsFor(commands, text, config.chat.suggestions) : []),
    [suggesting, commands, text, config.chat.suggestions],
  );
  const at = Math.min(picked, Math.max(0, suggestions.length - 1));
  const latest = useRef({ suggestions, at });
  latest.current = { suggestions, at };
  const complete = useCallback((current: string): string | undefined => {
    const { suggestions: list, at: index } = latest.current;
    const chosen = list[index];
    return chosen === undefined || !typingCommandName(current) ? undefined : completionOf(chosen);
  }, []);
  const onChange = useCallback((next: string): void => {
    setText(next);
    setPicked(0);
  }, []);

  const upload = useMemo(
    () =>
      client === undefined || scenarioId === undefined
        ? undefined
        : (
            body: Parameters<typeof bindAttachments>[1] extends (b: infer B) => unknown ? B : never,
          ) =>
            client.call(API_ROUTES.addAttachment, {
              params: { scenarioId },
              body,
              headers: { 'idempotency-key': randomUUID() },
            }),
    [client, scenarioId],
  );
  // ---- `!` in an interactive shell (P13c) --------------------------------------------------------
  const suspend = useSuspendTerminal();
  const bangActive = useRef<BangShell | undefined>(undefined);
  const bangTerminal = config.bangTerminal;
  const bangSession = config.chat.bangSession;
  const bangInput = config.chat.bangInput;
  const socketForBang = config.socket;
  const runBang = useCallback(
    async (to: ChatSession, first: string | undefined): Promise<void> => {
      if (client === undefined || scenarioId === undefined) return;
      if (bangActive.current !== undefined) {
        to.local('bangBusy');
        return;
      }
      const term = bangTerminal ?? createBangTerminal(process.stdin, process.stdout);
      const shell = new BangShell({
        socket: client.terminal(scenarioId, {
          webSocket: socketForBang?.webSocket,
          initialDelayMs: socketForBang?.initialDelayMs,
          maxDelayMs: socketForBang?.maxDelayMs,
          factor: socketForBang?.factor,
          jitter: socketForBang?.jitter,
          maxRetries: socketForBang?.maxRetries,
          clock: socketForBang?.clock,
          random: socketForBang?.random,
        }),
        session: bangSession,
        input: bangInput,
        cols: term.columns,
        rows: term.rows,
        clientId: randomUUID(),
        first,
      });
      bangActive.current = shell;
      try {
        const opened = await shell.open();
        if (opened.kind === 'refused') {
          to.local('bangRefused', { message: opened.message });
          return;
        }
        if (opened.kind === 'failed') {
          to.local('bangFailed', { message: opened.message });
          return;
        }
        let end: BangEnd = { kind: 'lost', message: 'the shell did not run' };
        await suspend(async () => {
          end = await shell.attach(term, bangTexts(t));
        });
        bangEnded(to, end);
      } catch (error) {
        shell.abort();
        to.local('bangFailed', { message: errorText(error) });
      } finally {
        bangActive.current = undefined;
      }
    },
    [client, scenarioId, bangTerminal, bangSession, bangInput, socketForBang, suspend, t],
  );
  useEffect(
    () => () => {
      // The panel goes away (another daemon, the TUI quits): the shell stays with the daemon.
      bangActive.current?.abort();
    },
    [],
  );
  const deliver = useCallback(
    async (
      to: ChatSession,
      send: NonNullable<typeof upload>,
      message: ChatSubmission,
    ): Promise<void> => {
      if (isShellLine(message.text)) {
        // Before the upload: a `!` command takes no attachment, and a draft sent then would be orphaned.
        if (message.attachments.length > 0) throw new Error(t('layout.chat.shellNoAttachments'));
        const plan = bangPlanFor(config.chat.bang, message.text);
        if (plan.kind === 'shell') {
          // P13c: the Producer's shell, in the terminal of the TUI (the one-line path stays below).
          void runBang(to, plan.first);
          return;
        }
        to.submit(message.text);
        return;
      }
      const bound = await bindAttachments(message, send);
      to.submit(bound.text, bound.attachments);
    },
    [t, config.chat.bang, runBang],
  );
  // A message sent with no scenario (N329, `ui.chat.noScenario: open`): kept until the scenario the
  // prompt opens is on screen and its socket is open, then sent to its Director.
  const pendingSend = useRef<{ message: ChatSubmission; scenarioId?: string } | undefined>(
    undefined,
  );
  const [pendingTick, setPendingTick] = useState(0);
  const noScenarioKey = keyLabel(keymap, 'sidebar.newProject') ?? '';
  const submit = useCallback(
    async (message: ChatSubmission): Promise<void> => {
      if (scenarioId === undefined && client !== undefined && newProject !== undefined) {
        if (config.chat.noScenario === 'notice') {
          throw new Error(t('layout.chat.noScenarioSend', { key: noScenarioKey }));
        }
        const project = newProjectLine(message.text);
        if (project !== undefined) {
          newProject.prompt({
            type: 'project',
            ...(project.repo === '' ? {} : { repo: resolveRepo(project.repo, newProject.cwd) }),
          });
          return;
        }
        pendingSend.current = { message };
        newProject.prompt({
          onOpened: (opened) => {
            if (pendingSend.current?.message !== message) return;
            pendingSend.current = { message, scenarioId: opened };
            setPendingTick((n) => n + 1);
          },
        });
        return;
      }
      if (session === undefined || upload === undefined) {
        throw new Error(t('layout.chat.noConnection'));
      }
      const project = newProject === undefined ? undefined : newProjectLine(message.text);
      if (newProject !== undefined && project !== undefined) {
        // The daemon does not know the folder the TUI was opened in: the prompt asks for the
        // repository, and a typed one goes as an absolute path.
        if (project.repo === '') {
          newProject.prompt({ type: 'project' });
          return;
        }
        session.submit(`/new project ${resolveRepo(project.repo, newProject.cwd)}`);
        return;
      }
      await deliver(session, upload, message);
    },
    [
      session,
      upload,
      t,
      newProject,
      scenarioId,
      client,
      config.chat.noScenario,
      noScenarioKey,
      deliver,
    ],
  );
  useEffect(() => {
    const waiting = pendingSend.current;
    if (waiting?.scenarioId === undefined || waiting.scenarioId !== scenarioId) return;
    if (session === undefined || upload === undefined || state.connection !== 'open') return;
    pendingSend.current = undefined;
    deliver(session, upload, waiting.message).catch((error: unknown) => {
      session.local('sendFailed', { message: errorText(error) });
    });
  }, [pendingTick, scenarioId, session, upload, state.connection, deliver]);

  // ---- What it says of the scenario -------------------------------------------------------------
  const scenarioState = useStoreValue(stores.scenarios, (s) =>
    scenarioId === undefined ? undefined : s.byId[scenarioId]?.directorState,
  );
  const plays = useStoreValue(stores.plays, (s) => s.byId);
  const pending = useStoreValue(stores.decisions, (s) =>
    scenarioId === undefined ? 0 : (s.byScenario[scenarioId]?.length ?? 0),
  );
  const stage = useMemo((): string | undefined => {
    let found: { state: string; updatedAt: number } | undefined;
    for (const candidate of Object.values(plays)) {
      if (candidate.scenarioId !== scenarioId || candidate.finishedAt !== null) continue;
      if (found === undefined || candidate.updatedAt > found.updatedAt) found = candidate;
    }
    return found?.state;
  }, [plays, scenarioId]);
  const stopKey = keyLabel(keymap, 'chat.stop') ?? '';
  const openKey = keyLabel(keymap, 'decision.open') ?? '';
  // Issue #564: a live line above the text box while the Director is in a turn or waits to open.
  const directorWaiting = state.waits.some(
    (wait) => wait.role === 'director' && wait.playId === null,
  );
  const workingPhase: WorkingPhase | undefined =
    scenarioState === 'asleep'
      ? undefined
      : directorWaiting
        ? 'waiting'
        : state.busy
          ? 'turn'
          : undefined;
  const workingElapsed = useWorkingClock(
    workingPhase !== undefined && config.chat.working !== 'off',
    config.chat.working,
  );
  const stateParts = useMemo((): string[] => {
    const parts: string[] = [];
    // First, so a line the width of the chat cuts does not hide that the socket is down.
    if (state.connection !== 'open' && scenarioId !== undefined) {
      parts.push(t(`layout.chat.connection.${state.connection}`));
    }
    // A command in progress comes before the stage: the line is cut at the width of the chat.
    if (state.shells.length > 0) {
      parts.push(
        t('layout.chat.shellRunning', {
          count: state.shells.length,
          command: oneLine(state.shells[0]?.command ?? '', SHELL_COMMAND_SHOWN),
        }),
      );
    }
    if (stage !== undefined) {
      parts.push(
        t('layout.chat.stage', {
          state: t(`layout.chat.stageName.${stage}`, { defaultValue: stage }),
        }),
      );
    }
    if (pending > 0) parts.push(t('layout.chat.pending', { count: pending }));
    if (scenarioState === 'asleep') parts.push(t('layout.chat.director.asleep'));
    // N417 (issue #562): the Director waits (the session pool, or an Executor), not in a turn.
    else if (directorWaiting) {
      parts.push(t('layout.chat.director.admission'));
    } else if (state.busy) {
      parts.push(
        t(
          config.chat.esc === 'stop'
            ? 'layout.chat.director.turnStop'
            : 'layout.chat.director.turn',
          {
            key: stopKey,
          },
        ),
      );
    } else parts.push(t('layout.chat.director.active'));
    const wait = state.waits[0];
    if (wait !== undefined) parts.push(t('layout.chat.waits', { what: waitReason(t, wait) }));
    return parts;
  }, [
    t,
    stage,
    pending,
    scenarioState,
    state.busy,
    state.waits,
    state.shells,
    state.connection,
    config.chat.esc,
    stopKey,
    scenarioId,
  ]);

  // ---- The Director of the scenario: the footer and the picker (P14 of Phase 9, N242) ------------
  // Both go through the commands of the chat (`/director`, `/model`, `/effort`) on the route of the
  // commands, so the TUI and the command give the same result and no route is needed.
  const [directorView, setDirectorView] = useState<DirectorPickView | undefined>(undefined);
  const [directorTick, setDirectorTick] = useState(0);
  const directorKey = keyLabel(keymap, 'chat.director') ?? '';
  const runDirector = useCallback(
    (line: string) =>
      client === undefined || scenarioId === undefined
        ? Promise.reject(new Error(t('layout.chat.noConnection')))
        : client.call(API_ROUTES.runScenarioCommand, {
            params: { scenarioId },
            body: { text: line, confirm: false },
            headers: { 'idempotency-key': randomUUID() },
          }),
    [client, scenarioId, t],
  );
  useEffect(() => {
    if (client === undefined || scenarioId === undefined) {
      setDirectorView(undefined);
      return undefined;
    }
    let live = true;
    runDirector('/director')
      .then((result) => {
        if (live) setDirectorView(directorViewOf(result.data));
      })
      .catch(() => {
        if (live) setDirectorView(undefined);
      });
    return () => {
      live = false;
    };
    // Read again when the scenario, the Director's state, a turn, the connection or the chat changes.
  }, [
    client,
    scenarioId,
    runDirector,
    scenarioState,
    state.busy,
    state.connection,
    state.entries.length,
    directorTick,
  ]);
  const picker = useRef<
    { model: ReturnType<typeof directorPickerModel>; state: CardState } | undefined
  >(undefined);
  const pickerView = useRef<DirectorPickView | undefined>(undefined);
  pickerView.current = directorView;
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerFocused = pickerOpen && props.active && picker.current !== undefined;
  useEffect(() => {
    // Another scenario has another Director: the picker of the old one is closed.
    picker.current = undefined;
    setPickerOpen(false);
  }, [scenarioId]);
  const closePicker = (): void => {
    picker.current = undefined;
    setPickerOpen(false);
  };
  const openPicker = (): boolean => {
    const view = pickerView.current;
    if (view === undefined) return false;
    const made = directorPickerModel(view, t);
    picker.current = { model: made, state: createCardState(made) };
    setPickerOpen(true);
    return true;
  };
  /** A pick of the picker: the same line the Producer could type, sent to the daemon. */
  const choose = (optionId: string): void => {
    const line = directorCommandOf(optionId);
    closePicker();
    if (line === undefined) return;
    runDirector(line)
      .catch((error: unknown) => {
        session?.local('sendFailed', { message: errorText(error) });
      })
      .finally(() => {
        setDirectorTick((n) => n + 1);
      });
  };
  const applyPicker = (result: CardStepResult): void => {
    const current = picker.current;
    if (current === undefined) return;
    current.state = result.state;
    if (result.aside === true) {
      closePicker();
      return;
    }
    const picked = result.done?.answer.option;
    if (typeof picked === 'string') {
      choose(picked);
      return;
    }
    redraw();
  };
  const onPickerOption = (index: number): void => {
    const current = picker.current;
    if (current === undefined || state.confirm !== undefined) return;
    applyPicker(cardClick(current.model, current.state, index, 'answer'));
  };

  // ---- The options of the last reply (issue #570, part 2, N421) ----------------------------------
  // A numbered list at the end of the last reply of the Director is a list to pick from, with the
  // keys, the numbers and the clicks of the decision card; the pick goes as a message. It has the
  // keyboard as the card does (`ui.chat.decisionFocus`), and a letter goes on in the line of
  // "Other", so writing is not lost [proposta]. `ui.chat.options: text` leaves the list as text.
  const replyList = useMemo(
    () => (config.chat.options === 'list' ? replyOptionsOf(state) : undefined),
    [config.chat.options, state],
  );
  const replyModel = useMemo(
    (): CardModel | undefined =>
      replyList === undefined
        ? undefined
        : replyOptionsModel(replyList, {
            title: t('layout.chat.options.title'),
            other: t('layout.chat.card.other'),
          }),
    [replyList, t],
  );
  const replyCard = useRef<{ id: string; state: CardState } | undefined>(undefined);
  if (replyModel !== undefined && replyCard.current?.id !== replyModel.decisionId) {
    replyCard.current = { id: replyModel.decisionId, state: createCardState(replyModel) };
  }
  if (replyModel === undefined) replyCard.current = undefined;
  const replyState = replyCard.current?.state;
  const showOptions = replyModel !== undefined && !showCard && !permShown;
  const optionsFocused =
    showOptions &&
    props.active &&
    state.confirm === undefined &&
    !pickerOpen &&
    !isAside(replyModel.decisionId);
  const permFocused = permShown && props.active && state.confirm === undefined && !pickerOpen;

  // ---- Keys -------------------------------------------------------------------------------------
  const failed = (error: unknown): void => {
    session?.local('sendFailed', { message: errorText(error) });
  };

  // The keys of the card come from the keymap, so `ui.keymap.overrides` reaches them (P26, N203).
  const cardKeys: CardKeymap = {
    decision: (combo) => keymap.match(combo, ['decision']),
    textBox: (combo) => keymap.match(combo, ['textBox']),
  };

  /** The answer of the Producer to the permission on the card; the card goes away when it is sent. */
  const answerPermission = (requestId: string, choice: 'approve' | 'deny'): void => {
    if (permSending.current.has(requestId)) return;
    permSending.current.add(requestId);
    void answerPermissionCard(stores, requestId, choice).then((outcome) => {
      permSending.current.delete(requestId);
      if (outcome.kind === 'failed') {
        session?.local('sendFailed', { message: errorText(outcome.error) });
      }
    });
  };

  const onKey = (event: KeyEvent): boolean => {
    if (session === undefined) return false;
    const { confirm } = state;
    if (confirm !== undefined) {
      if (event.combo === 'Enter') {
        try {
          session.sendCommand(confirm.text, true);
        } catch (error) {
          failed(error);
        }
        return true;
      }
      if (event.combo === 'Esc') {
        session.cancelConfirm();
        return true;
      }
      return false;
    }
    if (permFocused && permCard !== undefined) {
      if (
        event.combo !== undefined &&
        keymap.match(event.combo, ['decision']) === 'decision.aside'
      ) {
        if (auto) toggled.current.add(permKey);
        else toggled.current.delete(permKey);
        redraw();
        return true;
      }
      if (event.data === 'a' || event.data === '1') {
        answerPermission(permCard.id, 'approve');
        return true;
      }
      if (event.data === 'r' || event.data === '2') {
        answerPermission(permCard.id, 'deny');
        return true;
      }
      // A letter that is not an answer is not lost to a shortcut under the card: the card keeps it.
      // eslint-disable-next-line no-control-regex -- what is not printable is not text
      return event.data !== '' && !/[\x00-\x1f\x7f]/u.test(event.data);
    }
    const open = picker.current;
    if (pickerFocused && open !== undefined) {
      const pick = cardKeyOf(event, cardKeys, false);
      if (pick === undefined) return false;
      applyPicker(cardKey(open.model, open.state, pick));
      return true;
    }
    const reply = replyCard.current;
    if (optionsFocused && reply !== undefined) {
      const key = cardKeyOf(event, cardKeys, reply.state.typing);
      if (key === undefined) return false;
      applyReply(cardKeyOrOther(replyModel, reply.state, key));
      return true;
    }
    const current = card.current;
    if (!cardFocused || current === undefined) return false;
    const key = cardKeyOf(event, cardKeys, current.state.typing);
    if (key === undefined) return false;
    applyCard(cardKey(model, current.state, key));
    return true;
  };

  /** What a step of the card does to the panel: the new state, the card set aside, the answer sent. */
  const applyCard = (result: CardStepResult): void => {
    const current = card.current;
    if (session === undefined || current === undefined || model === undefined) return;
    current.state = result.state;
    if (result.aside === true) {
      if (auto) toggled.current.add(model.decisionId);
      else toggled.current.delete(model.decisionId);
    }
    if (result.done !== undefined) {
      try {
        session.answer(model.decisionId, result.done.answer, result.done.summary);
        card.current = undefined;
      } catch (error) {
        failed(error);
      }
    }
    redraw();
  };

  /** A step of the options of the reply: set aside like the card, and the pick sent as a message. */
  const applyReply = (result: CardStepResult): void => {
    const current = replyCard.current;
    if (session === undefined || current === undefined || replyModel === undefined) return;
    current.state = result.state;
    if (result.aside === true) {
      if (auto) toggled.current.add(replyModel.decisionId);
      else toggled.current.delete(replyModel.decisionId);
    }
    if (result.done !== undefined) {
      try {
        session.submit(result.done.summary);
      } catch (error) {
        failed(error);
      }
    }
    redraw();
  };

  const onReplyOption = (index: number): void => {
    const current = replyCard.current;
    if (session === undefined || state.confirm !== undefined) return;
    if (!optionsFocused || current === undefined) return;
    applyReply(cardClick(replyModel, current.state, index, config.chat.decisionClick));
  };

  // A click on an option does what the keys of the card do (P14, N34); the mouse layer only calls
  // it with `ui.mouse: full`, and with the confirmation of a command on the screen it is not heard.
  const onOption = (index: number): void => {
    const current = card.current;
    if (session === undefined || state.confirm !== undefined) return;
    if (!cardFocused || current === undefined) return;
    applyCard(cardClick(model, current.state, index, config.chat.decisionClick));
  };

  const onAction = (actionId: string): boolean => {
    if (session === undefined) return false;
    switch (actionId) {
      case 'chat.suggestNext':
      case 'chat.suggestPrev': {
        if (suggestions.length === 0) return false;
        const step = actionId === 'chat.suggestNext' ? 1 : -1;
        setPicked((at + step + suggestions.length) % suggestions.length);
        return true;
      }
      case 'chat.stop':
        if (!state.busy || config.chat.esc !== 'stop') return false;
        try {
          session.stop();
        } catch (error) {
          failed(error);
        }
        return true;
      case 'chat.director':
        if (pickerOpen) {
          closePicker();
          return true;
        }
        return openPicker();
      case 'decision.open': {
        if (permKey !== undefined) {
          if (auto) toggled.current.delete(permKey);
          else toggled.current.add(permKey);
          redraw();
          return true;
        }
        const id = showCard ? model.decisionId : showOptions ? replyModel.decisionId : undefined;
        if (id === undefined) return false;
        if (auto) toggled.current.delete(id);
        else toggled.current.add(id);
        redraw();
        return true;
      }
      default:
        return false;
    }
  };

  // ---- Drawing ----------------------------------------------------------------------------------
  const maxCard = Math.max(4, Math.floor((props.height - 6) / 2));
  const openPickerNow = pickerFocused ? picker.current : undefined;
  const asideKey = keyLabel(keymap, 'decision.aside') ?? 'Esc';
  const permLines =
    permFocused && permCard !== undefined && openPickerNow === undefined
      ? permissionRequestLines(permissionRequestOf(permCard, say), {
          width: props.width,
          say,
          aside: asideKey,
          height: Math.max(maxCard, 6),
        })
      : [];
  const lines =
    openPickerNow !== undefined
      ? cardLines(openPickerNow.model, openPickerNow.state, props.width, maxCard, {
          typingPrompt: '',
          progress: '',
        })
      : cardFocused && cardState !== undefined
        ? cardLines(model, cardState, props.width, maxCard, {
            typingPrompt: t('layout.chat.card.typing'),
            progress:
              model.total > 1
                ? `${String(Math.min(cardState.step + 1, model.total))}/${String(model.total)}`
                : '',
          })
        : optionsFocused && replyState !== undefined
          ? cardLines(replyModel, replyState, props.width, maxCard, {
              typingPrompt: t('layout.chat.card.typing'),
              progress: '',
            })
          : [];
  const footer =
    config.chat.directorFooter === 'on' && directorView !== undefined
      ? clip(directorFooter(directorView, directorKey, t), props.width)
      : undefined;
  // In `comfortable` the line of the footer is always there (blank while the Director has nothing
  // to say), as in the mockup: the input does not jump when the Director appears or goes away.
  const reserveFooter = footer === undefined && config.chat.directorFooter === 'on' && spaced;
  const hint =
    permCard !== undefined && !permFocused
      ? clip(
          t('layout.chat.permission.hint', { key: openKey, count: permCards.length }),
          props.width,
        )
      : showCard && !cardFocused
        ? clip(t('layout.chat.card.hint', { key: openKey, count: state.asks.length }), props.width)
        : showOptions && !optionsFocused
          ? clip(t('layout.chat.options.hint', { key: openKey }), props.width)
          : undefined;
  const working =
    workingPhase === undefined
      ? undefined
      : workingText(t, {
          mode: config.chat.working,
          phase: workingPhase,
          elapsedMs: workingElapsed,
          stopKey: config.chat.esc === 'stop' ? stopKey : undefined,
        });
  const workingLine = working === undefined ? undefined : clip(working, props.width);
  const confirmLine =
    state.confirm === undefined
      ? undefined
      : clip(
          t('layout.chat.confirmLine', {
            command: state.confirm.command,
            prompt: state.confirm.prompt,
          }),
          props.width,
        );
  const visible =
    suggestions.length > 0 &&
    !permFocused &&
    !cardFocused &&
    !pickerFocused &&
    !optionsFocused &&
    state.confirm === undefined;
  const inputRows =
    (workingLine === undefined ? 0 : 1) +
    Math.max(1, boxRows) +
    permLines.length +
    lines.length +
    (hint === undefined ? 0 : 1) +
    (confirmLine === undefined ? 0 : 1) +
    (visible ? suggestions.length : 0) +
    (footer === undefined && !reserveFooter ? 0 : 1);

  // `ui.chat.colors` (#570): the lines of the input region follow it as the messages do.
  const tone = (color: string): { color?: string } => {
    const shown = chatColor(config.chat.colors, color);
    return shown === undefined ? {} : { color: shown };
  };
  const input = (
    <Box flexDirection="column" width={props.width}>
      {workingLine !== undefined && (
        <Text wrap="truncate" {...tone(TOKEN.accent)}>
          {workingLine}
        </Text>
      )}
      {permLines.length > 0 && <StyledLines lines={permLines} />}
      {lines.map((line, index) => {
        const text = (
          <Text
            wrap="truncate"
            bold={line.bold === true}
            dimColor={line.dim === true}
            selection={line.inverse === true}
            {...(line.color === undefined ? {} : { color: line.color })}
          >
            {line.text === '' ? ' ' : line.text}
          </Text>
        );
        const option = line.option;
        if (option === undefined) return <Fragment key={index}>{text}</Fragment>;
        return (
          <ClickTarget
            key={index}
            width={props.width}
            enabled={
              pickerFocused ||
              (optionsFocused ? replyState?.typing !== true : cardState?.typing !== true)
            }
            onClick={() => {
              if (pickerFocused) onPickerOption(option);
              else if (optionsFocused) onReplyOption(option);
              else onOption(option);
            }}
          >
            {text}
          </ClickTarget>
        );
      })}
      {hint !== undefined && (
        <Text wrap="truncate" {...tone(TOKEN.warn)}>
          {hint}
        </Text>
      )}
      {confirmLine !== undefined && (
        <Text wrap="truncate" {...tone(TOKEN.warn)}>
          {confirmLine}
        </Text>
      )}
      {visible &&
        suggestions.map((command, index) => (
          <Text key={command.id} wrap="truncate" selection={index === at}>
            {clip(
              `${command.name}${command.args === '' ? '' : ` ${command.args}`}${
                command.description === '' ? '' : `  ${command.description}`
              }`,
              props.width,
            )}
          </Text>
        ))}
      <TextBox
        keymap={keymap.keymap}
        registry={keymap.registry}
        settings={config.input}
        history={config.history}
        onSubmit={submit}
        onChange={onChange}
        onRows={setBoxRows}
        complete={complete}
        isActive={
          props.active &&
          !permFocused &&
          !cardFocused &&
          !pickerFocused &&
          !optionsFocused &&
          state.confirm === undefined
        }
      />
      {reserveFooter && <Text> </Text>}
      {footer !== undefined && (
        <ClickTarget
          width={props.width}
          onClick={() => {
            if (pickerOpen) closePicker();
            else openPicker();
          }}
        >
          {/* The line of the Director and its mode (#570): a colour of its own, faded in `mono`. */}
          <Text wrap="truncate" {...tone(TOKEN.info)} dimColor={config.chat.colors === 'mono'}>
            {footer}
          </Text>
        </ClickTarget>
      )}
    </Box>
  );

  return {
    messages,
    stateParts,
    decisionFocused:
      permFocused || cardFocused || confirmFocused || pickerFocused || optionsFocused,
    inputRows,
    input,
    onKey,
    onAction,
  };
}
