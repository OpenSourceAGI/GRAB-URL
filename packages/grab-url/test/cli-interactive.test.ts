/**
 * @file cli-interactive.test.ts
 * @description Unit tests for the CLI's interactive/background plumbing:
 *   - keyboard-controls.ts  (stdin listener, URL prompt, URL helpers)
 *   - background.ts         (job registry, detaching, yes/no prompt)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock('child_process', async (importOriginal) => ({
    ...(await importOriginal<typeof import('child_process')>()),
    spawn: spawnMock,
}));

const questionAnswer = vi.hoisted(() => ({ value: '' }));
vi.mock('readline', () => {
    const createInterface = vi.fn(() => ({
        question: (_q: string, cb: (a: string) => void) => cb(questionAnswer.value),
        close: vi.fn(),
    }));
    return { default: { createInterface }, createInterface };
});

import {
    setupKeyboardListener, teardownKeyboardListener, promptForNewUrl,
    isValidUrl, generateFilename, getFileExtension, type KeyboardCallbacks,
} from '../../grab-url-cli/src/keyboard-controls.ts';
import {
    BACKGROUND_CHILD_FLAG, buildChildArgv, isBackgroundChild,
    getJobsDirectory, getLogsDirectory, buildLogPath,
    writeJobRecord, listJobs, printJobs, isProcessAlive,
    detachToBackground, reportDetached, promptYesNo, type JobRecord,
} from '../../grab-url-cli/src/background.ts';

const stdin = process.stdin as any;

function makeCallbacks(overrides: Partial<KeyboardCallbacks> = {}) {
    let paused = false;
    let adding = false;
    const cb = {
        isPaused: vi.fn(() => paused),
        pauseAll: vi.fn(() => { paused = true; }),
        resumeAll: vi.fn(() => { paused = false; }),
        isAddingUrl: vi.fn(() => adding),
        setAddingUrl: vi.fn((v: boolean) => { adding = v; }),
        hasMultiBar: vi.fn(() => false),
        addToMultipleDownloads: vi.fn(async () => {}),
        downloadFile: vi.fn(async () => {}),
        ...overrides,
    };
    return cb;
}

// ─── URL helpers ──────────────────────────────────────────────────────────────

describe('keyboard-controls — URL helpers', () => {
    let tmp: string;
    beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grab-kb-')); });
    afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

    it('isValidUrl() accepts absolute URLs and rejects the rest', () => {
        expect(isValidUrl('https://example.com/a.zip')).toBe(true);
        expect(isValidUrl('magnet:?xt=urn:btih:abc')).toBe(true);
        expect(isValidUrl('not a url')).toBe(false);
        expect(isValidUrl('')).toBe(false);
    });

    it('generateFilename() uses the pathname basename', () => {
        expect(generateFilename('https://x.com/dir/file.zip?x=1')).toBe('file.zip');
    });

    it('generateFilename() falls back to "downloaded-file"', () => {
        expect(generateFilename('https://x.com/')).toBe('downloaded-file');
        expect(generateFilename('::not-a-url::')).toBe('downloaded-file');
    });

    it('generateFilename() returns the bare name when the directory has no clash', () => {
        expect(generateFilename('https://x.com/a.zip', tmp)).toBe('a.zip');
    });

    it('generateFilename() appends (n) before the extension to avoid overwriting', () => {
        fs.writeFileSync(path.join(tmp, 'a.zip'), '');
        expect(generateFilename('https://x.com/a.zip', tmp)).toBe('a(1).zip');
        fs.writeFileSync(path.join(tmp, 'a(1).zip'), '');
        expect(generateFilename('https://x.com/a.zip', tmp)).toBe('a(2).zip');
    });

    it('generateFilename() handles extensionless names', () => {
        fs.writeFileSync(path.join(tmp, 'README'), '');
        expect(generateFilename('https://x.com/README', tmp)).toBe('README(1)');
    });

    it('getFileExtension() lowercases the extension and tolerates bad URLs', () => {
        expect(getFileExtension('https://x.com/Movie.MP4?x=1')).toBe('.mp4');
        expect(getFileExtension('https://x.com/noext')).toBe('');
        expect(getFileExtension('garbage')).toBe('');
    });
});

// ─── Keyboard listener ────────────────────────────────────────────────────────

describe('keyboard-controls — setupKeyboardListener()', () => {
    const origIsTTY = stdin.isTTY;
    const origSetRawMode = stdin.setRawMode;
    let exitSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        stdin.isTTY = true;
        stdin.setRawMode = vi.fn();
        vi.spyOn(stdin, 'resume').mockImplementation(() => stdin);
        vi.spyOn(stdin, 'pause').mockImplementation(() => stdin);
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
        teardownKeyboardListener();
        stdin.removeAllListeners('data');
    });

    afterEach(() => {
        teardownKeyboardListener();
        stdin.removeAllListeners('data');
        stdin.isTTY = origIsTTY;
        stdin.setRawMode = origSetRawMode;
        questionAnswer.value = '';
        vi.restoreAllMocks();
    });

    it('is a no-op when stdin is not a TTY', () => {
        stdin.isTTY = false;
        stdin.setRawMode.mockClear();
        setupKeyboardListener(makeCallbacks());
        expect(stdin.setRawMode).not.toHaveBeenCalled();
        expect(stdin.listenerCount('data')).toBe(0);
    });

    it('enters raw mode and attaches exactly one listener across repeated calls', () => {
        setupKeyboardListener(makeCallbacks());
        setupKeyboardListener(makeCallbacks());
        expect(stdin.setRawMode).toHaveBeenCalledWith(true);
        expect(stdin.listenerCount('data')).toBe(1);
    });

    it('teardownKeyboardListener() leaves raw mode and allows re-attaching', () => {
        setupKeyboardListener(makeCallbacks());
        teardownKeyboardListener();
        expect(stdin.setRawMode).toHaveBeenLastCalledWith(false);
        expect(stdin.pause).toHaveBeenCalled();
        stdin.removeAllListeners('data');
        setupKeyboardListener(makeCallbacks());
        expect(stdin.listenerCount('data')).toBe(1);
    });

    it('"p" toggles between pauseAll and resumeAll', async () => {
        const cb = makeCallbacks();
        setupKeyboardListener(cb);
        stdin.emit('data', 'p');
        expect(cb.pauseAll).toHaveBeenCalledTimes(1);
        stdin.emit('data', 'P');
        expect(cb.resumeAll).toHaveBeenCalledTimes(1);
    });

    it('Ctrl+C exits with 0 when no onCancel hook is configured', async () => {
        setupKeyboardListener(makeCallbacks());
        stdin.emit('data', '\u0003');
        await new Promise((r) => setImmediate(r));
        expect(exitSpy).toHaveBeenCalledWith(0);
    });

    it('Ctrl+C delegates to onCancel and ignores keys while it runs', async () => {
        let release!: () => void;
        const onCancel = vi.fn(() => new Promise<void>((r) => { release = r; }));
        const cb = makeCallbacks({ onCancel });
        setupKeyboardListener(cb);

        stdin.emit('data', '\u0003');
        await new Promise((r) => setImmediate(r));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(exitSpy).not.toHaveBeenCalled();

        // While the confirmation prompt owns stdin, neither p nor a nor a second ^C act.
        stdin.emit('data', 'p');
        stdin.emit('data', '\u0003');
        await new Promise((r) => setImmediate(r));
        expect(cb.pauseAll).not.toHaveBeenCalled();
        expect(onCancel).toHaveBeenCalledTimes(1);

        release();
        await new Promise((r) => setImmediate(r));
        stdin.emit('data', 'p');
        expect(cb.pauseAll).toHaveBeenCalledTimes(1);
    });

    it('"a" opens the URL prompt unless one is already open', async () => {
        questionAnswer.value = '';
        const cb = makeCallbacks({ isAddingUrl: vi.fn(() => true) });
        setupKeyboardListener(cb);
        stdin.emit('data', 'a');
        await new Promise((r) => setImmediate(r));
        expect(cb.setAddingUrl).not.toHaveBeenCalled();

        teardownKeyboardListener();
        stdin.removeAllListeners('data');
        const cb2 = makeCallbacks();
        setupKeyboardListener(cb2);
        stdin.emit('data', 'a');
        await new Promise((r) => setTimeout(r, 10));
        expect(cb2.setAddingUrl).toHaveBeenCalledWith(true);
        expect(cb2.setAddingUrl).toHaveBeenLastCalledWith(false);
    });
});

describe('keyboard-controls — promptForNewUrl()', () => {
    let tmp: string;
    let cwdSpy: ReturnType<typeof vi.spyOn>;
    let logSpy: ReturnType<typeof vi.spyOn>;
    let errSpy: ReturnType<typeof vi.spyOn>;
    const out = () => logSpy.mock.calls.flat().join('\n');

    beforeEach(() => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grab-prompt-'));
        cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmp);
        logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
        cwdSpy.mockRestore();
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    it('cancels on an empty answer and always clears the adding flag', async () => {
        questionAnswer.value = '   ';
        const cb = makeCallbacks();
        await promptForNewUrl(cb);
        expect(out()).toContain('Cancelled.');
        expect(cb.downloadFile).not.toHaveBeenCalled();
        expect(vi.mocked(cb.setAddingUrl).mock.calls.map((c) => c[0])).toEqual([true, false]);
        expect(out()).toContain('Downloads active');
    });

    it('rejects an invalid URL without starting a download', async () => {
        questionAnswer.value = 'nope nope';
        const cb = makeCallbacks();
        await promptForNewUrl(cb);
        expect(out()).toContain('Invalid URL.');
        expect(cb.downloadFile).not.toHaveBeenCalled();
        expect(cb.addToMultipleDownloads).not.toHaveBeenCalled();
    });

    it('starts a standalone download into the cwd when there is no multi-bar', async () => {
        questionAnswer.value = 'https://x.com/pkg/file.bin';
        const cb = makeCallbacks();
        await promptForNewUrl(cb);
        expect(cb.downloadFile).toHaveBeenCalledWith('https://x.com/pkg/file.bin', path.join(tmp, 'file.bin'));
        expect(out()).toContain('New download started!');
    });

    it('adds to the running multi-bar when one exists', async () => {
        questionAnswer.value = 'https://x.com/file.bin';
        const cb = makeCallbacks({ hasMultiBar: vi.fn(() => true) });
        await promptForNewUrl(cb);
        expect(cb.addToMultipleDownloads).toHaveBeenCalledWith(
            'https://x.com/file.bin', path.join(tmp, 'file.bin'), 'file.bin',
        );
        expect(cb.downloadFile).not.toHaveBeenCalled();
    });

    it('reports (but survives) a rejected standalone download', async () => {
        questionAnswer.value = 'https://x.com/file.bin';
        const cb = makeCallbacks({ downloadFile: vi.fn(async () => { throw new Error('boom'); }) });
        await promptForNewUrl(cb);
        await new Promise((r) => setImmediate(r));
        expect(errSpy.mock.calls.flat().join('\n')).toContain('boom');
    });

    it('reports an output-dir failure and does not start the download', async () => {
        questionAnswer.value = 'https://x.com/file.bin';
        vi.spyOn(fs, 'existsSync').mockImplementation((p: any) => {
            if (String(p) === tmp) throw new Error('fs exploded');
            return false;
        });
        const cb = makeCallbacks();
        await promptForNewUrl(cb);
        expect(errSpy.mock.calls.flat().join('\n')).toContain('Could not create output dir');
        expect(cb.downloadFile).not.toHaveBeenCalled();
        expect(cb.setAddingUrl).toHaveBeenLastCalledWith(false);
    });

    it('mentions the paused state in the footer', async () => {
        questionAnswer.value = '';
        const cb = makeCallbacks({ isPaused: vi.fn(() => true) });
        await promptForNewUrl(cb);
        expect(out()).toContain('Still paused');
    });
});

// ─── background: argv helpers ─────────────────────────────────────────────────

describe('background — argv helpers', () => {
    it('buildChildArgv() strips --background in every spelling and marks the child', () => {
        const argv = ['https://x.com/a.zip', '--background', '-b', '--background=true', '--threads', '4', BACKGROUND_CHILD_FLAG];
        expect(buildChildArgv(argv)).toEqual(['https://x.com/a.zip', '--threads', '4', BACKGROUND_CHILD_FLAG]);
    });

    it('buildChildArgv() does not mutate its input', () => {
        const argv = ['u', '-b'];
        buildChildArgv(argv);
        expect(argv).toEqual(['u', '-b']);
    });

    it('isBackgroundChild() looks for the marker flag', () => {
        expect(isBackgroundChild(['node', 'grab', 'u', BACKGROUND_CHILD_FLAG])).toBe(true);
        expect(isBackgroundChild(['node', 'grab', 'u'])).toBe(false);
    });
});

// ─── background: registry ─────────────────────────────────────────────────────

describe('background — job registry', () => {
    let state: string;
    let logSpy: ReturnType<typeof vi.spyOn>;
    const out = () => logSpy.mock.calls.flat().join('\n');

    const job = (over: Partial<JobRecord> = {}): JobRecord => ({
        pid: process.pid,
        urls: ['https://x.com/a.zip'],
        log: path.join(state, 'logs', 'a.log'),
        cwd: '/tmp',
        started: '2024-01-01T00:00:00.000Z',
        reason: 'flag',
        ...over,
    });

    beforeEach(() => {
        state = fs.mkdtempSync(path.join(os.tmpdir(), 'grab-bg-'));
        logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
        fs.rmSync(state, { recursive: true, force: true });
    });

    it('derives jobs and logs directories from the state dir', () => {
        expect(getJobsDirectory('/s')).toBe(path.join('/s', 'jobs'));
        expect(getLogsDirectory('/s')).toBe(path.join('/s', 'logs'));
    });

    it('buildLogPath() slugs the first URL basename under <state>/logs', () => {
        const p = buildLogPath('/s', ['https://x.com/my file!.zip?token=1']);
        expect(path.dirname(p)).toBe(path.join('/s', 'logs'));
        expect(path.basename(p)).toMatch(/^my_file_\.zip-\d{4}-\d{2}-\d{2}T[\d-]+Z\.log$/);
    });

    it('buildLogPath() falls back to "grab" without a usable URL and truncates long slugs', () => {
        expect(path.basename(buildLogPath('/s', []))).toMatch(/^grab-/);
        const long = buildLogPath('/s', [`https://x.com/${'a'.repeat(100)}`]);
        expect(path.basename(long).split('-')[0].length).toBeLessThanOrEqual(40);
    });

    it('isProcessAlive() is true for this process and false for a dead pid', () => {
        expect(isProcessAlive(process.pid)).toBe(true);
        expect(isProcessAlive(2 ** 22 + 12345)).toBe(false);
    });

    it('isProcessAlive() treats EPERM as alive', () => {
        vi.spyOn(process, 'kill').mockImplementation(() => {
            throw Object.assign(new Error('perm'), { code: 'EPERM' });
        });
        expect(isProcessAlive(1)).toBe(true);
    });

    it('writeJobRecord() persists <pid>.json and listJobs() reads it back', () => {
        writeJobRecord(state, job());
        const file = path.join(getJobsDirectory(state), `${process.pid}.json`);
        expect(JSON.parse(fs.readFileSync(file, 'utf8')).urls).toEqual(['https://x.com/a.zip']);
        expect(listJobs(state)).toHaveLength(1);
    });

    it('writeJobRecord() swallows filesystem errors', () => {
        const blocker = path.join(state, 'file');
        fs.writeFileSync(blocker, '');
        expect(() => writeJobRecord(blocker, job())).not.toThrow();
    });

    it('listJobs() returns [] when the jobs dir does not exist', () => {
        expect(listJobs(path.join(state, 'missing'))).toEqual([]);
    });

    it('listJobs() prunes records of dead processes and corrupt files', () => {
        const dir = getJobsDirectory(state);
        writeJobRecord(state, job({ pid: 2 ** 22 + 999 }));
        fs.writeFileSync(path.join(dir, 'corrupt.json'), '{not json');
        fs.writeFileSync(path.join(dir, 'ignore.txt'), 'x');
        writeJobRecord(state, job());

        const alive = listJobs(state);
        expect(alive.map((j) => j.pid)).toEqual([process.pid]);
        expect(fs.readdirSync(dir).sort()).toEqual([`${process.pid}.json`, 'ignore.txt']);
    });

    it('listJobs(prune=false) keeps stale records on disk', () => {
        const dir = getJobsDirectory(state);
        writeJobRecord(state, job({ pid: 2 ** 22 + 999 }));
        fs.writeFileSync(path.join(dir, 'corrupt.json'), '{not json');
        expect(listJobs(state, false)).toEqual([]);
        expect(fs.readdirSync(dir)).toHaveLength(2);
    });

    it('listJobs() sorts running jobs by start time', () => {
        writeJobRecord(state, job({ pid: process.pid, started: '2024-03-01T00:00:00.000Z' }));
        writeJobRecord(state, job({ pid: process.ppid, started: '2024-02-01T00:00:00.000Z' }));
        const pids = listJobs(state).map((j) => j.pid);
        expect(pids).toEqual([process.ppid, process.pid]);
    });

    it('printJobs() prints a hint when nothing is running', () => {
        printJobs(state);
        expect(out()).toContain('No background transfers running.');
        expect(out()).toContain('--background');
    });

    it('printJobs() lists each running job with its log size', () => {
        const log = path.join(state, 'a.log');
        fs.writeFileSync(log, 'x'.repeat(2048));
        writeJobRecord(state, job({ log, urls: ['https://a.com/1', 'https://a.com/2'] }));
        printJobs(state);
        expect(out()).toContain('1 background transfer:');
        expect(out()).toContain(`PID ${process.pid}`);
        expect(out()).toContain('https://a.com/1 https://a.com/2');
        expect(out()).toContain('(log 2 KB)');
        expect(out()).toContain('kill <pid>');
    });

    it('printJobs() pluralises and tolerates a missing log file', () => {
        writeJobRecord(state, job({ log: path.join(state, 'gone.log') }));
        writeJobRecord(state, job({ pid: process.ppid, log: path.join(state, 'gone.log') }));
        printJobs(state);
        expect(out()).toContain('2 background transfers:');
        expect(out()).not.toContain('(log ');
    });
});

// ─── background: detaching ────────────────────────────────────────────────────

describe('background — detachToBackground()', () => {
    let state: string;
    let errSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        state = fs.mkdtempSync(path.join(os.tmpdir(), 'grab-detach-'));
        spawnMock.mockReset();
        vi.spyOn(console, 'log').mockImplementation(() => {});
        errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
        fs.rmSync(state, { recursive: true, force: true });
    });

    it('spawns a detached child with the cleaned argv and registers the job', () => {
        const unref = vi.fn();
        spawnMock.mockReturnValue({ pid: 4242, unref });
        const logFile = path.join(state, 'custom', 'run.log');

        const res = detachToBackground({
            stateDir: state,
            urls: ['https://user:pass@x.com/a.zip?token=abc'],
            logFile,
            reason: 'cancel',
            argv: ['https://x.com/a.zip', '--background'],
        });

        expect(res).toEqual({ pid: 4242, log: path.resolve(logFile) });
        expect(unref).toHaveBeenCalled();
        const [cmd, args, opts] = spawnMock.mock.calls[0];
        expect(cmd).toBe(process.execPath);
        expect(args.slice(1)).toEqual(['https://x.com/a.zip', BACKGROUND_CHILD_FLAG]);
        expect(opts).toMatchObject({ detached: true });
        expect(opts.env).toMatchObject({ FORCE_COLOR: '0', GRAB_BACKGROUND: '1' });
        expect(fs.existsSync(path.dirname(logFile))).toBe(true);

        const rec = JSON.parse(fs.readFileSync(path.join(getJobsDirectory(state), '4242.json'), 'utf8')) as JobRecord;
        expect(rec.reason).toBe('cancel');
        expect(rec.log).toBe(path.resolve(logFile));
        // Credentials must never be persisted in the job record.
        expect(JSON.stringify(rec.urls)).not.toContain('pass');
    });

    it('defaults the reason to "flag" and generates a log path under <state>/logs', () => {
        spawnMock.mockReturnValue({ pid: 77, unref: vi.fn() });
        const res = detachToBackground({ stateDir: state, urls: ['https://x.com/a.zip'], argv: ['u'] });
        expect(path.dirname(res!.log)).toBe(getLogsDirectory(state));
        const rec = JSON.parse(fs.readFileSync(path.join(getJobsDirectory(state), '77.json'), 'utf8'));
        expect(rec.reason).toBe('flag');
    });

    it('skips the job record when the child has no pid', () => {
        spawnMock.mockReturnValue({ pid: undefined, unref: vi.fn() });
        const res = detachToBackground({ stateDir: state, urls: ['u'], argv: ['u'] });
        expect(res!.pid).toBe(-1);
        expect(fs.existsSync(getJobsDirectory(state))).toBe(false);
    });

    it('returns null and reports when spawning throws', () => {
        spawnMock.mockImplementation(() => { throw new Error('spawn failed'); });
        const res = detachToBackground({ stateDir: state, urls: ['u'], argv: ['u'] });
        expect(res).toBeNull();
        expect(errSpy.mock.calls.flat().join('\n')).toContain('spawn failed');
    });

    it('reportDetached() prints pid, log and follow-up commands', () => {
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        reportDetached({ pid: 9, log: '/tmp/x.log' });
        const text = logSpy.mock.calls.flat().join('\n');
        expect(text).toContain('PID 9');
        expect(text).toContain('tail -f /tmp/x.log');
        expect(text).toContain('kill 9');
    });
});

// ─── background: promptYesNo ──────────────────────────────────────────────────

describe('background — promptYesNo()', () => {
    const origIsTTY = stdin.isTTY;
    const origIsRaw = stdin.isRaw;
    const origSetRawMode = stdin.setRawMode;

    beforeEach(() => {
        stdin.isTTY = true;
        stdin.isRaw = false;
        stdin.setRawMode = vi.fn();
        vi.spyOn(stdin, 'resume').mockImplementation(() => stdin);
        vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
        stdin.removeAllListeners('data');
    });
    afterEach(() => {
        stdin.removeAllListeners('data');
        stdin.isTTY = origIsTTY;
        stdin.isRaw = origIsRaw;
        stdin.setRawMode = origSetRawMode;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('resolves false immediately when stdin is not a TTY', async () => {
        stdin.isTTY = false;
        await expect(promptYesNo('Continue?')).resolves.toBe(false);
        expect(process.stdout.write).not.toHaveBeenCalled();
    });

    it.each([
        ['y', true], ['Y', true], ['n', false], ['N', false],
        ['\u0003', false], ['\u001b', false],
    ])('answers for key %j', async (key, expected) => {
        const p = promptYesNo('Go?', true, 0);
        stdin.emit('data', Buffer.from(key));
        await expect(p).resolves.toBe(expected);
        expect(stdin.listenerCount('data')).toBe(0);
    });

    it('Enter selects the default (yes or no)', async () => {
        const yes = promptYesNo('Go?', true, 0);
        stdin.emit('data', '\r');
        await expect(yes).resolves.toBe(true);

        const no = promptYesNo('Go?', false, 0);
        stdin.emit('data', '\n');
        await expect(no).resolves.toBe(false);
    });

    it('ignores unrelated keys until a valid answer arrives', async () => {
        const p = promptYesNo('Go?', true, 0);
        stdin.emit('data', 'x');
        stdin.emit('data', 'y');
        await expect(p).resolves.toBe(true);
    });

    it('restores cooked mode afterwards, but leaves raw mode alone if it was already on', async () => {
        const p = promptYesNo('Go?', true, 0);
        expect(stdin.setRawMode).toHaveBeenCalledWith(true);
        stdin.emit('data', 'y');
        await p;
        expect(stdin.setRawMode).toHaveBeenLastCalledWith(false);

        stdin.setRawMode.mockClear();
        stdin.isRaw = true;
        const p2 = promptYesNo('Go?', true, 0);
        stdin.emit('data', 'y');
        await p2;
        expect(stdin.setRawMode).not.toHaveBeenCalled();
    });

    it('auto-answers with the default after the timeout', async () => {
        vi.useFakeTimers();
        const p = promptYesNo('Go?', false, 5000);
        vi.advanceTimersByTime(5000);
        await expect(p).resolves.toBe(false);
        expect(stdin.listenerCount('data')).toBe(0);
    });

    it('shows the [Y/n] / [y/N] hint matching the default', async () => {
        const write = process.stdout.write as unknown as ReturnType<typeof vi.fn>;
        const a = promptYesNo('Q?', true, 0);
        stdin.emit('data', 'y');
        await a;
        const b = promptYesNo('Q?', false, 0);
        stdin.emit('data', 'n');
        await b;
        const text = write.mock.calls.map((c) => String(c[0])).join('');
        expect(text).toContain('[Y/n]');
        expect(text).toContain('[y/N]');
    });
});
