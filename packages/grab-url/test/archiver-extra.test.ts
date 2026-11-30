/**
 * @file archiver-extra.test.ts
 * @description Additional coverage for archiver-web: streaming ZIP extraction,
 * magic-byte format sniffing, folder filtering for libarchive-backed formats,
 * the lazy dependency loaders, and the `extract` / `compress` CLI entry points.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { compress, extract, extractStream } from '../../archiver-web/src/index.ts';

const INDEX = '../../archiver-web/src/index.ts';

async function zipBytes(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const archive = await compress({
    files: Object.entries(files).map(([p, content]) => ({ path: p, content })),
    outputName: 'x.zip',
  });
  return new Uint8Array(await archive.blob.arrayBuffer());
}

function streamOf(bytes: Uint8Array, chunkSize: number): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
}

describe('extractStream()', () => {
  it('throws when no stream is given', async () => {
    await expect(extractStream({ stream: null as never })).rejects.toThrow('Must provide stream');
  });

  it('extracts every file and invokes onFile as each one completes', async () => {
    const bytes = await zipBytes({
      'a.txt': 'alpha',
      'dir/b.txt': 'bravo',
    });
    const seen: string[] = [];

    const files = await extractStream({
      stream: streamOf(bytes, 7),
      onFile: (f) => seen.push(f.path),
    });

    expect(files.map((f) => f.path).sort()).toEqual(['a.txt', 'dir/b.txt']);
    expect(files.find((f) => f.path === 'a.txt')).toMatchObject({ content: 'alpha', size: 5 });
    expect(seen.sort()).toEqual(['a.txt', 'dir/b.txt']);
  });

  it('only returns entries under folderPath, with the prefix stripped', async () => {
    const bytes = await zipBytes({
      'src/index.ts': 'export {}',
      'src/util/x.ts': 'x',
      'readme.md': '# hi',
    });

    const files = await extractStream({ stream: streamOf(bytes, 64), folderPath: 'src/' });

    expect(files.map((f) => f.path).sort()).toEqual(['index.ts', 'util/x.ts']);
  });

  it('returns binary entries as base64', async () => {
    const binary = new Uint8Array([0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28]);
    const bytes = await zipBytes({ 'bin.dat': binary });

    const [file] = await extractStream({ stream: streamOf(bytes, 1024) });

    expect(file.size).toBe(binary.length);
    expect(Array.from(Buffer.from(file.content, 'base64'))).toEqual(Array.from(binary));
  });

  it('skips directory entries and still reaches later files', async () => {
    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();
    zip.folder('empty');
    zip.file('empty/../after.txt', 'later');
    zip.file('z.txt', 'zed');
    const bytes = new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));

    const files = await extractStream({ stream: streamOf(bytes, 16) });

    expect(files.map((f) => f.path)).toContain('z.txt');
    expect(files.every((f) => !f.path.endsWith('/'))).toBe(true);
  });

  it('resolves with no files for an empty stream', async () => {
    const files = await extractStream({ stream: streamOf(new Uint8Array(0), 1) });
    expect(files).toEqual([]);
  });

  it('rejects when the stream errors', async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('network down'));
      },
    });
    await expect(extractStream({ stream })).rejects.toThrow('network down');
  });
});

describe('extract() format detection by magic bytes', () => {
  it('detects a gzip stream without a filename and names it "file"', async () => {
    const archive = await compress({
      files: [{ path: 'only.txt', content: 'gz body' }],
      outputName: 'only.gz',
    });
    const [file] = await extract({ archiveBuffer: await archive.blob.arrayBuffer() });
    expect(file).toMatchObject({ path: 'file', content: 'gz body' });
  });

  it('strips the .gz extension to name the decompressed file', async () => {
    const archive = await compress({
      files: [{ path: 'only.txt', content: 'gz body' }],
      outputName: 'notes.txt.gz',
    });
    const [file] = await extract({
      archiveBuffer: await archive.blob.arrayBuffer(),
      filename: 'notes.txt.gz',
    });
    expect(file.path).toBe('notes.txt');
  });

  it('detects a tar by its ustar magic and extracts it', async () => {
    const archive = await compress({
      files: [{ path: 'a.txt', content: 'in tar' }],
      outputName: 'a.tar',
    });
    const files = await extract({ archiveBuffer: await archive.blob.arrayBuffer() });
    expect(files).toEqual([expect.objectContaining({ path: 'a.txt', content: 'in tar' })]);
  });

  it('detects bzip2 and xz streams and reports they cannot be read standalone', async () => {
    const bz = await compress({ files: [{ path: 'a.txt', content: 'bz' }], outputName: 'a.bz2' });
    const xz = await compress({ files: [{ path: 'a.txt', content: 'xz' }], outputName: 'a.xz' });

    await expect(extract({ archiveBuffer: await bz.blob.arrayBuffer() })).rejects.toThrow(
      /standalone \.bz2.*tar-bzip2/,
    );
    await expect(extract({ archiveBuffer: await xz.blob.arrayBuffer() })).rejects.toThrow(
      /standalone \.xz.*tar-xz/,
    );
  });

  it('falls back to ZIP parsing, which rejects bytes of an unknown format', async () => {
    const garbage = new TextEncoder().encode('definitely not an archive').buffer as ArrayBuffer;
    await expect(extract({ archiveBuffer: garbage })).rejects.toThrow();
  });

  it('lets an explicit format override the filename', async () => {
    const bytes = await zipBytes({ 'a.txt': 'zip body' });
    const files = await extract({
      archiveBuffer: bytes.buffer as ArrayBuffer,
      filename: 'misnamed.tar.gz',
      format: 'zip',
    });
    expect(files[0].content).toBe('zip body');
  });

  it('uses magic bytes when the filename has an unrecognised extension', async () => {
    const bytes = await zipBytes({ 'a.txt': 'zip body' });
    const files = await extract({ archiveBuffer: bytes.buffer as ArrayBuffer, filename: 'download.bin' });
    expect(files[0].content).toBe('zip body');
  });
});

describe('extract() with libarchive-backed formats', () => {
  const files = [
    { path: 'top.txt', content: 'top' },
    { path: 'dir/one.txt', content: 'one' },
    { path: 'dir/sub/two.txt', content: 'two' },
  ];

  it('filters by folderPath and strips the prefix', async () => {
    const archive = await compress({ files, outputName: 't.tar.gz' });

    const result = await extract({
      archiveBuffer: await archive.blob.arrayBuffer(),
      filename: 't.tar.gz',
      folderPath: 'dir/',
    });

    expect(result.map((f) => f.path).sort()).toEqual(['one.txt', 'sub/two.txt']);
  });

  it('ignores a password for an archive that is not encrypted', async () => {
    const archive = await compress({ files, outputName: 't.tar.xz' });

    const result = await extract({
      archiveBuffer: await archive.blob.arrayBuffer(),
      filename: 't.tar.xz',
      password: 'secret',
    });

    expect(result).toHaveLength(3);
  });

  it('extracts using a default filename when only the format is given', async () => {
    const archive = await compress({ files, outputName: 't.tar.bz2' });

    const result = await extract({
      archiveBuffer: await archive.blob.arrayBuffer(),
      format: 'tar-bzip2',
    });

    expect(result).toHaveLength(3);
  });

  it('returns binary members as base64', async () => {
    const binary = new Uint8Array([0xff, 0xfe, 0x00, 0x80]);
    const archive = await compress({
      files: [{ path: 'b.bin', content: binary }],
      outputName: 'b.tar.gz',
    });

    const [file] = await extract({
      archiveBuffer: await archive.blob.arrayBuffer(),
      filename: 'b.tar.gz',
    });

    expect(Array.from(Buffer.from(file.content, 'base64'))).toEqual(Array.from(binary));
  });
});

describe('compress() edge cases', () => {
  it('rejects a multi-file standalone bzip2 or xz output', async () => {
    const two = [
      { path: 'a.txt', content: '1' },
      { path: 'b.txt', content: '2' },
    ];
    await expect(compress({ files: two, outputName: 'x.bz2' })).rejects.toThrow(/\.bz2 output holds exactly one/);
    await expect(compress({ files: two, outputName: 'x.xz' })).rejects.toThrow(/\.xz output holds exactly one/);
  });

  it('creates a standalone single-file bzip2 / xz stream with magic bytes', async () => {
    const bz = await compress({ files: [{ path: 'dir/a.txt', content: 'hello' }], outputName: 'a.bz2' });
    const xz = await compress({ files: [{ path: 'a.txt', content: 'hello' }], outputName: 'a.xz' });

    const bzBytes = new Uint8Array(await bz.blob.arrayBuffer());
    const xzBytes = new Uint8Array(await xz.blob.arrayBuffer());
    expect(String.fromCharCode(...bzBytes.subarray(0, 3))).toBe('BZh');
    expect(Array.from(xzBytes.subarray(0, 6))).toEqual([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]);
    expect(bz.downloadName).toBe('a.bz2');
  });

  it('honours an explicit format over the output name', async () => {
    const archive = await compress({
      files: [{ path: 'a.txt', content: 'hi' }],
      outputName: 'weird.bin',
      format: 'gzip',
    });
    expect(archive.mime).toBe('application/gzip');
    const bytes = new Uint8Array(await archive.blob.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
  });

  it('clamps the gzip compression level to the 0-9 range', async () => {
    const big = 'abc'.repeat(2000);
    const high = await compress({ files: [{ path: 'a', content: big }], outputName: 'a.gz', compressionLevel: 99 });
    const low = await compress({ files: [{ path: 'a', content: big }], outputName: 'a.gz', compressionLevel: -5 });

    expect(high.blob.size).toBeLessThan(big.length);
    expect(low.blob.size).toBeGreaterThan(high.blob.size);
  });

  it('gzips Blob, ArrayBuffer and Uint8Array contents', async () => {
    const payload = new Uint8Array([1, 2, 3, 4]);
    for (const content of [payload, payload.buffer.slice(0), new Blob([payload])]) {
      const archive = await compress({ files: [{ path: 'p', content: content as never }], outputName: 'p.gz' });
      const [file] = await extract({ archiveBuffer: await archive.blob.arrayBuffer(), filename: 'p.gz' });
      expect(file.size).toBe(4);
    }
  });

  it('rejects unsupported content types when gzipping', async () => {
    await expect(
      compress({ files: [{ path: 'p', content: 42 as never }], outputName: 'p.gz' }),
    ).rejects.toThrow('Unsupported content type');
  });
});

describe('lazy dependency loaders', () => {
  afterEach(() => {
    vi.doUnmock('jszip');
    vi.doUnmock('fflate');
    delete (globalThis as any).JSZip;
    delete (globalThis as any).fflate;
    vi.resetModules();
  });

  it('prefers a pre-loaded global JSZip', async () => {
    const generateAsync = vi.fn(async () => new Blob(['zipped']));
    const file = vi.fn();
    class FakeZip {
      file = file;
      generateAsync = generateAsync;
    }
    (globalThis as any).JSZip = FakeZip;
    vi.resetModules();
    const mod = await import(INDEX);

    const out = await mod.compress({ files: [{ path: 'a.txt', content: 'x' }], outputName: 'a.zip' });

    expect(file).toHaveBeenCalledWith('a.txt', 'x');
    expect(out.mime).toBe('application/zip');
  });

  it('prefers a pre-loaded global fflate', async () => {
    const gzipSync = vi.fn(() => new Uint8Array([9, 9, 9]));
    (globalThis as any).fflate = { gzipSync };
    vi.resetModules();
    const mod = await import(INDEX);

    const out = await mod.compress({ files: [{ path: 'a.txt', content: 'x' }], outputName: 'a.gz' });

    expect(gzipSync).toHaveBeenCalledTimes(1);
    expect(Array.from(new Uint8Array(await out.blob.arrayBuffer()))).toEqual([9, 9, 9]);
  });

  it('reports a helpful error when JSZip is neither installed nor reachable', async () => {
    vi.doMock('jszip', () => {
      throw new Error('not installed');
    });
    vi.resetModules();
    const mod = await import(INDEX);

    await expect(mod.compress({ files: [], outputName: 'a.zip' })).rejects.toThrow(
      /JSZip could not be loaded.*npm i jszip/,
    );
  });

  it('reports a helpful error when fflate is neither installed nor reachable', async () => {
    vi.doMock('fflate', () => {
      throw new Error('not installed');
    });
    vi.resetModules();
    const mod = await import(INDEX);

    await expect(
      mod.compress({ files: [{ path: 'a', content: 'x' }], outputName: 'a.gz' }),
    ).rejects.toThrow(/fflate could not be loaded.*npm i fflate/);
  });
});

// ─── CLI entry points ────────────────────────────────────────────────────────

class ExitSignal extends Error {
  constructor(public code?: number) {
    super(`exit ${code}`);
  }
}

describe('archiver-web CLI entry points', () => {
  let tmp: string;
  let argvBackup: string[];
  let stderr: string[];
  let stdout: Buffer[];
  let exitCodes: Array<number | undefined>;
  let ttyBackup: PropertyDescriptor | undefined;
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => {
    if (!(reason instanceof ExitSignal)) rejections.push(reason);
  };
  let savedRejectionListeners: Array<(...a: any[]) => void> = [];

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archiver-cli-'));
    argvBackup = process.argv;
    stderr = [];
    stdout = [];
    exitCodes = [];
    ttyBackup = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      stderr.push(a.map(String).join(' '));
    });
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: Buffer) => {
      stdout.push(Buffer.from(chunk));
      return true;
    }) as never);
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      exitCodes.push(code);
      throw new ExitSignal(code);
    }) as never);
    savedRejectionListeners = process.listeners('unhandledRejection') as any;
    process.removeAllListeners('unhandledRejection');
    process.on('unhandledRejection', onRejection);
    vi.resetModules();
  });

  afterEach(() => {
    process.argv = argvBackup;
    vi.restoreAllMocks();
    if (ttyBackup) Object.defineProperty(process.stdin, 'isTTY', ttyBackup);
    else delete (process.stdin as any).isTTY;
    process.removeListener('unhandledRejection', onRejection);
    savedRejectionListeners.forEach((l) => process.on('unhandledRejection', l as any));
    rejections.length = 0;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function runBin(bin: 'bin-extract' | 'bin-compress', args: string[]) {
    process.argv = ['node', bin, ...args];
    await import(`../../archiver-web/src/${bin}.ts`);
    await vi.waitFor(
      () => {
        if (!stderr.length && !stdout.length && !exitCodes.length) throw new Error('still running');
      },
      { timeout: 4000 },
    );
    await new Promise((r) => setTimeout(r, 20));
  }

  function setStdin(data: Buffer | null) {
    if (data === null) {
      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
      return;
    }
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    const readable = Readable.from([data]);
    Object.defineProperty(process, 'stdin', { value: readable, configurable: true });
  }

  describe('extract', () => {
    it('prints usage and exits 0 for --help', async () => {
      await runBin('bin-extract', ['--help']);
      expect(exitCodes[0]).toBe(0);
      expect(stderr.join('\n')).toContain('Usage: extract');
    });

    it('extracts an archive file into --out, creating nested directories', async () => {
      const archive = path.join(tmp, 'in.zip');
      fs.writeFileSync(archive, await zipBytes({ 'a.txt': 'alpha', 'dir/b.txt': 'bravo' }));
      const out = path.join(tmp, 'out');

      await runBin('bin-extract', [archive, '-o', out]);

      expect(fs.readFileSync(path.join(out, 'a.txt'), 'utf8')).toBe('alpha');
      expect(fs.readFileSync(path.join(out, 'dir', 'b.txt'), 'utf8')).toBe('bravo');
      expect(stderr.join('\n')).toContain(`Extracted 2 files to ${out}`);
    });

    it('decodes binary members of a tarball back to their original bytes', async () => {
      const binary = Uint8Array.from({ length: 80 }, (_, i) => 0x80 + (i % 100));
      const made = await compress({ files: [{ path: 'blob.dat', content: binary }], outputName: 'bin.tar.gz' });
      const archive = path.join(tmp, 'bin.tar.gz');
      fs.writeFileSync(archive, Buffer.from(await made.blob.arrayBuffer()));
      const out = path.join(tmp, 'out');

      await runBin('bin-extract', [archive, '--out', out]);

      expect(Array.from(fs.readFileSync(path.join(out, 'blob.dat')))).toEqual(Array.from(binary));
    });

    it('limits extraction to --folder', async () => {
      const archive = path.join(tmp, 'in.zip');
      fs.writeFileSync(archive, await zipBytes({ 'src/a.txt': 'a', 'other/b.txt': 'b' }));
      const out = path.join(tmp, 'out');

      await runBin('bin-extract', [archive, '-o', out, '-d', 'src/']);

      expect(fs.existsSync(path.join(out, 'a.txt'))).toBe(true);
      expect(fs.existsSync(path.join(out, 'b.txt'))).toBe(false);
    });

    it('writes a single file to stdout when no --out is given', async () => {
      const archive = path.join(tmp, 'one.zip');
      fs.writeFileSync(archive, await zipBytes({ 'a.txt': 'only me' }));

      await runBin('bin-extract', [archive]);

      expect(Buffer.concat(stdout).toString('utf8')).toBe('only me');
    });

    it('refuses to print several files to stdout', async () => {
      const archive = path.join(tmp, 'two.zip');
      fs.writeFileSync(archive, await zipBytes({ 'a.txt': 'a', 'b.txt': 'b' }));

      await runBin('bin-extract', [archive]);

      expect(exitCodes).toContain(1);
      expect(stderr.join('\n')).toContain('Archive contains 2 files. Please specify -o/--out');
    });

    it('errors when stdin is a TTY and no file was given', async () => {
      setStdin(null);
      await runBin('bin-extract', []);
      expect(exitCodes[0]).toBe(1);
      expect(stderr.join('\n')).toContain('Must provide an archive file or pipe input via stdin');
    });

    it('reads the archive from piped stdin', async () => {
      const original = process.stdin;
      try {
        setStdin(Buffer.from(await zipBytes({ 'a.txt': 'from stdin' })));
        await runBin('bin-extract', []);
        expect(Buffer.concat(stdout).toString('utf8')).toBe('from stdin');
      } finally {
        Object.defineProperty(process, 'stdin', { value: original, configurable: true });
      }
    });

    it('reports an unreadable archive and exits 1', async () => {
      const bad = path.join(tmp, 'bad.zip');
      fs.writeFileSync(bad, 'this is not a zip file');

      await runBin('bin-extract', [bad]);

      expect(exitCodes).toContain(1);
      expect(stderr.join('\n')).toContain('Extract Error:');
    });
  });

  describe('compress', () => {
    it('prints usage and exits 0 for --help', async () => {
      await runBin('bin-compress', ['-h']);
      expect(exitCodes[0]).toBe(0);
      expect(stderr.join('\n')).toContain('Usage: compress');
    });

    it('compresses files into the --out archive, which extracts back to the inputs', async () => {
      const a = path.join(tmp, 'a.txt');
      const b = path.join(tmp, 'b.txt');
      fs.writeFileSync(a, 'first');
      fs.writeFileSync(b, 'second');
      const out = path.join(tmp, 'bundle.zip');

      await runBin('bin-compress', [a, b, '-o', out, '-l', '9']);

      expect(stderr.join('\n')).toContain(`Created archive at ${out}`);
      const files = await extract({ archiveBuffer: fs.readFileSync(out).buffer.slice(0) as ArrayBuffer });
      expect(files.map((f) => [f.path, f.content]).sort()).toEqual([
        ['a.txt', 'first'],
        ['b.txt', 'second'],
      ]);
    });

    it('writes the archive to stdout when no --out is given', async () => {
      const a = path.join(tmp, 'a.txt');
      fs.writeFileSync(a, 'to stdout');

      await runBin('bin-compress', [a]);

      const bytes = Buffer.concat(stdout);
      expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    });

    it('rejects directories', async () => {
      await runBin('bin-compress', [tmp]);
      expect(exitCodes[0]).toBe(1);
      expect(stderr.join('\n')).toContain('Directory archiving not supported yet');
    });

    it('errors when stdin is a TTY and no files were given', async () => {
      setStdin(null);
      await runBin('bin-compress', []);
      expect(exitCodes[0]).toBe(1);
      expect(stderr.join('\n')).toContain('Must provide files to archive or pipe input via stdin');
    });

    it('archives piped stdin as "piped-content"', async () => {
      const original = process.stdin;
      try {
        setStdin(Buffer.from('piped data'));
        const out = path.join(tmp, 'piped.zip');
        await runBin('bin-compress', ['-o', out]);

        const files = await extract({ archiveBuffer: fs.readFileSync(out).buffer.slice(0) as ArrayBuffer });
        expect(files).toEqual([expect.objectContaining({ path: 'piped-content', content: 'piped data' })]);
      } finally {
        Object.defineProperty(process, 'stdin', { value: original, configurable: true });
      }
    });

    it('reports a missing input file and exits 1', async () => {
      await runBin('bin-compress', [path.join(tmp, 'missing.txt')]);
      expect(exitCodes).toContain(1);
      expect(stderr.join('\n')).toContain('Compress Error:');
    });
  });
});
