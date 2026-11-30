/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import {
  HookExecutionMode,
  HookLifecycle,
  type AgentBuilderPluginSetup,
} from '@kbn/agent-builder-server';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { FindingsCoordinator } from './coordinator';
import {
  FINDINGS_RECORDER_AFTER_EXECUTION_HOOK_ID,
  FINDINGS_RECORDER_CYCLE_HOOK_ID,
  FINDINGS_RECORDER_EVERY_CYCLES,
  FINDINGS_RECORDER_FINAL_TIMEOUT_MS,
  FINDINGS_RECORDER_LIVE_TIMEOUT_MS,
} from './constants';
import { extractAnswer } from './messages';
import { runFindingsPass, type FindingsPassDeps } from './run_pass';

/** Slack above the pass's own abort, so the pass ends first and the hook never times out. */
const AFTER_EXECUTION_HOOK_TIMEOUT_MS = FINDINGS_RECORDER_FINAL_TIMEOUT_MS + 15_000;

/**
 * Records the investigation's findings from outside the agent, so the agent needs no recording
 * tools and carries none of that prompt:
 *
 * - a cycle hook starts a non-blocking pass every few cycles, so findings appear while the
 *   investigation runs. It never waits and never adds anything to the agent's context;
 * - a blocking after-execution hook runs the final pass from the agent's answer, so the verdict
 *   exists before the investigation reports completed and notifications go out.
 */
export const registerFindingsRecorder = ({
  agentBuilder,
  deps,
  logger,
  coordinator = new FindingsCoordinator(),
}: {
  agentBuilder: AgentBuilderPluginSetup;
  deps: FindingsPassDeps;
  logger: Logger;
  coordinator?: FindingsCoordinator;
}): void => {
  agentBuilder.hooks.registerCycleHook({
    id: FINDINGS_RECORDER_CYCLE_HOOK_ID,
    when: { everyCycles: FINDINGS_RECORDER_EVERY_CYCLES },
    boundAgents: [NIGHTSHIFT_INVESTIGATION_AGENT_ID],
    getHandler: async ({ conversation, request, abortSignal, input, services }) => {
      const conversationId = conversation.id;
      // A read-only run must not write findings, as in the final pass below.
      if (!conversationId || conversation.access === 'readOnly') return undefined;
      const question = typeof input?.message === 'string' ? input.message : undefined;

      const memory = coordinator.memory(conversationId);
      // The cycle hook is not told the connector, but the run's own default model is it.
      const connectorId = await services.modelProvider
        .getDefaultModel()
        .then((model) => model.connector.connectorId)
        .catch(() => undefined);
      return ({ steps }) => {
        coordinator.startLive({
          conversationId,
          executionSignal: abortSignal,
          timeoutMs: FINDINGS_RECORDER_LIVE_TIMEOUT_MS,
          run: (guard) =>
            runFindingsPass(deps, {
              request,
              conversationId,
              steps,
              guard,
              memory,
              question,
              connectorId,
            }),
        });
      };
    },
  });

  agentBuilder.hooks.register({
    id: FINDINGS_RECORDER_AFTER_EXECUTION_HOOK_ID,
    hooks: {
      [HookLifecycle.afterExecution]: {
        mode: HookExecutionMode.blocking,
        timeout: AFTER_EXECUTION_HOOK_TIMEOUT_MS,
        handler: async (context) => {
          const {
            agentId,
            conversationId,
            conversationAccess,
            round,
            request,
            connectorId,
            agentConfiguration,
          } = context;
          if (
            agentId !== NIGHTSHIFT_INVESTIGATION_AGENT_ID ||
            !conversationId ||
            conversationAccess === 'readOnly'
          ) {
            if (agentId === NIGHTSHIFT_INVESTIGATION_AGENT_ID && conversationId) {
              logger.info(
                `Findings recorder skipped the final pass for ${conversationId}: the conversation is read only`
              );
            }
            return;
          }
          if (round.status !== ConversationRoundStatus.completed) {
            logger.info(
              `Findings recorder skipped the final pass for ${conversationId}: the round is ${round.status}`
            );
            coordinator.release(conversationId);
            return;
          }

          try {
            const startedAt = Date.now();
            const answer = extractAnswer({ responseMessage: round.response?.message }) ?? '';
            // The final pass makes the record final from the agent's answer. A round with none,
            // such as one that was stopped, has nothing to conclude, and running the pass only
            // holds up what comes next until it times out.
            if (answer.trim() === '') {
              logger.info(
                `Findings recorder skipped the final pass for ${conversationId}: the round has no final answer`
              );
              coordinator.release(conversationId);
              return;
            }
            const wrote = await coordinator.runFinal({
              conversationId,
              timeoutMs: FINDINGS_RECORDER_FINAL_TIMEOUT_MS,
              run: (guard) =>
                runFindingsPass(deps, {
                  request,
                  conversationId,
                  steps: round.steps,
                  guard,
                  memory: coordinator.memory(conversationId),
                  question: round.input?.message,
                  answer,
                  connectorId,
                  allowedConnectorIds: agentConfiguration?.connector_ids ?? [],
                }),
            });
            logger.info(
              `Findings recorder final pass for ${conversationId} ${
                wrote ? 'wrote' : 'wrote nothing'
              } after ${Math.round((Date.now() - startedAt) / 1000)}s`
            );
          } catch (error) {
            // The investigation is already done: a recording failure must not fail it.
            logger.warn(
              `Findings recorder final pass failed for ${conversationId}: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
          }
        },
      },
    },
  });
};
