// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  extractAll,
  extractCommands,
  extractDefaults,
  extractMenu,
  extractRegistry,
  menuLabel,
  type ClaudeBinding,
} from './extract.js';

/** `source:id platform combo [surfaces]`, to compare lists at a glance. */
function lines(bindings: readonly ClaudeBinding[]): string[] {
  return bindings.map(
    (b) => `${b.source}:${b.id} ${b.platform} ${b.combo} [${b.surfaces.map((s) => s[0]).join('')}]`,
  );
}

// Every sample below is made up for the test: the names and the shapes are invented.

describe('menu accelerators', () => {
  const sample =
    'a=[{label:"Zoom In",accelerator:"CmdOrCtrl+Plus"},{role:"x",defaultMessage:"Find",accelerator:"CmdOrCtrl+F"},{accelerator:"Alt+Space"},{label:"Quit",accelerator:"Ctrl+Q"}]';

  it('reads CmdOrCtrl as Cmd on macOS and Ctrl elsewhere, with the label before it', () => {
    const { bindings } = extractMenu(sample);
    expect(lines(bindings)).toEqual([
      'menu:zoom in non-mac Ctrl+Plus [d]',
      'menu:zoom in mac Cmd+Plus [d]',
      'menu:find non-mac Ctrl+F [d]',
      'menu:find mac Cmd+F [d]',
      'menu:accelerator Alt+Space non-mac Alt+Space [d]',
      'menu:accelerator Alt+Space mac Alt+Space [d]',
      'menu:quit non-mac Ctrl+Q [d]',
      'menu:quit mac Ctrl+Q [d]',
    ]);
  });

  it('marks an item whose label was not found', () => {
    const { bindings } = extractMenu(sample);
    expect(bindings.find((b) => b.id.startsWith('accelerator'))?.notes).toEqual(['no label found']);
  });

  it('does not take a long sentence for the name of the item', () => {
    const text =
      'x={label:"A very long sentence of the interface that is not a name",accelerator:"CmdOrCtrl+Z"}';
    expect(extractMenu(text).bindings[0]?.id).toBe('accelerator CmdOrCtrl+Z');
  });

  it('writes the name in lower case and without the ellipsis', () => {
    expect(menuLabel('Open File...')).toBe('open file');
  });

  it('finds nothing in a file with no accelerator', () => {
    expect(extractMenu('const a = 1;')).toEqual({ bindings: [], warnings: [] });
  });
});

describe('main-process defaults table', () => {
  it('reads a pair that starts with a macOS spelling as macOS, then the others', () => {
    const { bindings } = extractDefaults('const T={back:["Command+[","Alt+Left"]}');
    expect(lines(bindings)).toEqual([
      'defaults:back mac Cmd+[ [d]',
      'defaults:back non-mac Alt+Left [d]',
    ]);
    expect(bindings[0]?.notes).toHaveLength(1);
  });

  it('applies every other accelerator to both platforms', () => {
    const { bindings } = extractDefaults(
      'const T={settings:["CmdOrCtrl+,"],side:["CmdOrCtrl+B","F9"]}',
    );
    expect(lines(bindings)).toEqual([
      'defaults:settings non-mac Ctrl+, [d]',
      'defaults:settings mac Cmd+, [d]',
      'defaults:side non-mac Ctrl+B [d]',
      'defaults:side mac Cmd+B [d]',
      'defaults:side non-mac F9 [d]',
      'defaults:side mac F9 [d]',
    ]);
  });

  it('ignores a list of strings that are not accelerators', () => {
    expect(
      extractDefaults('const T={x:["CmdOrCtrl+B"],other:["hello","world"]}').bindings,
    ).toHaveLength(2);
  });
});

describe('shortcut registry', () => {
  const shared =
    'const SHARED=[{key:"k",modifiers:["cmd"],platform:"mac"},{key:"k",modifiers:["ctrl"],platform:"non-mac"}];';
  const registry =
    'const KEYS={demo_open:{description:"x",shortcut:{bindings:[{key:"o",modifiers:["cmd","shift"],platform:"mac"},{key:"o",modifiers:["ctrl","shift"],platform:"non-mac",app:"web"}]}},' +
    'demo_shared:{description:"x",shortcut:{bindings:SHARED}},' +
    'demo_spread:{description:"x",shortcut:{bindings:[...SHARED,{key:"z",modifiers:[],platform:"mac"}]}},' +
    'demo_helper:{description:"x",shortcut:{bindings:h("demo_helper")}},' +
    'no_keys:{description:"y"}};const M={demo_helper:{key:"j",shift:!0}};';

  it('reads the bindings, with the platform and the app they are for', () => {
    const { bindings } = extractRegistry(`${shared}${registry}`);
    const open = lines(bindings.filter((b) => b.id === 'demo_open'));
    expect(open).toEqual([
      'registry:demo_open mac Shift+Cmd+O [wd]',
      'registry:demo_open non-mac Ctrl+Shift+O [w]',
    ]);
  });

  it('follows a variable and a spread of a variable', () => {
    const { bindings, warnings } = extractRegistry(`${shared}${registry}`);
    expect(lines(bindings.filter((b) => b.id === 'demo_shared'))).toEqual([
      'registry:demo_shared mac Cmd+K [wd]',
      'registry:demo_shared non-mac Ctrl+K [wd]',
    ]);
    expect(lines(bindings.filter((b) => b.id === 'demo_spread'))).toEqual([
      'registry:demo_spread mac Cmd+K [wd]',
      'registry:demo_spread non-mac Ctrl+K [wd]',
      'registry:demo_spread mac Z [wd]',
    ]);
    expect(warnings).toEqual([]);
  });

  it('infers the bindings a helper builds, and says so', () => {
    const { bindings } = extractRegistry(`${shared}${registry}`);
    const helper = bindings.filter((b) => b.id === 'demo_helper');
    expect(lines(helper)).toEqual([
      'registry:demo_helper mac Shift+Cmd+J [wd]',
      'registry:demo_helper non-mac Ctrl+Shift+J [wd]',
    ]);
    expect(helper[0]?.notes).toEqual(['bindings built by a helper (inferred)']);
  });

  it('warns about bindings it cannot resolve', () => {
    const text = 'const K={lost:{description:"x",shortcut:{bindings:UNKNOWN}}};';
    const { bindings, warnings } = extractRegistry(text);
    expect(bindings).toEqual([]);
    expect(warnings).toEqual(['registry: bindings of lost could not be resolved']);
  });
});

describe('command table', () => {
  const sample =
    'const C=[{command:"openThing",key:"cmd+shift+i",mac:!0},{command:"openThing",key:"ctrl+shift+i",mac:!1},' +
    '{command:"toggleX",key:"cmd+j",when:"isClaudeApp"},{command:"toggleY",key:"alt+f5",when:"!isClaudeApp"},' +
    '{command:"gated",key:"f7",gate:"flag_x",when:"other"}]';

  it('reads cmd by platform, mac limits and the app condition', () => {
    const { bindings } = extractCommands(sample);
    expect(lines(bindings)).toEqual([
      'commands:openThing mac Shift+Cmd+I [wd]',
      'commands:openThing non-mac Ctrl+Shift+I [wd]',
      'commands:toggleX non-mac Ctrl+J [d]',
      'commands:toggleX mac Cmd+J [d]',
      'commands:toggleY non-mac Alt+F5 [w]',
      'commands:toggleY mac Alt+F5 [w]',
      'commands:gated non-mac F7 [wd]',
      'commands:gated mac F7 [wd]',
    ]);
  });

  it('keeps a gate or another condition as a note', () => {
    const gated = extractCommands(sample).bindings.find((b) => b.id === 'gated');
    expect(gated?.notes).toEqual(['when other', 'gate flag_x']);
  });
});

describe('all files', () => {
  it('joins the sources, once per binding, and prefixes the warnings with the file', () => {
    const text =
      'const K={lost:{description:"x",shortcut:{bindings:UNKNOWN}}};x={label:"Find",accelerator:"CmdOrCtrl+F"};';
    const { bindings, warnings } = extractAll([
      { path: 'a.js', text },
      { path: 'b.js', text },
    ]);
    expect(lines(bindings)).toEqual(['menu:find non-mac Ctrl+F [d]', 'menu:find mac Cmd+F [d]']);
    expect(warnings).toEqual([
      'a.js: registry: bindings of lost could not be resolved',
      'b.js: registry: bindings of lost could not be resolved',
    ]);
  });
});
