/**
 * @file cli-transfer.test.ts
 * @description Integration-style tests for the HTTP transfer engines, run
 * against a throwaway local HTTP server (no network access needed):
 *   - transfer/resume-state.ts          (checkServerSupport against a live server)
 *   - transfer/single-file-transfer.ts  (fresh download, resume, failures, cancel)
 *   - transfer/multi-file-transfer.ts   (batch download, partial failure, add-to-bar)
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

import { checkServerSupport } from '../../grab-url-cli/src/transfer/resume-state.ts';
import { downloadFile, type SingleDownloadContext } from '../../grab-url-cli/src/transfer/single-file-transfer.ts';
import {
    downloadMultipleFiles, addFileToMultiBar, type MultiDownloadContext, type Download,
} from '../../grab-url-cli/src/transfer/multi-file-transfer.ts';
import { setCancelInProgress } from '../../grab-url-cli/src/cancel-state.ts';

// ─── Local test server ────────────────────────────────────────────────────────

const BODY = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7) % 251));
const ETAG = '"v1"';

let server: http.Server;
let base: string;
let requests: Array<{ method: string; url: string; range?: string }>;

beforeAll(async () => {
    server = http.createServer((req, res) => {
        requests.push({ method: req.method!, url: req.url!, range: req.headers.range });
        const url = new URL(req.url!, 'http://x');

        if (url.pathname === '/missing') { res.writeHead(404).end(); return; }
        if (url.pathname === '/head-only-fails') {
            if (req.method === 'HEAD') { res.writeHead(500).end(); return; }
        }

        const ranges = url.pathname !== '/no-ranges' && url.pathname !== '/no-length';
        const headers: Record<string, string | number> = { etag: ETAG, 'last-modified': 'Mon, 01 Jan 2024 00:00:00 GMT' };
        if (ranges) headers['accept-ranges'] = 'bytes';

        let body = BODY;
        let status = 200;
        const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
        if (m && ranges) {
            body = BODY.subarray(Number(m[1]));
            status = 206;
        }
        if (url.pathname !== '/no-length') headers['content-length'] = body.length;
        res.writeHead(status, headers);
        if (req.method === 'HEAD') { res.end(); return; }
        // Two chunks so the stream loop runs more than once.
        const mid = Math.floor(body.length / 2);
        res.write(body.subarray(0, mid));
        setTimeout(() => res.end(body.subarray(mid)), 5);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }));

let tmp: string;
let logSpy: ReturnType<typeof vi.spyOn>;
let errSpy: ReturnType<typeof vi.spyOn>;
const logged = () => logSpy.mock.calls.flat().join('\n');

beforeEach(() => {
    requests = [];
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grab-xfer-'));
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(() => {
    setCancelInProgress(false);
    vi.restoreAllMocks();
    fs.rmSync(tmp, { recursive: true, force: true });
});

const stateFor = (out: string) => path.join(tmp, path.basename(out) + '.download-state');

function singleCtx(over: Partial<SingleDownloadContext> = {}): SingleDownloadContext {
    return {
        isPaused: false,
        progressBar: null,
        setupKeyboard: vi.fn(),
        stateFilePath: stateFor,
        abortController: null,
        ...over,
    };
}

function multiCtx(over: Partial<MultiDownloadContext> = {}): MultiDownloadContext {
    const ctx: MultiDownloadContext = {
        isPaused: false,
        multiBar: null,
        abortControllers: [],
        setupKeyboard: vi.fn(),
        stateFilePath: stateFor,
        pushAbortController: (c) => { ctx.abortControllers.push(c); },
        ...over,
    };
    return ctx;
}

// ─── checkServerSupport (live) ────────────────────────────────────────────────

describe('resume-state — checkServerSupport() against a live server', () => {
    it('reads size, validators and range support from the HEAD response', async () => {
        const info = await checkServerSupport(`${base}/file.bin`);
        expect(info).toMatchObject({
            supportsResume: true,
            totalSize: BODY.length,
            etag: ETAG,
            lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT',
        });
        expect(info.headers).not.toBeNull();
        expect(requests[0].method).toBe('HEAD');
    });

    it('reports no resume support without Accept-Ranges', async () => {
        expect((await checkServerSupport(`${base}/no-ranges`)).supportsResume).toBe(false);
    });

    it('falls back to a blank ServerInfo and warns on an HTTP error', async () => {
        const info = await checkServerSupport(`${base}/missing`);
        expect(info).toEqual({ supportsResume: false, totalSize: 0, lastModified: null, etag: null, headers: null });
        expect(logged()).toContain('Could not check server resume support');
    });

    it('honours an already-aborted signal', async () => {
        const ac = new AbortController();
        ac.abort();
        const info = await checkServerSupport(`${base}/file.bin`, ac.signal);
        expect(info.headers).toBeNull();
    });
});

// ─── Single-file transfer ─────────────────────────────────────────────────────

describe('single-file-transfer — downloadFile()', () => {
    it('downloads a file, cleans up the temp + state files and announces the result', async () => {
        const out = path.join(tmp, 'a.bin');
        const ctx = singleCtx();
        await downloadFile(`${base}/a.bin`, out, ctx);

        expect(fs.readFileSync(out).equals(BODY)).toBe(true);
        expect(fs.existsSync(out + '.tmp')).toBe(false);
        expect(fs.existsSync(stateFor(out))).toBe(false);
        expect(ctx.setupKeyboard).toHaveBeenCalledTimes(1);
        expect(ctx.progressBar).not.toBeNull();
        const text = logged();
        expect(text).toContain('Download completed!');
        expect(text).toContain(out);
        expect(text).toContain('File size:');
        expect(text).not.toContain('Resumed from');
    });

    it('warns when the server sends no Content-Length', async () => {
        const out = path.join(tmp, 'nl.bin');
        await downloadFile(`${base}/no-length`, out, singleCtx());
        expect(fs.readFileSync(out).equals(BODY)).toBe(true);
        expect(logged()).toContain('Content-Length not provided');
    });

    it('overwrites an existing destination file', async () => {
        const out = path.join(tmp, 'a.bin');
        fs.writeFileSync(out, 'stale');
        await downloadFile(`${base}/a.bin`, out, singleCtx());
        expect(fs.readFileSync(out).equals(BODY)).toBe(true);
    });

    it('resumes from a matching partial file using a Range request', async () => {
        const out = path.join(tmp, 'r.bin');
        const half = 1000;
        fs.writeFileSync(out + '.tmp', BODY.subarray(0, half));
        fs.writeFileSync(stateFor(out), JSON.stringify({
            url: `${base}/r.bin`, outputPath: out, totalSize: BODY.length, startByte: 0,
            lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT', etag: ETAG, timestamp: new Date().toISOString(),
        }));

        await downloadFile(`${base}/r.bin`, out, singleCtx());

        expect(fs.readFileSync(out).equals(BODY)).toBe(true);
        expect(requests.find((r) => r.method === 'GET')?.range).toBe(`bytes=${half}-`);
        expect(logged()).toContain('Resumed from');
        expect(logged()).toContain('This session');
    });

    it('discards a partial file whose validators no longer match and restarts', async () => {
        const out = path.join(tmp, 'c.bin');
        fs.writeFileSync(out + '.tmp', Buffer.alloc(500, 1));
        fs.writeFileSync(stateFor(out), JSON.stringify({
            url: `${base}/c.bin`, outputPath: out, totalSize: BODY.length, startByte: 0,
            lastModified: null, etag: '"old"', timestamp: new Date().toISOString(),
        }));

        await downloadFile(`${base}/c.bin`, out, singleCtx());

        expect(fs.readFileSync(out).equals(BODY)).toBe(true);
        expect(requests.find((r) => r.method === 'GET')?.range).toBeUndefined();
    });

    it('starts over when the server cannot resume', async () => {
        const out = path.join(tmp, 'n.bin');
        fs.writeFileSync(out + '.tmp', Buffer.alloc(500, 1));
        await downloadFile(`${base}/no-ranges`, out, singleCtx());
        expect(fs.readFileSync(out).equals(BODY)).toBe(true);
        expect(requests.find((r) => r.method === 'GET')?.range).toBeUndefined();
    });

    it('throws on an HTTP error, reports it and leaves no destination file', async () => {
        const out = path.join(tmp, 'm.bin');
        const ctx = singleCtx();
        await expect(downloadFile(`${base}/missing`, out, ctx)).rejects.toThrow('HTTP 404');
        expect(fs.existsSync(out)).toBe(false);
        expect(errSpy.mock.calls.flat().join('\n')).toContain('Download failed');
        expect(logged()).toContain('Partial download saved');
    });

    it('rethrows silently (no failure banner) while a cancel is in progress', async () => {
        setCancelInProgress(true);
        await expect(downloadFile(`${base}/missing`, path.join(tmp, 'x.bin'), singleCtx())).rejects.toThrow();
        expect(errSpy).not.toHaveBeenCalled();
    });

    it('tells the user the state was saved when the request is aborted', async () => {
        const out = path.join(tmp, 'ab.bin');
        const ctx = singleCtx();
        const p = downloadFile(`${base}/ab.bin`, out, ctx);
        // The controller is assigned synchronously, before the first await.
        ctx.abortController!.abort();
        await expect(p).rejects.toThrow();
        // checkServerSupport swallows the abort; the GET then fails with AbortError.
        expect(logged()).toContain('State saved. Run the same command to resume.');
    });

    it('waits while paused and finishes once resumed', async () => {
        const out = path.join(tmp, 'p.bin');
        const ctx = singleCtx({ isPaused: true });
        const p = downloadFile(`${base}/p.bin`, out, ctx);
        await new Promise((r) => setTimeout(r, 250));
        expect(fs.existsSync(out)).toBe(false);
        ctx.isPaused = false;
        await p;
        expect(fs.readFileSync(out).equals(BODY)).toBe(true);
    });
});

// ─── Multi-file transfer ──────────────────────────────────────────────────────

describe('multi-file-transfer — downloadMultipleFiles()', () => {
    const dl = (name: string, p = `/${name}`): Download => ({
        url: `${base}${p}`, outputPath: path.join(tmp, name), filename: name,
    });

    it('downloads several files concurrently and reports full success', async () => {
        const ctx = multiCtx();
        const downloads = [dl('one.bin'), dl('two.bin'), dl('three.bin')];
        await downloadMultipleFiles(downloads, ctx);

        for (const d of downloads) expect(fs.readFileSync(d.outputPath).equals(BODY)).toBe(true);
        expect(ctx.setupKeyboard).toHaveBeenCalledTimes(1);
        expect(ctx.abortControllers).toEqual([]);
        expect(logged()).toContain('Success: 3/3');
        expect(logged()).not.toContain('Failed:');
    });

    it('handles a single download without a master bar', async () => {
        const ctx = multiCtx();
        await downloadMultipleFiles([dl('solo.bin')], ctx);
        expect(fs.readFileSync(path.join(tmp, 'solo.bin')).equals(BODY)).toBe(true);
        expect(logged()).toContain('Success: 1/1');
    });

    it('reports failures per file while still finishing the rest', async () => {
        await downloadMultipleFiles([dl('good.bin'), dl('bad.bin', '/missing')], multiCtx());
        expect(fs.existsSync(path.join(tmp, 'good.bin'))).toBe(true);
        expect(fs.existsSync(path.join(tmp, 'bad.bin'))).toBe(false);
        const text = logged();
        expect(text).toContain('Failed: 1/2');
        expect(text).toContain('bad.bin: HTTP 404');
        expect(text).toContain('Success: 1/2');
    });

    it('stays quiet when the failures came from a user cancel', async () => {
        setCancelInProgress(true);
        await downloadMultipleFiles([dl('bad.bin', '/missing')], multiCtx());
        expect(logged()).not.toContain('Failed:');
        expect(logged()).not.toContain('Success:');
    });

    it('resumes a partial file with a Range request', async () => {
        const d = dl('resume.bin');
        fs.writeFileSync(d.outputPath + '.tmp', BODY.subarray(0, 700));
        fs.writeFileSync(stateFor(d.outputPath), JSON.stringify({
            url: d.url, outputPath: d.outputPath, totalSize: BODY.length, startByte: 0,
            lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT', etag: ETAG, timestamp: new Date().toISOString(),
        }));
        await downloadMultipleFiles([d], multiCtx());
        expect(fs.readFileSync(d.outputPath).equals(BODY)).toBe(true);
        expect(requests.find((r) => r.method === 'GET')?.range).toBe('bytes=700-');
    });

    it('rethrows and stops the bar when setup blows up', async () => {
        const ctx = multiCtx({ setupKeyboard: vi.fn(() => { throw new Error('no tty'); }) });
        await expect(downloadMultipleFiles([dl('x.bin')], ctx)).rejects.toThrow('no tty');
        expect(errSpy.mock.calls.flat().join('\n')).toContain('Batch download failed');
    });
});

describe('multi-file-transfer — addFileToMultiBar()', () => {
    it('adds a bar to a live multi-bar and downloads in the background', async () => {
        const bar = { setTotal: vi.fn(), update: vi.fn(), options: {}, total: 100 };
        const ctx = multiCtx({ multiBar: { create: vi.fn(() => bar) } });
        const out = path.join(tmp, 'late.bin');

        await addFileToMultiBar(`${base}/late.bin`, out, 'late.bin', ctx);
        await vi.waitFor(() => expect(fs.existsSync(out)).toBe(true));

        expect(ctx.multiBar.create).toHaveBeenCalledTimes(1);
        expect(fs.readFileSync(out).equals(BODY)).toBe(true);
        expect(bar.setTotal).toHaveBeenCalledWith(BODY.length);
        expect(ctx.abortControllers).toHaveLength(1);
    });

    it('reports a failed late download without throwing to the caller', async () => {
        const bar = { setTotal: vi.fn(), update: vi.fn(), options: {}, total: 100 };
        const ctx = multiCtx({ multiBar: { create: vi.fn(() => bar) } });
        await addFileToMultiBar(`${base}/missing`, path.join(tmp, 'nope.bin'), 'nope.bin', ctx);
        await vi.waitFor(() => expect(errSpy).toHaveBeenCalled());
        expect(errSpy.mock.calls.flat().join('\n')).toContain('nope.bin: HTTP 404');
        expect(bar.update).toHaveBeenCalledWith(100, expect.objectContaining({ spinner: '❌' }));
    });
});
