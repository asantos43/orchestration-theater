// SPDX-License-Identifier: MPL-2.0
import {
  InvalidInput,
  isKnownRole,
  NotFound,
  type Registries,
  type ScenarioTemplate,
  type Store,
} from '@otheater/core';
import { buildDaemonEvent } from '@otheater/protocol';
import type { ScenarioTemplateRoleMode } from '../config.js';
import { SOFTWARE_PROFILE_ID } from '../project/profiles.js';
import type { WorkflowBindings } from '../workflows/bindings.js';
import type { WorkflowLibrary } from '../workflows/library.js';
import { catalogName, type ScenarioCatalog, type TemplateEntry } from './catalog.js';
import { templateOverride, templateProblems } from './template-rules.js';
import type { CreatedScenario, CreateScenarioInput, ScenarioService } from './service.js';

/**
 * Creating a scenario from a template of a bundle (plan of Phase 11c, P8). The template is data
 * over one of the official types; this service turns it into a call to `ScenarioService.create`
 * (type, profile and `configOverride`), binds the workflow the template names, and writes
 * `scenario.template.applied`. It does not create a type, a role or a workflow: it uses what the
 * registries and the library already have, and checks them again here, because the world changes
 * after the install. The choices that are not in the plan are [proposta]:
 * - what the request says wins over the template: `repo`, `base` and `name` of the request are
 *   used as they are (and count as the value of the field that is about them), and a field only
 *   fills them when the request left them out;
 * - `fields` may name only the fields of the template; a required field with no value (and no
 *   default) is refused; the value of a `config` field goes in the override typed as `true`,
 *   `false`, a number or text;
 * - a scenario that was already there (the same repository) is only reopened: no workflow is bound
 *   and no event is written, because nothing was applied;
 * - `scenarios.templates.roles` decides what an unknown role does: `strict` refuses, `ignore`
 *   creates the scenario and leaves the role in `ignoredRoles` of the event.
 */

export interface ScenarioTemplateServiceOptions {
  readonly catalog: ScenarioCatalog;
  readonly scenarios: Pick<ScenarioService, 'create'>;
  readonly registries: Pick<Registries, 'scenarioTypes'>;
  readonly store: Pick<Store, 'events'>;
  /** `scenarios.templates.roles`, read at each use. */
  readonly roles: () => ScenarioTemplateRoleMode;
  /** Absent when the daemon has no workflow engine: a template that names a workflow is refused. */
  readonly workflows?:
    | {
        readonly library: Pick<WorkflowLibrary, 'resolve' | 'assertAllowed'>;
        readonly bindings: Pick<WorkflowBindings, 'create'>;
      }
    | undefined;
}

/** What the request gives besides the template: the same as `CreateScenarioInput`, with the fields. */
export interface TemplateScenarioInput {
  /** `<bundle>/<id>`. */
  readonly template: string;
  /** If given, it must be the type the template is over. */
  readonly type?: string | undefined;
  readonly repo?: string | undefined;
  readonly base?: string | undefined;
  readonly name?: string | undefined;
  readonly newProject?: boolean | undefined;
  readonly init?: CreateScenarioInput['init'];
  /** Overrides the profile of the template (a project made new). */
  readonly profile?: string | undefined;
  /** The values of the fields of the template, by field id. */
  readonly fields?: Readonly<Record<string, string>> | undefined;
}

export interface TemplateCreated extends CreatedScenario {
  /** The template the scenario was made from. */
  readonly template: TemplateEntry;
}

export class ScenarioTemplateService {
  readonly #options: ScenarioTemplateServiceOptions;

  constructor(options: ScenarioTemplateServiceOptions) {
    this.#options = options;
  }

  /** The templates that can be used now (the bundles that are enabled). */
  list(): Promise<readonly TemplateEntry[]> {
    return this.#options.catalog.templates();
  }

  async create(input: TemplateScenarioInput): Promise<TemplateCreated> {
    const { catalog, registries, store, scenarios } = this.#options;
    const entry = await catalog.template(input.template);
    if (entry === undefined) {
      throw new NotFound(
        `There is no scenario template "${input.template}" (a template is <bundle>/<id> of a bundle that is installed and enabled)`,
      );
    }
    const { template } = entry;
    if (input.type !== undefined && input.type !== template.base) {
      throw new InvalidInput(
        `The template ${entry.name} is over the type ${template.base}, not ${input.type}`,
      );
    }
    // The types are the official ones and a template never adds one: checked again here.
    const problems = templateProblems(template, registries.scenarioTypes.keys());
    if (problems.length > 0) {
      throw new InvalidInput(`The template ${entry.name} is not valid: ${problems.join('; ')}`);
    }

    const { known, ignored } = this.#rolesOf(entry);
    await this.#checkWorkflow(entry);
    // What the request says directly stands for the field that is about it (the name, the
    // repository or the base branch), so a client that has no form for the fields still works.
    const direct: Record<string, string> = { ...input.fields };
    for (const field of template.fields) {
      const said = { name: input.name, repo: input.repo, base: input.base }[
        field.into as 'name' | 'repo' | 'base'
      ];
      if (said !== undefined && direct[field.id] === undefined) direct[field.id] = said;
    }
    const values = this.#valuesOf(template, direct);
    const profile = await this.#profileOf(entry, input.profile);
    const override = templateOverride(template, values);

    const byField = (target: 'name' | 'repo' | 'base'): string | undefined => {
      const field = template.fields.find((item) => item.into === target);
      return field === undefined ? undefined : values[field.id];
    };
    const repo = input.repo ?? byField('repo');
    const base = input.base ?? byField('base');
    const name = input.name ?? byField('name');

    const created = await scenarios.create({
      type: template.base,
      ...(repo === undefined ? {} : { repo }),
      ...(base === undefined ? {} : { base }),
      ...(name === undefined ? {} : { name }),
      ...(input.newProject === true ? { newProject: true } : {}),
      ...(input.init === undefined ? {} : { init: input.init }),
      ...(profile === undefined ? {} : { profile }),
      ...(Object.keys(override).length === 0 ? {} : { configOverride: override }),
    });
    if (!created.created) return { ...created, template: entry };

    const scenarioId = created.scenario.id;
    let bindingId: string | null = null;
    if (template.workflow !== undefined) {
      const bound = await this.#options.workflows?.bindings.create({
        scenarioId,
        workflowId: template.workflow,
      });
      bindingId = bound?.id ?? null;
    }
    await store.events.append({
      ...buildDaemonEvent('scenario.template.applied', {
        scenarioId,
        template: entry.name,
        bundleId: entry.bundleId,
        base: template.base,
        workflow: template.workflow ?? null,
        bindingId,
        roles: known,
        ignoredRoles: ignored,
        delivery: template.delivery ?? null,
        profile: profile ?? null,
        overrideKeys: Object.keys(override).sort(),
      }),
      scenarioId,
    });
    return { ...created, template: entry };
  }

  /** The roles the template cites, split by whether the role registry knows them now. */
  #rolesOf(entry: TemplateEntry): { known: string[]; ignored: string[] } {
    const known: string[] = [];
    const ignored: string[] = [];
    for (const role of entry.template.roles) (isKnownRole(role) ? known : ignored).push(role);
    if (ignored.length > 0 && this.#options.roles() === 'strict') {
      throw new InvalidInput(
        `The template ${entry.name} cites roles that are not in the role registry: ${ignored.join(', ')} (scenarios.templates.roles is strict)`,
      );
    }
    return { known, ignored };
  }

  /** The workflow of the template has to be in the library and allowed, before anything is made. */
  async #checkWorkflow(entry: TemplateEntry): Promise<void> {
    const workflowId = entry.template.workflow;
    if (workflowId === undefined) return;
    const workflows = this.#options.workflows;
    if (workflows === undefined) {
      throw new InvalidInput(
        `The template ${entry.name} binds the workflow ${workflowId}, but this daemon has no workflow engine`,
      );
    }
    workflows.library.assertAllowed(workflowId);
    if ((await workflows.library.resolve(workflowId, '*')) === undefined) {
      throw new NotFound(
        `The template ${entry.name} binds the workflow ${workflowId}, which the library does not have (install the bundle that brings it)`,
      );
    }
  }

  /** The values of the fields: the defaults, the given values, and what is required. */
  #valuesOf(
    template: ScenarioTemplate,
    given: Readonly<Record<string, string>>,
  ): Record<string, string> {
    const ids = new Set(template.fields.map((field) => field.id));
    for (const id of Object.keys(given)) {
      if (!ids.has(id)) {
        throw new InvalidInput(
          `The template ${template.id} has no field "${id}" (its fields: ${[...ids].join(', ') || 'none'})`,
        );
      }
    }
    const values: Record<string, string> = {};
    for (const field of template.fields) {
      const value = given[field.id] ?? field.default;
      if (value === undefined || value === '') {
        if (field.required) {
          throw new InvalidInput(`The field "${field.id}" (${field.label}) is required`);
        }
        continue;
      }
      values[field.id] = value;
    }
    return values;
  }

  /**
   * The profile of a new project: the one the request names, else the one of the template (a bare
   * id is one of the template's own bundle), else `undefined`, which leaves it to
   * `projects.init.profile`.
   */
  async #profileOf(entry: TemplateEntry, asked: string | undefined): Promise<string | undefined> {
    if (asked !== undefined) return asked;
    const ref = entry.template.profile;
    if (ref === undefined) return undefined;
    if (ref === SOFTWARE_PROFILE_ID || ref.includes('/')) return ref;
    const own = catalogName(entry.bundleId, ref);
    if ((await this.#options.catalog.profile(own)) === undefined) {
      throw new InvalidInput(
        `The template ${entry.name} names the profile ${ref}, which its bundle does not bring (or is disabled)`,
      );
    }
    return own;
  }
}
