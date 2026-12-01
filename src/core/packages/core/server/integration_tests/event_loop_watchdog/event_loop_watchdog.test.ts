/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import Os from 'node:os';
import Path from 'node:path';
import { REPO_ROOT } from '@kbn/repo-info';
import type { EventLoopBlock, EventLoopBlockContexts } from '@kbn/core-metrics-server';
import { CONTEXT_SAMPLE_INTERVAL_MS } from '@kbn/core-metrics-server-internal/src/event_loop_watchdog/constants';
import type { CpuProfile } from '@kbn/core-metrics-server-internal/src/event_loop_watchdog/profile_capture';

const HARNESS = Path.resolve(__dirname, 'fixtures', 'watchdog_harness.ts');

interface BlockContextSampling {
  requested: number;
  answered: number;
  answerMs: number;
  maxAnswerMs: number;
  failed: boolean;
}

/** The parts of a worker log line these tests read. */
interface WorkerLogLine {
  /** When the worker's logger wrote the line, by the wall clock. */
  '@timestamp': string;
  message: string;
  log: { level: string; logger: string };
  kibana?: {
    event_loop_watchdog?: {
      phase?: string;
      blockedMs?: number;
      ongoing?: boolean;
      contexts?: EventLoopBlockContexts;
      contextSampling?: BlockContextSampling;
      profile?: {
        blockedMs: number;
        profiledAfterMs: number;
        profilerStartMs: number;
        sampledMs: number;
        coverage: number;
        captureDurationMs: number;
        samples: number;
        frames: Array<{ name: string; location?: string; percent: number }>;
        kibanaFrames: Array<{
          name: string;
          location?: string;
          percent: number;
          callers: Array<{ name: string; location?: string }>;
        }>;
        topKibanaFrame?: { location?: string; percent: number };
        nodes: number;
        heapUsed: number;
        stopReason: string;
        file: string;
      };
    };
  };
}

interface MainLogLine {
  level: string;
  message: string;
  /** When the main thread wrote the line, by the wall clock; only on some lines. */
  at?: number;
}

interface HarnessResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  /** Worker log lines from the child's stdout, parsed as JSON. */
  workerLogLines: WorkerLogLine[];
  /** Raw stdout log lines that weren't JSON. */
  unparsedLogLines: string[];
  /** Main-thread log lines, from the child's fd 3. */
  mainLogLines: MainLogLine[];
  stderr: string;
}

interface RunHarnessOptions {
  timeoutMs?: number;
  /** Optional profile output directory passed to the child as `WATCHDOG_PROFILE_DIR`. */
  profileDir?: string;
  /** Checked after each stdout log line; the child is killed with SIGKILL once it returns true. */
  killWhen?: (workerLogLines: WorkerLogLine[]) => boolean;
}

/**
 * Runs a harness scenario in a child `node` with a piped stdout and without NODE_OPTIONS.
 * `@kbn/setup-node-env` makes the child exit with code 1 on any process warning.
 */
const runHarness = (
  scenario: string,
  { timeoutMs = 90_000, killWhen, profileDir }: RunHarnessOptions = {}
): Promise<HarnessResult> =>
  new Promise((resolve, reject) => {
    // CI sets --max-old-space-size in NODE_OPTIONS, which overrides the worker's heap limit
    // (https://github.com/nodejs/node/issues/67014).
    const { NODE_OPTIONS, ...env } = process.env;
    const child = spawn(
      process.execPath,
      ['-e', `require('@kbn/setup-node-env'); require(${JSON.stringify(HARNESS)});`, scenario],
      {
        cwd: REPO_ROOT,
        env: profileDir ? { ...env, WATCHDOG_PROFILE_DIR: profileDir } : env,
        stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
      }
    );
    const workerLogLines: WorkerLogLine[] = [];
    const unparsedLogLines: string[] = [];
    let pendingStdout = '';
    let stderr = '';
    let mainLog = '';
    let killed = false;
    // Line-buffered: a chunk can end in the middle of a log line.
    const readStdout = (chunk: string, flush = false) => {
      pendingStdout += chunk;
      const lines = pendingStdout.split('\n');
      pendingStdout = flush ? '' : (lines.pop() ?? '');
      for (const line of lines.filter(Boolean)) {
        try {
          workerLogLines.push(JSON.parse(line));
        } catch {
          unparsedLogLines.push(line);
        }
      }
      if (killWhen && !killed && killWhen(workerLogLines)) {
        killed = true;
        child.kill('SIGKILL');
      }
    };
    child.stdout?.on('data', (chunk) => readStdout(String(chunk)));
    child.stderr?.on('data', (chunk) => (stderr += chunk));
    child.stdio[3]?.on('data', (chunk) => (mainLog += chunk));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(
        new Error(`Harness "${scenario}" didn't exit within ${timeoutMs}ms:\n${mainLog}\n${stderr}`)
      );
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      child.kill('SIGKILL');
      reject(error);
    });
    // `close`, not `exit`: `exit` can fire before stdout, stderr and fd 3 are drained.
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      readStdout('', true);
      const mainLogLines: MainLogLine[] = mainLog
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      resolve({
        exitCode,
        signal,
        workerLogLines,
        unparsedLogLines,
        mainLogLines,
        stderr,
      });
    });
  });

/** Shows the child's stderr when it didn't exit cleanly, for example on a process warning. */
const expectCleanExit = ({ exitCode, stderr }: HarnessResult) =>
  expect({ exitCode, stderr: exitCode === 0 ? '' : stderr }).toEqual({ exitCode: 0, stderr: '' });

const warnings = ({ workerLogLines }: HarnessResult) =>
  workerLogLines.filter(({ log }) => log.level === 'WARN');
const endedBlockWarnings = (result: HarnessResult) =>
  warnings(result).filter(({ kibana }) => kibana?.event_loop_watchdog?.ongoing === false);
const blockOf = ({ kibana }: WorkerLogLine) => kibana?.event_loop_watchdog;
const profileLogLines = ({ workerLogLines }: HarnessResult) =>
  workerLogLines.filter(({ kibana }) => kibana?.event_loop_watchdog?.profile);
/** The profiler's thread only shows in /proc, so the check runs on Linux. */
const expectProfilerStopped = ({ mainLogLines }: HarnessResult) => {
  if (process.platform === 'linux') {
    expect(mainLogLines.map(({ message }) => message)).toContain('profiler thread stopped');
  }
};
/**
 * Runs a file-writing scenario in a temp directory and returns its result, file path, and parsed
 * profile.
 */
const runWritingHarness = async (scenario: string, options: RunHarnessOptions = {}) => {
  const profileDir = mkdtempSync(Path.join(Os.tmpdir(), 'watchdog-profiles-'));
  try {
    const result = await runHarness(scenario, { ...options, profileDir });
    const files = readdirSync(profileDir);
    expect(files).toHaveLength(1);
    const file = Path.join(profileDir, files[0]);
    return { result, file, profile: JSON.parse(readFileSync(file, 'utf8')) as CpuProfile };
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
};
const isKibanaUrl = (url: string) =>
  url.startsWith('src/') || url.startsWith('x-pack/') || url.startsWith('@kbn/');
/**
 * Checks profile structure and that Kibana frames remain visible with DevTools' default ignore
 * rules.
 */
const expectViewableProfile = ({
  nodes,
  startTime,
  endTime,
  samples = [],
  timeDeltas = [],
}: CpuProfile) => {
  const ids = new Set(nodes.map(({ id }) => id));
  const children = new Set(nodes.flatMap((node) => node.children ?? []));
  expect(samples.length).toBeGreaterThan(0);
  expect(samples.length).toBe(timeDeltas.length);
  expect(samples.filter((id) => !ids.has(id))).toEqual([]);
  expect([...children].filter((id) => !ids.has(id))).toEqual([]);
  expect(nodes.filter(({ id }) => !children.has(id))).toHaveLength(1);
  expect(startTime).toBeLessThanOrEqual(endTime);
  const urls = nodes.map(({ callFrame }) => callFrame.url ?? '');
  const kibanaUrls = urls.filter(isKibanaUrl);
  expect(kibanaUrls.length).toBeGreaterThan(0);
  // Kibana URLs must not keep the `node_modules/` prefix that DevTools ignores by default.
  expect(kibanaUrls.filter((url) => url.includes('node_modules/'))).toEqual([]);
  expect(urls.filter((url) => url.startsWith(`file://${REPO_ROOT}/src/`))).toEqual([]);
  expect(urls.filter((url) => url.startsWith(`file://${REPO_ROOT}/x-pack/`))).toEqual([]);
};
const restarts = ({ mainLogLines }: HarnessResult) =>
  mainLogLines.filter(({ message }) => message.includes('exited unexpectedly'));
/** The blocks the harness's main thread received from the worker. */
const receivedBlocks = ({ mainLogLines }: HarnessResult): EventLoopBlock[] =>
  mainLogLines.flatMap(({ message }) =>
    message.startsWith('block {') ? [JSON.parse(message.slice('block '.length))] : []
  );

describe('event loop watchdog in a child process', () => {
  let blocks: HarnessResult;

  beforeAll(async () => {
    blocks = await runHarness('blocks');
  }, 120_000);

  it('exits on its own once stopped', () => {
    expect(blocks.mainLogLines.map(({ message }) => message)).toContain('harness done');
    expectCleanExit(blocks);
  });

  it('writes whole JSON log lines to stdout', () => {
    expect(blocks.unparsedLogLines).toEqual([]);
    expect(blocks.workerLogLines.length).toBeGreaterThan(0);
  });

  it('logs a warning on the worker stdout when the main thread is blocked', () => {
    const [first] = endedBlockWarnings(blocks);
    expect(first).toMatchObject({
      message: expect.stringMatching(/^Event loop blocked for ~\d+ms$/),
      log: { level: 'WARN', logger: 'metrics.event_loop_watchdog' },
      tags: ['event-loop-watchdog'],
      service: { node: { roles: ['background_tasks'] }, version: 'harness', type: 'kibana' },
      kibana: {
        event_loop_watchdog: { phase: 'starting', ongoing: false },
        worker: { name: 'event-loop-watchdog', thread_id: expect.any(Number) },
      },
      process: { pid: expect.any(Number) },
    });
    const blockedMs = first.kibana?.event_loop_watchdog?.blockedMs ?? 0;
    expect(blockedMs).toBeGreaterThanOrEqual(5_450);
    expect(blockedMs).toBeLessThan(6_000);
  });

  it('tags blocks after markRunning as running', () => {
    expect(
      endedBlockWarnings(blocks)
        .slice(1)
        .map(({ kibana }) => kibana?.event_loop_watchdog?.phase)
    ).toEqual(['running', 'running']);
  });

  it("doesn't log a warning for a block under 5 s", () => {
    const ended = endedBlockWarnings(blocks);
    expect(ended).toHaveLength(3);
    for (const line of ended) {
      expect(blockOf(line)?.blockedMs).toBeGreaterThanOrEqual(5_000);
    }
  });

  it('keeps restarting a failing worker past three failures in a row', async () => {
    const result = await runHarness('restarts');
    expectCleanExit(result);
    expect(result.mainLogLines).toContainEqual({
      level: 'warn',
      message: expect.stringMatching(
        /^Worker event-loop-watchdog exited unexpectedly .*; restart 4 in 8000ms$/
      ),
    });
    expect(result.mainLogLines).not.toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('exhausted') })
    );
  }, 120_000);

  it("stops a worker that runs out of heap at the watchdog's limit", async () => {
    const result = await runHarness('oom');
    expectCleanExit(result);
    // The effective limit is the watchdog's, not Node's default of several GB.
    const limits = result.mainLogLines.flatMap(({ message }) => {
      const match = /^Worker event-loop-watchdog ready \(thread \d+, heap limit (\d+) MB\)$/.exec(
        message
      );
      return match ? [Number(match[1])] : [];
    });
    expect(limits.length).toBeGreaterThan(0);
    limits.forEach((limitMb) => expect(limitMb).toBeLessThan(512));
    expect(result.mainLogLines).toContainEqual({
      level: 'warn',
      message: expect.stringMatching(/^Worker event-loop-watchdog exited unexpectedly \(oom,/),
    });
  }, 120_000);

  it('passes profiling toggles to the running worker without restarting it', async () => {
    const result = await runHarness('profiling_toggle');
    expectCleanExit(result);
    expect(result.workerLogLines.map(({ message }) => message)).toEqual([
      'profiling 1',
      'profiling 0',
      'profiling 1',
    ]);
    const readyLines = result.mainLogLines.filter(({ message }) =>
      message.startsWith('Worker event-loop-watchdog ready ')
    );
    expect(readyLines).toHaveLength(1);
  }, 120_000);

  it('detects an ongoing event loop block', async () => {
    const blockWarnings = (lines: WorkerLogLine[], ongoing: boolean) =>
      lines.filter((line) => blockOf(line)?.ongoing === ongoing);
    // The main thread logs "blocking" right before it blocks for good. The child is killed as soon
    // as the worker reports the block, and the run times out if it never does.
    const result = await runHarness('permanent_block', {
      timeoutMs: 60_000,
      killWhen: (lines) => blockWarnings(lines, true).length > 0,
    });
    // Killed while still blocked: the block never ended, so the warning came while it lasted.
    expect(result.signal).toBe('SIGKILL');
    expect(blockWarnings(result.workerLogLines, false)).toEqual([]);
    const [warning] = blockWarnings(result.workerLogLines, true);
    expect(warning).toMatchObject({
      message: expect.stringMatching(/^Event loop blocked for ~\d+ms so far$/),
      log: { level: 'WARN', logger: 'metrics.event_loop_watchdog' },
      kibana: { event_loop_watchdog: { phase: 'running', ongoing: true } },
    });
    const blocking = result.mainLogLines.find(({ message }) => message === 'blocking');
    expect(blocking).toMatchObject({ at: expect.any(Number) });
    // Both times are taken where the log lines are written, so they don't depend on when the test
    // reads them: after the main thread blocked, and inside the ~10 s it takes a blocked event loop
    // to fail a liveness probe.
    const sinceBlockingMs = Date.parse(warning['@timestamp']) - (blocking?.at ?? NaN);
    expect(sinceBlockingMs).toBeGreaterThan(0);
    expect(sinceBlockingMs).toBeLessThan(10_000);
  }, 90_000);

  describe('profiling', () => {
    it('profiles a block past the start threshold and logs it when the block ends', async () => {
      const result = await runHarness('profile_blocks');
      expectCleanExit(result);
      const lines = profileLogLines(result);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        message: expect.stringMatching(
          /^Event loop block profile #1: block ~\d+ms \(profiled after/
        ),
        log: { level: 'INFO', logger: 'metrics.event_loop_watchdog' },
        kibana: { event_loop_watchdog: { profile: { stopReason: 'block_ended' } } },
      });
      const profile = lines[0].kibana?.event_loop_watchdog?.profile;
      expect(profile?.profiledAfterMs).toBeGreaterThanOrEqual(1_000);
      expect(profile?.blockedMs).toBeGreaterThanOrEqual(3_900);
      expect(profile?.samples).toBeGreaterThan(50);
      expect(profile?.coverage).toBeGreaterThan(0);
      expect(profile?.coverage).toBeLessThanOrEqual(1);
      expect(profile?.captureDurationMs).toBeGreaterThan(0);
      expect(profile?.topKibanaFrame?.location).toMatch(
        /^src\/core\/packages\/core\/server\/integration_tests\/event_loop_watchdog\/fixtures\/watchdog_harness\.ts:\d+$/
      );
      const framesLines = result.workerLogLines.filter(({ message }) =>
        message.startsWith('Event loop block frames #1: ')
      );
      expect(framesLines).toHaveLength(1);
      expect(framesLines[0].log.level).toBe('WARN');
      const frames = JSON.parse(
        framesLines[0].message.slice('Event loop block frames #1: '.length)
      );
      expect(frames).toMatchObject({ blockedMs: profile?.blockedMs, truncated: false });
      expect(frames.kibanaCode[0].location).toBe(profile?.topKibanaFrame?.location);
      expect(restarts(result)).toEqual([]);
    }, 120_000);

    it('writes the profile to the profiling directory and logs its file name at WARN', async () => {
      const { result, file, profile } = await runWritingHarness('profile_blocks');
      expectCleanExit(result);
      const lines = profileLogLines(result);
      expect(lines).toHaveLength(1);
      expect(lines[0].log.level).toBe('WARN');
      expect(lines[0].message.endsWith(`. Writing ${Path.basename(file)}.`)).toBe(true);
      expect(lines[0].message).not.toContain(Path.dirname(file));
      expect(lines[0].kibana?.event_loop_watchdog?.profile?.file).toBe('admitted');
      // A file cut mid-write fails to parse, so this confirms it finished before shutdown.
      expectViewableProfile(profile);
      expect(profile.nodes.map(({ callFrame }) => callFrame.url)).toContain(
        'src/core/packages/core/server/integration_tests/event_loop_watchdog/fixtures/watchdog_harness.ts'
      );
      expect(restarts(result)).toEqual([]);
    }, 120_000);

    it('stops a capture at its maximum duration while the main thread is still blocked', async () => {
      const result = await runHarness('profile_max_duration');
      expectCleanExit(result);
      const [line] = profileLogLines(result);
      expect(line.kibana?.event_loop_watchdog?.profile).toMatchObject({
        stopReason: 'max_duration',
        samples: expect.any(Number),
      });
      // The block went on past the capture, so the capture covers only part of it.
      expect(line.kibana?.event_loop_watchdog?.profile?.coverage).toBeLessThan(1);
      expect(line.message).toMatch(/so far/);
      const ended = result.mainLogLines.find(({ message }) => message === 'block ended');
      // Logged by the worker before the main thread's block ended.
      expect(Date.parse(line['@timestamp'])).toBeLessThan(ended?.at ?? NaN);
    }, 120_000);

    it('writes a large profile without running out of memory at the 64 MB limit', async () => {
      const { result, profile: written } = await runWritingHarness('profile_large', {
        timeoutMs: 120_000,
      });
      expectCleanExit(result);
      // A file cut mid-write fails to parse in `runWritingHarness`.
      expectViewableProfile(written);
      const [line] = profileLogLines(result);
      const profile = line.kibana?.event_loop_watchdog?.profile;
      expect(profile?.stopReason).toBe('max_duration');
      // At least 11.9k nodes; loadDeepCode(2_000, 40) produces ~21k on macOS, ~25k on Linux arm64, ~21k on amd64.
      // Its written file is ~4.4 to 5.1 MB, so this covers the MB dimension as well as node count; the raw
      // profile size isn't on the capture line by design, so node count is what's asserted here.
      expect(profile?.nodes).toBeGreaterThanOrEqual(11_900);
      expect(profile?.frames.length).toBeGreaterThan(0);
      expect(profile?.kibanaFrames.length).toBeGreaterThan(0);
      expect(profile?.heapUsed).toBeGreaterThan(0);
      // No out-of-memory restart at the shipped limit.
      expect(restarts(result)).toEqual([]);
    }, 150_000);

    it('profiles three large blocks in a row in the same worker, and writes one file for the same top frame', async () => {
      const { result, profile: written } = await runWritingHarness('profile_repeated', {
        timeoutMs: 180_000,
      });
      expectCleanExit(result);
      const profiles = profileLogLines(result);
      // A restarted worker numbers its captures from #1 again.
      expect(profiles.map(({ message }) => message)).toEqual([
        expect.stringContaining('profile #1:'),
        expect.stringContaining('profile #2:'),
        expect.stringContaining('profile #3:'),
      ]);
      for (const line of profiles) {
        const profile = line.kibana?.event_loop_watchdog?.profile;
        expect(profile?.nodes).toBeGreaterThanOrEqual(11_900);
        expect(profile?.frames.length).toBeGreaterThan(0);
        expect(profile?.kibanaFrames.length).toBeGreaterThan(0);
      }
      // All three captures share a top frame, so only the first is written.
      expect(profiles.map((line) => line.kibana?.event_loop_watchdog?.profile?.file)).toEqual([
        'admitted',
        'same_frame',
        'same_frame',
      ]);
      expectViewableProfile(written);
      expect(restarts(result)).toEqual([]);
    }, 210_000);

    it('writes three large profiles in a row in the same worker, one per top frame', async () => {
      const profileDir = mkdtempSync(Path.join(Os.tmpdir(), 'watchdog-profiles-'));
      try {
        const result = await runHarness('profile_repeated_frames', {
          timeoutMs: 180_000,
          profileDir,
        });
        expectCleanExit(result);
        const profiles = profileLogLines(result).map(
          (line) => line.kibana?.event_loop_watchdog?.profile
        );
        expect(profiles.map((profile) => profile?.file)).toEqual([
          'admitted',
          'admitted',
          'admitted',
        ]);
        expect(new Set(profiles.map((profile) => profile?.kibanaFrames[0]?.location)).size).toBe(3);
        for (const profile of profiles) {
          expect(profile?.nodes).toBeGreaterThanOrEqual(11_900);
        }
        // A file cut mid-write fails to parse.
        const files = readdirSync(profileDir);
        expect(files).toHaveLength(3);
        for (const file of files) {
          expectViewableProfile(
            JSON.parse(readFileSync(Path.join(profileDir, file), 'utf8')) as CpuProfile
          );
        }
        expect(restarts(result)).toEqual([]);
      } finally {
        rmSync(profileDir, { recursive: true, force: true });
      }
    }, 210_000);

    it("ends the main thread's profile when the worker crashes while profiling", async () => {
      const result = await runHarness('profile_crash');
      expectCleanExit(result);
      expect(result.workerLogLines.map(({ message }) => message)).toContain('profiling started');
      expectProfilerStopped(result);
    }, 120_000);

    it("ends the main thread's profile when the watchdog stops while a capture's stop is in flight", async () => {
      const result = await runHarness('profile_shutdown');
      expectCleanExit(result);
      expect(result.mainLogLines.map(({ message }) => message)).toContain(
        'Event loop watchdog stopped'
      );
      expect(restarts(result)).toEqual([]);
      expectProfilerStopped(result);
    }, 120_000);

    it('logs the running capture when profiling is turned off, and profiles no later block', async () => {
      const result = await runHarness('profile_flag_off');
      expectCleanExit(result);
      const lines = profileLogLines(result);
      expect(lines).toHaveLength(1);
      const second = result.mainLogLines.find(({ message }) => message === 'second block');
      expect(Date.parse(lines[0]['@timestamp'])).toBeLessThan(second?.at ?? NaN);
      expect(endedBlockWarnings(result)).toHaveLength(2);
      expect(restarts(result)).toEqual([]);
    }, 120_000);
  });

  describe('execution context sampling', () => {
    const task = { type: 'task manager', name: 'run harness', id: 'task-1' };
    let sampled: HarnessResult;
    let ended: WorkerLogLine[];
    /** How the sampling of each block went, from the warning logged when the block ended. */
    let samplings: Array<BlockContextSampling | undefined>;

    beforeAll(async () => {
      sampled = await runHarness('sample_contexts');
      ended = endedBlockWarnings(sampled);
      samplings = ended.map((line) => blockOf(line)?.contextSampling);
    }, 120_000);

    it('samples without restarting the worker or failing', () => {
      expectCleanExit(sampled);
      expect(restarts(sampled)).toEqual([]);
      expect(ended).toHaveLength(3);
      for (const sampling of samplings) {
        expect(sampling).toMatchObject({ failed: false });
        // A 5.5 s block is sampled at 1 s and then every 500 ms.
        expect(sampling?.answered).toBeGreaterThanOrEqual(3);
        expect(sampling?.requested).toBeGreaterThanOrEqual(sampling?.answered ?? NaN);
      }
    });

    it("says on each block's warning how long its samples took to be answered", () => {
      for (const sampling of samplings) {
        const { answered = 0, answerMs = 0, maxAnswerMs = 0 } = sampling ?? {};
        expect(answerMs).toBeGreaterThan(0);
        expect(maxAnswerMs).toBeGreaterThan(0);
        expect(maxAnswerMs).toBeLessThanOrEqual(answerMs);
        // The main thread spins in JS, where V8 interrupts it within milliseconds.
        expect(answerMs / answered).toBeLessThan(CONTEXT_SAMPLE_INTERVAL_MS);
      }
    });

    it('says which task a block ran in, while the main thread is still blocked and once it ends', () => {
      const [ongoing] = warnings(sampled).filter((line) => blockOf(line)?.ongoing);
      expect(ongoing.message).toMatch(
        /^Event loop blocked for ~\d+ms so far; \d+ of \d+ samples in task manager:run harness:task-1$/
      );
      expect(blockOf(ongoing)?.contexts?.top).toEqual([
        { context: task, samples: expect.any(Number) },
      ]);

      const [inTask] = ended;
      expect(inTask.message).toMatch(
        /^Event loop blocked for ~\d+ms; \d+ of \d+ samples in task manager:run harness:task-1$/
      );
      const contexts = blockOf(inTask)?.contexts;
      expect(contexts?.samples).toBeGreaterThanOrEqual(3);
      expect(contexts?.samples).toBe(blockOf(inTask)?.contextSampling?.answered);
      expect(contexts).toEqual({
        samples: contexts?.samples,
        withoutContext: 0,
        top: [{ context: task, samples: contexts?.samples }],
      });
    });

    it('says when a block ran outside any execution context', () => {
      const [, outside] = ended;
      expect(outside.message).toMatch(
        /^Event loop blocked for ~\d+ms; \d+ of \d+ samples outside any execution context$/
      );
      const contexts = blockOf(outside)?.contexts;
      expect(contexts?.samples).toBeGreaterThanOrEqual(1);
      expect(contexts).toEqual({
        samples: contexts?.samples,
        withoutContext: contexts?.samples,
        top: [],
      });
    });

    it('samples the outer execution context of nested ones, in a block that is also profiled', () => {
      const [, , nested] = ended;
      expect(nested.message).toMatch(
        /^Event loop blocked for ~\d+ms; \d+ of \d+ samples in task manager:run harness:task-1$/
      );
      const contexts = blockOf(nested)?.contexts;
      expect(contexts?.samples).toBeGreaterThanOrEqual(3);
      expect(contexts?.top).toEqual([{ context: task, samples: contexts?.samples }]);

      const profiles = profileLogLines(sampled);
      expect(profiles).toHaveLength(1);
      expect(profiles[0].kibana?.event_loop_watchdog?.profile).toMatchObject({
        stopReason: 'block_ended',
        samples: expect.any(Number),
      });
      expect(profiles[0].kibana?.event_loop_watchdog?.profile?.samples).toBeGreaterThan(50);
    });

    it('passes each block that ended to the main thread, with what its samples found', () => {
      const received = receivedBlocks(sampled);
      expect(received).toHaveLength(3);
      for (const [index, block] of received.entries()) {
        const logged = blockOf(ended[index]);
        expect(block).toEqual({
          startedAt: expect.any(Number),
          blockedMs: logged?.blockedMs,
          phase: 'running',
          contexts: logged?.contexts,
        });
      }
      expect(received[0].blockedMs).toBeGreaterThanOrEqual(5_400);
    });

    it("doesn't sample a block that ends before the first sample", async () => {
      const result = await runHarness('sample_short_block');
      expectCleanExit(result);
      // Too short for a warning; the main thread still receives the block, without contexts.
      expect(warnings(result)).toEqual([]);
      expect(receivedBlocks(result)).toEqual([
        { startedAt: expect.any(Number), blockedMs: expect.any(Number), phase: 'running' },
      ]);
    }, 120_000);

    it('samples only while sampling is on, following it without restarting the worker', async () => {
      const result = await runHarness('sample_toggle');
      expectCleanExit(result);
      expect(restarts(result)).toEqual([]);
      expect(
        result.mainLogLines
          .map(({ message }) => message)
          .filter((message) => message.includes('execution context sampling'))
      ).toEqual([
        'Event loop watchdog execution context sampling on',
        'Event loop watchdog execution context sampling off',
      ]);
      const [off, on, offAgain] = receivedBlocks(result);
      expect(off).not.toHaveProperty('contexts');
      expect(on.contexts?.top).toEqual([{ context: task, samples: on.contexts?.samples }]);
      expect(offAgain).not.toHaveProperty('contexts');
      // No sampling failure, and the blocks are too short for a warning of their own.
      expect(warnings(result)).toEqual([]);
    }, 120_000);
  });
});
