/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginStartContract as ActionsPluginStartContract } from '@kbn/actions-plugin/server';
import type { VerifiedSshIdentity } from '@kbn/connector-schemas/ssh_host';
import { ExecutionError } from '@kbn/workflows/server';
import { lazySchema, z } from '@kbn/zod/v4';
import type { ConnectorCallContext } from './execute_in_connector';
import { RemoteJobOutcomeUnknownError } from './execute_in_connector';
import type { RemoteHostJobStatus } from './remote_host_job';
import {
  createStableJobId,
  killJob,
  parseScriptOutput,
  pollJob,
  RemoteHostUnreachableError,
  startJob,
} from './remote_host_job';
import { remoteHostRunCommandStepCommonDefinition } from '../../../common/steps/remote_host';
import { createPollServerStepDefinition } from '../../step_registry/types';

const IdentitySchema = lazySchema(() =>
  z.object({
    username: z.string(),
    hostname: z.string(),
    port: z.number(),
    hostKey: z.string(),
  })
);

const StateSchema = lazySchema(() =>
  z.object({
    jobId: z.string(),
    stdoutOffset: z.number().default(0),
    stderrOffset: z.number().default(0),
    polls: z.number().default(0),
    identity: IdentitySchema,
  })
);

type StepState = z.infer<typeof StateSchema>;

const CANCEL_TIMEOUT_MS = 30000;
const MAX_POLL_ATTEMPTS = 20000;

const UNKNOWN_KILL_MESSAGE =
  'Kibana could not confirm that the remote command stopped, so its outcome is unknown.';

const toUnknownExecutionError = (error: unknown): ExecutionError | undefined => {
  if (error instanceof RemoteJobOutcomeUnknownError) {
    return new ExecutionError({ type: 'RemoteJobOutcomeUnknown', message: error.message });
  }
  if (error instanceof ExecutionError && error.type === 'ConnectorExecutionError') {
    const message = error.message ?? '';
    if (/connector\s+.+\s+not found/i.test(message)) {
      return new ExecutionError({
        type: 'RemoteJobOutcomeUnknown',
        message: 'The SSH connector is no longer available, so the remote job outcome is unknown.',
      });
    }
  }
  return undefined;
};

const killJobWithTimeout = async (
  connectorContext: ConnectorCallContext,
  jobId: string,
  identity: VerifiedSshIdentity
): Promise<{ confirmed: boolean }> => {
  // The step signal may have fired already, so the kill call gets a fresh one.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CANCEL_TIMEOUT_MS);
  try {
    return await killJob({ ...connectorContext, abortSignal: controller.signal }, jobId, identity);
  } finally {
    clearTimeout(timer);
  }
};

interface Deps {
  getActionsStart: () => ActionsPluginStartContract | undefined;
}

const logCommandStreams = (
  logger: { info: (message: string) => void; warn: (message: string) => void },
  result: RemoteHostJobStatus
): void => {
  if (result.stdout) logger.info(result.stdout);
  if (result.stderr) logger.warn(result.stderr);
};

const lostProcessMessage = (result: RemoteHostJobStatus): string => {
  const subject =
    result.pid != null ? `Remote command process ${result.pid}` : 'Remote command process';
  const message = `${subject} is no longer running and did not record an exit code. It was likely killed by the operating system or an external signal.`;
  return result.stderr ? `${message}\n${result.stderr}` : message;
};

const failIfProcessLost = (
  logger: { info: (message: string) => void; warn: (message: string) => void },
  result: RemoteHostJobStatus
): void => {
  if (result.status !== 'lost') {
    return;
  }

  logCommandStreams(logger, result);
  throw new ExecutionError({
    type: 'RemoteProcessLost',
    message: lostProcessMessage(result),
    details: result.pid != null ? { pid: result.pid } : undefined,
  });
};

const completeCommand = (
  logger: { info: (message: string) => void; warn: (message: string) => void },
  result: RemoteHostJobStatus
): { output: unknown } => {
  logCommandStreams(logger, result);

  if (result.exitCode !== 0) {
    throw new ExecutionError({
      type: 'ScriptExecutionError',
      message: result.stderr || `Script exited with code ${result.exitCode}`,
      details: { exitCode: result.exitCode },
    });
  }

  return { output: parseScriptOutput(result.output) };
};

const toConnectorContext = (
  connectorId: string,
  context: {
    contextManager: { getFakeRequest: () => ConnectorCallContext['request'] };
    abortSignal: AbortSignal;
  },
  getActionsStart: () => ActionsPluginStartContract | undefined
): ConnectorCallContext => ({
  connectorId,
  request: context.contextManager.getFakeRequest(),
  actionsStart: getActionsStart(),
  abortSignal: context.abortSignal,
});

export const createRemoteHostRunCommandStepDefinition = ({ getActionsStart }: Deps) =>
  createPollServerStepDefinition({
    ...remoteHostRunCommandStepCommonDefinition,
    stateSchema: StateSchema,
    policy: {
      strategy: 'exponential',
      initialMs: 1000,
      maxMs: 5000,
    },
    ceilings: {
      // The step enforces MAX_POLL_ATTEMPTS itself and kills the job. This is only a backstop.
      maxAttempts: MAX_POLL_ATTEMPTS + 10,
      maxWaitMs: 60000,
    },
    start: async (context) => {
      // The engine still renders `input.command`. The step runs the unrendered field,
      // so a {{ }} in the command is text on the host rather than shell.
      const command = context.rawInput.command;
      const connectorId = context.config['connector-id'];

      if (typeof command !== 'string' || command.trim().length === 0) {
        return { error: new Error('Command is required') };
      }

      const workflowContext = context.contextManager.getContext();
      const iteration = workflowContext.foreach?.index ?? workflowContext.while?.iteration;
      const jobId = createStableJobId({
        executionId: workflowContext.execution.id,
        stepId: context.stepId,
        iteration,
      });
      const maxBytes = context.maxStepSizeBytes ?? 0;
      let result: RemoteHostJobStatus & { jobId: string; identity: VerifiedSshIdentity };
      try {
        result = await startJob(
          toConnectorContext(connectorId, context, getActionsStart),
          command,
          {
            jobId,
            env: context.input.env,
            cwd: context.input.cwd,
            maxBytes,
          }
        );
      } catch (error) {
        const unknown = toUnknownExecutionError(error);
        if (unknown) {
          throw unknown;
        }
        throw error;
      }

      if (result.status === 'running') {
        logCommandStreams(context.logger, result);
        return {
          state: {
            jobId: result.jobId,
            stdoutOffset: result.stdoutOffset,
            stderrOffset: result.stderrOffset,
            polls: 0,
            identity: result.identity,
          },
        };
      }

      failIfProcessLost(context.logger, result);
      return completeCommand(context.logger, result);
    },
    poll: async (context) => {
      const { config, state } = context;
      if (!state?.jobId) {
        throw new Error('Invalid state for polling remote command execution');
      }

      const polls = (state.polls ?? 0) + 1;
      if (!state.identity?.hostKey) {
        throw new ExecutionError({
          type: 'RemoteJobOutcomeUnknown',
          message: 'The launch has no verified host key, so the remote job outcome is unknown.',
        });
      }
      if (polls > MAX_POLL_ATTEMPTS) {
        let confirmed = false;
        try {
          const killed = await killJobWithTimeout(
            toConnectorContext(config['connector-id'], context, getActionsStart),
            state.jobId,
            state.identity
          );
          confirmed = killed.confirmed;
        } catch (error) {
          const unknown = toUnknownExecutionError(error);
          if (unknown) {
            throw unknown;
          }
          context.logger.warn(
            `Failed to clean up remote command: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
        if (!confirmed) {
          throw new ExecutionError({
            type: 'RemoteJobOutcomeUnknown',
            message: `Remote command was still running after ${MAX_POLL_ATTEMPTS} status checks. ${UNKNOWN_KILL_MESSAGE}`,
          });
        }
        throw new ExecutionError({
          type: 'RemoteCommandTimeout',
          message: `Remote command was still running after ${MAX_POLL_ATTEMPTS} status checks. It was terminated.`,
        });
      }

      let result: RemoteHostJobStatus;
      try {
        result = await pollJob(
          toConnectorContext(config['connector-id'], context, getActionsStart),
          {
            jobId: state.jobId,
            stdoutOffset: state.stdoutOffset,
            stderrOffset: state.stderrOffset,
            identity: state.identity,
          },
          context.maxStepSizeBytes ?? 0
        );
      } catch (error) {
        const unknown = toUnknownExecutionError(error);
        if (unknown) {
          throw unknown;
        }
        if (context.abortSignal.aborted || !(error instanceof RemoteHostUnreachableError)) {
          throw error;
        }

        context.logger.warn(
          `SSH host is unreachable (${error.message}). The remote command is still running; polling will continue.`
        );
        return {
          state: {
            jobId: state.jobId,
            stdoutOffset: state.stdoutOffset,
            stderrOffset: state.stderrOffset,
            polls,
            identity: state.identity,
          },
        };
      }

      if (result.status === 'running') {
        logCommandStreams(context.logger, result);
        return {
          state: {
            jobId: state.jobId,
            stdoutOffset: result.stdoutOffset,
            stderrOffset: result.stderrOffset,
            polls,
            identity: state.identity,
          },
        };
      }

      failIfProcessLost(context.logger, result);
      return completeCommand(context.logger, result);
    },
    onCancel: async (context) => {
      const state = (context as { state?: StepState }).state;
      if (!state?.jobId) {
        return;
      }
      if (!state.identity?.hostKey) {
        throw new ExecutionError({
          type: 'RemoteJobOutcomeUnknown',
          message: 'The launch has no verified host key, so the remote job outcome is unknown.',
        });
      }

      let confirmed = false;
      try {
        const killed = await killJobWithTimeout(
          toConnectorContext(
            context.config['connector-id'],
            { contextManager: context.contextManager, abortSignal: context.abortSignal },
            getActionsStart
          ),
          state.jobId,
          state.identity
        );
        confirmed = killed.confirmed;
      } catch (error) {
        const unknown = toUnknownExecutionError(error);
        if (unknown) {
          throw unknown;
        }
        throw error;
      }
      if (!confirmed) {
        throw new ExecutionError({
          type: 'RemoteJobOutcomeUnknown',
          message: UNKNOWN_KILL_MESSAGE,
        });
      }
    },
  });
