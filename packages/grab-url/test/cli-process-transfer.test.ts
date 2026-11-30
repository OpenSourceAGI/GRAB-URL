/**
 * @file cli-process-transfer.test.ts
 * @description Tests for the child-process transfer drivers, run against small
 * fake `aria2c` / `yt-dlp` executables (POSIX shell scripts) so the real
 * spawn → stream → parse → report pipeline is exercised without either tool
 * being installed:
 *   - transfer/aria2-transfer.ts  (findAria2, runAria2Transfer)
 *   - transfer/ytdlp-transfer.ts  (runYtDlpTransfer, probeYtDlp, runYtDlpDownload)
 *   - transfer/ytdlp-binary.ts    (findYtDlp env/managed/missing tiers, naming helpers)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
    findAria2, runAria2Transfer,
} from '../../grab-url-cli/src/transfer/aria2-transfer.ts';
import {
    runYtDlpTransfer, probeYtDlp, runYtDlpDownload,
} from '../../grab-url-cli/src/transfer/ytdlp-transfer.ts';
import {
    findYtDlp, probeYtDlp as probeYtDlpVersion, ytDlpExecutableName, ytDlpBinaryNames,
    hostTargetTriple, managedBinDirectory, bundledSearchDirectories, ytDlpInstallHint,
} from '../../grab-url-cli/src/transfer/ytdlp-binary.ts';
import { setCancelInProgress } from '../../grab-url-cli/src/cancel-state.ts';

const posix = process.platform !== 'win32';
const describePosix = posix ? describe : describe.skip;

let tmp: string;
let logSpy: ReturnType<typeof vi.spyOn>;
const logged = () => logSpy.mock.calls.flat().join('\n');
const envBackup = { ...process.env };

/** Write an executable shell script and return its path. */
function script(name: string, body: string): string {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
}

beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grab-proc-'));
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(() => {
    setCancelInProgress(false);
    vi.restoreAllMocks();
    process.env = { ...envBackup };
    fs.rmSync(tmp, { recursive: true, force: true });
});

// ─── aria2c ───────────────────────────────────────────────────────────────────

const ARIA2_VERSION = `echo "aria2 version 1.37.0"; echo "Enabled Features: BitTorrent, HTTPS, SFTP"`;

function fakeAria2(body: string): string {
    return script('aria2c', `if [ "$1" = "--version" ]; then ${ARIA2_VERSION}; exit 0; fi\n${body}`);
}

describePosix('aria2 — findAria2()', () => {
    it('returns path, version and features of a working binary', () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2('exit 0');
        expect(findAria2()).toEqual({
            path: process.env.GRAB_ARIA2_PATH,
            version: '1.37.0',
            features: ['BitTorrent', 'HTTPS', 'SFTP'],
        });
    });

    it('reports "unknown" when the version banner is unparseable', () => {
        process.env.GRAB_ARIA2_PATH = script('aria2c', 'echo hello');
        expect(findAria2()).toMatchObject({ version: 'unknown', features: [] });
    });

    it('returns null for a missing binary or a non-zero --version', () => {
        process.env.GRAB_ARIA2_PATH = path.join(tmp, 'nope');
        expect(findAria2()).toBeNull();
        process.env.GRAB_ARIA2_PATH = script('broken', 'exit 3');
        expect(findAria2()).toBeNull();
    });
});

describePosix('aria2 — runAria2Transfer()', () => {
    const outDir = () => path.join(tmp, 'out');

    it('rejects targets that are not aria2 transfers', async () => {
        await expect(runAria2Transfer('https://x.com/a.zip')).rejects.toThrow('Not an aria2 target');
    });

    it('explains how to install aria2c when it is missing', async () => {
        process.env.GRAB_ARIA2_PATH = path.join(tmp, 'absent');
        await expect(runAria2Transfer('magnet:?xt=urn:btih:abc', { dir: outDir() }))
            .rejects.toThrow(/aria2c is required for magnet transfers/);
    });

    it('refuses a build without the needed protocol support', async () => {
        process.env.GRAB_ARIA2_PATH = script(
            'aria2c',
            'if [ "$1" = "--version" ]; then echo "aria2 version 1.0"; echo "Enabled Features: HTTPS"; exit 0; fi',
        );
        await expect(runAria2Transfer('sftp://h/f.bin', { dir: outDir() })).rejects.toThrow(/no SFTP support/);
        await expect(runAria2Transfer('magnet:?xt=urn:btih:abc', { dir: outDir() }))
            .rejects.toThrow(/no BitTorrent support/);
    });

    it('fails clearly when the output directory cannot be created', async () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2('exit 0');
        const blocker = path.join(tmp, 'blocker');
        fs.writeFileSync(blocker, '');
        await expect(runAria2Transfer('sftp://h/f.bin', { dir: path.join(blocker, 'sub') }))
            .rejects.toThrow(/Could not create output directory/);
    });

    it('streams progress, collects the saved path and reports success', async () => {
        const argvFile = path.join(tmp, 'argv.txt');
        process.env.GRAB_ARIA2_PATH = fakeAria2(`
printf '%s\\n' "$@" > "${argvFile}"
printf '[#abc123 1048576/4194304(25%%) CN:4 DL:524288 ETA:6s]\\r'
printf '[#abc123 4194304/4194304(100%%) CN:4 DL:0]\\n'
echo "Download Results:"
echo "abc123|OK  |   512KiB/s|/downloads/archive.tar.gz"
exit 0`);
        const onChild = vi.fn();

        await runAria2Transfer('sftp://user:secret@host/archive.tar.gz', { dir: outDir(), connections: 2 }, {
            isPaused: () => false, onChild,
        });

        const text = logged();
        expect(text).toContain('sftp via aria2c 1.37.0: archive.tar.gz');
        expect(text).toContain('Transfer completed!');
        expect(text).toContain('/downloads/archive.tar.gz');
        expect(text).toContain('Total:');
        expect(fs.existsSync(outDir())).toBe(true);
        // child handle is published, then cleared.
        expect(onChild).toHaveBeenCalledTimes(2);
        expect(onChild.mock.calls[0][0]).toBeTruthy();
        expect(onChild.mock.calls[1][0]).toBeNull();
        const argv = fs.readFileSync(argvFile, 'utf8');
        expect(argv).toContain(`--dir=${outDir()}`);
        expect(argv).toContain('--split=2');
        expect(argv).toContain('sftp://user:secret@host/archive.tar.gz');
    });

    it('shows the seeder count for torrents and handles a seeding readout', async () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2(`
echo "[#aa11 0B/0B(0%) CN:1 SD:3 DL:0B]" >&2
echo "[#aa11 SEED(1.0) CN:2 SD:5 UL:10KiB]"
exit 0`);
        await runAria2Transfer('./some.torrent', { dir: outDir(), seed: true });
        expect(logged()).toContain('torrent via aria2c');
        expect(logged()).toContain('Transfer completed!');
    });

    it('throws with the mapped reason and surfaces the causal messages on failure', async () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2(`
echo "some banner line"
echo "Exception: connect to sftp://user:hunter2@host failed -> refused" >&2
exit 6`);
        await expect(runAria2Transfer('sftp://user:hunter2@host/f.bin', { dir: outDir() }))
            .rejects.toThrow('aria2c network problem');
        const text = logged();
        expect(text).toContain('refused');
        // Credentials are redacted before they reach the console.
        expect(text).not.toContain('hunter2');
        expect(text).not.toContain('Progress saved by aria2c');
    });

    it('hints at resuming after exit 7', async () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2('exit 7');
        await expect(runAria2Transfer('magnet:?xt=urn:btih:abc', { dir: outDir() }))
            .rejects.toThrow('stopped with unfinished downloads');
        expect(logged()).toContain('Run the same command to resume');
    });

    it('throws quietly (no hints) when the failure is a user cancel', async () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2('echo "Exception: x" >&2; exit 7');
        setCancelInProgress(true);
        await expect(runAria2Transfer('magnet:?xt=urn:btih:abc', { dir: outDir() }))
            .rejects.toThrow('aria2c stopped with unfinished downloads');
        expect(logged()).not.toContain('Run the same command');
        expect(logged()).not.toContain('Exception');
    });

    it('SIGSTOPs the child while the transfer is paused', async () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2('sleep 1; exit 0');
        const kills: string[] = [];
        let pid = 0;
        const onChild = vi.fn((child: any) => {
            if (!child) return;
            pid = child.pid;
            const real = child.kill.bind(child);
            child.kill = (sig: string) => { kills.push(sig); return real(sig); };
        });
        const run = runAria2Transfer('magnet:?xt=urn:btih:abc', { dir: outDir() }, {
            isPaused: () => true, onChild,
        });
        await vi.waitFor(() => expect(kills).toContain('SIGSTOP'), { timeout: 2000 });
        // Let the stopped child finish so the transfer promise settles.
        process.kill(pid, 'SIGCONT');
        await run;
    }, 10000);

    it('reports a child killed by a signal and hints at resuming', async () => {
        process.env.GRAB_ARIA2_PATH = fakeAria2('kill -9 $$');
        await expect(runAria2Transfer('magnet:?xt=urn:btih:abc', { dir: outDir() }))
            .rejects.toThrow('aria2c terminated by signal');
        expect(logged()).toContain('Run the same command to resume');
    });
});

// ─── yt-dlp ───────────────────────────────────────────────────────────────────

function fakeYtDlp(body: string, version = '2025.01.15'): string {
    return script('yt-dlp', `if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi\n${body}`);
}

const PROGRESS = (status: string, dl: number, total: number | string, speed: number | string, eta: number | string, fi: string | number = 'NA', fc: string | number = 'NA') =>
    `@GRAB@${status}|${dl}|${total}|NA|${speed}|${eta}|${fi}|${fc}`;

describePosix('yt-dlp — runYtDlpTransfer()', () => {
    const outDir = () => path.join(tmp, 'media');
    const target = 'https://www.youtube.com/watch?v=abc123';

    it('explains how to install yt-dlp when it is missing', async () => {
        process.env.GRAB_YTDLP_PATH = path.join(tmp, 'absent');
        process.env.GRAB_YTDLP_DIR = path.join(tmp, 'no-managed');
        process.env.PATH = path.join(tmp, 'empty-path');
        await expect(runYtDlpTransfer(target, { dir: outDir() })).rejects.toThrow(/yt-dlp is required for youtube/);
    });

    it('rejects schemes yt-dlp cannot speak', async () => {
        await expect(runYtDlpTransfer('magnet:?xt=urn:btih:abc')).rejects.toThrow(/needs an http\(s\) URL/);
    });

    it('fails clearly when the output directory cannot be created', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('exit 0');
        const blocker = path.join(tmp, 'blocker');
        fs.writeFileSync(blocker, '');
        await expect(runYtDlpTransfer(target, { dir: path.join(blocker, 'x') }))
            .rejects.toThrow(/Could not create output directory/);
    });

    it('mirrors progress and reports the saved file', async () => {
        const dest = path.join(outDir(), 'Video [abc123].mp4');
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`
echo "[youtube] abc123: Downloading webpage"
echo "[download] Destination: ${dest}"
echo "${PROGRESS('downloading', 1000, 4000, 500, 6)}"
printf '%s\\r' "${PROGRESS('downloading', 4000, 4000, 900, 0)}"
echo "${PROGRESS('finished', 4000, 4000, 'NA', 0)}"
exit 0`);
        const onChild = vi.fn();
        await runYtDlpTransfer(target, { dir: outDir() }, { isPaused: () => false, onChild });
        const text = logged();
        expect(text).toContain('youtube.com via yt-dlp 2025.01.15');
        expect(text).toContain('Download completed!');
        expect(text).toContain(dest);
        expect(text).toContain('Total:');
        expect(onChild).toHaveBeenLastCalledWith(null);
    });

    it('counts a second stream (video+audio) and reports the merged file only', async () => {
        const merged = path.join(outDir(), 'merged.mkv');
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`
echo "[download] Destination: ${outDir()}/video.f137.mp4"
echo "${PROGRESS('downloading', 3000, 3000, 100, 0, 2, 5)}"
echo "[download] Destination: ${outDir()}/audio.f140.m4a"
echo "${PROGRESS('downloading', 500, 1000, 100, 1)}"
echo '[Merger] Merging formats into "${merged}"'
exit 0`);
        await runYtDlpTransfer(target, { dir: outDir() });
        const text = logged();
        expect(text).toContain('Download merged and completed!');
        expect(text).toContain(merged);
        expect(text).not.toContain('video.f137.mp4');
    });

    it('lists the causal messages and a resume hint when yt-dlp exits 1', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`
echo "[youtube] some info"
echo "ERROR: Video unavailable" >&2
echo "just some stray line" >&2
exit 1`);
        await expect(runYtDlpTransfer(target, { dir: outDir() })).rejects.toThrow(/yt-dlp download failed/);
        const text = logged();
        expect(text).toContain('ERROR: Video unavailable');
        expect(text).not.toContain('stray line');
        expect(text).toContain('.part files');
    });

    it('falls back to the raw messages when none look causal', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('echo "something odd" >&2; exit 2');
        await expect(runYtDlpTransfer(target, { dir: outDir() })).rejects.toThrow('bad command-line option');
        expect(logged()).toContain('something odd');
        expect(logged()).not.toContain('.part files');
    });

    it('throws quietly on a user cancel', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('echo "ERROR: x" >&2; exit 1');
        setCancelInProgress(true);
        await expect(runYtDlpTransfer(target, { dir: outDir() })).rejects.toThrow(/yt-dlp download failed/);
        expect(logged()).not.toContain('ERROR: x');
    });
});

describePosix('yt-dlp — probeYtDlp()', () => {
    it('returns null when yt-dlp is not installed', () => {
        process.env.GRAB_YTDLP_PATH = path.join(tmp, 'absent');
        process.env.GRAB_YTDLP_DIR = path.join(tmp, 'no-managed');
        process.env.PATH = path.join(tmp, 'empty-path');
        expect(probeYtDlp('https://x.com/v')).toBeNull();
    });

    it('maps the dumped JSON onto the metadata fields', () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(
            `echo '{"id":"abc","title":"T","ext":"mp4","duration":12.5,"channel":"Chan"}'`,
        );
        expect(probeYtDlp('https://x.com/v')).toEqual({
            id: 'abc', title: 'T', ext: 'mp4', duration: 12.5, uploader: 'Chan',
        });
    });

    it('prefers uploader over channel and defaults missing fields', () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`echo '{"uploader":"U","channel":"C"}'`);
        expect(probeYtDlp('https://x.com/v')).toEqual({ id: '', title: '', ext: '', duration: 0, uploader: 'U' });
    });

    it('treats playlists, empty output, bad JSON and failures as "no video"', () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`echo '{"_type":"playlist","entries":[]}'`);
        expect(probeYtDlp('https://x.com/p')).toBeNull();
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('exit 0');
        expect(probeYtDlp('https://x.com/p')).toBeNull();
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('echo "not json"');
        expect(probeYtDlp('https://x.com/p')).toBeNull();
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('echo "{}"; exit 1');
        expect(probeYtDlp('https://x.com/p')).toBeNull();
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('echo "null"');
        expect(probeYtDlp('https://x.com/p')).toBeNull();
    });
});

describePosix('yt-dlp — runYtDlpDownload()', () => {
    const target = 'https://x.com/watch/1';

    it('errors when yt-dlp is missing', async () => {
        process.env.GRAB_YTDLP_PATH = path.join(tmp, 'absent');
        process.env.GRAB_YTDLP_DIR = path.join(tmp, 'no-managed');
        process.env.PATH = path.join(tmp, 'empty-path');
        await expect(runYtDlpDownload(target, { dir: tmp })).rejects.toThrow(/yt-dlp not found/);
    });

    it('fails clearly when the output directory cannot be created', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('exit 0');
        const blocker = path.join(tmp, 'blocker');
        fs.writeFileSync(blocker, '');
        await expect(runYtDlpDownload(target, { dir: path.join(blocker, 'x') }))
            .rejects.toThrow(/Could not create output directory/);
    });

    it('returns only the printed files that exist, and strips progress flags', async () => {
        const real = path.join(tmp, 'saved.mp4');
        fs.writeFileSync(real, 'x');
        const argvFile = path.join(tmp, 'argv.txt');
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`
printf '%s\\n' "$@" > "${argvFile}"
echo "${real}"
echo "${path.join(tmp, 'ghost.mp4')}"
printf '${real}'
exit 0`);
        const files = await runYtDlpDownload(target, { dir: tmp });
        expect(files).toEqual([real, real]);
        const argv = fs.readFileSync(argvFile, 'utf8').split('\n');
        expect(argv).toContain('--print');
        expect(argv).toContain('after_move:filepath');
        expect(argv).not.toContain('--progress');
        expect(argv).not.toContain('--progress-template');
        expect(argv.some((a) => a.startsWith('download:@GRAB@'))).toBe(false);
        expect(argv[argv.length - 2]).toBe(target);
    });

    it('throws the last ERROR line when yt-dlp fails', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('echo "ERROR: first" >&2; echo "ERROR: Private video" >&2; exit 1');
        await expect(runYtDlpDownload(target, { dir: tmp })).rejects.toThrow('ERROR: Private video');
    });

    it('falls back to the exit-code description when no ERROR line was printed', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp('echo "meh" >&2; exit 101');
        await expect(runYtDlpDownload(target, { dir: tmp })).rejects.toThrow(/stopped early/);
    });

    it('flushes a final unterminated stderr line into the error', async () => {
        process.env.GRAB_YTDLP_PATH = fakeYtDlp(`printf 'ERROR: no newline' >&2; exit 1`);
        await expect(runYtDlpDownload(target, { dir: tmp })).rejects.toThrow('ERROR: no newline');
    });
});

// ─── ytdlp-binary ─────────────────────────────────────────────────────────────

describe('ytdlp-binary — naming helpers', () => {
    it('ytDlpExecutableName() adds .exe only on Windows', () => {
        expect(ytDlpExecutableName('win32')).toBe('yt-dlp.exe');
        expect(ytDlpExecutableName('linux')).toBe('yt-dlp');
        expect(ytDlpExecutableName('darwin')).toBe('yt-dlp');
    });

    it('hostTargetTriple() builds Rust target triples and rejects unknown hosts', () => {
        expect(hostTargetTriple('linux', 'x64')).toBe('x86_64-unknown-linux-gnu');
        expect(hostTargetTriple('darwin', 'arm64')).toBe('aarch64-apple-darwin');
        expect(hostTargetTriple('win32', 'ia32')).toBe('i686-pc-windows-msvc');
        expect(hostTargetTriple('linux', 'mips')).toBeNull();
        expect(hostTargetTriple('freebsd', 'x64')).toBeNull();
    });

    it('ytDlpBinaryNames() lists the installed name then the sidecar name', () => {
        expect(ytDlpBinaryNames('linux', 'x64')).toEqual(['yt-dlp', 'yt-dlp-x86_64-unknown-linux-gnu']);
        expect(ytDlpBinaryNames('win32', 'x64')).toEqual(['yt-dlp.exe', 'yt-dlp-x86_64-pc-windows-msvc.exe']);
        expect(ytDlpBinaryNames('freebsd', 'x64')).toEqual(['yt-dlp']);
    });

    it('managedBinDirectory() honours GRAB_YTDLP_DIR and defaults under the home dir', () => {
        process.env.GRAB_YTDLP_DIR = '/custom/bin';
        expect(managedBinDirectory()).toBe('/custom/bin');
        delete process.env.GRAB_YTDLP_DIR;
        expect(managedBinDirectory()).toBe(path.join(os.homedir(), '.grab-url', 'bin'));
    });

    it('bundledSearchDirectories() puts Tauri and AppImage locations in the list', () => {
        process.env.TAURI_RESOURCE_DIR = '/res';
        process.env.APPDIR = '/app';
        const dirs = bundledSearchDirectories();
        expect(dirs.slice(0, 2)).toEqual(['/res', path.join('/res', 'binaries')]);
        expect(dirs).toContain(path.join('/app', 'usr', 'bin'));
        expect(dirs).toContain(path.dirname(process.execPath));
    });

    it('bundledSearchDirectories() omits the optional sources when unset', () => {
        delete process.env.TAURI_RESOURCE_DIR;
        delete process.env.APPDIR;
        const dirs = bundledSearchDirectories();
        expect(dirs).not.toContain('/res');
        expect(dirs).not.toContain(path.join('/app', 'usr', 'bin'));
    });

    it('ytDlpInstallHint() always suggests the grab-url installer', () => {
        expect(ytDlpInstallHint()).toContain('npx grab-url --install-ytdlp');
    });
});

describePosix('ytdlp-binary — findYtDlp() / probeYtDlp()', () => {
    const isolate = () => {
        process.env.GRAB_YTDLP_DIR = path.join(tmp, 'managed');
        process.env.PATH = path.join(tmp, 'empty-path');
        delete process.env.GRAB_YTDLP_PATH;
        delete process.env.TAURI_RESOURCE_DIR;
        delete process.env.APPDIR;
    };

    it('probeYtDlp() returns the first line of --version or null', () => {
        expect(probeYtDlpVersion(fakeYtDlp('exit 0', '2024.03.10'))).toBe('2024.03.10');
        expect(probeYtDlpVersion(script('other', 'echo "custom build"; echo second'))).toBe('custom build');
        expect(probeYtDlpVersion(script('empty', 'exit 0'))).toBe('unknown');
        expect(probeYtDlpVersion(script('bad', 'exit 4'))).toBeNull();
        expect(probeYtDlpVersion(path.join(tmp, 'absent'))).toBeNull();
    });

    it('prefers GRAB_YTDLP_PATH', () => {
        isolate();
        const bin = fakeYtDlp('exit 0', '2025.02.02');
        process.env.GRAB_YTDLP_PATH = bin;
        expect(findYtDlp()).toEqual({ path: bin, version: '2025.02.02', source: 'env' });
    });

    it('falls through a broken env path to the managed copy', () => {
        isolate();
        process.env.GRAB_YTDLP_PATH = path.join(tmp, 'absent');
        const managedDir = path.join(tmp, 'managed');
        fs.mkdirSync(managedDir);
        const managed = path.join(managedDir, ytDlpExecutableName());
        fs.writeFileSync(managed, '#!/bin/sh\necho 2024.12.12\n', { mode: 0o755 });
        expect(findYtDlp()).toEqual({ path: managed, version: '2024.12.12', source: 'managed' });
    });

    it('finds a bundled sidecar next to TAURI_RESOURCE_DIR', () => {
        isolate();
        const res = path.join(tmp, 'resources');
        fs.mkdirSync(res);
        const bundled = path.join(res, ytDlpBinaryNames()[0]);
        fs.writeFileSync(bundled, '#!/bin/sh\necho 2024.11.11\n', { mode: 0o755 });
        process.env.TAURI_RESOURCE_DIR = res;
        expect(findYtDlp()).toEqual({ path: bundled, version: '2024.11.11', source: 'bundled' });
    });

    it('skips a managed binary that cannot run and finally returns null', () => {
        isolate();
        const managedDir = path.join(tmp, 'managed');
        fs.mkdirSync(managedDir);
        fs.writeFileSync(path.join(managedDir, ytDlpExecutableName()), '#!/bin/sh\nexit 9\n', { mode: 0o755 });
        expect(findYtDlp()).toBeNull();
    });

    it('uses a yt-dlp found on PATH', () => {
        isolate();
        const binDir = path.join(tmp, 'pathbin');
        fs.mkdirSync(binDir);
        fs.writeFileSync(path.join(binDir, 'yt-dlp'), '#!/bin/sh\necho 2023.01.01\n', { mode: 0o755 });
        process.env.PATH = binDir;
        expect(findYtDlp()).toEqual({ path: 'yt-dlp', version: '2023.01.01', source: 'path' });
    });
});
