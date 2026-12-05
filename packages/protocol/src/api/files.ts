// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { FILES_EDIT_MODES, FILES_EDIT_REFUSAL_REASONS } from '../files-events.js';
import { API_PAGE_DEFAULT_LIMIT, API_PAGE_MAX_LIMIT, IdempotencyHeadersSchema } from './page.js';
import { defineRoute, defineRoutes } from './route.js';
import { ScenarioParamsSchema } from './scenarios.js';

/**
 * The files of the worktree of a demand (architecture section 10, N376; plan of Phase 12, P12b).
 * [proposta] The whole shape. Three routes, all inside the worktree: a list of one folder, the
 * content of one file, and the save of one text file.
 *
 * - Which worktree: `playId` and `demandId` pick the demand; with neither, the scenario's latest
 *   attempt that still works (else the latest of all) tells. A scenario with no attempt has no
 *   worktree: 404 `not_found` with `details.reason: "no_worktree"`.
 * - Confinement: a `path` is relative to the worktree. A `..`, an absolute path or a symlink that
 *   leaves it is 403 `forbidden` (`details.reason: "outside_worktree"`); a path that is not there,
 *   or that `app.files.hidden` hides, is 404 `not_found`. The answers never carry the absolute
 *   path of the worktree.
 * - Limits: a binary file over `app.files.max_size` is 413 `payload_too_large`; a text file over
 *   it comes cut at the limit (`truncated`) and read-only.
 * - Save: `app.files.edit` decides (see {@link FILES_EDIT_MODES}); a refusal is 409 `conflict`
 *   (`actor_active`, `changed_on_disk`), 403 `forbidden` (`off`) or 413 `payload_too_large`
 *   (`too_large`), always with `details.reason`.
 */

const id = z.string().min(1).max(256);

/** A path relative to the worktree, with `/` as the separator; empty is the worktree itself. */
const RelativePathSchema = z.string().max(4096);

/** Which demand the files of a scenario are read from. */
const FilesTargetFields = {
  playId: id.optional(),
  demandId: id.optional(),
};

/** The worktree the answer is about, and what the Producer may do in it now. */
export const ApiFilesTargetSchema = z.strictObject({
  playId: z.string().min(1),
  demandId: z.string().min(1),
  attemptId: z.string().min(1),
  /** The branch of the attempt. */
  branch: z.string().min(1),
  /** An Actor works on the demand now (an attempt in an active state). */
  active: z.boolean(),
  /** `app.files.edit` as it is now. */
  editMode: z.enum(FILES_EDIT_MODES),
  /** A text file may be saved now. */
  editable: z.boolean(),
  /** Why not, when `editable` is false: `actor_active` or `off`. */
  readOnlyReason: z.enum(['actor_active', 'off']).nullable(),
});
export type ApiFilesTarget = z.infer<typeof ApiFilesTargetSchema>;

export const FILE_ENTRY_KINDS = ['file', 'dir', 'symlink'] as const;

export const ApiFileEntrySchema = z.strictObject({
  name: z.string().min(1),
  /** Relative to the worktree. */
  path: z.string().min(1),
  kind: z.enum(FILE_ENTRY_KINDS),
  /** Bytes; 0 for a folder. */
  size: z.int().min(0),
  /** From the name; `null` for a folder or a name with no known type (the read says more). */
  mime: z.string().nullable(),
  /** From the name: `true` for an image, a PDF and the like; `null` when only a read can tell. */
  binary: z.boolean().nullable(),
  /** Epoch ms. */
  modifiedAt: z.int().min(0),
});
export type ApiFileEntry = z.infer<typeof ApiFileEntrySchema>;

export const ListFilesQuerySchema = z.strictObject({
  ...FilesTargetFields,
  /** The folder to list; the worktree itself when left out. */
  path: RelativePathSchema.optional(),
  after: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(API_PAGE_MAX_LIMIT).default(API_PAGE_DEFAULT_LIMIT),
});

export const ApiFileListSchema = z.strictObject({
  target: ApiFilesTargetSchema,
  /** The folder that was listed. */
  path: z.string(),
  /** Folders first, then files, each by name. */
  items: z.array(ApiFileEntrySchema),
  nextCursor: z.string().min(1).max(512).nullable(),
});
export type ApiFileList = z.infer<typeof ApiFileListSchema>;

export const listFiles = defineRoute({
  id: 'listFiles',
  scope: 'use', // [proposta] reads the worktree of a demand
  method: 'GET',
  path: '/v1/scenarios/:scenarioId/files',
  summary: 'The entries of one folder of the worktree of a demand, folders first, by cursor',
  params: ScenarioParamsSchema,
  query: ListFilesQuerySchema,
  response: ApiFileListSchema,
  errors: ['not_found', 'forbidden'],
});

export const FILE_CONTENT_KINDS = ['text', 'image', 'binary'] as const;

export const FileContentQuerySchema = z.strictObject({
  ...FilesTargetFields,
  path: RelativePathSchema.min(1),
});

export const ApiFileContentSchema = z.strictObject({
  target: ApiFilesTargetSchema,
  path: z.string().min(1),
  name: z.string().min(1),
  mime: z.string().min(1),
  /** Bytes on disk. */
  size: z.int().min(0),
  kind: z.enum(FILE_CONTENT_KINDS),
  binary: z.boolean(),
  /** `utf8` for text, `base64` for an image or any other binary file. */
  encoding: z.enum(['utf8', 'base64']),
  content: z.string(),
  /** A text file was cut at `app.files.max_size`. */
  truncated: z.boolean(),
  /**
   * The state of the file as it was read: send it back in `expectedVersion` of the save, and the
   * save tells when the file changed in between.
   */
  version: z.string().min(1),
  /** This file may be saved now: text, whole, and `target.editable`. */
  editable: z.boolean(),
  /** Why not, when `editable` is false. */
  readOnlyReason: z.enum(['actor_active', 'off', 'not_text', 'too_large']).nullable(),
});
export type ApiFileContent = z.infer<typeof ApiFileContentSchema>;

export const getFileContent = defineRoute({
  id: 'getFileContent',
  scope: 'use', // [proposta] reads the worktree of a demand
  method: 'GET',
  path: '/v1/scenarios/:scenarioId/files/content',
  summary: 'The content of one file of the worktree: text, or base64 for an image or a binary file',
  params: ScenarioParamsSchema,
  query: FileContentQuerySchema,
  response: ApiFileContentSchema,
  errors: ['not_found', 'forbidden', 'payload_too_large'],
});

export const SaveFileBodySchema = z.strictObject({
  ...FilesTargetFields,
  path: RelativePathSchema.min(1),
  /** The whole new text of the file. */
  content: z.string(),
  /** `version` of the read the edit started from. */
  expectedVersion: z.string().min(1).max(128).optional(),
  /** Save even if the file changed on disk since `expectedVersion`. */
  overwrite: z.boolean().optional(),
});
export type SaveFileBody = z.input<typeof SaveFileBodySchema>;

export const ApiFileSavedSchema = z.strictObject({
  target: ApiFilesTargetSchema,
  path: z.string().min(1),
  /** Bytes written. */
  size: z.int().min(0),
  /** The version of the file now. */
  version: z.string().min(1),
  /** The file had changed on disk and `overwrite` replaced it. */
  overwritten: z.boolean(),
});
export type ApiFileSaved = z.infer<typeof ApiFileSavedSchema>;

/** The `details.reason` of a refused save: the reasons of `files.edit_refused`. */
export const SaveFileRefusalReasonSchema = z.enum(FILES_EDIT_REFUSAL_REASONS);

export const putFileContent = defineRoute({
  id: 'putFileContent',
  scope: 'operate',
  method: 'PUT',
  path: '/v1/scenarios/:scenarioId/files/content',
  summary:
    'Saves the text of one file of the worktree, when app.files.edit allows it (idle_only: no Actor on the demand)',
  params: ScenarioParamsSchema,
  headers: IdempotencyHeadersSchema,
  body: SaveFileBodySchema,
  response: ApiFileSavedSchema,
  errors: ['not_found', 'forbidden', 'conflict', 'payload_too_large'],
});

export const FILE_ROUTES = defineRoutes(listFiles, getFileContent, putFileContent);
