// SPDX-License-Identifier: MPL-2.0
import type {
  ApiScenario,
  FolderInitChoice,
  InspectFolderResult,
  OpenScenarioBody,
  WebSetupGitInitMode,
} from '@otheater/protocol';

/*
 * The logic of the new-project step (P9b of docs/32), with no React: the path of the folder, what the
 * daemon said of it, what to send to open the project. The TUI has the same decisions (`initVerdict`,
 * `initOptions`); the web does not import the TUI, so they are written here again over the same
 * protocol types. [proposta] Everything that is not in the mockup is a proposal.
 */

export interface Crumb {
  readonly label: string;
  readonly path: string;
}

function separatorOf(path: string): '/' | '\\' {
  return path.includes('\\') && !path.includes('/') ? '\\' : '/';
}

/** The parts of a path, from its root: `/a/b` is `/`, `a`, `b`; `C:\a` is `C:\`, `a`; `~/a` is `~`, `a`. */
export function crumbsOf(path: string): Crumb[] {
  const sep = separatorOf(path);
  const parts = path.split(sep).filter((part) => part !== '');
  if (parts.length === 0) return path.trim() === '' ? [] : [{ label: sep, path: sep }];
  const first = parts[0] ?? '';
  const crumbs: Crumb[] = [];
  let acc: string;
  if (path.startsWith(sep)) {
    crumbs.push({ label: sep, path: sep });
    acc = '';
    for (const part of parts) {
      acc = `${acc}${sep}${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }
  // `C:`, `~` or a relative start: the first part is the root of the chain.
  acc = first.endsWith(':') ? `${first}${sep}` : first;
  crumbs.push({ label: first, path: acc });
  for (const part of parts.slice(1)) {
    acc = acc.endsWith(sep) ? `${acc}${part}` : `${acc}${sep}${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

/** The folder that holds `path`; `undefined` at the root. */
export function parentOf(path: string): string | undefined {
  const crumbs = crumbsOf(path);
  return crumbs.length < 2 ? undefined : crumbs[crumbs.length - 2]?.path;
}

/** `base` and a name of a subfolder, joined with the separator `base` uses. */
export function joinPath(base: string, name: string): string {
  const sep = separatorOf(base);
  const clean = name.trim().replace(/^[\\/]+|[\\/]+$/g, '');
  return base.endsWith(sep) ? `${base}${clean}` : `${base}${sep}${clean}`;
}

/** The last part of a path: the name a project gets when the person types none. */
export function folderName(path: string): string {
  return crumbsOf(path).at(-1)?.label ?? '';
}

/** Whether the folder is in a git repository (its root or inside it). */
export function hasGit(inspected: InspectFolderResult): boolean {
  return inspected.state === 'repo' || inspected.state === 'inside_repo';
}

/** Whether the "start a git repository" switch is drawn: a folder with no git and `web.setup.git_init: ask`. */
export function gitSwitchShown(inspected: InspectFolderResult, mode: WebSetupGitInitMode): boolean {
  return !hasGit(inspected) && mode === 'ask';
}

/** What the switch holds when a folder is chosen: on, [proposta] (the mockup draws it on). */
export function gitSwitchStart(mode: WebSetupGitInitMode): boolean {
  return mode !== 'never';
}

/**
 * The `init` to send: [proposta] `empty_commit` for a folder with files (the files stay out of the
 * first commit, nothing is indexed behind the person's back), `empty_repo` for an empty or missing
 * one; nothing for a folder that has git, and nothing when git is off (the daemon then follows
 * `projects.init.mode` and `projects.init.empty_mode`).
 */
export function initFor(
  inspected: InspectFolderResult,
  mode: WebSetupGitInitMode,
  switchOn: boolean,
): FolderInitChoice | undefined {
  if (hasGit(inspected)) return undefined;
  const wants = mode === 'always' || (mode === 'ask' && switchOn);
  if (!wants) return undefined;
  return inspected.state === 'files' ? 'empty_commit' : 'empty_repo';
}

/**
 * What the daemon will do when the project is opened with no `init`: `open` (it goes on),
 * `refuse` (`projects.init.mode` or `empty_mode` is `refuse`) or `ask` (it would answer `needs_init`,
 * and the web has no question to put: the person turns git on, or changes the key).
 */
export type FolderOutcome = 'open' | 'refuse' | 'ask';

export function outcomeOf(
  inspected: InspectFolderResult,
  init: FolderInitChoice | undefined,
): FolderOutcome {
  if (init !== undefined || hasGit(inspected)) return 'open';
  if (inspected.state === 'files') {
    if (inspected.initMode === 'refuse') return 'refuse';
    return inspected.initMode === 'ask' ? 'ask' : 'open';
  }
  if (inspected.emptyMode === 'refuse') return 'refuse';
  return inspected.emptyMode === 'ask' ? 'ask' : 'open';
}

/** What the step keeps while the person fills it. */
export interface ProjectDraft {
  readonly inspected: InspectFolderResult | undefined;
  readonly name: string;
  readonly switchOn: boolean;
}

export const EMPTY_PROJECT_DRAFT: ProjectDraft = { inspected: undefined, name: '', switchOn: true };

/** The draft after a folder was inspected: the name is the folder's, unless the person already typed one. */
export function withInspected(
  draft: ProjectDraft,
  inspected: InspectFolderResult,
  mode: WebSetupGitInitMode,
  nameTouched: boolean,
): ProjectDraft {
  return {
    inspected,
    name: nameTouched && draft.name.trim() !== '' ? draft.name : folderName(inspected.path),
    switchOn: gitSwitchStart(mode),
  };
}

/** Whether the step can go on: a folder was chosen, it has a name, and the daemon does not refuse it. */
export function projectReady(draft: ProjectDraft, mode: WebSetupGitInitMode): boolean {
  const { inspected } = draft;
  if (inspected === undefined || draft.name.trim() === '') return false;
  return outcomeOf(inspected, initFor(inspected, mode, draft.switchOn)) !== 'refuse';
}

/** The body of `POST /v1/scenarios` for the project of the draft; `undefined` when there is no folder. */
export function projectBody(
  draft: ProjectDraft,
  mode: WebSetupGitInitMode,
): OpenScenarioBody | undefined {
  const { inspected } = draft;
  if (inspected === undefined) return undefined;
  const init = initFor(inspected, mode, draft.switchOn);
  const name = draft.name.trim();
  return {
    type: 'project',
    repo: inspected.path,
    ...(name === '' ? {} : { name }),
    ...(init === undefined ? {} : { init }),
  };
}

/**
 * The folders of the projects the person already has, to pick from (the daemon has no route that lists
 * folders): each one, and the folder that holds it, without repeats. [proposta]
 */
export function folderSuggestions(scenarios: readonly ApiScenario[]): string[] {
  const seen = new Set<string>();
  for (const scenario of scenarios) {
    const folder = scenario.folder;
    if (folder === '') continue;
    seen.add(folder);
    const parent = parentOf(folder);
    if (parent !== undefined) seen.add(parent);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}
