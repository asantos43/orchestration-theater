// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  isArray,
  isCall,
  isObject,
  isRef,
  JsParseError,
  matchBracket,
  parseLiteralAt,
  skipString,
} from './js-literal.js';

describe('js literal reader', () => {
  it('reads strings, numbers and the minified booleans', () => {
    const value = parseLiteralAt('{a:"x",b:12,c:!0,d:!1,e:null}', 0);
    expect(isObject(value)).toBe(true);
    if (!isObject(value)) return;
    expect(value.props.get('a')).toBe('x');
    expect(value.props.get('b')).toBe(12);
    expect(value.props.get('c')).toBe(true);
    expect(value.props.get('d')).toBe(false);
    expect(value.props.get('e')).toBeNull();
  });

  it('reads arrays, spreads, references and calls', () => {
    const value = parseLiteralAt('[...Foo,{key:"k"},bar,baz("id")]', 0);
    expect(isArray(value)).toBe(true);
    if (!isArray(value)) return;
    expect(value.items).toHaveLength(4);
    expect(isRef(value.items[2])).toBe(true);
    expect(isCall(value.items[3])).toBe(true);
  });

  it('keeps an expression it does not understand as opaque, without failing', () => {
    const value = parseLiteralAt('{a:x?1:2,b:"ok"}', 0);
    expect(isObject(value)).toBe(true);
    if (isObject(value)) expect(value.props.get('b')).toBe('ok');
  });

  it('reads escapes in strings', () => {
    expect(parseLiteralAt('"a\\"b\\\\c"', 0)).toBe('a"b\\c');
  });

  it('matches brackets and skips the ones inside strings', () => {
    const text = 'x{a:"}",b:[1,2]}y';
    expect(matchBracket(text, 1)).toBe(text.length - 2);
    expect(skipString('"a}b"c', 0)).toBe(5);
  });

  it('refuses an unfinished literal', () => {
    expect(() => parseLiteralAt('{a:"x"', 0)).toThrow(JsParseError);
  });
});
