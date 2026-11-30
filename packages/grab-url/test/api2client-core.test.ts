/**
 * @file api2client-core.test.ts
 * @description Unit tests for api2client's serialization core: OpenAPI
 * style/explode path and query serialization, flat-SDK parameter mapping and
 * request body serializers.
 */

import { describe, it, expect } from 'vitest';
import {
  defaultPathSerializer,
  separatorArrayExplode,
  separatorArrayNoExplode,
  separatorObjectExplode,
  serializeArrayParam,
  serializeObjectParam,
  serializePrimitiveParam,
} from '../../api2client/src/core/path-serializer.ts';
import { buildClientParams } from '../../api2client/src/core/params.ts';
import {
  formDataBodySerializer,
  jsonBodySerializer,
  urlSearchParamsBodySerializer,
} from '../../api2client/src/core/body-serializer.ts';

describe('separators', () => {
  it.each([
    ['label', '.'],
    ['matrix', ';'],
    ['simple', ','],
    ['form', '&'],
  ] as const)('exploded array separator for %s is %s', (style, sep) => {
    expect(separatorArrayExplode(style)).toBe(sep);
  });

  it.each([
    ['form', ','],
    ['pipeDelimited', '|'],
    ['spaceDelimited', '%20'],
    ['simple', ','],
    ['label', ','],
  ] as const)('non-exploded array separator for %s is %s', (style, sep) => {
    expect(separatorArrayNoExplode(style)).toBe(sep);
  });

  it.each([
    ['label', '.'],
    ['matrix', ';'],
    ['simple', ','],
    ['form', '&'],
    ['deepObject', '&'],
  ] as const)('exploded object separator for %s is %s', (style, sep) => {
    expect(separatorObjectExplode(style)).toBe(sep);
  });
});

describe('serializePrimitiveParam', () => {
  it('percent-encodes the value by default', () => {
    expect(serializePrimitiveParam({ name: 'q', value: 'a b&c' })).toBe('q=a%20b%26c');
  });

  it('keeps reserved characters when allowReserved is set', () => {
    expect(serializePrimitiveParam({ name: 'q', value: 'a/b?c', allowReserved: true })).toBe('q=a/b?c');
  });

  it('serializes undefined and null as the empty string', () => {
    expect(serializePrimitiveParam({ name: 'q', value: undefined as never })).toBe('');
    expect(serializePrimitiveParam({ name: 'q', value: null as never })).toBe('');
  });

  it('refuses deeply nested values', () => {
    expect(() => serializePrimitiveParam({ name: 'q', value: { a: 1 } as never })).toThrow(
      /Deeply-nested arrays\/objects/,
    );
  });
});

describe('serializeArrayParam', () => {
  const value = ['a b', 'c'];

  it.each([
    ['form', 'ids=a%20b,c'],
    ['pipeDelimited', 'ids=a%20b|c'],
    ['spaceDelimited', 'ids=a%20b%20c'],
    ['label', '.a%20b,c'],
    ['matrix', ';ids=a%20b,c'],
    ['simple', 'a%20b,c'],
  ] as const)('non-exploded %s style', (style, expected) => {
    expect(serializeArrayParam({ name: 'ids', style, value, explode: false })).toBe(expected);
  });

  it.each([
    ['form', 'ids=a%20b&ids=c'],
    ['label', '.a%20b.c'],
    ['matrix', ';ids=a%20b;ids=c'],
    ['simple', 'a%20b,c'],
  ] as const)('exploded %s style', (style, expected) => {
    expect(serializeArrayParam({ name: 'ids', style, value, explode: true })).toBe(expected);
  });

  it('leaves reserved characters alone when allowReserved is set', () => {
    expect(serializeArrayParam({ name: 'p', style: 'form', explode: false, value: ['a/b', 'c'], allowReserved: true })).toBe(
      'p=a/b,c',
    );
    expect(serializeArrayParam({ name: 'p', style: 'simple', explode: true, value: ['a/b', 'c'], allowReserved: true })).toBe(
      'a/b,c',
    );
  });
});

describe('serializeObjectParam', () => {
  const value = { role: 'admin user', id: 5 };

  it('formats Dates as ISO strings, with or without the name', () => {
    const date = new Date('2024-01-02T03:04:05.000Z');
    expect(serializeObjectParam({ name: 'd', style: 'form', explode: true, value: date })).toBe(
      'd=2024-01-02T03:04:05.000Z',
    );
    expect(serializeObjectParam({ name: 'd', style: 'form', explode: true, value: date, valueOnly: true })).toBe(
      '2024-01-02T03:04:05.000Z',
    );
  });

  it.each([
    ['form', 'o=role,admin%20user,id,5'],
    ['label', '.role,admin%20user,id,5'],
    ['matrix', ';o=role,admin%20user,id,5'],
    ['simple', 'role,admin%20user,id,5'],
  ] as const)('non-exploded %s style', (style, expected) => {
    expect(serializeObjectParam({ name: 'o', style, explode: false, value })).toBe(expected);
  });

  it.each([
    ['form', 'role=admin%20user&id=5'],
    ['label', '.role=admin%20user.id=5'],
    ['matrix', ';role=admin%20user;id=5'],
    ['simple', 'role=admin%20user,id=5'],
  ] as const)('exploded %s style', (style, expected) => {
    expect(serializeObjectParam({ name: 'o', style, explode: true, value })).toBe(expected);
  });

  it('serializes deepObject style with bracketed keys, even when not exploded', () => {
    expect(serializeObjectParam({ name: 'f', style: 'deepObject', explode: false, value })).toBe(
      'f[role]=admin%20user&f[id]=5',
    );
  });

  it('keeps reserved characters in non-exploded values when allowReserved is set', () => {
    expect(serializeObjectParam({ name: 'o', style: 'form', explode: false, value: { a: 'x/y' }, allowReserved: true })).toBe(
      'o=a,x/y',
    );
  });
});

describe('defaultPathSerializer', () => {
  const run = (url: string, path: Record<string, unknown>) => defaultPathSerializer({ url, path });

  it('returns urls without placeholders untouched', () => {
    expect(run('/users', { id: 1 })).toBe('/users');
  });

  it('substitutes and encodes simple primitives', () => {
    expect(run('/users/{id}/files/{name}', { id: 7, name: 'a b/c' })).toBe('/users/7/files/a%20b%2Fc');
  });

  it('leaves a placeholder in place when its value is missing', () => {
    expect(run('/users/{id}/{missing}', { id: 1, missing: null })).toBe('/users/1/{missing}');
    expect(run('/users/{id}', {})).toBe('/users/{id}');
  });

  it('supports label primitives', () => {
    expect(run('/x{.id}', { id: 5 })).toBe('/x.5');
  });

  it('supports matrix primitives', () => {
    expect(run('/x{;id}', { id: 5 })).toBe('/x;id=5');
  });

  it('serializes arrays by placeholder style and explode flag', () => {
    expect(run('/x/{ids}', { ids: [1, 2] })).toBe('/x/1,2');
    expect(run('/x/{.ids}', { ids: [1, 2] })).toBe('/x/.1,2');
    expect(run('/x/{.ids*}', { ids: [1, 2] })).toBe('/x/.1.2');
    expect(run('/x/{;ids}', { ids: [1, 2] })).toBe('/x/;ids=1,2');
    expect(run('/x/{;ids*}', { ids: [1, 2] })).toBe('/x/;ids=1;ids=2');
  });

  it('serializes objects value-only by placeholder style and explode flag', () => {
    const color = { r: 1, g: 2 };
    expect(run('/c/{color}', { color })).toBe('/c/r,1,g,2');
    expect(run('/c/{color*}', { color })).toBe('/c/r=1,g=2');
    expect(run('/c/{.color}', { color })).toBe('/c/.r,1,g,2');
    expect(run('/c/{;color*}', { color })).toBe('/c/;r=1;g=2');
  });

  it('serializes Date values as ISO strings', () => {
    expect(run('/d/{when}', { when: new Date('2024-05-06T00:00:00.000Z') })).toBe('/d/2024-05-06T00:00:00.000Z');
  });
});

describe('buildClientParams', () => {
  it('maps positional arguments onto their slots', () => {
    const params = buildClientParams(['u1', { limit: 5 }, { name: 'x' }], [
      { in: 'path', key: 'id' },
      { in: 'query', key: 'q' },
      { in: 'body' },
    ]);

    expect(params).toEqual({ path: { id: 'u1' }, query: { q: { limit: 5 } }, body: { name: 'x' } });
  });

  it('honours the map option to rename a key', () => {
    const params = buildClientParams(['abc'], [{ in: 'headers', key: 'token', map: 'X-Token' }]);
    expect(params.headers).toEqual({ 'X-Token': 'abc' });
  });

  it('drops empty slots', () => {
    const params = buildClientParams(['v'], [{ in: 'query', key: 'q' }]);
    expect(params).toEqual({ query: { q: 'v' } });
    expect('body' in params).toBe(false);
    expect('path' in params).toBe(false);
  });

  it('spreads an object argument across slots by declared key', () => {
    const params = buildClientParams(
      [{ id: 1, page: 2, auth: 'tok' }],
      [
        {
          args: [
            { in: 'path', key: 'id' },
            { in: 'query', key: 'page' },
            { in: 'headers', key: 'auth', map: 'Authorization' },
          ],
        },
      ],
    );

    expect(params).toEqual({ path: { id: 1 }, query: { page: 2 }, headers: { Authorization: 'tok' } });
  });

  it('routes prefixed extra keys to their slots', () => {
    const params = buildClientParams(
      [{ $body_a: 1, $headers_h: 'x', $path_p: 'y', $query_q: 'z' }],
      [{ args: [] }],
    );

    expect(params).toEqual({ body: { a: 1 }, headers: { h: 'x' }, path: { p: 'y' }, query: { q: 'z' } });
  });

  it('sends unknown keys to the first slot that allows extras, and drops them otherwise', () => {
    const allowed = buildClientParams([{ stray: 1 }], [{ args: [], allowExtra: { query: true, body: true } }]);
    expect(allowed).toEqual({ query: { stray: 1 } });

    const denied = buildClientParams([{ stray: 1 }], [{ args: [], allowExtra: { query: false } }]);
    expect(denied).toEqual({});
  });

  it('reuses the last field config for trailing arguments and ignores arguments with no config', () => {
    const trailing = buildClientParams([{ a: 1 }, { b: 2 }], [{ args: [{ in: 'query', key: 'a' }, { in: 'query', key: 'b' }] }]);
    expect(trailing).toEqual({ query: { a: 1, b: 2 } });

    expect(buildClientParams(['lost'], [])).toEqual({});
  });

  it('tolerates null or undefined object arguments', () => {
    expect(buildClientParams([null, undefined], [{ args: [{ in: 'query', key: 'a' }] }])).toEqual({});
  });
});

describe('body serializers', () => {
  it('jsonBodySerializer stringifies bigint values instead of throwing', () => {
    expect(jsonBodySerializer.bodySerializer({ n: 12345678901234567890n, s: 'x' })).toBe(
      '{"n":"12345678901234567890","s":"x"}',
    );
  });

  it('urlSearchParamsBodySerializer encodes strings, JSON-encodes other values and skips nullish', () => {
    const out = urlSearchParamsBodySerializer.bodySerializer({
      a: 'x y',
      n: 5,
      list: ['p', 'q', 3],
      skip: undefined,
      nil: null,
      obj: { k: 1 },
    });
    const parsed = new URLSearchParams(out);

    expect(parsed.get('a')).toBe('x y');
    expect(parsed.get('n')).toBe('5');
    expect(parsed.getAll('list')).toEqual(['p', 'q', '3']);
    expect(parsed.has('skip')).toBe(false);
    expect(parsed.has('nil')).toBe(false);
    expect(parsed.get('obj')).toBe('{"k":1}');
  });

  it('formDataBodySerializer keeps strings and blobs, JSON-encodes the rest and skips nullish', async () => {
    const form = formDataBodySerializer.bodySerializer({
      name: 'file',
      upload: new Blob(['hello'], { type: 'text/plain' }),
      count: 3,
      tags: ['a', { b: 1 }],
      skip: undefined,
      nil: null,
    });

    expect(form.get('name')).toBe('file');
    expect(await (form.get('upload') as Blob).text()).toBe('hello');
    expect(form.get('count')).toBe('3');
    expect(form.getAll('tags')).toEqual(['a', '{"b":1}']);
    expect(form.has('skip')).toBe(false);
    expect(form.has('nil')).toBe(false);
  });
});
