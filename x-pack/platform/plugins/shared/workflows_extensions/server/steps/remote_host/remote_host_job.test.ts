/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorCallContext } from './execute_in_connector';
import {
  describeVerifiedIdentity,
  execScript,
  RemoteJobOutcomeUnknownError,
} from './execute_in_connector';
import {
  getWorkdir,
  killJob,
  parseJobStatus,
  parseScriptOutput,
  pollJob,
  REMOTE_JOB_MAX_RUNTIME_MS,
  REMOTE_STREAM_CAP_BYTES,
  RemoteHostUnreachableError,
  startJob,
  wrapUserScript,
} from './remote_host_job';

jest.mock('./execute_in_connector', () => ({
  executeSubAction: jest.fn(),
  execScript: jest.fn(),
  downloadFile: jest.fn(),
  describeVerifiedIdentity: jest.fn(),
  RemoteJobOutcomeUnknownError: class extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'RemoteJobOutcomeUnknownError';
    }
  },
  SSH_IDENTITY_UNKNOWN_MESSAGE:
    'The SSH account or verified host key does not match the launch, so the remote job outcome is unknown.',
}));

const mockedExecScript = execScript as jest.MockedFunction<typeof execScript>;
const mockedDescribeIdentity = describeVerifiedIdentity as jest.MockedFunction<
  typeof describeVerifiedIdentity
>;

const identity = {
  username: 'alice',
  hostname: 'example.com',
  port: 22,
  hostKey: 'pinned-host-key',
};

const ctx = {
  connectorId: 'conn-1',
  request: {} as ConnectorCallContext['request'],
  actionsStart: {} as ConnectorCallContext['actionsStart'],
} as ConnectorCallContext;

const b64 = (value: string): string => Buffer.from(value).toString('base64');

const statusJson = (payload: {
  status: 'running' | 'terminated' | 'lost';
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  stdoutOffset?: number;
  stderrOffset?: number;
  output?: string;
  pid?: number;
}): string =>
  JSON.stringify({
    status: payload.status,
    exitCode: payload.exitCode ?? 0,
    stdout: b64(payload.stdout ?? ''),
    stderr: b64(payload.stderr ?? ''),
    stdoutOffset: payload.stdoutOffset ?? 0,
    stderrOffset: payload.stderrOffset ?? 0,
    output: payload.output ? b64(payload.output) : '',
    ...(payload.pid != null ? { pid: payload.pid } : {}),
  });

describe('wrapUserScript', () => {
  it('sets STEP_OUTPUT to the workdir output file and includes the user command', () => {
    const wrapped = wrapUserScript('hostname -f', false);

    expect(wrapped).toContain('export STEP_OUTPUT="$WORKDIR/output.txt"');
    expect(wrapped).toContain('touch "$STEP_OUTPUT"');
    expect(wrapped).toContain('hostname -f');
    expect(wrapped).not.toContain('env.sh');
  });

  it('sources env.sh when env vars are present', () => {
    expect(wrapUserScript('echo hi', true)).toContain('. "$WORKDIR/env.sh"');
  });

  it('cds into cwd before the user command', () => {
    expect(wrapUserScript('echo hi', false, '/opt/app')).toContain("cd '/opt/app' || exit 1");
  });

  it('single-quotes cwd so it is never expanded by the remote shell', () => {
    const wrapped = wrapUserScript('echo hi', false, "$(touch /tmp/pwn)'`id`");

    expect(wrapped).toContain("cd '$(touch /tmp/pwn)'\\''`id`' || exit 1");
  });
});

describe('parseScriptOutput', () => {
  it('returns null for undefined', () => {
    expect(parseScriptOutput(undefined)).toBeNull();
  });

  it('returns null for an empty string', () => {
    expect(parseScriptOutput('')).toBeNull();
  });

  it('parses valid JSON', () => {
    expect(parseScriptOutput('{"hostname":"box"}')).toEqual({ hostname: 'box' });
  });

  it('returns the raw string when JSON parsing fails', () => {
    expect(parseScriptOutput('not-json')).toBe('not-json');
  });
});

describe('parseJobStatus', () => {
  it('decodes a terminated status JSON line', () => {
    const result = parseJobStatus(
      statusJson({
        status: 'terminated',
        exitCode: 0,
        stdout: 'hello',
        stderr: 'warn',
        stdoutOffset: 5,
        stderrOffset: 4,
        output: '{"ok":true}',
      })
    );

    expect(result).toEqual({
      status: 'terminated',
      stdout: 'hello',
      stderr: 'warn',
      stdoutOffset: 5,
      stderrOffset: 4,
      exitCode: 0,
      output: '{"ok":true}',
    });
  });

  it('uses the last line when stdout has leading noise', () => {
    const result = parseJobStatus(
      `debug: ignored\n${statusJson({ status: 'running', stdout: 'partial' })}`
    );

    expect(result.status).toBe('running');
    expect(result.stdout).toBe('partial');
    expect(result.output).toBeUndefined();
  });

  it('holds back a split multibyte character and the bytes it occupies', () => {
    const result = parseJobStatus(
      JSON.stringify({
        status: 'running',
        exitCode: 0,
        stdout: Buffer.from([0xc3]).toString('base64'),
        stderr: '',
        stdoutOffset: 1,
        stderrOffset: 0,
        output: '',
      })
    );

    expect(result.stdout).toBe('');
    expect(result.stdoutOffset).toBe(0);
  });

  it('throws when stdout is empty', () => {
    expect(() => parseJobStatus('')).toThrow('empty stdout');
  });

  it('throws when the last line is not JSON', () => {
    expect(() => parseJobStatus('STATUS=DONE')).toThrow('invalid JSON');
  });

  it('keeps a lost status and the pid', () => {
    const result = parseJobStatus(
      statusJson({
        status: 'lost',
        pid: 4242,
        stdout: 'partial',
        stderr: 'killed',
        stdoutOffset: 7,
        stderrOffset: 6,
      })
    );

    expect(result).toEqual({
      status: 'lost',
      stdout: 'partial',
      stderr: 'killed',
      stdoutOffset: 7,
      stderrOffset: 6,
      exitCode: 0,
      output: undefined,
      pid: 4242,
    });
  });
});

describe('startJob', () => {
  const REMOTE_ROOT = '/tmp/wf_remote_host_1000';
  const launcherScript = (): string =>
    mockedExecScript.mock.calls.map(([, script]) => script).find((s) => s.includes('TIMEOUT=20')) ??
    '';

  const prepareStdout = `${JSON.stringify({ probe: 'prepare', root: REMOTE_ROOT })}\n`;

  /** The probe script creates the job dir. Other execs get `result`. */
  const mockLauncherResult = (result: { stdout: string; stderr: string; code: number }) => {
    mockedExecScript.mockImplementation(async (_ctx, script) => {
      if (script.includes('mkdir -m 700') ) {
        return { stdout: prepareStdout, stderr: '', code: 0 };
      }
      if (script.includes('base64 -d >')) {
        return { stdout: '', stderr: '', code: 0 };
      }
      return result;
    });
  };

  beforeEach(() => {
    mockedExecScript.mockReset();
    mockedDescribeIdentity.mockReset();
    mockedDescribeIdentity.mockResolvedValue(identity);
    mockLauncherResult({
      stdout: statusJson({ status: 'running' }),
      stderr: '',
      code: 0,
    });
  });

  it('uploads the wrapped script, waits up to 2s, and hands off when still running', async () => {
    const result = await startJob(ctx, 'echo hi', { jobId: 'job-1' });

    expect(result).toMatchObject({
      jobId: expect.any(String),
      status: 'running',
      stdoutOffset: 0,
      stderrOffset: 0,
    });
    const staged = mockedExecScript.mock.calls
      .map((call) => String(call[1]))
      .find((script) => script.includes('base64 -d >'));
    expect(Buffer.from(staged?.match(/printf '%s' '([A-Za-z0-9+/=]+)'/)?.[1] ?? '', 'base64').toString('utf8')).toContain(
      'echo hi'
    );
    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.stringContaining('TIMEOUT=20'),
      identity
    );
    expect(mockedExecScript).toHaveBeenCalledWith(ctx, expect.stringContaining('set -m'), identity);
    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.stringContaining('command -v setsid'),
      identity
    );
    const workdir = `${REMOTE_ROOT}/${result.jobId}`;
    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.stringContaining(`setsid bash -c 'echo $$ > "${workdir}/pid.txt"`),
      identity
    );
    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.stringContaining('exec 3<'),
      identity
    );
    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.stringContaining(`sleep ${REMOTE_JOB_MAX_RUNTIME_MS / 1000}`),
      identity
    );
  });

  it('treats a written exit code as finished even when the pid still answers kill', async () => {
    const result = await startJob(ctx, 'echo hi', { jobId: 'job-1' });
    const script = launcherScript();
    const exitCodeCheck = script.indexOf(`if [ -f "${REMOTE_ROOT}/${result.jobId}/code.txt" ]`);
    const pidCheck = script.indexOf('elif [ -n "$PID" ] && kill -0 "$PID"');

    expect(exitCodeCheck).toBeGreaterThan(-1);
    expect(pidCheck).toBeGreaterThan(exitCodeCheck);
    expect(script).toContain('"status":"lost"');
  });

  it('creates a private job directory before uploading anything', async () => {
    await startJob(ctx, 'echo hi', { jobId: 'job-1', env: { A: 'b' } });

    const prepare = mockedExecScript.mock.calls[0][1];
    expect(prepare).toContain('umask 077');
    expect(prepare).toContain('mkdir -m 700');
    const stageOrder = mockedExecScript.mock.invocationCallOrder.find((_order, index) =>
      String(mockedExecScript.mock.calls[index][1]).includes('base64 -d >')
    );
    expect(mockedExecScript.mock.invocationCallOrder[0]).toBeLessThan(stageOrder ?? 0);
  });

  it('kills the process group of a lost job', async () => {
    await startJob(ctx, 'echo hi', { jobId: 'job-1' });

    const script = launcherScript();
    const lostBranch = script.slice(script.indexOf('LOST_PID=null'));
    expect(lostBranch.indexOf('kill -9 -"$LOST_PID"')).toBeGreaterThan(-1);
  });

  it('keeps terminal job state readable instead of deleting it during the status read', async () => {
    await startJob(ctx, 'echo hi', { jobId: 'job-1', maxBytes: 1024 });

    const script = launcherScript();
    expect(script).not.toContain('rm -rf');
  });

  it('sweeps stale job directories when preparing a new job', async () => {
    await startJob(ctx, 'echo hi', { jobId: 'job-1' });

    const prepare = mockedExecScript.mock.calls[0][1];
    expect(prepare).toContain('-mtime +2');
  });

  it('cleans up the workdir when staging the command fails', async () => {
    mockedExecScript.mockImplementation(async (_ctx, script) => {
      if (script.includes('mkdir -m 700')) {
        return { stdout: prepareStdout, stderr: '', code: 0 };
      }
      if (script.includes('base64 -d >')) {
        return { stdout: '', stderr: 'write failed', code: 1 };
      }
      return { stdout: '', stderr: '', code: 0 };
    });

    await expect(startJob(ctx, 'echo hi', { jobId: 'job-1' })).rejects.toThrow(
      'Failed to stage remote command: write failed'
    );

    const lastScript = mockedExecScript.mock.calls.at(-1)?.[1];
    expect(lastScript).toContain('rm -rf');
  });

  it('kills the remote command when the caller aborts after the directory exists', async () => {
    const controller = new AbortController();
    mockedExecScript.mockImplementation(async (_ctx, script) => {
      if (script.includes('mkdir -m 700')) {
        return { stdout: prepareStdout, stderr: '', code: 0 };
      }
      if (script.includes('base64 -d >')) {
        controller.abort();
        throw new Error('aborted');
      }
      if (script.includes('"confirmed"')) {
        return { stdout: '{"confirmed":true}\n', stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 0 };
    });

    await expect(
      startJob({ ...ctx, abortSignal: controller.signal }, 'echo hi', { jobId: 'job-1' })
    ).rejects.toThrow('aborted');

    const killCall = mockedExecScript.mock.calls.find((call) =>
      String(call[1]).includes('"confirmed"')
    );
    expect(killCall?.[0].abortSignal?.aborted).toBe(false);
  });

  it('reports an unknown outcome when a cancelled launch is still running', async () => {
    const controller = new AbortController();
    controller.abort();
    mockedExecScript.mockImplementation(async (_ctx, script) => {
      if (script.includes('mkdir -m 700')) {
        return { stdout: prepareStdout, stderr: '', code: 0 };
      }
      if (script.includes('base64 -d >')) {
        throw new Error('aborted');
      }
      if (script.includes('"confirmed"')) {
        return { stdout: '{"confirmed":false}\n', stderr: '', code: 0 };
      }
      if (script.includes('echo live')) {
        return { stdout: 'live\n', stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 0 };
    });

    await expect(
      startJob({ ...ctx, abortSignal: controller.signal }, 'echo hi', { jobId: 'job-1' })
    ).rejects.toBeInstanceOf(RemoteJobOutcomeUnknownError);
  });

  it('rejects an unexpected job root from the remote host', async () => {
    mockedExecScript.mockResolvedValue({ stdout: '/etc\n', stderr: '', code: 0 });

    await expect(startJob(ctx, 'echo hi', { jobId: 'job-1' })).rejects.toThrow('unexpected path');
    expect(mockedExecScript).toHaveBeenCalledTimes(1);
  });

  it('caps STEP_OUTPUT reads at maxBytes before encoding', async () => {
    await startJob(ctx, 'echo hi', { jobId: 'job-1', maxBytes: 1024 });

    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.stringContaining('STEP_OUTPUT exceeds max-step-size'),
      identity
    );
    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.stringContaining('-gt 1024'),
      identity
    );
  });

  it('does not cap STEP_OUTPUT when maxBytes is 0', async () => {
    await startJob(ctx, 'echo hi', { jobId: 'job-1', maxBytes: 0 });

    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.not.stringContaining('STEP_OUTPUT exceeds max-step-size'),
      identity
    );
  });

  it('uploads env.sh with base64-encoded values', async () => {
    const result = await startJob(ctx, 'echo hi', { jobId: 'job-1', env: { APP_DIR: '/opt/app' } });

    const encoded = Buffer.from('/opt/app').toString('base64');
    const staged = mockedExecScript.mock.calls
      .map((call) => String(call[1]))
      .find((script) => script.includes(`${REMOTE_ROOT}/${result.jobId}/env.sh`));
    const decoded = Buffer.from(
      staged?.match(/printf '%s' '([A-Za-z0-9+/=]+)'/)?.[1] ?? '',
      'base64'
    ).toString('utf8');
    expect(decoded).toContain(`printf '%s' '${encoded}' | base64 -d`);
    expect(decoded).toContain(`printf '%s' '${encoded}' | base64 -D`);
    expect(decoded).toContain(`printf '%s' '${encoded}' | openssl base64 -d -A`);
    expect(decoded).toContain('Failed to decode environment variable APP_DIR');
    expect(decoded).toContain('exit 1');
    expect(decoded).toContain('APP_DIR=${APP_DIR%x}');
  });

  it('never embeds raw env values in env.sh', async () => {
    const value = 'a\nEOF\ntouch /tmp/pwn';
    await startJob(ctx, 'echo hi', { jobId: 'job-1', env: { APP_DIR: value } });

    const staged = mockedExecScript.mock.calls.map((call) => String(call[1])).join('\n');
    expect(staged).not.toContain('EOF');
    expect(staged).not.toContain('touch /tmp/pwn');
  });

  it('throws on invalid env keys', async () => {
    await expect(
      startJob(ctx, 'echo hi', { jobId: 'job-1', env: { 'FOO; rm': 'x' } })
    ).rejects.toThrow('Invalid environment variable name: FOO; rm');
    expect(mockedExecScript).not.toHaveBeenCalled();
  });

  it('returns terminated status when the command finishes within 2s', async () => {
    mockLauncherResult({
      stdout: statusJson({
        status: 'terminated',
        stdout: 'hello',
        output: '{"ok":true}',
      }),
      stderr: '',
      code: 0,
    });

    const result = await startJob(ctx, 'echo hi', { jobId: 'job-1' });

    expect(result.status).toBe('terminated');
    expect(result.stdout).toBe('hello');
    expect(result.output).toBe('{"ok":true}');
  });

  it('does not upload when the connector has no pinned host key', async () => {
    mockedDescribeIdentity.mockResolvedValue(null);

    await expect(startJob(ctx, 'echo hi', { jobId: 'job-1' })).rejects.toBeInstanceOf(
      RemoteJobOutcomeUnknownError
    );
    expect(mockedExecScript).not.toHaveBeenCalled();
  });

  it('adopts a live job instead of launching again', async () => {
    mockedExecScript.mockResolvedValue({
      stdout: statusJson({ status: 'running', stdout: 'still going' }),
      stderr: '',
      code: 0,
    });

    const result = await startJob(ctx, 'echo hi', { jobId: 'job-1' });

    expect(result.status).toBe('running');
    expect(result.stdout).toBe('still going');
    expect(mockedExecScript).toHaveBeenCalledTimes(1);
  });

  it('does not launch again when a previous attempt left a directory without a process', async () => {
    mockedExecScript.mockResolvedValue({
      stdout: '{"probe":"unknown"}\n',
      stderr: '',
      code: 0,
    });

    await expect(startJob(ctx, 'echo hi', { jobId: 'job-1' })).rejects.toBeInstanceOf(
      RemoteJobOutcomeUnknownError
    );
    expect(mockedExecScript).toHaveBeenCalledTimes(1);
  });

  it('throws when the launcher exits non-zero', async () => {
    mockLauncherResult({ stdout: '', stderr: 'boom', code: 1 });

    await expect(startJob(ctx, 'echo hi', { jobId: 'job-1' })).rejects.toThrow(
      'Failed to start remote command: boom'
    );
  });
});

describe('pollJob', () => {
  beforeEach(() => {
    mockedExecScript.mockReset();
  });

  it('parses a running status payload', async () => {
    mockedExecScript.mockResolvedValue({
      stdout: statusJson({ status: 'running', stdout: 'out', stdoutOffset: 3 }),
      stderr: '',
      code: 0,
    });

    const result = await pollJob(ctx, {
      jobId: 'job-1',
      stdoutOffset: 0,
      stderrOffset: 0,
      identity,
    });

    expect(result.status).toBe('running');
    expect(result.stdout).toBe('out');
    expect(result.stdoutOffset).toBe(3);
    const script = mockedExecScript.mock.calls[0][1];
    const exitCodeCheck = script.indexOf(`if [ -f "${getWorkdir('job-1')}/code.txt" ]`);
    const pidCheck = script.indexOf('elif [ -n "$PID" ] && kill -0 "$PID"');

    expect(script).toContain(`${getWorkdir('job-1')}/code.txt`);
    expect(script).toContain('"status":"lost"');
    expect(exitCodeCheck).toBeGreaterThan(-1);
    expect(pidCheck).toBeGreaterThan(exitCodeCheck);
  });

  it('parses a lost status when the PID is gone', async () => {
    mockedExecScript.mockResolvedValue({
      stdout: statusJson({ status: 'lost', pid: 42, stderr: 'Killed', stdout: 'partial' }),
      stderr: '',
      code: 0,
    });

    const result = await pollJob(ctx, {
      jobId: 'job-1',
      stdoutOffset: 0,
      stderrOffset: 0,
      identity,
    });

    expect(result).toMatchObject({
      status: 'lost',
      pid: 42,
      stderr: 'Killed',
      stdout: 'partial',
    });
  });

  it('caps STEP_OUTPUT reads at maxBytes before encoding', async () => {
    mockedExecScript.mockResolvedValue({
      stdout: statusJson({ status: 'running' }),
      stderr: '',
      code: 0,
    });

    await pollJob(ctx, { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity }, 2048);

    expect(mockedExecScript).toHaveBeenCalledWith(
      ctx,
      expect.stringContaining('-gt 2048'),
      identity
    );
  });

  it('reports unknown when the remote directory is gone', async () => {
    mockedExecScript.mockResolvedValue({
      stdout: '{"status":"unknown"}\n',
      stderr: '',
      code: 0,
    });

    await expect(
      pollJob(ctx, { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity })
    ).rejects.toBeInstanceOf(RemoteJobOutcomeUnknownError);
  });

  it('throws when the status script exits non-zero', async () => {
    mockedExecScript.mockResolvedValue({ stdout: '', stderr: 'nope', code: 1 });

    await expect(
      pollJob(ctx, { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity })
    ).rejects.toThrow('Failed to poll remote command: nope');
  });

  it('throws RemoteHostUnreachableError when SSH itself fails', async () => {
    mockedExecScript.mockResolvedValue({
      stdout: '',
      stderr: 'Connection timed out',
      code: 255,
    });

    await expect(
      pollJob(ctx, { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity })
    ).rejects.toBeInstanceOf(RemoteHostUnreachableError);
    await expect(
      pollJob(ctx, { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity })
    ).rejects.toThrow('Connection timed out');
  });

  it.each([
    'user@host: Permission denied (publickey).',
    'Host key verification failed.',
    '@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@',
  ])('does not treat a permanent SSH refusal as unreachable: %s', async (stderr) => {
    mockedExecScript.mockResolvedValue({ stdout: '', stderr, code: 255 });

    const promise = pollJob(ctx, { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity });
    await expect(promise).rejects.toThrow(stderr);
    await expect(promise).rejects.not.toBeInstanceOf(RemoteHostUnreachableError);
  });
});

describe('killJob', () => {
  beforeEach(() => {
    mockedExecScript.mockReset();
    mockedExecScript.mockResolvedValue({ stdout: '{"confirmed":true}\n', stderr: '', code: 0 });
  });

  it('runs the kill script for the job workdir and reports a confirmed kill', async () => {
    const result = await killJob(ctx, 'job-1', identity);
    const script = mockedExecScript.mock.calls[0][1];

    expect(result).toEqual({ confirmed: true });
    expect(script).toContain(`${getWorkdir('job-1')}/pid.txt`);
    expect(script.indexOf('code.txt')).toBeLessThan(script.indexOf('kill -9 -'));
    expect(script.indexOf('kill -0 "$PID"')).toBeLessThan(script.lastIndexOf('rm -rf'));
    expect(mockedExecScript).toHaveBeenCalledWith(ctx, script, identity);
  });

  it('does not claim the command stopped when the process is still alive', async () => {
    mockedExecScript.mockResolvedValue({ stdout: '{"confirmed":false}\n', stderr: '', code: 0 });

    await expect(killJob(ctx, 'job-1', identity)).resolves.toEqual({ confirmed: false });
  });

  it('throws when the kill script exits non-zero', async () => {
    mockedExecScript.mockResolvedValue({ stdout: '', stderr: 'denied', code: 1 });

    await expect(killJob(ctx, 'job-1', identity)).rejects.toThrow(
      'Failed to cancel remote command: denied'
    );
  });
});
