// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { JsonObjectSchema } from '../ports/store-schemas.js';
import { DELIVERY_MODES } from '../registries/rule-keys.js';

/**
 * The scenario templates and the project profiles as data (Phase 11c, P8). Both come in the
 * `scenarios` section of a bundle (one file each, told apart by `kind`) and the `software` profile
 * is the official one in this same form. A template is a scenario over one of the three official
 * types (`project`, `task`, `chat`): it never adds a type. The names of the keys are [proposta].
 */

/** The id of a template or of a profile inside its bundle (the registry name is `<bundle>/<id>`). */
export const SCENARIO_TEMPLATE_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
export const SCENARIO_TEMPLATE_VERSION = 1;

/** What a field the user fills in becomes: the name or the repository of the scenario, its base branch, or one config key. */
export const SCENARIO_TEMPLATE_FIELD_TARGETS = ['name', 'repo', 'base', 'config'] as const;
export type ScenarioTemplateFieldTarget = (typeof SCENARIO_TEMPLATE_FIELD_TARGETS)[number];

const text = (max: number): z.ZodString => z.string().min(1).max(max);

export const ScenarioTemplateFieldSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, 'a field id is lowercase, with _'),
    label: text(120),
    required: z.boolean().default(false),
    default: z.string().max(1024).optional(),
    into: z.enum(SCENARIO_TEMPLATE_FIELD_TARGETS),
    /** The dotted configuration key (`delivery.changelog`) a `config` field sets in the override. */
    key: z
      .string()
      .regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/)
      .max(128)
      .optional(),
  })
  .superRefine((field, context) => {
    if (field.into === 'config' && field.key === undefined) {
      context.addIssue({ code: 'custom', path: ['key'], message: 'a config field names its key' });
    }
    if (field.into !== 'config' && field.key !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['key'],
        message: 'only a config field has a key',
      });
    }
  });
export type ScenarioTemplateField = z.infer<typeof ScenarioTemplateFieldSchema>;

/** A scenario template as a file of a bundle (or as the registry keeps it). */
export const ScenarioTemplateSchema = z.strictObject({
  kind: z.literal('scenario_template'),
  template_version: z.literal(SCENARIO_TEMPLATE_VERSION),
  id: z.string().regex(SCENARIO_TEMPLATE_ID_PATTERN, 'an id is lowercase, with _ or -'),
  title: text(120),
  description: text(1000).optional(),
  /** The official scenario type it is made over (checked against the type registry, not here). */
  base: text(64),
  /** A workflow of the library bound to the scenario when it is created. */
  workflow: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
  /** The roles the template cites; each is checked against the role registry. */
  roles: z.array(text(160)).max(32).default([]),
  /** The way the delivery ends (`delivery.mode`). */
  delivery: z.enum(DELIVERY_MODES).optional(),
  /** The id of a project profile (a `project` only) the new project is made with. */
  profile: text(160).optional(),
  /** Keys of the configuration the scenario overrides, as the scenario's `configOverride`. */
  config_override: JsonObjectSchema.default({}),
  fields: z.array(ScenarioTemplateFieldSchema).max(20).default([]),
});
export type ScenarioTemplate = z.infer<typeof ScenarioTemplateSchema>;

/** The values a profile file may use; each is written `{{ot:name}}`. */
export const PROFILE_PLACEHOLDERS = ['name', 'mainBranch', 'mainBranchJson'] as const;
export type ProfilePlaceholder = (typeof PROFILE_PLACEHOLDERS)[number];
const PLACEHOLDER = /\{\{ot:([A-Za-z]+)\}\}/g;

const PROFILE_SEGMENT = /^[A-Za-z0-9_.-]+$/;

/**
 * A path inside the repository of a new project: relative, written with `/`, with no `.` or `..`
 * and nothing inside `.git`. It is where a bundle's text is written to, so it is checked as text.
 */
export function isProfilePath(path: string): boolean {
  if (path.length === 0 || path.length > 200) return false;
  return path
    .split('/')
    .every(
      (segment) =>
        PROFILE_SEGMENT.test(segment) &&
        segment !== '.' &&
        segment !== '..' &&
        segment.toLowerCase() !== '.git',
    );
}

export const ProfileFileSchema = z.strictObject({
  path: z.string().refine(isProfilePath, 'a relative path written with /, outside .git'),
  content: z.string().max(256 * 1024),
  /** A script: the executable bit is set (and git keeps it). */
  executable: z.boolean().optional(),
});
export type ProfileFile = z.infer<typeof ProfileFileSchema>;

/** A project profile: the structure a new project is born with, and its version. */
export const ProjectProfileSchema = z
  .strictObject({
    kind: z.literal('project_profile'),
    id: z.string().regex(SCENARIO_TEMPLATE_ID_PATTERN, 'an id is lowercase, with _ or -'),
    /** Raised when what the profile writes changes; it goes in the first commit. */
    version: z.int().min(1).max(1_000_000),
    title: text(120),
    description: text(1000).optional(),
    files: z.array(ProfileFileSchema).max(100),
  })
  .superRefine((profile, context) => {
    const seen = new Set<string>();
    profile.files.forEach((file, index) => {
      if (seen.has(file.path)) {
        context.addIssue({
          code: 'custom',
          path: ['files', index, 'path'],
          message: `${file.path} is listed twice`,
        });
      }
      seen.add(file.path);
      for (const match of file.content.matchAll(PLACEHOLDER)) {
        const name = match[1] ?? '';
        if (!(PROFILE_PLACEHOLDERS as readonly string[]).includes(name)) {
          context.addIssue({
            code: 'custom',
            path: ['files', index, 'content'],
            message: `{{ot:${name}}} is not a placeholder (${PROFILE_PLACEHOLDERS.join(', ')})`,
          });
        }
      }
    });
  });
export type ProjectProfile = z.infer<typeof ProjectProfileSchema>;

/** A file of the `scenarios` section: a template or a profile, by `kind`. */
export const ScenarioSectionFileSchema = z.discriminatedUnion('kind', [
  ScenarioTemplateSchema,
  ProjectProfileSchema,
]);
export type ScenarioSectionFile = z.infer<typeof ScenarioSectionFileSchema>;

export interface ProfileValues {
  readonly name: string;
  readonly mainBranch: string;
}

/** The files of a new project: the profile with its placeholders filled. */
export function renderProfileFiles(
  profile: Pick<ProjectProfile, 'files'>,
  values: ProfileValues,
): readonly ProfileFile[] {
  const table: Record<ProfilePlaceholder, string> = {
    name: values.name,
    mainBranch: values.mainBranch,
    mainBranchJson: JSON.stringify(values.mainBranch),
  };
  return profile.files.map((file) => ({
    ...file,
    content: file.content.replaceAll(PLACEHOLDER, (_all, name: string) =>
      Object.hasOwn(table, name) ? table[name as ProfilePlaceholder] : '',
    ),
  }));
}
