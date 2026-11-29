// SPDX-License-Identifier: MPL-2.0
import { definePlugin, pluginTool, readPluginManifest } from '@otheater/sdk/plugin';
import { z } from 'zod';
import { DocsClient, readSettings, type Env, type Fetch } from './docs-client.ts';

/** The `plugin.yaml` of this package: `src/plugin.ts` is one level below it. */
export const MANIFEST_URL = new URL('../plugin.yaml', import.meta.url);

/** A diagram of a page has at most this many nodes (the prompt of the diagrammer says the same). */
export const MAX_DIAGRAM_NODES = 12;
const DIAGRAM_HEADER = /^\s*(?:graph|flowchart)\s+(?:TB|TD|BT|RL|LR)\s*$/m;
const ARROW = /-->|---|==>|-\.->|--[ox]/;

/** What `check_diagram` answers: whether the flowchart is small enough and starts as one. */
export interface DiagramCheck {
  readonly ok: boolean;
  readonly nodes: number;
  readonly problems: readonly string[];
}

/** Counts the nodes of a Mermaid flowchart (the ids before and after the arrows) and checks the header. */
export function checkDiagram(mermaid: string): DiagramCheck {
  const problems: string[] = [];
  if (!DIAGRAM_HEADER.test(mermaid)) {
    problems.push('the diagram starts with "flowchart TD" (or graph LR, TB, BT, RL)');
  }
  const ids = new Set<string>();
  for (const line of mermaid.split('\n')) {
    if (!ARROW.test(line)) continue;
    for (const part of line.split(ARROW)) {
      const id = /^\s*(?:\|[^|]*\|)?\s*([A-Za-z_][\w-]*)/.exec(part)?.[1];
      if (id !== undefined) ids.add(id);
    }
  }
  if (ids.size > MAX_DIAGRAM_NODES) {
    problems.push(
      `the diagram has ${String(ids.size)} nodes, and the limit is ${String(MAX_DIAGRAM_NODES)}`,
    );
  }
  return { ok: problems.length === 0, nodes: ids.size, problems };
}

export interface DocsPublishOptions {
  /** The environment the secrets of the target come in (default: the one of the process). */
  readonly env?: Env;
  /** The `fetch` the client uses (a test gives its own). */
  readonly fetch?: Fetch;
}

/**
 * The plugin. The manifest says what the tools are (effects, approval, the apply and undo marks);
 * this says what they do. The client is made on each call, so a missing secret is the error of that
 * call and not a plugin that fails to start.
 */
export function docsPublishPlugin(options: DocsPublishOptions = {}) {
  const client = (): DocsClient =>
    new DocsClient(readSettings(options.env ?? process.env), options.fetch);
  return definePlugin({
    manifest: readPluginManifest(MANIFEST_URL),
    tools: {
      list_pages: pluginTool({
        handler: async () => [...(await client().list())],
      }),
      check_diagram: pluginTool({
        input: z.object({
          mermaid: z.string().min(1).max(20_000).describe('The Mermaid flowchart to check.'),
        }),
        handler: ({ mermaid }) => checkDiagram(mermaid),
      }),
      publish_doc: pluginTool({
        input: z.object({
          slug: z
            .string()
            .regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'lowercase letters, digits and "-"')
            .describe('The name of the page in the server.'),
          title: z.string().trim().min(1).max(200).describe('The title of the page.'),
          markdown: z.string().min(1).max(200_000).describe('The whole page, in Markdown.'),
        }),
        handler: async ({ slug, title, markdown }, { emit }) => {
          const page = await client().publish({ slug, title, markdown });
          await emit('page_published', { slug: page.slug, revision: page.revision });
          // `external_id` is what the delivery keeps in the receipt and hands back to the undo.
          return {
            external_id: page.id,
            slug: page.slug,
            url: page.url,
            revision: page.revision,
          };
        },
      }),
      unpublish_doc: pluginTool({
        input: z.object({
          target: z.string().min(1).max(64).describe('The target the page was published to.'),
          external_id: z.string().min(1).max(512).describe('The external_id publish_doc answered.'),
        }),
        handler: async ({ target, external_id }, { emit }) => {
          const { removed } = await client().unpublish(external_id);
          await emit('page_unpublished', { external_id });
          return { target, external_id, removed };
        },
      }),
    },
  });
}
