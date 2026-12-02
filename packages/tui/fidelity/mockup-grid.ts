// SPDX-License-Identifier: MPL-2.0

/**
 * The grid of each screen of the mockup (`docs/framework-ideas/mockup/tui.html`), read from the HTML
 * itself and not from its generator (`tui-render.cjs`): what the owner sees in the browser is what
 * the TUI is compared with, and a screen drawn later in the mockup (P22b) is read with no change here.
 */

/** One cell of the mockup: the character and the CSS classes of its span (`''` when it has none). */
export interface MockCell {
  readonly c: string;
  readonly k: string;
}

export interface MockScreen {
  readonly id: string;
  /** The title of the screen, as the mockup shows it (`F2 · Principal`). */
  readonly title: string;
  readonly grid: readonly (readonly MockCell[])[];
}

/** What a class of the mockup says about a cell. */
export interface MockStyle {
  readonly color?: string | undefined;
  readonly background?: string | undefined;
  readonly bold?: boolean | undefined;
  readonly opacity?: number | undefined;
}

export interface Mockup {
  readonly screens: readonly MockScreen[];
  /** Style of each class (`.b`, `.hdr`, ...). */
  readonly styles: ReadonlyMap<string, MockStyle>;
  /** Colors of the terminal of the mockup (`pre.term`): the text and the background where no class says one. */
  readonly baseColor: string;
  readonly baseBackground: string;
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

function decode(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}

/** `#abc` as `#aabbcc`, lower case. */
export function fullHex(color: string): string {
  const value = color.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(value)) {
    return `#${value
      .slice(1)
      .split('')
      .map((digit) => digit + digit)
      .join('')}`;
  }
  return value;
}

function parseDeclarations(body: string): MockStyle {
  let color: string | undefined;
  let background: string | undefined;
  let bold = false;
  let opacity: number | undefined;
  for (const declaration of body.split(';')) {
    const at = declaration.indexOf(':');
    if (at < 0) continue;
    const property = declaration.slice(0, at).trim();
    const value = declaration.slice(at + 1).trim();
    if (property === 'color') color = fullHex(value);
    else if (property === 'background') background = fullHex(value);
    else if (property === 'font-weight' && (value === '700' || value === 'bold')) bold = true;
    else if (property === 'opacity') opacity = Number(value);
  }
  return { color, background, bold, opacity };
}

/** The rules of the classes of the terminal: every `.name{...}` between `pre.term` and the notes. */
function readStyles(css: string): {
  styles: Map<string, MockStyle>;
  color: string;
  background: string;
} {
  const term = /pre\.term\{([^}]*)\}/.exec(css);
  const base = parseDeclarations(term?.[1] ?? '');
  const from = term === null ? 0 : term.index + term[0].length;
  const noteAt = css.indexOf('.note{', from);
  const block = css.slice(from, noteAt < 0 ? css.length : noteAt);
  const styles = new Map<string, MockStyle>();
  for (const rule of block.matchAll(/\.([a-z0-9-]+)\{([^}]*)\}/g)) {
    const name = rule[1];
    const body = rule[2];
    if (name === undefined || body === undefined) continue;
    styles.set(name, parseDeclarations(body));
  }
  return { styles, color: base.color ?? '#c9ced6', background: base.background ?? '#11141a' };
}

/** The cells of the content of one `<pre>`: text and `<span class="...">` only, as the generator writes. */
function readGrid(pre: string): MockCell[][] {
  const rows: MockCell[][] = [[]];
  const put = (text: string, k: string): void => {
    for (const char of decode(text)) {
      if (char === '\n') rows.push([]);
      else rows[rows.length - 1]?.push({ c: char, k });
    }
  };
  let at = 0;
  for (const span of pre.matchAll(/<span class="([^"]*)">([\s\S]*?)<\/span>/g)) {
    put(pre.slice(at, span.index), '');
    put(span[2] ?? '', span[1] ?? '');
    at = span.index + span[0].length;
  }
  put(pre.slice(at), '');
  // The generator ends the block with a line break before `</pre>`: no empty row at the end.
  while (rows.length > 0 && rows[rows.length - 1]?.length === 0) rows.pop();
  return rows;
}

/** Reads the screens (`<section data-s="...">` with a `<pre class="term">`) and the style of the classes. */
export function parseMockup(html: string): Mockup {
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
  const { styles, color, background } = readStyles(css);
  const screens: MockScreen[] = [];
  for (const section of html.matchAll(
    /<section class="screen[^"]*" data-s="([^"]+)"><h2>([\s\S]*?)<span>[\s\S]*?<pre class="term"[^>]*>([\s\S]*?)<\/pre>/g,
  )) {
    const id = section[1];
    if (id === undefined) continue;
    screens.push({
      id,
      title: decode((section[2] ?? '').trim()),
      grid: readGrid(section[3] ?? ''),
    });
  }
  return { screens, styles, baseColor: color, baseBackground: background };
}

function channels(color: string): readonly [number, number, number] {
  const value = fullHex(color);
  return [
    parseInt(value.slice(1, 3), 16),
    parseInt(value.slice(3, 5), 16),
    parseInt(value.slice(5, 7), 16),
  ];
}

/** `over` painted with `opacity` on top of `under`, as the browser blends a span with `opacity`. */
export function blend(over: string, under: string, opacity: number): string {
  const a = channels(over);
  const b = channels(under);
  return `#${a
    .map((value, index) =>
      Math.round(value * opacity + (b[index] ?? 0) * (1 - opacity))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** What a cell of the mockup looks like: the colors the browser would paint and the weight. */
export interface CellStyle {
  readonly fg: string;
  /** `''` where no class gives a background: the background of the terminal. */
  readonly bg: string;
  readonly bold: boolean;
}

/** The style of a cell from its classes (several, separated by spaces: the last one wins). */
export function styleOf(mockup: Mockup, classes: string): CellStyle {
  let fg = mockup.baseColor;
  let bg = '';
  let bold = false;
  let opacity = 1;
  for (const name of classes.split(' ')) {
    if (name === '') continue;
    const style = mockup.styles.get(name);
    if (style === undefined) continue;
    if (style.color !== undefined) fg = style.color;
    if (style.background !== undefined) bg = style.background;
    if (style.bold === true) bold = true;
    if (style.opacity !== undefined) opacity = style.opacity;
  }
  if (opacity < 1) fg = blend(fg, bg === '' ? mockup.baseBackground : bg, opacity);
  return { fg, bg, bold };
}
