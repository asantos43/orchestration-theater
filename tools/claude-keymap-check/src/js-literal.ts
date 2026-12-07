// SPDX-License-Identifier: MPL-2.0

/**
 * A tolerant reader of JavaScript literals inside minified code. It reads what a table of keys is
 * made of (objects, arrays, strings, numbers, `!0` and `!1`) and keeps everything else as an opaque
 * piece of source, so a table with one arrow function in it is still read. It never evaluates
 * anything.
 */

export interface JsRef {
  readonly kind: 'ref';
  /** An identifier, or a chain of members (`a.b`). */
  readonly name: string;
}
export interface JsCall {
  readonly kind: 'call';
  readonly callee: string;
  readonly args: readonly JsValue[];
}
export interface JsOpaque {
  readonly kind: 'opaque';
  readonly source: string;
}
export interface JsSpread {
  readonly kind: 'spread';
  readonly value: JsValue;
}
export interface JsObject {
  readonly kind: 'object';
  readonly props: ReadonlyMap<string, JsValue>;
  readonly spreads: readonly JsValue[];
}
export interface JsArray {
  readonly kind: 'array';
  readonly items: readonly JsValue[];
}
export type JsValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | JsRef
  | JsCall
  | JsOpaque
  | JsSpread
  | JsObject
  | JsArray;

export class JsParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JsParseError';
  }
}

const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[\w$]/;
const CLOSERS: Readonly<Record<string, string>> = { '{': '}', '[': ']', '(': ')' };

function skipSpace(text: string, i: number): number {
  let j = i;
  while (j < text.length && /\s/.test(text[j] ?? '')) j++;
  return j;
}

/** The index after the string (or template) that starts at `i`. */
export function skipString(text: string, i: number): number {
  const quote = text[i];
  let j = i + 1;
  while (j < text.length) {
    const c = text[j];
    if (c === '\\') j += 2;
    else if (c === quote) return j + 1;
    else if (quote === '`' && c === '$' && text[j + 1] === '{') {
      const end = matchBracket(text, j + 1);
      if (end < 0) throw new JsParseError('Unterminated template.');
      j = end + 1;
    } else j++;
  }
  throw new JsParseError('Unterminated string.');
}

/** The index of the bracket that closes the one at `i`, or -1. Strings are skipped. */
export function matchBracket(text: string, i: number): number {
  const stack: string[] = [];
  for (let j = i; j < text.length; j++) {
    const c = text[j] ?? '';
    if (c === '"' || c === "'" || c === '`') {
      try {
        j = skipString(text, j) - 1;
      } catch {
        return -1;
      }
    } else if (CLOSERS[c] !== undefined) stack.push(CLOSERS[c] ?? '');
    else if (c === '}' || c === ']' || c === ')') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return j;
    }
  }
  return -1;
}

/** The index of the next `,`, `;` or closing bracket at the same depth as `i`. */
function skipExpression(text: string, i: number): number {
  let j = i;
  while (j < text.length) {
    const c = text[j] ?? '';
    if (c === ',' || c === ';' || c === '}' || c === ']' || c === ')') return j;
    if (c === '"' || c === "'" || c === '`') j = skipString(text, j);
    else if (CLOSERS[c] !== undefined) {
      const end = matchBracket(text, j);
      if (end < 0) throw new JsParseError('Unbalanced bracket.');
      j = end + 1;
    } else j++;
  }
  return j;
}

const ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  v: '\v',
  '0': '\0',
};

function decodeString(raw: string): string {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, esc) => {
    const code = String(esc);
    if (code.startsWith('u{')) return String.fromCodePoint(parseInt(code.slice(2, -1), 16));
    if (code.startsWith('u') && code.length === 5)
      return String.fromCharCode(parseInt(code.slice(1), 16));
    if (code.startsWith('x') && code.length === 3)
      return String.fromCharCode(parseInt(code.slice(1), 16));
    return ESCAPES[code] ?? code;
  });
}

interface Parsed {
  readonly value: JsValue;
  readonly end: number;
}

function readIdentifierChain(text: string, i: number): number {
  let j = i;
  while (j < text.length) {
    if (!IDENT_PART.test(text[j] ?? '')) break;
    j++;
    if (text[j] === '.' && IDENT_START.test(text[j + 1] ?? '')) j++;
  }
  return j;
}

function isTerminator(text: string, i: number): boolean {
  const c = text[i];
  return c === undefined || c === ',' || c === ';' || c === '}' || c === ']' || c === ')';
}

function opaque(text: string, start: number): Parsed {
  const end = skipExpression(text, start);
  return { value: { kind: 'opaque', source: text.slice(start, end).trim() }, end };
}

/** Parses the value that starts at `i` (after spaces). */
export function parseValue(text: string, i: number): Parsed {
  const start = skipSpace(text, i);
  const c = text[start] ?? '';
  let result: Parsed;
  if (c === '{') result = parseObject(text, start);
  else if (c === '[') result = parseArray(text, start);
  else if (
    c === '"' ||
    c === "'" ||
    (c === '`' && !text.slice(start, start + 200).includes('${'))
  ) {
    const end = skipString(text, start);
    result = { value: decodeString(text.slice(start + 1, end - 1)), end };
  } else if (c === '!' && (text[start + 1] === '0' || text[start + 1] === '1')) {
    result = { value: text[start + 1] === '0', end: start + 2 };
  } else if (/[0-9]/.test(c) || (c === '-' && /[0-9]/.test(text[start + 1] ?? ''))) {
    const match = /^-?\d+(?:\.\d+)?/.exec(text.slice(start, start + 32));
    const raw = match?.[0] ?? '';
    result = { value: Number(raw), end: start + raw.length };
  } else if (c === '.' && text.startsWith('...', start)) {
    const inner = parseValue(text, start + 3);
    result = { value: { kind: 'spread', value: inner.value }, end: inner.end };
  } else if (IDENT_START.test(c)) {
    const chainEnd = readIdentifierChain(text, start);
    const name = text.slice(start, chainEnd);
    const next = skipSpace(text, chainEnd);
    if (isTerminator(text, next)) {
      const keyword: Readonly<Record<string, JsValue>> = {
        true: true,
        false: false,
        null: null,
        undefined: undefined,
      };
      result = {
        value: Object.hasOwn(keyword, name) ? keyword[name] : { kind: 'ref', name },
        end: chainEnd,
      };
    } else if (text[next] === '(') {
      const close = matchBracket(text, next);
      if (close < 0) throw new JsParseError('Unbalanced call.');
      result = {
        value: { kind: 'call', callee: name, args: parseList(text.slice(next + 1, close)) },
        end: close + 1,
      };
    } else result = opaque(text, start);
  } else result = opaque(text, start);
  // Anything left before the next separator (`a?b:c`, `x||y`, `f().g`) makes the value opaque.
  const after = skipSpace(text, result.end);
  if (!isTerminator(text, after)) return opaque(text, start);
  return { value: result.value, end: result.end };
}

/** The values of a comma separated list (the arguments of a call). */
function parseList(inner: string): JsValue[] {
  const values: JsValue[] = [];
  let i = skipSpace(inner, 0);
  while (i < inner.length) {
    const parsed = parseValue(inner, i);
    values.push(parsed.value);
    i = skipSpace(inner, parsed.end);
    if (inner[i] === ',') i = skipSpace(inner, i + 1);
    else break;
  }
  return values;
}

function parseArray(text: string, start: number): Parsed {
  const items: JsValue[] = [];
  let i = skipSpace(text, start + 1);
  while (text[i] !== ']') {
    if (i >= text.length) throw new JsParseError('Unterminated array.');
    if (text[i] === ',') {
      i = skipSpace(text, i + 1);
      continue;
    }
    const parsed = parseValue(text, i);
    items.push(parsed.value);
    i = skipSpace(text, parsed.end);
    if (text[i] === ',') i = skipSpace(text, i + 1);
    else if (text[i] !== ']') throw new JsParseError('Expected "," or "]".');
  }
  return { value: { kind: 'array', items }, end: i + 1 };
}

function parseObject(text: string, start: number): Parsed {
  const props = new Map<string, JsValue>();
  const spreads: JsValue[] = [];
  let i = skipSpace(text, start + 1);
  while (text[i] !== '}') {
    if (i >= text.length) throw new JsParseError('Unterminated object.');
    if (text[i] === ',') {
      i = skipSpace(text, i + 1);
      continue;
    }
    if (text.startsWith('...', i)) {
      const parsed = parseValue(text, i + 3);
      spreads.push(parsed.value);
      i = skipSpace(text, parsed.end);
    } else {
      let key: string;
      if (text[i] === '"' || text[i] === "'") {
        const end = skipString(text, i);
        key = decodeString(text.slice(i + 1, end - 1));
        i = end;
      } else if (text[i] === '[') {
        const end = matchBracket(text, i);
        if (end < 0) throw new JsParseError('Unbalanced computed key.');
        key = `[${text.slice(i + 1, end)}]`;
        i = end + 1;
      } else {
        const keyStart = i;
        while (i < text.length && /[\w$]/.test(text[i] ?? '')) i++;
        if (i === keyStart) throw new JsParseError(`Unexpected character at ${String(i)}.`);
        key = text.slice(keyStart, i);
      }
      i = skipSpace(text, i);
      if (text[i] === ':') {
        const parsed = parseValue(text, i + 1);
        props.set(key, parsed.value);
        i = skipSpace(text, parsed.end);
      } else if (text[i] === '(') {
        // A method: skip its parameters and its body.
        const paramsEnd = matchBracket(text, i);
        const bodyStart = skipSpace(text, paramsEnd + 1);
        const bodyEnd = text[bodyStart] === '{' ? matchBracket(text, bodyStart) : -1;
        if (paramsEnd < 0 || bodyEnd < 0) throw new JsParseError('Unbalanced method.');
        props.set(key, { kind: 'opaque', source: 'method' });
        i = skipSpace(text, bodyEnd + 1);
      } else props.set(key, { kind: 'ref', name: key });
    }
    if (text[i] === ',') i = skipSpace(text, i + 1);
    else if (text[i] !== '}') throw new JsParseError('Expected "," or "}".');
  }
  return { value: { kind: 'object', props, spreads }, end: i + 1 };
}

export function isObject(value: JsValue): value is JsObject {
  return typeof value === 'object' && value !== null && value.kind === 'object';
}
export function isArray(value: JsValue): value is JsArray {
  return typeof value === 'object' && value !== null && value.kind === 'array';
}
export function isRef(value: JsValue): value is JsRef {
  return typeof value === 'object' && value !== null && value.kind === 'ref';
}
export function isCall(value: JsValue): value is JsCall {
  return typeof value === 'object' && value !== null && value.kind === 'call';
}

/** Parses the literal that starts at `index` (an object or an array); throws `JsParseError`. */
export function parseLiteralAt(text: string, index: number): JsValue {
  return parseValue(text, index).value;
}
