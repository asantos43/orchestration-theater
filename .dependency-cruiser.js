// SPDX-License-Identifier: MPL-2.0
// Dependency rule (architecture 5.18, rule 3). Run with `pnpm deps` (from the repository root).
//   core    depends only on zod;
//   adapter depends on core and its own libraries, never on the daemon or on another adapter;
//   daemon  depends on core and imports adapters only at the composition point (compose.ts);
//   client  depends on protocol and zod, runs in a browser too, and keeps Node only in src/node/;
//   web     depends on client and protocol (the API), never on the daemon or the core.
// Test files (*.test.ts) are out of the "core only zod" rule because they import the test runner.
// The fakes in core/src/testing/ may be imported only by tests (rule testing-only-from-tests).

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'core-only-zod',
      comment:
        'packages/core/src may import only files of core itself and the zod package: no Node built-ins and no other workspace package.',
      severity: 'error',
      from: { path: '^packages/core/src/', pathNot: '\\.test\\.ts$' },
      to: {
        pathNot: ['^packages/core/src/', '(^|/)node_modules/zod/', '^zod(/|$)'],
      },
    },
    {
      name: 'registries-pure',
      comment:
        'packages/core/src/registries is pure logic (architecture 5.18): it may import itself, zod, core/src/errors.ts and the event envelope of core/src/ports/event-log.ts. No adapter, no daemon, no protocol, no other port.',
      severity: 'error',
      from: { path: '^packages/core/src/registries/', pathNot: '\\.test\\.ts$' },
      to: {
        pathNot: [
          '^packages/core/src/registries/',
          '^packages/core/src/errors\\.ts$',
          '^packages/core/src/ports/event-log\\.ts$',
          '(^|/)node_modules/zod/',
          '^zod(/|$)',
        ],
      },
    },
    {
      name: 'workflows-pure',
      comment:
        'packages/workflows/src is pure logic (docs/24, P1 of Phase 11b): it may import only itself, @otheater/core (not testing), zod and yaml. No Node built-ins, no adapter, no daemon, no xstate at run time [proposta].',
      severity: 'error',
      from: { path: '^packages/workflows/src/', pathNot: '\\.test\\.ts$' },
      to: {
        pathNot: [
          '^packages/workflows/src/',
          '^packages/core/(src|dist)/(?!testing/)',
          '(^|/)node_modules/@otheater/core/(src|dist)/(?!testing/)',
          '(^|/)node_modules/(zod|yaml)/',
          '^(zod|yaml)(/|$)',
        ],
      },
    },
    {
      name: 'protocol-only-core-and-zod',
      comment:
        'packages/protocol/src is the wire contract: it may import only itself, @otheater/core (types and errors) and zod. No adapter, no daemon, no Node built-ins [proposta].',
      severity: 'error',
      from: { path: '^packages/protocol/src/', pathNot: '\\.test\\.ts$' },
      to: {
        pathNot: [
          '^packages/protocol/src/',
          '^packages/core/(src|dist)/(?!testing/)',
          '(^|/)node_modules/@otheater/core/(src|dist)/(?!testing/)',
          '(^|/)node_modules/zod/',
          '^zod(/|$)',
        ],
      },
    },
    {
      name: 'client-only-protocol-and-zod',
      comment:
        'packages/client/src runs in Node and in a browser (Phase 12): it may import only itself, @otheater/protocol, @otheater/core (types), zod and zustand (the stores, P11), plus @otheater/workflows (pure logic: the validator and the step types), yaml (the Workflows tab model, P15b) and the pure lezer parsers (@lezer/*: syntax colours of the chat, issue #570, N424) [proposta]. No daemon, no adapter, no fake-agent, and no Node built-in outside src/node/ [proposta]. Tests may import the test runner and Node.',
      severity: 'error',
      from: {
        path: '^packages/client/src/',
        pathNot: ['\\.test(-support)?\\.ts$', '^packages/client/src/node/'],
      },
      to: {
        pathNot: [
          '^packages/client/src/',
          '^packages/protocol/(src|dist)/',
          '(^|/)node_modules/@otheater/protocol/(src|dist)/',
          '^packages/workflows/(src|dist)/',
          '(^|/)node_modules/@otheater/workflows/(src|dist)/',
          '(^|/)node_modules/yaml/',
          '(^|/)node_modules/@lezer/',
          '^packages/core/(src|dist)/(?!testing/)',
          '(^|/)node_modules/@otheater/core/(src|dist)/(?!testing/)',
          '(^|/)node_modules/zod/',
          '^zod(/|$)',
          '(^|/)node_modules/zustand/',
          '^zustand(/|$)',
        ],
      },
    },
    {
      name: 'client-node-folder',
      comment:
        'packages/client/src/node is the only place of the client that may use Node built-ins (files, paths, pid). Nothing else of the client may import it, so the rest stays browser-safe [proposta].',
      severity: 'error',
      from: {
        path: '^packages/client/src/',
        pathNot: ['\\.test(-support)?\\.ts$', '^packages/client/src/node/'],
      },
      to: { path: '^packages/client/src/node/' },
    },
    {
      name: 'client-node-folder-limits',
      comment:
        'The Node folder of the client may import the client, @otheater/protocol, zod, ws (the pinned WebSocket, P21c) and Node built-ins, and nothing else (never the daemon).',
      severity: 'error',
      from: { path: '^packages/client/src/node/', pathNot: '\\.test(-support)?\\.ts$' },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: [
          '^packages/client/src/',
          '^packages/protocol/(src|dist)/',
          '(^|/)node_modules/@otheater/protocol/(src|dist)/',
          '(^|/)node_modules/zod/',
          '^zod(/|$)',
          '(^|/)node_modules/ws/',
          '^ws(/|$)',
        ],
      },
    },
    {
      name: 'client-never-daemon',
      comment:
        'No file of the client, tests included, imports the daemon, an adapter or the fake-agent.',
      severity: 'error',
      from: { path: '^packages/client/' },
      to: {
        path: [
          '^packages/(daemon|adapters|fake-agent)/',
          '(^|/)node_modules/@otheater/(daemon|adapter-|fake-agent)',
        ],
      },
    },
    {
      name: 'file-viewers-never-daemon-or-web',
      comment:
        'The file viewers (Phase 12, P12a) know only a FileSource, which the host provides: no file of packages/file-viewers imports the daemon, an adapter, the fake-agent, the web, the protocol, the client or the TUI.',
      severity: 'error',
      from: { path: '^packages/file-viewers/' },
      to: {
        path: [
          '^packages/(daemon|adapters|fake-agent|web|protocol|client|tui)/',
          '(^|/)node_modules/@otheater/(daemon|adapter-|fake-agent|web|protocol|client|tui)',
        ],
      },
    },
    {
      name: 'tui-never-daemon',
      comment:
        'The TUI (Phase 7, P8) talks to the daemon only by the API, through the client: outside its tests, no file of packages/tui imports the daemon, an adapter or the fake-agent.',
      severity: 'error',
      from: { path: '^packages/tui/', pathNot: '\\.(test|test-support)\\.tsx?$' },
      to: {
        path: [
          '^packages/(daemon|adapters|fake-agent)/',
          '(^|/)node_modules/@otheater/(daemon|adapter-|fake-agent)',
        ],
      },
    },
    {
      name: 'web-only-client-protocol-and-ui-libs',
      comment:
        'The web app (Phase 12, P2) talks to the daemon only by the API, through @otheater/client (never its src/node/ folder) and @otheater/protocol: outside its tests, packages/web/src imports itself, those two, @otheater/file-viewers and pdfjs-dist (the Files tab, P12c), @xyflow/react (the graphs, P8), CodeMirror 6 and lezer (the YAML editor, P15b) [proposta], @xterm/xterm and @xterm/addon-fit (the Terminal tab, P13b), React, react-dom, i18next and react-i18next, and no Node built-in. Never the daemon, the core, an adapter or the fake-agent [proposta].',
      severity: 'error',
      from: { path: '^packages/web/src/', pathNot: '\\.(test|test-support)\\.tsx?$' },
      to: {
        pathNot: [
          '^packages/web/src/',
          '^packages/client/(src|dist)/(?!node/)',
          '(^|/)node_modules/@otheater/client/(src|dist)/(?!node/)',
          '^packages/protocol/(src|dist)/',
          '(^|/)node_modules/@otheater/protocol/(src|dist)/',
          '(^|/)node_modules/@xyflow/react/',
          '(^|/)node_modules/@xterm/(xterm|addon-fit)/',
          '(^|/)node_modules/@codemirror/(commands|lang-yaml|language|state|view)/',
          '(^|/)node_modules/@lezer/highlight/',
          '^packages/file-viewers/(src|dist)/',
          '(^|/)node_modules/@otheater/file-viewers/(src|dist)/',
          '(^|/)node_modules/pdfjs-dist/',
          '(^|/)node_modules/(react|react-dom|react-i18next|i18next)/',
          '(^|/)node_modules/@types/(react|react-dom)/',
          '(^|/)node_modules/vite/client',
          '^vite/client$',
        ],
      },
    },
    {
      name: 'browser-extension-isolated',
      comment:
        "The browser extension (Phase 12, P17 part a) runs in the Producer's browser, not in Node: outside its tests, no file of packages/browser-extension/src imports anything but itself (the daemon talks to it only through the WebSocket link, whose frames the extension validates by hand) [proposta].",
      severity: 'error',
      from: { path: '^packages/browser-extension/src/', pathNot: '\\.test\\.tsx?$' },
      to: { pathNot: '^packages/browser-extension/src/' },
    },
    {
      name: 'browser-extension-tests-only-protocol',
      comment:
        'The tests of the browser extension import the extension itself and @otheater/protocol (to check that its frames conform): never the daemon, the core, the client, an adapter, the TUI or the web app [proposta].',
      severity: 'error',
      from: { path: '^packages/browser-extension/' },
      to: {
        path: [
          '^packages/(daemon|adapters|fake-agent|core|client|tui|web)/',
          '(^|/)node_modules/@otheater/(daemon|adapter-|fake-agent|core|client|tui|web)',
        ],
      },
    },
    {
      name: 'tui-launcher-only-from-cli',
      comment:
        'The daemon loads the TUI only through its light launcher, from cli.ts: nothing else of the daemon imports the package (a cycle with the app would follow).',
      severity: 'error',
      from: { pathNot: ['^packages/tui/', '^packages/daemon/src/cli\\.ts$'] },
      to: {
        path: ['^packages/tui/', '(^|/)node_modules/@otheater/tui/'],
        pathNot: ['^packages/tui/(src|dist)/launcher\\.'],
      },
    },
    {
      name: 'testing-only-from-tests',
      comment:
        'The fakes of @otheater/core/testing are for tests: outside testing/ itself, only *.test.ts files and the *.test-support.ts helpers they share (left out of the build) may import them (decision N50).',
      severity: 'error',
      from: { pathNot: ['^packages/core/src/testing/', '\\.(test|test-support)\\.tsx?$'] },
      to: {
        path: [
          '^packages/core/(src|dist)/testing/',
          '(^|/)node_modules/@otheater/core/(src|dist)/testing/',
        ],
      },
    },
    {
      name: 'adapter-isolation',
      comment: 'An adapter must not import the daemon or another adapter.',
      severity: 'error',
      from: { path: '^packages/adapters/([^/]+)/src/' },
      to: {
        path: [
          '^packages/daemon/',
          '^packages/adapters/',
          '(^|/)node_modules/@otheater/(daemon|adapter-)',
        ],
        pathNot: ['^packages/adapters/$1/'],
      },
    },
    {
      name: 'daemon-adapters-only-in-compose',
      comment:
        'In the daemon, only compose.ts (the composition point) and prompts.ts (the prompt source, outside compose.ts to keep P11 apart from it) may import adapters.',
      severity: 'error',
      from: {
        path: '^packages/daemon/src/',
        pathNot: '^packages/daemon/src/(compose|prompts)\\.ts$',
      },
      to: { path: ['^packages/adapters/', '(^|/)node_modules/@otheater/adapter-'] },
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies are not allowed.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      comment: 'Every import must resolve to a file or a package.',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    // Imports by package name (`@otheater/core`, `vitest`) resolve to build output under `dist/`.
    // Excluding `dist/` would drop those edges from the graph and hide them from every rule, so
    // build output is kept as leaves (not followed) and only `coverage/` is excluded.
    doNotFollow: { path: '(^|/)node_modules/|/dist(-test)?/' },
    // `packages/tui/patches/ink/` is a copy of a file of Ink: its imports (Ink's own dependencies)
    // resolve where Node loads it, inside `node_modules/ink`, not next to the copy.
    exclude: { path: '(^|/)coverage/|^packages/tui/patches/ink/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
