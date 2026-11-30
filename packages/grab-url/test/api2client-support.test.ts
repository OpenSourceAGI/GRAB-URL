/**
 * @file api2client-support.test.ts
 * @description Unit tests for api2client's helpers (config/header merging, URL
 * building, auth placement, interceptors), its auth token resolution, the SDK
 * generator and the `api2client` command line.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { spawnMock, generateMock, rewireMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  generateMock: vi.fn(),
  rewireMock: vi.fn(),
}));
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: spawnMock,
}));

import { getAuthToken } from '../../api2client/src/core/auth.ts';
import {
  buildUrl,
  createConfig,
  createInterceptors,
  createQuerySerializer,
  defaultGrabOptions,
  getParseAs,
  getUrl,
  mergeConfigs,
  mergeHeaders,
  setAuthParams,
} from '../../api2client/src/utils.ts';
import {
  CLIENT_PACKAGE,
  generateFromOpenAPI,
  rewireGeneratedClient,
} from '../../api2client/src/generate.ts';

describe('getAuthToken', () => {
  it('returns undefined when there is no token', async () => {
    expect(await getAuthToken({ type: 'http' } as never, undefined as never)).toBeUndefined();
    expect(await getAuthToken({ type: 'http' } as never, (() => '') as never)).toBeUndefined();
  });

  it('prefixes bearer and basic schemes', async () => {
    expect(await getAuthToken({ scheme: 'bearer' } as never, 'abc')).toBe('Bearer abc');
    expect(await getAuthToken({ scheme: 'basic' } as never, 'user:pw')).toBe(`Basic ${btoa('user:pw')}`);
  });

  it('returns other schemes verbatim', async () => {
    expect(await getAuthToken({ type: 'apiKey' } as never, 'k')).toBe('k');
  });

  it('awaits a callback and passes it the security scheme', async () => {
    const scheme = { scheme: 'bearer', name: 'x' } as never;
    const callback = vi.fn(async () => 'dyn');

    expect(await getAuthToken(scheme, callback)).toBe('Bearer dyn');
    expect(callback).toHaveBeenCalledWith(scheme);
  });
});

describe('createQuerySerializer', () => {
  it('serializes primitives, arrays and objects with the default styles', () => {
    const serialize = createQuerySerializer();

    expect(
      serialize({ a: 'x y', n: 2, list: [1, 2], filter: { role: 'admin' }, skip: undefined, nil: null }),
    ).toBe('a=x%20y&n=2&list=1&list=2&filter[role]=admin');
  });

  it('honours custom array and object styles and allowReserved', () => {
    const serialize = createQuerySerializer({
      allowReserved: true,
      array: { explode: false, style: 'pipeDelimited' },
      object: { explode: false, style: 'form' },
    });

    expect(serialize({ p: 'a/b', tags: ['x', 'y'], o: { k: 'v' } })).toBe('p=a/b&tags=x|y&o=k,v');
  });

  it('returns an empty string for non-object input', () => {
    expect(createQuerySerializer()(undefined)).toBe('');
    expect(createQuerySerializer()('str' as never)).toBe('');
  });
});

describe('getParseAs', () => {
  it.each([
    [null, 'stream'],
    ['', 'stream'],
    ['; charset=utf-8', undefined],
    ['application/json; charset=utf-8', 'json'],
    ['application/problem+json', 'json'],
    ['multipart/form-data; boundary=x', 'formData'],
    ['application/pdf', 'blob'],
    ['image/png', 'blob'],
    ['audio/mpeg', 'blob'],
    ['video/mp4', 'blob'],
    ['text/html', 'text'],
    ['font/woff2', undefined],
  ])('maps %s to %s', (contentType, expected) => {
    expect(getParseAs(contentType as string | null)).toBe(expected);
  });
});

describe('setAuthParams', () => {
  const setup = (security: object[], auth: unknown, query?: Record<string, unknown>) => {
    const headers = new Headers();
    const options = { security, auth, headers, query } as any;
    return { headers, options };
  };

  it('places the token in a header, defaulting the name to Authorization', async () => {
    const { headers, options } = setup([{ scheme: 'bearer', in: 'header' }], 'tok');
    await setAuthParams(options);
    expect(headers.get('Authorization')).toBe('Bearer tok');
  });

  it('places the token in a named header when `in` is omitted', async () => {
    const { headers, options } = setup([{ name: 'X-Key' }], 'k1');
    await setAuthParams(options);
    expect(headers.get('X-Key')).toBe('k1');
  });

  it('places the token in the caller\'s query object', async () => {
    const existing = setup([{ in: 'query', name: 'api_key' }], 'k3', { a: 1 });
    await setAuthParams(existing.options);
    expect(existing.options.query).toEqual({ a: 1, api_key: 'k3' });
  });

  it('places the token in a cookie', async () => {
    const { headers, options } = setup([{ in: 'cookie', name: 'sid' }], 'c1');
    await setAuthParams(options);
    expect(headers.get('Cookie')).toBe('sid=c1');
  });

  it('skips schemes without a token and stops at the first one that resolves', async () => {
    const auth = vi.fn((scheme: any) => (scheme.name === 'first' ? undefined : `t-${scheme.name}`));
    const { headers, options } = setup(
      [
        { name: 'first', in: 'header' },
        { name: 'second', in: 'header' },
        { name: 'third', in: 'header' },
      ],
      auth,
    );

    await setAuthParams(options);

    expect(headers.has('first')).toBe(false);
    expect(headers.get('second')).toBe('t-second');
    expect(headers.has('third')).toBe(false);
    expect(auth).toHaveBeenCalledTimes(2);
  });
});

describe('getUrl and buildUrl', () => {
  const querySerializer = createQuerySerializer();

  it('joins baseUrl, a normalised path, path params and query', () => {
    expect(
      getUrl({
        baseUrl: 'https://api.test',
        url: 'users/{id}',
        path: { id: 4 },
        query: { q: 'a b' },
        querySerializer,
      }),
    ).toBe('https://api.test/users/4?q=a%20b');
  });

  it('works without baseUrl, path or query', () => {
    expect(getUrl({ url: '/ping', querySerializer })).toBe('/ping');
  });

  it('strips a leading ? from serializer output and omits an empty query', () => {
    expect(getUrl({ url: '/a', query: { x: 1 }, querySerializer: () => '?x=1' })).toBe('/a?x=1');
    expect(getUrl({ url: '/a', query: {}, querySerializer: () => '' })).toBe('/a');
  });

  it('buildUrl uses a function serializer as is, or builds one from options', () => {
    expect(buildUrl({ baseUrl: 'https://h', url: '/p', query: { a: 1 }, querySerializer: () => 'custom=1' } as never)).toBe(
      'https://h/p?custom=1',
    );
    expect(
      buildUrl({
        baseUrl: 'https://h',
        url: '/p',
        query: { ids: [1, 2] },
        querySerializer: { array: { explode: false, style: 'form' } },
      } as never),
    ).toBe('https://h/p?ids=1,2');
  });
});

describe('mergeHeaders and mergeConfigs', () => {
  it('merges left to right, honouring null, arrays, objects and Headers instances', () => {
    const merged = mergeHeaders(
      { a: '1', b: '2', c: '3' },
      new Headers({ d: '4' }),
      { a: null, b: ['x', 'y'], e: { nested: true } as never, f: undefined as never },
      undefined,
      'not-an-object' as never,
    );

    expect(merged.has('a')).toBe(false);
    expect(merged.get('b')).toBe('2, x, y');
    expect(merged.get('c')).toBe('3');
    expect(merged.get('d')).toBe('4');
    expect(merged.get('e')).toBe('{"nested":true}');
    expect(merged.has('f')).toBe(false);
  });

  it('mergeConfigs trims a trailing slash from baseUrl and combines headers', () => {
    const config = mergeConfigs(
      { baseUrl: 'https://a.test/', headers: { x: '1' }, timeout: 5 },
      { headers: { y: '2' }, timeout: 9 },
    );

    expect(config.baseUrl).toBe('https://a.test');
    expect(config.timeout).toBe(9);
    expect((config.headers as Headers).get('x')).toBe('1');
    expect((config.headers as Headers).get('y')).toBe('2');
  });

  it('mergeConfigs leaves baseUrl alone when it has no trailing slash', () => {
    expect(mergeConfigs({ baseUrl: 'https://a.test' }, {}).baseUrl).toBe('https://a.test');
  });
});

describe('createInterceptors', () => {
  it('registers, replaces, ejects and clears functions by id or reference', () => {
    const { request } = createInterceptors<Request, Response, unknown, unknown>();
    const first = vi.fn((r: Request) => r);
    const second = vi.fn((r: Request) => r);
    const replacement = vi.fn((r: Request) => r);

    expect(request.use(first)).toBe(0);
    expect(request.use(second)).toBe(1);
    expect(request.fns).toEqual([first, second]);
    expect(request.exists(0)).toBe(true);
    expect(request.exists(second)).toBe(true);
    expect(request.getInterceptorIndex(second)).toBe(1);
    expect(request.getInterceptorIndex(7)).toBe(-1);

    expect(request.update(0, replacement)).toBe(0);
    expect(request.fns[0]).toBe(replacement);
    expect(request.update(9, replacement)).toBe(false);

    request.eject(second);
    expect(request.fns).toEqual([replacement, null]);
    expect(request.exists(1)).toBe(false);
    request.eject(42);
    expect(request.fns).toEqual([replacement, null]);

    request.clear();
    expect(request.fns).toEqual([]);
  });

  it('keeps ids stable after an ejection', () => {
    const { error } = createInterceptors<Request, Response, Error, unknown>();
    const a = vi.fn((e: Error) => e);
    const b = vi.fn((e: Error) => e);
    error.use(a);
    error.eject(0);

    expect(error.use(b)).toBe(1);
    expect(error.fns).toEqual([null, b]);
  });
});

describe('createConfig', () => {
  it('applies grab defaults, JSON headers and body serializer, overridable by the caller', () => {
    const config = createConfig({ retryAttempts: 5, baseUrl: 'https://x.test' } as never);

    expect(config.retryAttempts).toBe(5);
    expect(config.timeout).toBe(defaultGrabOptions.timeout);
    expect(config.cache).toBe(false);
    expect(config.parseAs).toBe('auto');
    expect(config.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(config.baseUrl).toBe('https://x.test');
    expect(config.bodySerializer!({ a: 1 })).toBe('{"a":1}');
  });
});

// ─── generator ───────────────────────────────────────────────────────────────

function fakeChild(exitCode: number | 'error') {
  const child = new EventEmitter();
  queueMicrotask(() => {
    if (exitCode === 'error') child.emit('error', new Error('spawn ENOENT'));
    else child.emit('close', exitCode);
  });
  return child;
}

describe('generateFromOpenAPI', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'api2client-gen-'));
    spawnMock.mockReset();
  });

  afterEach(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it('requires an input spec', async () => {
    await expect(generateFromOpenAPI({ input: '' })).rejects.toThrow('An OpenAPI spec path or URL is required');
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('falls back to npx when openapi-ts is not installed, then rewires the output', async () => {
    spawnMock.mockImplementation((_cmd: string, _args: string[]) => {
      const out = join(dir, 'sdk');
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'sdk.gen.ts'), `import { x } from "@hey-api/client-fetch";\n`);
      return fakeChild(0);
    });

    const result = await generateFromOpenAPI({
      input: 'spec.yaml',
      output: 'sdk',
      cwd: dir,
      client: '@hey-api/client-axios',
      args: ['--plugins', 'zod'],
    });

    const [command, args, options] = spawnMock.mock.calls[0];
    expect(command).toBe(process.platform === 'win32' ? 'npx.cmd' : 'npx');
    expect(args).toEqual([
      '-y',
      '@hey-api/openapi-ts',
      '-i', 'spec.yaml',
      '-o', join(dir, 'sdk'),
      '-c', '@hey-api/client-axios',
      '--plugins', 'zod',
    ]);
    expect(options).toMatchObject({ cwd: dir, stdio: 'inherit' });
    expect(result.output).toBe(join(dir, 'sdk'));
    expect(result.rewired).toEqual([join(dir, 'sdk', 'sdk.gen.ts')]);
    expect(readFileSync(join(dir, 'sdk', 'sdk.gen.ts'), 'utf8')).toContain(`"${CLIENT_PACKAGE}"`);
  });

  it('runs a locally installed openapi-ts with the current node binary', async () => {
    const pkgDir = join(dir, 'node_modules', '@hey-api', 'openapi-ts');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{}');
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: '@hey-api/openapi-ts', version: '0.0.0', bin: { 'openapi-ts': 'bin/run.js' } }),
    );
    spawnMock.mockImplementation(() => {
      mkdirSync(join(dir, 'out'), { recursive: true });
      return fakeChild(0);
    });

    const result = await generateFromOpenAPI({ input: 'spec.json', output: 'out', cwd: dir, rewire: false });

    const [command, args] = spawnMock.mock.calls[0];
    expect(command).toBe(process.execPath);
    expect(args[0]).toBe(join(pkgDir, 'bin', 'run.js'));
    expect(result.rewired).toEqual([]);
  });

  it('accepts a string `bin` entry in the local manifest', async () => {
    const pkgDir = join(dir, 'node_modules', '@hey-api', 'openapi-ts');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{}');
    writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: '@hey-api/openapi-ts', version: '0.0.0', bin: 'cli.js' }));
    spawnMock.mockImplementation(() => {
      mkdirSync(join(dir, 'out'), { recursive: true });
      return fakeChild(0);
    });

    await generateFromOpenAPI({ input: 'spec.json', output: 'out', cwd: dir });

    expect(spawnMock.mock.calls[0][1][0]).toBe(join(pkgDir, 'cli.js'));
  });

  it('rejects when the generator exits non-zero', async () => {
    spawnMock.mockImplementation(() => fakeChild(2));
    await expect(generateFromOpenAPI({ input: 'spec.json', cwd: dir })).rejects.toThrow(/exited with code 2/);
  });

  it('rejects when the generator cannot be spawned', async () => {
    spawnMock.mockImplementation(() => fakeChild('error'));
    await expect(generateFromOpenAPI({ input: 'spec.json', cwd: dir })).rejects.toThrow('spawn ENOENT');
  });
});

describe('rewireGeneratedClient (bundled output)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'api2client-rewire-'));
    mkdirSync(join(dir, 'client'));
  });

  afterEach(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it('writes a typed shim when types.gen.ts exists', () => {
    writeFileSync(join(dir, 'client', 'client.gen.ts'), 'old');
    writeFileSync(join(dir, 'client', 'types.gen.ts'), 'export type Client = {}');

    rewireGeneratedClient(dir);

    const shim = readFileSync(join(dir, 'client', 'client.gen.ts'), 'utf8');
    expect(shim).toContain('import { createClient as createGrabClient } from "api2client"');
    expect(shim).toContain('from "./types.gen"');
  });

  it('writes a plain re-export when there are no types', () => {
    writeFileSync(join(dir, 'client', 'client.gen.ts'), 'old');

    rewireGeneratedClient(dir);

    expect(readFileSync(join(dir, 'client', 'client.gen.ts'), 'utf8')).toContain(
      'export { createClient } from "api2client"',
    );
  });

  it('uses a custom package name, rewrites nested and single-quoted imports, and skips non-code files', () => {
    mkdirSync(join(dir, 'nested'));
    writeFileSync(join(dir, 'nested', 'a.ts'), `import a from '@hey-api/client-ky';`);
    writeFileSync(join(dir, 'b.mjs'), `import b from "@hey-api/client-next";`);
    writeFileSync(join(dir, 'notes.md'), `"@hey-api/client-fetch"`);
    writeFileSync(join(dir, 'untouched.ts'), `import c from "other";`);

    const rewired = rewireGeneratedClient(dir, 'my-client');

    expect(rewired.sort()).toEqual([join(dir, 'b.mjs'), join(dir, 'nested', 'a.ts')].sort());
    expect(readFileSync(join(dir, 'nested', 'a.ts'), 'utf8')).toBe(`import a from 'my-client';`);
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe(`"@hey-api/client-fetch"`);
    expect(existsSync(join(dir, 'untouched.ts'))).toBe(true);
  });
});

// ─── command line ────────────────────────────────────────────────────────────

class ExitSignal extends Error {
  constructor(public code?: number) {
    super(`exit ${code}`);
  }
}

describe('api2client CLI', () => {
  let logs: string[];
  let errors: string[];
  let exits: Array<number | undefined>;
  let argvBackup: string[];

  beforeEach(() => {
    logs = [];
    errors = [];
    exits = [];
    argvBackup = process.argv;
    generateMock.mockReset();
    rewireMock.mockReset();
    vi.resetModules();
    vi.doMock('../../api2client/src/generate.ts', () => ({
      CLIENT_PACKAGE: 'api2client',
      generateFromOpenAPI: generateMock,
      rewireGeneratedClient: rewireMock,
    }));
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.join(' ')));
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      exits.push(code);
      return undefined as never;
    }) as never);
  });

  afterEach(() => {
    process.argv = argvBackup;
    vi.doUnmock('../../api2client/src/generate.ts');
    vi.restoreAllMocks();
  });

  async function loadCli(argv: string[] = ['--rewire-only', '/tmp/ignored']) {
    rewireMock.mockReturnValue([]);
    process.argv = ['node', 'api2client', ...argv];
    const mod = await import('../../api2client/src/cli.ts');
    await new Promise((r) => setTimeout(r, 0));
    generateMock.mockReset();
    rewireMock.mockReset();
    logs.length = errors.length = exits.length = 0;
    return mod;
  }

  it('prints help and exits 0 for --help', async () => {
    const { main } = await loadCli();
    generateMock.mockResolvedValue({ output: '/o', rewired: [] });
    await main(['--help']);
    expect(logs.join('\n')).toContain('api2client — generate an OpenAPI SDK');
    expect(exits[0]).toBe(0);
  });

  it('prints help and exits 1 when no spec is given', async () => {
    const { main } = await loadCli();
    generateMock.mockResolvedValue({ output: '/o', rewired: [] });
    await main([]);
    expect(exits[0]).toBe(1);
    expect(logs[0]).toContain('Usage');
  });

  it('rewires an existing directory with --rewire-only, taking the path from the positional', async () => {
    const { main } = await loadCli();
    rewireMock.mockReturnValue(['a.ts', 'b.ts']);

    await main(['--rewire-only', './src/api']);

    expect(rewireMock).toHaveBeenCalledWith('./src/api');
    expect(generateMock).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('Rewired 2 file(s) in ./src/api to use api2client');
  });

  it('defaults the --rewire-only directory to ./src/client', async () => {
    const { main } = await loadCli();
    rewireMock.mockReturnValue([]);

    await main(['--rewire-only']);

    expect(rewireMock).toHaveBeenCalledWith('./src/client');
  });

  it('prefers -o over positionals for the --rewire-only directory', async () => {
    const { main } = await loadCli();
    rewireMock.mockReturnValue([]);

    await main(['--rewire-only', '-o', './out']);

    expect(rewireMock).toHaveBeenCalledWith('./out');
  });

  it('generates from positional spec and output, forwarding unknown flags with their values', async () => {
    const { main } = await loadCli();
    generateMock.mockResolvedValue({ output: '/abs/out', rewired: ['x.ts'] });

    await main(['https://x.test/openapi.json', './out', '--plugins', 'zod', '--debug', '-c', '@hey-api/client-axios']);

    expect(generateMock).toHaveBeenCalledWith({
      args: ['--plugins', 'zod', '--debug'],
      client: '@hey-api/client-axios',
      input: 'https://x.test/openapi.json',
      output: './out',
      rewire: true,
    });
    expect(logs.join('\n')).toContain('Generated /abs/out — requests are sent by grab (1 file(s) rewired)');
  });

  it('treats the lone positional as the output when --input is given', async () => {
    const { main } = await loadCli();
    generateMock.mockResolvedValue({ output: '/abs/out', rewired: [] });

    await main(['--input', 'spec.yaml', './dest', '--no-rewire']);

    expect(generateMock).toHaveBeenCalledWith(
      expect.objectContaining({ input: 'spec.yaml', output: './dest', rewire: false, client: undefined }),
    );
    expect(logs.join('\n')).toMatch(/Generated \/abs\/out$/);
  });

  it('accepts the long --output/--client spellings', async () => {
    const { main } = await loadCli();
    generateMock.mockResolvedValue({ output: '/abs/o', rewired: [] });

    await main(['spec.yaml', '--output', './o', '--client', '@hey-api/client-ky']);

    expect(generateMock).toHaveBeenCalledWith(
      expect.objectContaining({ input: 'spec.yaml', output: './o', client: '@hey-api/client-ky' }),
    );
  });

  it('reports a failing run on import and exits 1', async () => {
    generateMock.mockRejectedValue(new Error('boom'));
    process.argv = ['node', 'api2client', 'spec.yaml'];

    await import('../../api2client/src/cli.ts');
    await vi.waitFor(() => expect(exits).toEqual([1]));

    expect(errors.join('\n')).toContain('✗ boom');
  });

  it('reports a non-Error rejection by its value', async () => {
    generateMock.mockRejectedValue('plain failure');
    process.argv = ['node', 'api2client', 'spec.yaml'];

    await import('../../api2client/src/cli.ts');
    await vi.waitFor(() => expect(exits).toEqual([1]));

    expect(errors.join('\n')).toContain('✗ plain failure');
  });
});
