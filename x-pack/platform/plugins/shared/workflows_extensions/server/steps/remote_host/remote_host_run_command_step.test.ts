/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { describeVerifiedIdentity, execScript, uploadFile } from './execute_in_connector';
import { createRemoteHostRunCommandStepDefinition } from './remote_host_run_command_step';
import type { PollHandlerContext, StepHandlerContext } from '../../step_registry/types';

jest.mock('./execute_in_connector', () => ({
  executeSubAction: jest.fn(),
  execScript: jest.fn(),
  uploadFile: jest.fn(),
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
const mockedUploadFile = uploadFile as jest.MockedFunction<typeof uploadFile>;
const mockedDescribeIdentity = describeVerifiedIdentity as jest.MockedFunction<
  typeof describeVerifiedIdentity
>;

const identity = {
  username: 'alice',
  hostname: 'example.com',
  port: 22,
  hostKey: 'pinned-host-key',
};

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

const lostMessage = (pid: number, stderr?: string): string => {
  const message = `Remote command process ${pid} is no longer running and did not record an exit code. It was likely killed by the operating system or an external signal.`;
  return stderr ? `${message}\n${stderr}` : message;
};

describe('createRemoteHostRunCommandStepDefinition', () => {
  const definition = createRemoteHostRunCommandStepDefinition({
    getActionsStart: () => undefined,
  });

  const createContext = (
    overrides: {
      input?: { command: string };
      rawInput?: { command: string };
      state?: {
        jobId: string;
        stdoutOffset: number;
        stderrOffset: number;
        polls?: number;
        identity?: typeof identity;
      };
    } = {}
  ): PollHandlerContext<any, any, any> => {
    const input = overrides.input ?? { command: 'echo hi' };
    const base: StepHandlerContext<any, any> = {
      config: { 'connector-id': 'conn-1' },
      input,
      rawInput: overrides.rawInput ?? input,
      contextManager: {
        getContext: jest.fn().mockReturnValue({
          execution: { id: 'exec-1' },
        }),
        getFakeRequest: jest.fn().mockReturnValue({}),
        getScopedEsClient: jest.fn(),
        renderInputTemplate: jest.fn((val) => val),
        callKibanaApi: jest.fn(),
      },
      logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      },
      abortSignal: new AbortController().signal,
      stepId: 'run-command',
      stepType: 'ssh.run',
      maxStepSizeBytes: 10 * 1024 * 1024,
    };

    return {
      ...base,
      state: overrides.state,
      attempt: 0,
    };
  };

  const prepareStdout = `${JSON.stringify({
    probe: 'prepare',
    root: '/tmp/wf_remote_host_1000',
  })}\n`;

  /** The probe script creates the job dir. A kill script reports confirmation. Everything else gets `result`. */
  const mockLauncherResult = (result: { stdout: string; stderr: string; code: number }) => {
    mockedExecScript.mockImplementation(async (_ctx, script) => {
      if (script.includes('mkdir -m 700')) {
        return { stdout: prepareStdout, stderr: '', code: 0 };
      }
      if (script.includes('"confirmed"')) {
        return { stdout: '{"confirmed":true}\n', stderr: '', code: 0 };
      }
      return result;
    });
  };

  beforeEach(() => {
    mockedExecScript.mockReset();
    mockedUploadFile.mockReset();
    mockedDescribeIdentity.mockReset();
    mockedDescribeIdentity.mockResolvedValue(identity);
    mockedUploadFile.mockResolvedValue(undefined);
    mockLauncherResult({
      stdout: statusJson({ status: 'running' }),
      stderr: '',
      code: 0,
    });
  });

  describe('start', () => {
    const start = () => {
      const { start: startHandler } = definition;
      if (!startHandler) {
        throw new Error('expected start handler');
      }
      return startHandler;
    };

    it('executes the unrendered command', async () => {
      const rawCommand = 'getent hosts "$HOST_NAME"';
      await start()(
        createContext({
          input: { command: 'getent hosts "example.com; cat /etc/shadow"' },
          rawInput: { command: rawCommand },
        })
      );

      const staged = mockedExecScript.mock.calls
        .map((call) => String(call[1]))
        .filter((script) => script.includes('base64 -d >'))
        .map((script) =>
          Buffer.from(
            script.match(/printf '%s' '([A-Za-z0-9+/=]+)'/)?.[1] ?? '',
            'base64'
          ).toString('utf8')
        )
        .join('\n');
      expect(staged).toContain(rawCommand);
      expect(staged).not.toContain('cat /etc/shadow');
      expect(mockedUploadFile).not.toHaveBeenCalled();
    });

    it('returns an error when command is empty', async () => {
      const result = await start()(createContext({ input: { command: '   ' } }));

      expect(result).toEqual({ error: expect.any(Error) });
      expect(mockedUploadFile).not.toHaveBeenCalled();
    });

    it('hands off to poll when the command is still running after 2s', async () => {
      const result = await start()(createContext());

      expect(result).toEqual({
        state: {
          jobId: expect.stringMatching(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          ),
          stdoutOffset: 0,
          stderrOffset: 0,
          polls: 0,
          identity,
        },
      });
      const firstJobId = (result as { state: { jobId: string } }).state.jobId;
      expect(mockedExecScript.mock.calls[0][1]).toContain(firstJobId);

      const again = await start()(createContext());
      const secondJobId = (again as { state: { jobId: string } }).state.jobId;
      expect(secondJobId).not.toBe(firstJobId);
      expect(mockedUploadFile).not.toHaveBeenCalled();
      expect(mockedExecScript).toHaveBeenCalledTimes(6);
      expect(mockedExecScript).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining('-gt 10485760'),
        identity
      );
    });

    it('returns parsed STEP_OUTPUT when the command finishes within 2s', async () => {
      mockLauncherResult({
        stdout: statusJson({
          status: 'terminated',
          stdout: 'logged',
          output: '{"hostname":"box"}',
        }),
        stderr: '',
        code: 0,
      });

      const result = await start()(createContext());

      expect(result).toEqual({ output: { hostname: 'box' } });
    });

    it('throws ScriptExecutionError when a short command exits non-zero', async () => {
      mockLauncherResult({
        stdout: statusJson({
          status: 'terminated',
          exitCode: 2,
          stderr: 'failed',
        }),
        stderr: '',
        code: 0,
      });

      await expect(start()(createContext())).rejects.toMatchObject({
        type: 'ScriptExecutionError',
        message: 'failed',
      });
    });

    it('reports an unknown outcome when the connector has no pinned host key', async () => {
      mockedDescribeIdentity.mockResolvedValue(null);

      await expect(start()(createContext())).rejects.toMatchObject({
        type: 'RemoteJobOutcomeUnknown',
      });
      expect(mockedExecScript).not.toHaveBeenCalled();
      expect(mockedUploadFile).not.toHaveBeenCalled();
    });

    it('reports an unknown outcome when the SSH connector is gone', async () => {
      mockedDescribeIdentity.mockRejectedValue(
        new ExecutionError({
          type: 'ConnectorExecutionError',
          message: 'Connector conn-1 not found',
        })
      );

      await expect(start()(createContext())).rejects.toMatchObject({
        type: 'RemoteJobOutcomeUnknown',
        message: expect.stringContaining('no longer available'),
      });
    });

    it('throws RemoteProcessLost when the process is already gone', async () => {
      mockLauncherResult({
        stdout: statusJson({
          status: 'lost',
          pid: 99,
          stderr: 'Killed',
        }),
        stderr: '',
        code: 0,
      });

      const context = createContext();
      await expect(start()(context)).rejects.toMatchObject({
        type: 'RemoteProcessLost',
        message: lostMessage(99, 'Killed'),
        details: { pid: 99 },
      });
      expect(context.logger.warn).toHaveBeenCalledWith('Killed');
    });
  });

  describe('poll', () => {
    const runningState = { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity };

    it('throws when state has no jobId', async () => {
      await expect(definition.poll(createContext({ state: undefined }))).rejects.toThrow(
        'Invalid state for polling remote command execution'
      );
    });

    it('continues polling while the remote command is running', async () => {
      mockedExecScript.mockResolvedValue({
        stdout: statusJson({
          status: 'running',
          stdout: 'partial',
          stdoutOffset: 7,
          stderrOffset: 0,
        }),
        stderr: '',
        code: 0,
      });

      const result = await definition.poll(createContext({ state: runningState }));

      expect(result).toEqual({
        state: { jobId: 'job-1', stdoutOffset: 7, stderrOffset: 0, polls: 1, identity },
      });
    });

    it('reports an unknown outcome when the verified host no longer matches', async () => {
      mockedExecScript.mockResolvedValue({
        stdout: '',
        stderr: '',
        code: 0,
        outcome: 'unknown',
      });

      await expect(definition.poll(createContext({ state: runningState }))).rejects.toMatchObject({
        type: 'RemoteJobOutcomeUnknown',
        message: expect.stringContaining('does not match'),
      });
    });

    it('kills the remote job and fails when the poll limit is reached', async () => {
      mockedExecScript.mockResolvedValue({
        stdout: '{"confirmed":true}\n',
        stderr: '',
        code: 0,
      });

      const context = createContext({ state: { ...runningState, polls: 20000 } });
      await expect(definition.poll(context)).rejects.toMatchObject({
        type: 'RemoteCommandTimeout',
        message: expect.stringContaining('It was terminated.'),
      });

      expect(mockedExecScript).toHaveBeenCalledTimes(1);
      expect(mockedExecScript.mock.calls[0][1]).toContain('kill -9');
      expect(mockedExecScript.mock.calls[0][1]).toContain('rm -rf');
    });

    it('returns parsed STEP_OUTPUT when the command terminates successfully', async () => {
      mockedExecScript.mockResolvedValue({
        stdout: statusJson({
          status: 'terminated',
          stdout: 'logged',
          output: '{"hostname":"box"}',
          stdoutOffset: 6,
        }),
        stderr: '',
        code: 0,
      });

      const result = await definition.poll(createContext({ state: runningState }));

      expect(result).toEqual({ output: { hostname: 'box' } });
    });

    it('throws ScriptExecutionError when the command exits non-zero', async () => {
      mockedExecScript.mockResolvedValue({
        stdout: statusJson({
          status: 'terminated',
          exitCode: 2,
          stderr: 'failed',
        }),
        stderr: '',
        code: 0,
      });

      await expect(definition.poll(createContext({ state: runningState }))).rejects.toThrow(
        ExecutionError
      );
      await expect(definition.poll(createContext({ state: runningState }))).rejects.toMatchObject({
        type: 'ScriptExecutionError',
        message: 'failed',
      });
    });

    it('keeps the job and polls again when the SSH host is unreachable', async () => {
      mockedExecScript.mockResolvedValue({
        stdout: '',
        stderr: 'Connection reset by peer',
        code: 255,
      });

      const context = createContext({
        state: { jobId: 'job-1', stdoutOffset: 4, stderrOffset: 2, identity },
      });
      const result = await definition.poll(context);

      expect(result).toEqual({
        state: { jobId: 'job-1', stdoutOffset: 4, stderrOffset: 2, polls: 1, identity },
      });
      expect(context.logger.warn).toHaveBeenCalledWith(
        'SSH host is unreachable (Connection reset by peer). The remote command is still running; polling will continue.'
      );
    });

    it('still fails when the status script exits with a non-SSH error', async () => {
      mockedExecScript.mockResolvedValue({ stdout: '', stderr: 'nope', code: 1 });

      await expect(definition.poll(createContext({ state: runningState }))).rejects.toThrow(
        'Failed to poll remote command: nope'
      );
    });

    it('throws RemoteProcessLost when the PID is gone and no exit code was recorded', async () => {
      mockedExecScript.mockResolvedValue({
        stdout: statusJson({
          status: 'lost',
          pid: 99,
          stderr: 'Killed',
        }),
        stderr: '',
        code: 0,
      });

      const context = createContext({ state: runningState });
      await expect(definition.poll(context)).rejects.toThrow(ExecutionError);
      await expect(definition.poll(context)).rejects.toMatchObject({
        type: 'RemoteProcessLost',
        message: lostMessage(99, 'Killed'),
        details: { pid: 99 },
      });
    });
  });

  describe('onCancel', () => {
    const onCancel = () => {
      const { onCancel: onCancelHandler } = definition;
      if (!onCancelHandler) {
        throw new Error('expected onCancel handler');
      }
      return onCancelHandler;
    };

    it('does nothing when there is no jobId', async () => {
      await onCancel()(createContext({ state: undefined }));

      expect(mockedExecScript).not.toHaveBeenCalled();
    });

    it('kills the remote job when state has a jobId', async () => {
      await onCancel()(
        createContext({
          state: { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity },
        })
      );

      expect(mockedExecScript).toHaveBeenCalledTimes(1);
      expect(mockedExecScript.mock.calls[0][1]).toContain('pid.txt');
    });

    it('kills the job with a signal that is not already aborted', async () => {
      const context = createContext({
        state: { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity },
      });
      const controller = new AbortController();
      controller.abort();
      await onCancel()({ ...context, abortSignal: controller.signal });

      const [callContext] = mockedExecScript.mock.calls[0];
      expect(callContext.abortSignal?.aborted).toBe(false);
    });

    it('does not say the command was terminated when the kill is not confirmed', async () => {
      mockedExecScript.mockResolvedValue({
        stdout: '{"confirmed":false}\n',
        stderr: '',
        code: 0,
      });

      await expect(
        onCancel()(
          createContext({
            state: { jobId: 'job-1', stdoutOffset: 0, stderrOffset: 0, identity },
          })
        )
      ).rejects.toMatchObject({
        type: 'RemoteJobOutcomeUnknown',
        message: expect.not.stringMatching(/terminated/),
      });
    });
  });
});
