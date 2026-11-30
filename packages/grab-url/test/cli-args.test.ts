/**
 * @file cli-args.test.ts
 * @description Unit tests for the CLI front-end helpers:
 *   - cli-args.ts           (ArgParser + isFileUrl)
 *   - download-spinners.ts  (frame splitting, widths, bar sizing, colors)
 *   - cancel-state.ts       (shared cancel flag)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { ArgParser, isFileUrl } from '../../grab-url-cli/src/cli-args.ts';
import {
    spinnerTypes, getSpinnerFrames, getRandomSpinner, getRandomOraSpinner,
    getSpinnerWidth, calculateBarSize, barColors, barGlueColors,
    getRandomBarColor, getRandomBarGlueColor,
} from '../../grab-url-cli/src/download-spinners.ts';
import { setCancelInProgress, isCancelInProgress } from '../../grab-url-cli/src/cancel-state.ts';

// ─── ArgParser ────────────────────────────────────────────────────────────────

const realArgv = process.argv;

function parse(parser: ArgParser, ...args: string[]) {
    process.argv = ['node', 'grab', ...args];
    return parser.parseSync();
}

function buildParser() {
    return new ArgParser()
        .usage('Usage: grab <url>')
        .command('$0 <url>', 'The URL to fetch')
        .option('output', { type: 'string', alias: 'o', describe: 'Output path' })
        .option('threads', { type: 'number', alias: 't', describe: 'Thread count', default: 4 })
        .option('verbose', { type: 'boolean', alias: 'v', describe: 'Verbose' })
        .option('aria2-args', { type: 'string', greedy: true, describe: 'Extra aria2 args' })
        .option('jobs', { type: 'boolean', standalone: true, describe: 'List jobs' })
        .option('secret', { type: 'string', hidden: true })
        .option('limit', { type: 'string', coerce: (v: string) => v.toUpperCase() })
        .alias('o', 'output')
        .alias('t', 'threads')
        .alias('v', 'verbose');
}

describe('ArgParser — parseSync()', () => {
    let exitSpy: ReturnType<typeof vi.spyOn>;
    let logSpy: ReturnType<typeof vi.spyOn>;
    let errSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
        logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        process.argv = realArgv;
        vi.restoreAllMocks();
    });

    it('collects positional arguments into `urls`', () => {
        const r = parse(buildParser(), 'https://a.com/x.zip', 'https://b.com/y.zip');
        expect(r.urls).toEqual(['https://a.com/x.zip', 'https://b.com/y.zip']);
    });

    it('applies option defaults when the flag is absent', () => {
        expect(parse(buildParser(), 'https://a.com/x').threads).toBe(4);
    });

    it('does not apply a default over an explicit value', () => {
        expect(parse(buildParser(), 'u', '--threads', '8').threads).toBe(8);
    });

    it('splits --key=value on the first "=" only', () => {
        const r = parse(buildParser(), 'u', '--aria2-args=--max-download-limit=1M');
        expect(r['aria2-args']).toBe('--max-download-limit=1M');
    });

    it('treats a boolean long flag as true without consuming the next arg', () => {
        const r = parse(buildParser(), '--verbose', 'https://a.com/x');
        expect(r.verbose).toBe(true);
        expect(r.urls).toEqual(['https://a.com/x']);
    });

    it('coerces `--flag=value` for boolean options from "true"/"1"/anything else', () => {
        expect(parse(buildParser(), 'u', '--verbose=true').verbose).toBe(true);
        expect(parse(buildParser(), 'u', '--verbose=1').verbose).toBe(true);
        expect(parse(buildParser(), 'u', '--verbose=no').verbose).toBe(false);
    });

    it('coerces number options with Number()', () => {
        expect(parse(buildParser(), 'u', '--threads=16').threads).toBe(16);
    });

    it('uses a custom `coerce` function when provided', () => {
        expect(parse(buildParser(), 'u', '--limit', '1m').limit).toBe('1M');
    });

    it('consumes the next argument as the value of a string long option', () => {
        expect(parse(buildParser(), 'u', '--output', 'out.bin').output).toBe('out.bin');
    });

    it('does not consume a dash-leading next arg unless the option is greedy', () => {
        const r = parse(buildParser(), 'u', '--output', '--verbose');
        expect(r.output).toBe(true);
        expect(r.verbose).toBe(true);
    });

    it('lets a greedy option swallow a dash-leading value', () => {
        const r = parse(buildParser(), 'u', '--aria2-args', '--max-tries=3');
        expect(r['aria2-args']).toBe('--max-tries=3');
    });

    it('sets a valueless non-boolean long flag to true when it is the last arg', () => {
        expect(parse(buildParser(), 'u', '--output').output).toBe(true);
    });

    it('resolves short flags through their registered alias', () => {
        const r = parse(buildParser(), 'u', '-o', 'dest.bin', '-v', '-t', '2');
        expect(r.output).toBe('dest.bin');
        expect(r.verbose).toBe(true);
        expect(r.threads).toBe(2);
    });

    it('ignores unknown short flags', () => {
        const r = parse(buildParser(), 'u', '-z');
        expect(r).not.toHaveProperty('z');
        expect(r.urls).toEqual(['u']);
    });

    it('leaves a short non-boolean flag unset when no value follows', () => {
        const r = parse(buildParser(), 'u', '-o');
        expect(r.output).toBeUndefined();
    });

    it('passes unknown long options through as raw strings', () => {
        expect(parse(buildParser(), 'u', '--mystery=abc').mystery).toBe('abc');
    });

    it('prints help and exits 0 on --help / -h', () => {
        parse(buildParser(), '--help');
        expect(exitSpy).toHaveBeenCalledWith(0);
        expect(logSpy.mock.calls.flat().join('\n')).toContain('Usage: grab <url>');

        exitSpy.mockClear();
        parse(buildParser(), '-h');
        expect(exitSpy).toHaveBeenCalledWith(0);
    });

    it('prints the configured version and exits 0 on --version', () => {
        const parser = buildParser().version('9.9.9');
        parse(parser, '--version');
        expect(logSpy).toHaveBeenCalledWith('9.9.9');
        expect(exitSpy).toHaveBeenCalledWith(0);
    });

    it('keeps the default version when version() is called with a falsy value', () => {
        const parser = new ArgParser().version('');
        expect(parser.versionText).toBe('1.0.0');
    });

    it('errors and exits 1 when the required url is missing', () => {
        parse(buildParser());
        expect(errSpy).toHaveBeenCalledWith('Error: Missing required argument: url');
        expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('allows a standalone option to run without any url', () => {
        const r = parse(buildParser(), '--jobs');
        expect(r.jobs).toBe(true);
        expect(exitSpy).not.toHaveBeenCalled();
    });

    it('does not require a url when no url command is registered', () => {
        const r = parse(new ArgParser().option('x', { type: 'boolean' }), '--x');
        expect(r.x).toBe(true);
        expect(exitSpy).not.toHaveBeenCalled();
    });
});

describe('ArgParser — builders and help', () => {
    afterEach(() => vi.restoreAllMocks());

    it('registers `$0 <name>` commands and ignores other patterns', () => {
        const p = new ArgParser().command('$0 <url>', 'target').command('other', 'nope');
        expect(Object.keys(p.commands)).toEqual(['url']);
        expect(p.commands.url).toMatchObject({ desc: 'target', required: true });
    });

    it('alias() only applies to options that already exist', () => {
        const p = new ArgParser().option('out', {}).alias('o', 'out').alias('z', 'missing');
        expect(p.options.out.alias).toBe('o');
        expect(p.options.missing).toBeUndefined();
    });

    it('findLongName() maps a short flag back to its option', () => {
        const p = new ArgParser().option('out', { alias: 'o' });
        expect(p.findLongName('o')).toBe('out');
        expect(p.findLongName('q')).toBeUndefined();
    });

    it('coerceValue() returns the raw string for unknown options', () => {
        expect(new ArgParser().coerceValue('nope', '42')).toBe('42');
    });

    it('showHelp() lists options, hides hidden ones and prints examples', () => {
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        buildParser().example('grab x.zip', 'download a zip').showHelp();
        const out = logSpy.mock.calls.flat().join('\n');
        expect(out).toContain('Positional arguments:');
        expect(out).toContain('-o, --output');
        expect(out).toContain('--threads');
        expect(out).not.toContain('--secret');
        expect(out).toContain('Examples:');
        expect(out).toContain('grab x.zip');
        expect(out).toContain('download a zip');
    });

    it('showHelp() falls back to a default usage line', () => {
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        new ArgParser().showHelp();
        expect(logSpy.mock.calls[0][0]).toBe('Usage: grab-url <url> [options]');
    });
});

describe('isFileUrl()', () => {
    it('detects URLs ending in a file extension', () => {
        expect(isFileUrl('https://x.com/a/file.zip')).toBe(true);
        expect(isFileUrl('https://x.com/a/file.tar.gz')).toBe(true);
    });

    it('ignores the query string when looking for an extension', () => {
        expect(isFileUrl('https://x.com/file.iso?token=a.b')).toBe(true);
        expect(isFileUrl('https://x.com/page?file=a.zip')).toBe(false);
    });

    it('is false for extensionless paths', () => {
        expect(isFileUrl('https://x.com/watch')).toBe(false);
    });
});

// ─── download-spinners ────────────────────────────────────────────────────────

describe('download-spinners — frames', () => {
    it('exposes the spinner catalogue', () => {
        expect(spinnerTypes.length).toBeGreaterThan(0);
        expect(spinnerTypes).toContain('dots');
    });

    it('returns a non-empty frame list for every known spinner', () => {
        for (const t of spinnerTypes.slice(0, 50)) {
            const frames = getSpinnerFrames(t);
            expect(frames.length).toBeGreaterThan(0);
            expect(frames.every((f) => typeof f === 'string' && f.length > 0)).toBe(true);
        }
    });

    it('falls back to the dots spinner for an unknown type', () => {
        expect(getSpinnerFrames('definitely-not-a-spinner')).toEqual(getSpinnerFrames('dots'));
    });

    it('getRandomSpinner() returns a known spinner type', () => {
        expect(spinnerTypes).toContain(getRandomSpinner());
        expect(getRandomOraSpinner).toBe(getRandomSpinner);
    });

    it('getRandomSpinner() honours Math.random', () => {
        const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
        expect(getRandomSpinner()).toBe(spinnerTypes[0]);
        spy.mockRestore();
    });
});

describe('download-spinners — widths and bar size', () => {
    const origColumns = process.stdout.columns;
    afterEach(() => { process.stdout.columns = origColumns; });

    it('counts ASCII characters as width 1 and emoji as width 2', () => {
        expect(getSpinnerWidth('abc')).toBe(3);
        expect(getSpinnerWidth('🌑')).toBe(2);
        expect(getSpinnerWidth('☀')).toBe(2);
        expect(getSpinnerWidth('a🌑b')).toBe(4);
    });

    it('caps the bar at the requested base size on a wide terminal', () => {
        process.stdout.columns = 300;
        expect(calculateBarSize('|', 20)).toBe(20);
    });

    it('shrinks the bar on a narrow terminal but never below 10', () => {
        process.stdout.columns = 100;
        expect(calculateBarSize('|', 40)).toBe(20);
        process.stdout.columns = 30;
        expect(calculateBarSize('|', 40)).toBe(10);
    });

    it('assumes a 120-column terminal when stdout.columns is unset', () => {
        process.stdout.columns = undefined as unknown as number;
        expect(calculateBarSize('|', 100)).toBe(120 - 59 - 20 - 1);
    });

    it('accounts for wide spinner frames', () => {
        process.stdout.columns = 100;
        expect(calculateBarSize('🌑', 40)).toBe(100 - 59 - 20 - 2);
    });
});

describe('download-spinners — colors', () => {
    it('returns colors from the ANSI pools', () => {
        expect(barColors).toContain(getRandomBarColor());
        expect(barGlueColors).toContain(getRandomBarGlueColor());
    });

    it('every pool entry is an ANSI SGR escape', () => {
        for (const c of [...barColors, ...barGlueColors]) expect(c).toMatch(/^\u001b\[\d+m$/);
    });

    it('picks by Math.random index', () => {
        const spy = vi.spyOn(Math, 'random').mockReturnValue(0.999);
        expect(getRandomBarColor()).toBe(barColors[barColors.length - 1]);
        expect(getRandomBarGlueColor()).toBe(barGlueColors[barGlueColors.length - 1]);
        spy.mockRestore();
    });
});

// ─── cancel-state ─────────────────────────────────────────────────────────────

describe('cancel-state', () => {
    afterEach(() => setCancelInProgress(false));

    it('defaults to false and toggles', () => {
        expect(isCancelInProgress()).toBe(false);
        setCancelInProgress(true);
        expect(isCancelInProgress()).toBe(true);
        setCancelInProgress(false);
        expect(isCancelInProgress()).toBe(false);
    });
});
