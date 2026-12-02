// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the `files.*` events (architecture section 10, N376; plan of Phase 12, P12b): the
 * files of the worktree of a demand that the Producer opens and saves in the Arquivos panel, and
 * the ones an Actor shows with `show_file`. They are registered in `DAEMON_EVENT_TYPES`
 * (events.ts) at `schemaVersion` 1. Every payload is a strict object. [proposta] The names and
 * the fields.
 *
 * No event carries the content of a file (nor a diff, nor the text of the edit): only the path
 * inside the worktree, the size and the type. The path is relative to the worktree; no event has
 * an absolute path.
 */

const id = z.string().min(1).max(256);

/** What every `files.*` event says about where it happened. */
const place = {
  scenarioId: id,
  playId: id.optional(),
  demandId: id.optional(),
  attemptId: id.optional(),
};

/** The path inside the worktree, with `/` as the separator. */
const worktreePath = z.string().min(1).max(1024);

/**
 * `app.files.edit` (N376): when the Producer may save a file of the worktree. `idle_only`
 * (default): only while no Actor works on the demand; `always`: at any time, asking first when the
 * file changed on disk since it was opened; `off`: read-only. The first and the third are the
 * architecture's; the middle one is the architecture's too ("grava a qualquer momento").
 */
export const FILES_EDIT_MODES = ['idle_only', 'always', 'off'] as const;
export type FilesEditMode = (typeof FILES_EDIT_MODES)[number];

/**
 * `actors.show_file` (N376): what the `show_file` tool of the Actors does. `auto` (default):
 * shows the file without asking; `ask`: asks the Producer first; `off`: the tool is refused.
 * [proposta] `ask` and `off`, the modes the architecture leaves to the plan.
 */
export const SHOW_FILE_MODES = ['auto', 'ask', 'off'] as const;
export type ShowFileMode = (typeof SHOW_FILE_MODES)[number];

/**
 * `files.opened`: the content of a file was read (the panel opened it). `binary` says the file is
 * not text; `truncated` says the content was cut at the limit of the read.
 */
export const FilesOpenedPayloadSchema = z.strictObject({
  ...place,
  path: worktreePath,
  mime: z.string().min(1).max(128),
  size: z.int().min(0),
  binary: z.boolean(),
  truncated: z.boolean(),
});

/**
 * `files.saved`: the Producer saved a text file in the worktree. `mode` is `app.files.edit` at the
 * time; `overwritten` says the file had changed on disk and the Producer chose to replace it.
 */
export const FilesSavedPayloadSchema = z.strictObject({
  ...place,
  path: worktreePath,
  size: z.int().min(0),
  mode: z.enum(FILES_EDIT_MODES),
  overwritten: z.boolean(),
});

/**
 * Why a save did not happen. `actor_active`: an Actor is working on the demand (`idle_only`);
 * `off`: `app.files.edit` is `off`; `not_text`: the file is not text; `too_large`: the content is
 * over `app.files.max_size`; `changed_on_disk`: the file changed after it was opened (`always`);
 * `outside_worktree`: the path leaves the worktree (a `..` or a symlink); `hidden`: the path is
 * one `app.files.hidden` hides; `not_a_file`: the path is a folder or does not exist.
 */
export const FILES_EDIT_REFUSAL_REASONS = [
  'actor_active',
  'off',
  'not_text',
  'too_large',
  'changed_on_disk',
  'outside_worktree',
  'hidden',
  'not_a_file',
] as const;
export type FilesEditRefusalReason = (typeof FILES_EDIT_REFUSAL_REASONS)[number];

/** `files.edit_refused`: a save was refused (the file is left as it was). */
export const FilesEditRefusedPayloadSchema = z.strictObject({
  ...place,
  path: worktreePath,
  reason: z.enum(FILES_EDIT_REFUSAL_REASONS),
  mode: z.enum(FILES_EDIT_MODES),
});

/**
 * What came of a `show_file` call. `shown`: the file is offered to the interfaces (the panel opens
 * it, the terminal says so); `denied`: the Producer said no (`actors.show_file: ask`); `disabled`:
 * `actors.show_file` is `off`.
 */
export const FILE_SHOWN_OUTCOMES = ['shown', 'denied', 'disabled'] as const;

/**
 * `files.shown`: an Actor asked to show a file of its worktree to the Producer. The panel of the
 * web opens it on this event; the terminal turns it into a notice. `line` is where to put the
 * cursor.
 */
export const FilesShownPayloadSchema = z.strictObject({
  ...place,
  role: id,
  path: worktreePath,
  line: z.int().min(1).optional(),
  mode: z.enum(SHOW_FILE_MODES),
  outcome: z.enum(FILE_SHOWN_OUTCOMES),
});

/**
 * The viewer keys of `app.files` (plan of Phase 12, P12a and P12c; the defaults the owner accepted
 * in N407). The first mode of each list is the default. `@otheater/file-viewers` reads the same
 * keys (`FILE_VIEWER_KEYS`); a test of the web keeps the two lists equal. [proposta] All of them.
 *
 * - `app.files.external`: a file outside the worktree shows in an isolated `frame`, is `block`ed
 *   (only Save As) or opens `inline`, with no isolation.
 * - `app.files.limits`: the size limits of the viewers (`standard`, `strict`, `generous`).
 * - `app.files.pdf_passwords`: the password of a PDF is kept for the `session` or `never`.
 * - `app.files.markdown`: a Markdown file opens `formatted` or as `source`.
 * - `app.files.wrap`: long lines wrap (`on`) or not (`off`) in the text viewer.
 * - `app.files.zoom`: the first fit of a picture or a PDF (`auto`, `fit-width`, `actual`).
 */
export const FILES_EXTERNAL_MODES = ['frame', 'block', 'inline'] as const;
export const FILES_LIMIT_MODES = ['standard', 'strict', 'generous'] as const;
export const FILES_PDF_PASSWORD_MODES = ['session', 'never'] as const;
export const FILES_MARKDOWN_MODES = ['formatted', 'source'] as const;
export const FILES_WRAP_MODES = ['off', 'on'] as const;
export const FILES_ZOOM_MODES = ['auto', 'fit-width', 'actual'] as const;
