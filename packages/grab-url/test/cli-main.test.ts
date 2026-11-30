/**
 * @file cli-main.test.ts
 * @description End-to-end tests of the `grab-url` CLI entry point
 * (grab-url-cli/src/index.ts). The module only runs its command-line body when
 * it is the process entry script, so each test points `process.argv[1]` at the
 * source file and re-imports it with fresh module state — no production change
 * needed. Network traffic goes to a throwaway local HTTP server; aria2c and
 * yt-dlp are replaced with tiny fake executables; detaching to the background
 * is intercepted at `child_process.spawn`.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { fileURLToPath } from 'url';

const mocks = vi.hoisted(() => ({
    detachedSpawn: vi.fn(),
    installerSpawnSync: vi.fn(),
    archivePage: vi.fn(),
    reportArchive: vi.fn(),
}));

vi.mock('child_process', async (importOriginal) => {
    const actual = await importOriginal<typeof import('child_process')>();
    return {
        ...actual,
        // Only the detached background re-launch is faked; everything else
        // (version probes, fake aria2c/yt-dlp children) runs for real.
        spawn: (cmd: string, args: string[], opts: any) =>
            opts?.detached ? mocks.detachedSpawn(cmd, args, opts) : actual.spawn(cmd, args, opts),
        spawnSync: (cmd: string, args: string[], opts: any) =>
            args?.some((a) => String(a).endsWith('install-yt-dlp.mjs'))
                ? mocks.installerSpawnSync(cmd, args, opts)
                : actual.spawnSync(cmd, args, opts),
    };
});

vi.mock('../../grab-url-cli/src/page/archive-page.ts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../grab-url-cli/src/page/archive-page.ts')>()),
    archivePage: mocks.archivePage,
    reportArchive: mocks.reportArchive,
}));

const INDEX = fileURLToPath(new URL('../../grab-url-cli/src/index.ts', import.meta.url));
const posix = process.platform !== 'win32';

class ExitSignal extends Error {
    constructor(public code: number | undefined) { super(`exit ${code}`); }
}

// ─── Local server ─────────────────────────────────────────────────────────────

const FILE = Buffer.from(Array.from({ length: 2048 }, (_, i) => (i * 13) % 256));
let server: http.Server;
let base: string;

beforeAll(async () => {
    server = http.createServer((req, res) => {
        const url = new URL(req.url!, 'http://x');
        if (url.pathname === '/data') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ hello: 'world', q: url.searchParams.get('q') }));
        } else if (url.pathname === '/text') {
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.end('plain words');
        } else if (/\.(zip|bin)$/.test(url.pathname)) {
            res.writeHead(200, { 'content-length': FILE.length, 'accept-ranges': 'bytes' });
            if (req.method === 'HEAD') res.end(); else res.end(FILE);
        } else {
            res.writeHead(404).end();
        }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeAll(() => {
    savedRejectionListeners = process.listeners('unhandledRejection') as any;
    process.removeAllListeners('unhandledRejection');
    process.on('unhandledRejection', (reason, promise) => {
        if (reason instanceof ExitSignal) return;
        savedRejectionListeners.forEach((l) => l(reason, promise));
    });
});
afterAll(() => {
    process.removeAllListeners('unhandledRejection');
    savedRejectionListeners.forEach((l) => process.on('unhandledRejection', l as any));
});

afterAll(() => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }));

// ─── Harness ──────────────────────────────────────────────────────────────────

let savedRejectionListeners: Array<(...a: any[]) => void> = [];
let tmp: string;
let exitCalls: Array<number | undefined>;
let logSpy: ReturnType<typeof vi.spyOn>;
let errSpy: ReturnType<typeof vi.spyOn>;
const envBackup = { ...process.env };
const argvBackup = process.argv;
const logged = () => logSpy.mock.calls.flat().join('\n');
const errored = () => errSpy.mock.calls.flat().join('\n');

/**
 * Run the CLI with the given arguments. process.exit is replaced by a throw so
 * execution stops at the exit, as it would in a real process; the resulting
 * rejection of the CLI's async body is filtered out in `beforeAll` below.
 */
async function runCli(args: string[]) {
    process.argv = ['node', INDEX, ...args];
    vi.resetModules();
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
        exitCalls.push(code);
        throw new ExitSignal(code);
    }) as never);
    try {
        await import('../../grab-url-cli/src/index.ts');
    } catch (e) {
        if (!(e instanceof ExitSignal)) throw e;
    }
}

function script(name: string, body: string): string {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
}

beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grab-main-'));
    exitCalls = [];
    process.env.GRAB_DOWNLOAD_STATE_DIR = path.join(tmp, 'state');
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mocks.detachedSpawn.mockReset();
    mocks.installerSpawnSync.mockReset();
    mocks.archivePage.mockReset();
    mocks.reportArchive.mockReset();
});

afterEach(() => {
    // Each import of index.ts registers a SIGINT listener on non-TTY stdin.
    process.removeAllListeners('SIGINT');
    process.argv = argvBackup;
    process.env = { ...envBackup };
    vi.restoreAllMocks();
    fs.rmSync(tmp, { recursive: true, force: true });
});

// ─── Not the entry script ─────────────────────────────────────────────────────

describe('grab-url CLI — module import', () => {
    it('is inert when imported as a library and re-exports the public API', async () => {
        process.argv = ['node', '/somewhere/else.js'];
        vi.resetModules();
        const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new ExitSignal(code); }) as never);
        const lib = await import('../../grab-url-cli/src/index.ts');
        expect(exit).not.toHaveBeenCalled();
        for (const name of [
            'MultiColorFileDownloaderCLI', 'ArgParser', 'isFileUrl', 'runAria2Transfer', 'runYtDlpTransfer',
            'detachToBackground', 'archivePage', 'matchMediaDomain', 'titleToFolderName', 'buildApaCite',
        ]) {
            expect(lib, name).toHaveProperty(name);
        }
    });
});

// ─── Standalone commands ──────────────────────────────────────────────────────

describe('grab-url CLI — standalone commands', () => {
    it('--jobs lists running background jobs and exits 0', async () => {
        const jobs = path.join(tmp, 'state', 'jobs');
        fs.mkdirSync(jobs, { recursive: true });
        fs.writeFileSync(path.join(jobs, `${process.pid}.json`), JSON.stringify({
            pid: process.pid, urls: ['https://x.com/big.iso'], log: path.join(tmp, 'x.log'),
            cwd: tmp, started: new Date().toISOString(), reason: 'flag',
        }));
        await runCli(['--jobs']);
        expect(exitCalls).toEqual([0]);
        expect(logged()).toContain('1 background transfer:');
        expect(logged()).toContain('https://x.com/big.iso');
    });

    it('--jobs says so when nothing is running', async () => {
        await runCli(['--jobs']);
        expect(exitCalls).toEqual([0]);
        expect(logged()).toContain('No background transfers running.');
    });

    it('--install-ytdlp runs the bundled installer and mirrors its exit status', async () => {
        mocks.installerSpawnSync.mockReturnValue({ status: 3 });
        await runCli(['--install-ytdlp']);
        expect(exitCalls).toEqual([3]);
        const [cmd, args] = mocks.installerSpawnSync.mock.calls[0];
        expect(cmd).toBe(process.execPath);
        expect(args[0]).toMatch(/install-yt-dlp\.mjs$/);
        expect(args[1]).toBe('--force');
    });

    it('--install-ytdlp exits 1 when the installer reports no status', async () => {
        mocks.installerSpawnSync.mockReturnValue({ status: null });
        await runCli(['--install-ytdlp']);
        expect(exitCalls).toEqual([1]);
    });

    it('--background detaches immediately, reports the handoff and exits 0', async () => {
        mocks.detachedSpawn.mockReturnValue({ pid: 31337, unref: vi.fn() });
        const log = path.join(tmp, 'bg.log');
        await runCli(['https://example.com/big.iso', '--background', '--log', log]);

        expect(exitCalls).toEqual([0]);
        const [, args] = mocks.detachedSpawn.mock.calls[0];
        expect(args).toContain('--grab-background-child');
        expect(args).not.toContain('--background');
        expect(logged()).toContain('PID 31337');
        expect(logged()).toContain(log);
        const rec = JSON.parse(fs.readFileSync(path.join(tmp, 'state', 'jobs', '31337.json'), 'utf8'));
        expect(rec.reason).toBe('flag');
        expect(rec.urls).toEqual(['https://example.com/big.iso']);
    });

    it('--background exits 1 when the child cannot be spawned', async () => {
        mocks.detachedSpawn.mockImplementation(() => { throw new Error('nope'); });
        await runCli(['https://example.com/big.iso', '-b']);
        expect(exitCalls[0]).toBe(1);
        expect(errored()).toContain('Could not start background transfer');
    });
});

// ─── API mode ─────────────────────────────────────────────────────────────────

describe('grab-url CLI — API mode', () => {
    it('fetches JSON and saves it to the --output path', async () => {
        const out = path.join(tmp, 'res.json');
        await runCli([`${base}/data`, '-o', out, '--params', '{"q":"hi"}']);
        await vi.waitFor(() => expect(fs.existsSync(out)).toBe(true));
        const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
        expect(saved).toMatchObject({ hello: 'world', q: 'hi' });
        await vi.waitFor(() => expect(logged()).toContain('Saved to:'));
        expect(exitCalls).toEqual([]);
    });

    it('saves plain text bodies verbatim', async () => {
        const out = path.join(tmp, 'res.txt');
        await runCli([`${base}/text`, '-o', out]);
        await vi.waitFor(() => expect(fs.existsSync(out)).toBe(true));
        expect(fs.readFileSync(out, 'utf8')).toBe('plain words');
    });

    it('--no-save prints the response instead of writing a file', async () => {
        await runCli([`${base}/data`, '--no-save']);
        await vi.waitFor(() => expect(logged()).toContain('"hello": "world"'));
        expect(fs.readdirSync(tmp).filter((f) => f.startsWith('output'))).toEqual([]);
    });

    it('rejects --params that are not valid JSON', async () => {
        await expect(runCli([`${base}/data`, '--params', '{nope']))
            .rejects.toThrow('Invalid JSON in params');
    });
});

// ─── Download mode ────────────────────────────────────────────────────────────

describe('grab-url CLI — download mode', () => {
    it('downloads a single file URL into --dir and prints the file table', async () => {
        const dir = path.join(tmp, 'dl');
        await runCli([`${base}/pkg.zip`, '--dir', dir]);
        await vi.waitFor(() => expect(logged()).toContain('File Details:'), { timeout: 5000 });
        expect(fs.readFileSync(path.join(dir, 'pkg.zip')).equals(FILE)).toBe(true);
        expect(logged()).toContain('pkg.zip');
    });

    it('honours -o for the first URL and downloads several concurrently', async () => {
        const dir = path.join(tmp, 'dl');
        await runCli([`${base}/one.zip`, `${base}/two.bin`, '-d', dir, '-o', 'renamed.zip']);
        await vi.waitFor(() => expect(logged()).toContain('File Details:'), { timeout: 5000 });
        expect(fs.existsSync(path.join(dir, 'renamed.zip'))).toBe(true);
        expect(fs.existsSync(path.join(dir, 'two.bin'))).toBe(true);
        expect(logged()).toContain('Success: 2/2');
    });

    it('reports an unreadable file in the table instead of crashing', async () => {
        const dir = path.join(tmp, 'dl');
        await runCli([`${base}/gone.dat`, `${base}/pkg.zip`, '--dir', dir]);
        await vi.waitFor(() => expect(logged()).toContain('File Details:'), { timeout: 5000 });
        expect(logged()).toContain('Failed: 1/2');
        expect(logged()).toContain('Could not read');
    });
});

// ─── Page mode ────────────────────────────────────────────────────────────────

describe('grab-url CLI — --page mode', () => {
    it('archives each URL, passes the options through and exits 0', async () => {
        mocks.archivePage.mockResolvedValue({ folder: '/x' });
        await runCli(['https://a.com/post', '--page', '--no-video', '--video-format', 'best', '--lang', 'en, fr', '-o', 'My Post', '-d', tmp]);
        await vi.waitFor(() => expect(exitCalls).toEqual([0]));
        expect(mocks.archivePage).toHaveBeenCalledWith('https://a.com/post', {
            dir: tmp, folderName: 'My Post', skipVideo: true, videoFormat: 'best', languages: ['en', 'fr'],
        });
        expect(mocks.reportArchive).toHaveBeenCalledWith({ folder: '/x' });
    });

    it('only applies -o as a folder name for a single URL', async () => {
        mocks.archivePage.mockResolvedValue({});
        await runCli(['https://a.com/1', 'https://a.com/2', '-P', '-o', 'ignored']);
        await vi.waitFor(() => expect(exitCalls).toEqual([0]));
        expect(mocks.archivePage.mock.calls.map((c) => c[1].folderName)).toEqual([null, null]);
    });

    it('exits 1 and names the URL when an archive fails, but keeps going', async () => {
        mocks.archivePage
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValueOnce({});
        await runCli(['https://a.com/1', 'https://a.com/2', '--page']);
        await vi.waitFor(() => expect(exitCalls).toEqual([1]));
        expect(errored()).toContain('https://a.com/1: boom');
        expect(mocks.archivePage).toHaveBeenCalledTimes(2);
    });

    it('warns that sftp/torrent/magnet targets are ignored, and fails with nothing to archive', async () => {
        await runCli(['magnet:?xt=urn:btih:abc', '--page']);
        await vi.waitFor(() => expect(exitCalls).toEqual([1]));
        expect(logged()).toContain('ignored 1 sftp/torrent/magnet target(s)');
        expect(mocks.archivePage).not.toHaveBeenCalled();
    });
});

// ─── External engines ─────────────────────────────────────────────────────────

const describePosix = posix ? describe : describe.skip;

describePosix('grab-url CLI — aria2c and yt-dlp targets', () => {
    const fakeAria2 = (body: string) => script(
        'aria2c',
        `if [ "$1" = "--version" ]; then echo "aria2 version 1.37.0"; echo "Enabled Features: BitTorrent, SFTP"; exit 0; fi\n${body}`,
    );
    const fakeYtDlp = (body: string) => script(
        'yt-dlp',
        `if [ "$1" = "--version" ]; then echo 2025.01.15; exit 0; fi\n${body}`,
    );

    it('routes a magnet link to aria2c with the CLI options and exits 0', async () => {
        const argvFile = path.join(tmp, 'argv.txt');
        process.env.GRAB_ARIA2_PATH = fakeAria2(`printf '%s\\n' "$@" > "${argvFile}"; exit 0`);
        const dir = path.join(tmp, 'torrents');
        await runCli(['magnet:?xt=urn:btih:abc', '-d', dir, '--seed', '--aria2-args', '--max-tries=2 --timeout=9']);
        await vi.waitFor(() => expect(exitCalls).toEqual([0]), { timeout: 5000 });
        const argv = fs.readFileSync(argvFile, 'utf8').split('\n');
        expect(argv).toContain(`--dir=${dir}`);
        expect(argv).toContain('--seed-ratio=0.0');
        expect(argv).toContain('--max-tries=2');
        expect(argv).toContain('--timeout=9');
        expect(logged()).toContain('Transfer completed!');
    });

    it('reports a failed aria2c transfer and exits 1', async () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2('exit 3');
        await runCli(['sftp://u@h/f.bin', '-d', tmp]);
        await vi.waitFor(() => expect(exitCalls).toEqual([1]), { timeout: 5000 });
        expect(errored()).toContain('sftp transfer failed');
        expect(errored()).toContain('resource not found');
    });

    it('routes media-site URLs to yt-dlp and exits 0', async () => {
        const argvFile = path.join(tmp, 'ytargv.txt');
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`printf '%s\\n' "$@" > "${argvFile}"; exit 0`);
        await runCli(['https://www.youtube.com/watch?v=abc', '-d', tmp, '-f', 'best', '-a', 'mp3', '--playlist', '--ytdlp-args', '--limit-rate 1M']);
        await vi.waitFor(() => expect(exitCalls).toEqual([0]), { timeout: 5000 });
        const argv = fs.readFileSync(argvFile, 'utf8').split('\n');
        expect(argv).toContain('--yes-playlist');
        expect(argv).toContain('--extract-audio');
        expect(argv).toContain('mp3');
        expect(argv).toContain('--limit-rate');
        expect(logged()).toContain('Download completed!');
    });

    it('reports a failed yt-dlp download and exits 1', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('echo "ERROR: gone" >&2; exit 1');
        await runCli(['https://www.youtube.com/watch?v=abc', '-d', tmp]);
        await vi.waitFor(() => expect(exitCalls).toEqual([1]), { timeout: 5000 });
        expect(errored()).toContain('media download failed');
    });

    it('--ytdlp forces off-list URLs through yt-dlp, and --no-ytdlp beats it', async () => {
        const marker = path.join(tmp, 'ran.txt');
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`echo ran > "${marker}"; exit 0`);
        await runCli([`${base}/data`, '--ytdlp', '-d', tmp]);
        await vi.waitFor(() => expect(exitCalls).toEqual([0]), { timeout: 5000 });
        expect(fs.existsSync(marker)).toBe(true);

        fs.rmSync(marker);
        exitCalls.length = 0;
        process.removeAllListeners('SIGINT');
        await runCli([`${base}/text`, '--ytdlp', '--no-ytdlp', '--no-save']);
        await vi.waitFor(() => expect(logged()).toContain('plain words'));
        expect(fs.existsSync(marker)).toBe(false);
    });

    it('Ctrl+C without a TTY stops the child with SIGINT and exits 130', async () => {
        const marker = path.join(tmp, 'sigint.txt');
        process.env.GRAB_ARIA2_PATH = fakeAria2(
            `trap 'echo got-int > "${marker}"; exit 7' INT\nsleep 30 &\nwait`,
        );
        await runCli(['magnet:?xt=urn:btih:abc', '-d', tmp]);
        // Wait until the child exists (its readout banner is printed first).
        await vi.waitFor(() => expect(logged()).toContain('magnet via aria2c'), { timeout: 5000 });
        await new Promise((r) => setTimeout(r, 300));

        process.emit('SIGINT');
        await vi.waitFor(() => expect(exitCalls).toContain(130), { timeout: 8000 });
        expect(fs.readFileSync(marker, 'utf8')).toContain('got-int');
        expect(logged()).toContain('Transfer cancelled by user');
        // The abort-induced failure must not be reported as a transfer error.
        expect(errored()).not.toContain('transfer failed');
    }, 15000);
});
