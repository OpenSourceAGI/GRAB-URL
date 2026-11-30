/**
 * @file log-structure.test.ts
 * @description Unit tests for log-json's JSON structure visualiser.
 */

import { describe, expect, it } from 'vitest';
import { getColorForType, getTypeString, printJSONStructure } from '../../log-json/src/structure.ts';
import { getColors } from '../../log-json/src/colors.ts';

const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');
const stripSpans = (s: string) => s.replace(/<\/?span[^>]*>/g, '');

describe('getTypeString', () => {
  it.each([
    ['text', '""'],
    [1, 'number'],
    [true, 'bool'],
    [() => 1, 'function'],
    [null, 'null'],
    [[], '[]'],
    [['a'], '[""]'],
    [[[1]], '[[number]]'],
    [{ a: 1 }, '{...}'],
    [undefined, 'undefined'],
  ])('describes %s as %s', (value, expected) => {
    expect(getTypeString(value)).toBe(expected);
  });
});

describe('getColorForType', () => {
  it.each([
    ['text', 'yellow'],
    [1, 'cyan'],
    [false, 'magenta'],
    [() => 1, 'red'],
    [null, 'gray'],
    [[1], 'blue'],
    [{}, 'green'],
    [undefined, 'white'],
  ] as const)('colours %s as %s', (value, name) => {
    expect(getColorForType(value)).toBe(getColors('ansi')[name]);
  });

  it('uses the html palette when asked', () => {
    expect(getColorForType('x', 'html')).toBe(getColors('html').yellow);
    expect(getColorForType('x', 'html')).not.toBe(getColors('ansi').yellow);
  });
});

describe('printJSONStructure (ansi)', () => {
  it('prints primitives as their type', () => {
    expect(stripAnsi(printJSONStructure('s'))).toBe('""');
    expect(stripAnsi(printJSONStructure(3))).toBe('number');
    expect(stripAnsi(printJSONStructure(null))).toBe('null');
  });

  it('prints a flat object with one key per line', () => {
    expect(stripAnsi(printJSONStructure({ name: 'x', age: 3, ok: true, none: null }))).toBe(
      ['{', '  name: "",', '  age: number,', '  ok: bool,', '  none: null', '}'].join('\n'),
    );
  });

  it('prints nested objects indented under their key', () => {
    expect(stripAnsi(printJSONStructure({ inner: { a: 1, deeper: { b: true } } }))).toBe(
      ['{', '  inner: {', '    a: number,', '    deeper: {', '      b: bool', '    }', '  }', '}'].join('\n'),
    );
  });

  it('prints an empty object without entries', () => {
    expect(stripAnsi(printJSONStructure({}))).toBe('{}');
  });

  it('collapses a homogeneous array to its first element', () => {
    expect(stripAnsi(printJSONStructure([{ id: 1 }, { id: 2 }, { id: 3 }]))).toBe(
      ['[', '  {', '    id: number', '  },', ']'].join('\n'),
    );
  });

  it('lists every element of a mixed array', () => {
    expect(stripAnsi(printJSONStructure([1, 'a', null]))).toBe(['[', '  number,', '  "",', '  null', ']'].join('\n'));
  });

  it('wraps output in ANSI colour codes', () => {
    expect(printJSONStructure({ a: 1 })).toContain('\u001b[');
  });
});

describe('printJSONStructure (html)', () => {
  it('wraps objects in a collapsible details element with a key summary', () => {
    const out = stripSpans(printJSONStructure({ a: 1, b: 'x' }, 0, 'html'));

    expect(out).toContain('<details open>');
    expect(out).toContain('<summary style="cursor:pointer">');
    expect(out).toContain('a, b');
    expect(out).toContain('a: number');
    expect(out).toContain('b: ""');
  });

  it('truncates the summary after four keys', () => {
    const out = stripSpans(printJSONStructure({ a: 1, b: 1, c: 1, d: 1, e: 1 }, 0, 'html'));
    expect(out).toContain('a, b, c, d…');
  });

  it('nests object values inside the parent', () => {
    const out = stripSpans(printJSONStructure({ child: { x: 1 } }, 0, 'html'));
    expect(out.match(/<details open>/g)).toHaveLength(2);
    expect(out).toContain('x: number');
  });

  it('summarises a homogeneous array as count x type and renders one sample', () => {
    const out = stripSpans(printJSONStructure([1, 2, 3], 0, 'html'));
    expect(out).toContain('3 × number');
    expect(out.match(/<div style="margin-left:1.5em">/g)).toHaveLength(1);
  });

  it('renders each element of a mixed array', () => {
    const out = stripSpans(printJSONStructure([1, 'a'], 0, 'html'));
    expect(out).toContain('2 × number');
    expect(out.match(/<div style="margin-left:1.5em">/g)).toHaveLength(2);
  });

  it('renders an empty array without children', () => {
    const out = stripSpans(printJSONStructure([], 0, 'html'));
    expect(out).toContain('0 × undefined');
    expect(out).not.toContain('margin-left');
  });
});
