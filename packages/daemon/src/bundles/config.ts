// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_MAX_PRESETS,
  DEFAULT_PRESET_DENY,
  type PresetApplyMode,
} from '../config-layers-keys.js';
/**
 * The keys `bundles.*` (plan of Phase 11c, P5; they replace the `workflows.packages.*` of Phase
 * 11b, D1/N339). `bundles.packages` is how a bundle is fetched and trusted; the sections have
 * their own blocks (`bundles.sections.<name>`), one per section the daemon knows.
 *
 * - `sources`: where a bundle may come from, a list of `file` (a folder on this machine) and `git`
 *   (a repository, pinned to a commit). Default both.
 * - `signature`: `verify_if_present` (default) checks a signature when the bundle has one and lets
 *   the bundle without one follow `unsigned`; `require` refuses what is not verified; `off` does
 *   not look at signatures at all.
 * - `trusted_keys`: the public keys (`ssh-ed25519 AAAA...`, one per entry) whose signatures count
 *   as verified. Empty by default: no signature is verified until the Producer trusts a key.
 * - `unsigned`: what a bundle that is not verified (no signature, or one that could not be
 *   checked) does: `confirm` (default) asks the Producer, `reject` refuses it.
 * - `activate` [proposta]: which version new runs are born in after an install: `when_none`
 *   (default) activates a workflow only when it has no active version, `always` activates what the
 *   bundle brought, `never` only saves it.
 * - `fetch_timeout` [proposta]: how long a `git clone` may take (default `2m`).
 * - `verify_timeout` [proposta]: how long `ssh-keygen -Y verify` may take (default `15s`).
 * - `max_files` [proposta]: how many files one bundle may list, `bundle.yaml` not counted (default 500).
 * - `max_bytes` [proposta]: the sum of the bytes of the files of a bundle (default `50MB`).
 * - `ssh_keygen` [proposta]: `auto` (default) finds `ssh-keygen` in `PATH`; or the path of it.
 *
 * `bundles.sections.workflows.max_workflows` [proposta] is the limit of the `workflows` section
 * (the old `max_workflows` of Phase 11b): how many workflows one bundle may bring (default 50).
 * `bundles.sections.roles.max_roles` [proposta] is the one of the `roles` section (P3): how many
 * roles one bundle may bring (default 20).
 * `bundles.sections.scenarios.max_templates` and `max_profiles` [proposta] (P8) are the limits of
 * the `scenarios` section: how many scenario templates and how many project profiles one bundle
 * may bring (default 50 and 20).
 *
 * `bundles.presets` and `bundles.sections.presets.max_presets` [proposta] (Phase 11c, P11) are the
 * keys of the presets a bundle brings: see `config-layers-keys.ts` and `sections/presets.ts`.
 * `bundles.plugins` (P6, D2) is the block of the `plugins` section:
 * - `references`: `pinned` (default) lets a bundle cite a plugin (`git:<url>#<commit>` or
 *   `npm:<name>@<exact version>`), `off` allows only the plugins embedded in the bundle.
 * - `enable`: `ask` (default) installs the plugins and leaves each project to turn them on;
 *   `on_install` turns them on in every project the daemon knows when the bundle is approved.
 * `bundles.sections.prompts` [proposta] is the block of the `prompts` section (Phase 11c, P4):
 * `max_prompts` is how many prompts one bundle may bring (default 50) and `max_prompt_bytes` the
 * size of each one (default `64KB`).
 * `bundles.docs` is the block of the documents of a bundle (Phase 11c, P10, N327 and D10):
 * - `access`: `declared_roles` (default) lets a role read a document that names it in `roles`,
 *   `all_roles` lets every role that has the tools read every document, `off` takes the tools away.
 * - `search`: `lexical` (default) answers `bundle_docs_search` from an in-memory index, `off` does
 *   not offer the tool.
 * - `max_read_chars` (default 20000): the characters one `bundle_docs_read` returns.
 * - `max_results` (default 10): the documents one list or search returns.
 * - `max_file_bytes` (default `1MB`): the size of one document; a bundle with a larger one is refused.
 * - `untrusted_text`: `mark_and_truncate` (default) marks the text as coming from the bundle and
 *   cuts it at `max_read_chars`; `mark` only marks it (the document comes whole).
 * `bundles.sections.docs.max_docs` [proposta] is how many documents one bundle may bring (default 200).
 */
export const BUNDLE_SOURCES = ['file', 'git'] as const;
export type BundleSource = (typeof BUNDLE_SOURCES)[number];

export const BUNDLE_SIGNATURE_MODES = ['verify_if_present', 'require', 'off'] as const;
export type BundleSignatureMode = (typeof BUNDLE_SIGNATURE_MODES)[number];

export const BUNDLE_UNSIGNED_MODES = ['confirm', 'reject'] as const;
export type BundleUnsignedMode = (typeof BUNDLE_UNSIGNED_MODES)[number];

export const BUNDLE_ACTIVATE_MODES = ['when_none', 'always', 'never'] as const;
export type BundleActivateMode = (typeof BUNDLE_ACTIVATE_MODES)[number];

export const BUNDLE_PLUGIN_REFERENCES_MODES = ['pinned', 'off'] as const;
export type BundlePluginReferencesMode = (typeof BUNDLE_PLUGIN_REFERENCES_MODES)[number];

export const BUNDLE_PLUGIN_ENABLE_MODES = ['ask', 'on_install'] as const;
export type BundlePluginEnableMode = (typeof BUNDLE_PLUGIN_ENABLE_MODES)[number];

/** `bundles.docs.access` (P10): who may read the documents of a bundle. */
export const BUNDLE_DOCS_ACCESS_MODES = ['declared_roles', 'all_roles', 'off'] as const;
export type BundleDocsAccessMode = (typeof BUNDLE_DOCS_ACCESS_MODES)[number];

/** `bundles.docs.search` (P10). */
export const BUNDLE_DOCS_SEARCH_MODES = ['lexical', 'off'] as const;
export type BundleDocsSearchMode = (typeof BUNDLE_DOCS_SEARCH_MODES)[number];

/** `bundles.docs.untrusted_text` (P10): how the text of a document reaches the Executor. */
export const BUNDLE_DOCS_UNTRUSTED_MODES = ['mark', 'mark_and_truncate'] as const;
export type BundleDocsUntrustedMode = (typeof BUNDLE_DOCS_UNTRUSTED_MODES)[number];

/** The value of `bundles.packages.ssh_keygen` that looks for `ssh-keygen` in `PATH`. */
export const BUNDLE_SSH_KEYGEN_AUTO = 'auto';

/**
 * An entry of `trusted_keys`: the line of a public key as `authorized_keys` writes it, `<type>
 * <base64>` and an optional comment. The comment is kept out of what is trusted (only the type and
 * the key count).
 */
export const SSH_PUBLIC_KEY_PATTERN =
  /^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]{16,}={0,3}(?: [^\r\n]*)?$/;

/** `bundles.packages` as the installer reads it (the names are the ones of the file; times in ms). */
export interface BundlePackagesSettings {
  readonly sources: readonly BundleSource[];
  readonly signature: BundleSignatureMode;
  readonly trusted_keys: readonly string[];
  readonly unsigned: BundleUnsignedMode;
  readonly activate: BundleActivateMode;
  readonly fetch_timeout: number;
  readonly verify_timeout: number;
  readonly max_files: number;
  /** In bytes. */
  readonly max_bytes: number;
  readonly ssh_keygen: string;
}

/** `bundles.sections.prompts` as the `prompts` section reads it (`max_prompt_bytes` in bytes). */
export interface BundlePromptsSettings {
  readonly max_prompts: number;
  readonly max_prompt_bytes: number;
}

/** The defaults of `bundles.sections.prompts`. */
export const DEFAULT_BUNDLE_PROMPTS_SETTINGS: BundlePromptsSettings = {
  max_prompts: 50,
  max_prompt_bytes: 64 * 1024,
};

/** `bundles.docs` as the documents read it (`max_file_bytes` in bytes). */
export interface BundleDocsSettings {
  readonly access: BundleDocsAccessMode;
  readonly search: BundleDocsSearchMode;
  readonly max_read_chars: number;
  readonly max_results: number;
  readonly max_file_bytes: number;
  readonly untrusted_text: BundleDocsUntrustedMode;
}

/** The defaults of `bundles.docs`. */
export const DEFAULT_BUNDLE_DOCS_SETTINGS: BundleDocsSettings = {
  access: 'declared_roles',
  search: 'lexical',
  max_read_chars: 20_000,
  max_results: 10,
  max_file_bytes: 1024 * 1024,
  untrusted_text: 'mark_and_truncate',
};

/** `bundles.sections.docs`: how many documents one bundle may bring. */
export interface BundleDocsSectionSettings {
  readonly max_docs: number;
}

/** The default of `bundles.sections.docs`. */
export const DEFAULT_BUNDLE_DOCS_SECTION_SETTINGS: BundleDocsSectionSettings = { max_docs: 200 };

/** `bundles` as the installer reads it. */
export interface BundlesSettings {
  readonly packages: BundlePackagesSettings;
  readonly sections: {
    readonly workflows: { readonly max_workflows: number };
    readonly roles: { readonly max_roles: number };
    /** `presets` (Phase 11c, P11); a settings object built before it existed may leave it out. */
    readonly presets?: { readonly max_presets: number } | undefined;
    readonly scenarios: { readonly max_templates: number; readonly max_profiles: number };
    /** Optional so that a caller that does not use the `prompts` section need not give it. */
    readonly prompts?: BundlePromptsSettings | undefined;
    /** Optional so that a caller that does not use the `docs` section need not give it. */
    readonly docs?: BundleDocsSectionSettings | undefined;
  };
  readonly plugins: {
    readonly references: BundlePluginReferencesMode;
    readonly enable: BundlePluginEnableMode;
  };
  /** `bundles.presets` (Phase 11c, P11). */
  readonly presets?: BundlePresetsSettings | undefined;
  /** `bundles.docs` (Phase 11c, P10). */
  readonly docs?: BundleDocsSettings | undefined;
}

/** `bundles.presets`: what happens to the presets of an enabled bundle (see `config-layers-keys.ts`). */
export interface BundlePresetsSettings {
  readonly apply: PresetApplyMode;
  /** `<bundle>/<preset>@<version>` of the presets the user approved. */
  readonly approved: readonly string[];
  /** The top-level sections a preset cannot set. */
  readonly deny: readonly string[];
}

/** The defaults of `bundles`, for an installer built without a configuration. */
export const DEFAULT_BUNDLES_SETTINGS: BundlesSettings = {
  packages: {
    sources: ['file', 'git'],
    signature: 'verify_if_present',
    trusted_keys: [],
    unsigned: 'confirm',
    activate: 'when_none',
    fetch_timeout: 120_000,
    verify_timeout: 15_000,
    max_files: 500,
    max_bytes: 50 * 1024 * 1024,
    ssh_keygen: BUNDLE_SSH_KEYGEN_AUTO,
  },
  sections: {
    workflows: { max_workflows: 50 },
    roles: { max_roles: 20 },
    presets: { max_presets: DEFAULT_MAX_PRESETS },
    prompts: DEFAULT_BUNDLE_PROMPTS_SETTINGS,
    scenarios: { max_templates: 50, max_profiles: 20 },
    docs: DEFAULT_BUNDLE_DOCS_SECTION_SETTINGS,
  },
  docs: DEFAULT_BUNDLE_DOCS_SETTINGS,
  presets: { apply: 'ask', approved: [], deny: [...DEFAULT_PRESET_DENY] },
  plugins: { references: 'pinned', enable: 'ask' },
};
