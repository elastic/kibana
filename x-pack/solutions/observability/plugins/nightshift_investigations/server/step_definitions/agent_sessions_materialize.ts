/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { AGENT_SESSIONS_DIR } from '../../common/agent_sessions';
import type { NightshiftSandboxStart } from '../sandbox_audit';
import { usesAgentSessions } from '../agents/agent_policy';
import { materializeAgentSessions } from '../agent_sessions/materialize';
import { degradeOnWriterFailure } from '../lib/hydrate_notification';
import { unscopeConversationId } from '../tools/sandbox_bash/tool_utils';
import { getSandboxStepCaller } from './sandbox_caller';
import { withTimeout } from './with_timeout';

/** Caps a stuck write so it cannot stall the rest of the parallel hydrate. */
const MATERIALIZE_TIMEOUT_MS = 40_000;

/**
 * Reads the recorded sessions with the Kibana internal user, not the workflow's service account:
 * the Nightshift agent role has no access to the agent trace indices. Every session lands in the
 * assistant's workspace, so this is the one place that decides what the assistant can recall.
 */
export const agentSessionsMaterializeStepDefinition = ({
  getSandboxStart,
  getInternalEsClient,
  logger,
}: {
  getSandboxStart: () => NightshiftSandboxStart | undefined;
  getInternalEsClient: () => ElasticsearchClient | undefined;
  logger: Logger;
}) =>
  createServerStepDefinition({
    id: 'nightshift.agentSessionsMaterialize',
    label: 'Materialize Nightshift Agent Sessions to Sandbox',
    category: StepCategory.Ai,
    description:
      `Writes recorded agent sessions into ${AGENT_SESSIONS_DIR} for the sandbox obtained ` +
      'earlier in this workflow, so the assistant can search past sessions. Does not allocate; ' +
      'uses sandbox_id as-is.',
    inputSchema: z.object({
      sandbox_id: z
        .string()
        .min(1)
        .max(1024)
        .describe('Workspace key from nightshift.obtainSandbox. Already space-scoped.'),
      agent_id: z
        .string()
        .max(1024)
        .optional()
        .describe('Agent for this round. Only the assistant reads past sessions.'),
    }),
    outputSchema: z.object({
      sandbox_id: z.string().describe('Sandbox that received the session files.'),
      skipped: z.boolean().optional(),
      failed: z.boolean().optional().describe('The write failed; its contents may be incomplete.'),
      notification: z
        .string()
        .describe('Empty unless the write failed; then the incomplete-materialization notice.'),
    }),
    handler: async (context) => {
      const { sandbox_id: sandboxId, agent_id: agentId } = context.input;
      const { spaceId } = context.contextManager.getContext().workflow;

      if (!usesAgentSessions(agentId)) {
        return { output: { sandbox_id: sandboxId, skipped: true, notification: '' } };
      }
      const sandboxStart = getSandboxStart();
      if (!sandboxStart) {
        throw new Error(
          'The sandbox is not configured — ' +
            'ensure the sandbox plugin is installed and configured.'
        );
      }
      const esClient = getInternalEsClient();
      if (!esClient) {
        throw new Error('Elasticsearch is not available yet.');
      }
      const session = sandboxStart.getSessionForSpace(
        spaceId,
        unscopeConversationId(spaceId, sandboxId),
        getSandboxStepCaller(context)
      );

      try {
        await withTimeout(
          (signal) =>
            materializeAgentSessions({
              session,
              esClient,
              logger,
              signal,
            }),
          MATERIALIZE_TIMEOUT_MS,
          `Agent sessions materialize timed out after ${MATERIALIZE_TIMEOUT_MS}ms`,
          context.abortSignal
        );
      } catch (error) {
        logger.error(
          `Agent sessions materialize failed for sandbox ${sandboxId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        // Degrade to a system_update line: this runs in a before-agent hook, where a throw would
        // abort the round over one directory.
        return {
          output: {
            sandbox_id: sandboxId,
            ...degradeOnWriterFailure({
              logger: context.logger,
              label: 'Agent sessions materialize',
              sandboxId,
              directory: AGENT_SESSIONS_DIR,
              error,
            }),
          },
        };
      }
      return { output: { sandbox_id: sandboxId, notification: '' } };
    },
  });
