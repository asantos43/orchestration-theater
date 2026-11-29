// SPDX-License-Identifier: MPL-2.0
import { isAbsolute, resolve } from 'node:path';
import {
  FilePromptSource,
  FilePromptSourceConfigSchema,
  filePromptSourceAdapter,
} from '@otheater/adapter-prompts-files';
import {
  AdapterUnavailable,
  InvalidInput,
  isOfficialRoleId,
  LayeredPromptSource,
  PROMPT_SOURCE_PORT_VERSION,
  type PromptLayerProvider,
  type PromptRoleInfo,
  type ResolvedPrompt,
} from '@otheater/core';
import semver from 'semver';
import {
  bundlePromptLayer,
  type BundlePromptStore,
  type DigestMismatch,
} from './bundles/prompts-store.js';
import { describeZodError, type DaemonConfig } from './config.js';
import type { SituationSink } from './situations.js';

/**
 * The prompt source the config asks for (`adapters.prompts`, `prompts.*`). It lives apart from
 * `compose.ts` (the only other file that names adapters) so the prompt step does not touch the
 * composition point; the adapter is range-checked here the same way `compose.ts` does it.
 *
 * Phase 11c, P4: the source is layered (`LayeredPromptSource`, in `prompts.layers` order). The
 * `builtin` layer is the official folder (the adapter's own), the `bundle` layer has one source per
 * active bundle (`bundle-prompts.json`, see `bundles/sections/prompts.ts`) and the `user` layer is
 * today's `prompts.directory`: a `<role>.md` in it replaces the prompt of that role only.
 * [proposta] A relative `prompts.directory` is read against the data directory, like `backup.dir`.
 */

/** The keys of `prompts` that are the layers', not the adapter's: the adapter never sees them. */
const LAYER_KEYS: ReadonlySet<string> = new Set(['layers', 'derived', 'on_missing', 'bundle']);

/**
 * Turns what `LayeredPromptSource` decides into events (`prompt.layer_applied`, `prompt.fallback`;
 * the rule "situations become events"). The source is asked before the daemon has a sink (the
 * start-up validation reads every prompt), so what is told before `attach` waits. A prompt is told
 * once, and again only when what decides it changes (an install, an `enable`, a new file). [proposta]
 * The 7 official roles read from the official folder are not told: that is the normal case.
 */
export class PromptEventNotifier {
  readonly #seen = new Map<string, string>();
  readonly #mismatches = new Map<string, DigestMismatch>();
  #pending: ResolvedPrompt[] = [];
  #pendingMismatches: DigestMismatch[] = [];
  #sink: SituationSink | undefined;

  /** Gives the sink and tells what waited. */
  attach(sink: SituationSink): void {
    this.#sink = sink;
    const waiting = this.#pending;
    this.#pending = [];
    for (const resolved of waiting) this.#tell(sink, resolved);
    const waitingMismatches = this.#pendingMismatches;
    this.#pendingMismatches = [];
    for (const mismatch of waitingMismatches) this.#tellMismatch(sink, mismatch);
  }

  /**
   * `mcp.skills: role_prompts` (Phase 11c, P13): a prompt of a bundle was left out because its text
   * no longer matches the digest it was approved with. Told once per bundle, role and digest.
   */
  digestMismatch(mismatch: DigestMismatch): void {
    if (this.#sink === undefined) this.#pendingMismatches.push(mismatch);
    else this.#tellMismatch(this.#sink, mismatch);
  }

  #tellMismatch(sink: SituationSink, mismatch: DigestMismatch): void {
    const key = `${mismatch.bundle}|${mismatch.role}`;
    if (this.#mismatches.get(key)?.actual === mismatch.actual) return;
    this.#mismatches.set(key, mismatch);
    sink.record('mcp.skills.digest_mismatch', {
      bundle: mismatch.bundle.slice(0, 256),
      role: mismatch.role.slice(0, 256),
      expected: mismatch.expected,
      actual: mismatch.actual,
    });
  }

  notify(resolved: ResolvedPrompt): void {
    if (this.#sink === undefined) this.#pending.push(resolved);
    else this.#tell(this.#sink, resolved);
  }

  #tell(sink: SituationSink, resolved: ResolvedPrompt): void {
    const { role, layer, source, mode, parent } = resolved;
    if (mode === 'own' && layer === 'builtin' && isOfficialRoleId(role)) return;
    const signature = `${layer}|${source}|${mode}|${parent ?? ''}`;
    if (this.#seen.get(role) === signature) return;
    this.#seen.set(role, signature);
    sink.record('prompt.layer_applied', { role, layer, source, mode, parent });
    if (mode === 'fallback' && parent !== null) {
      sink.record('prompt.fallback', { role, parent, layer, source });
    }
  }
}

/** What the layered source needs from the daemon besides the configuration. */
export interface PromptSourceDeps {
  /** The roles of the dynamic registry (`roleRegistry.definitions()`), asked on each call. */
  readonly roles?: (() => readonly PromptRoleInfo[]) | undefined;
  /** The prompts the bundles brought; without it the `bundle` layer is empty. */
  readonly bundles?: BundlePromptStore | undefined;
  readonly notifier?: PromptEventNotifier | undefined;
}

export function defaultPromptSource(
  config: DaemonConfig,
  dataDir: string,
  deps: PromptSourceDeps = {},
): LayeredPromptSource {
  const { range } = filePromptSourceAdapter.implements;
  if (
    filePromptSourceAdapter.implements.port !== 'PromptSource' ||
    semver.validRange(range) === null
  ) {
    throw new InvalidInput(
      `Adapter "${filePromptSourceAdapter.id}" declares a bad PromptSource range`,
    );
  }
  if (!semver.satisfies(PROMPT_SOURCE_PORT_VERSION, range)) {
    throw new AdapterUnavailable(
      `Adapter "${filePromptSourceAdapter.id}" does not support port PromptSource version ` +
        `${PROMPT_SOURCE_PORT_VERSION}: it declares the range "${range}"`,
    );
  }
  const adapterOptions = Object.fromEntries(
    Object.entries(config.prompts).filter(([key]) => !LAYER_KEYS.has(key)),
  );
  const parsed = FilePromptSourceConfigSchema.safeParse(adapterOptions);
  if (!parsed.success) {
    const message = describeZodError(parsed.error)
      .split('; ')
      .map((part) => `prompts.${part}`)
      .join('; ');
    throw new InvalidInput(`config.yaml: ${message}`, { cause: parsed.error });
  }
  const { directory } = parsed.data;
  const roles = deps.roles ?? ((): readonly PromptRoleInfo[] => []);

  const builtin = new FilePromptSource();
  const user =
    directory === undefined
      ? undefined
      : new FilePromptSource({
          directory: isAbsolute(directory) ? directory : resolve(dataDir, directory),
        });
  const bundles = deps.bundles;
  const providers: Partial<Record<'builtin' | 'bundle' | 'user', PromptLayerProvider>> = {
    builtin: () => Promise.resolve([{ label: 'builtin', source: builtin }]),
    ...(user === undefined
      ? {}
      : {
          user: (): ReturnType<PromptLayerProvider> =>
            Promise.resolve([{ label: 'user', source: user }]),
        }),
    ...(bundles === undefined
      ? {}
      : {
          bundle: bundlePromptLayer(bundles, {
            isRegistered: (role) => roles().some((info) => info.id === role),
            allowOfficial: () => config.prompts.bundle.official_roles === 'allow',
            // Phase 11c, P13 (N336): `mcp.skills: role_prompts` checks the digest of the approval.
            verifyDigest: () => config.mcp.skills === 'role_prompts',
            onDigestMismatch: (mismatch) => deps.notifier?.digestMismatch(mismatch),
          }),
        }),
  };
  const notifier = deps.notifier;
  return new LayeredPromptSource({
    layers: config.prompts.layers,
    providers,
    roles,
    derivedMode: config.prompts.derived.mode,
    onMissing: config.prompts.on_missing,
    ...(notifier === undefined
      ? {}
      : {
          onResolved: (resolved) => {
            notifier.notify(resolved);
          },
        }),
  });
}
