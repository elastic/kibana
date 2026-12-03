/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  HookExecutionMode,
  HookLifecycle,
  type AgentBuilderPluginSetup,
} from '@kbn/agent-builder-server';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import type { NightshiftInvestigationsClient } from '../client/investigations_client';

const MAX_FAILURE_REASON_LENGTH = 10_000;

export const registerRoundLifecycleHooks = ({
  agentBuilder,
  deps,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  deps: {
    getInvestigationsClient: (request: KibanaRequest) => NightshiftInvestigationsClient;
    logger: Logger;
  };
}): void => {
  const { getInvestigationsClient, logger } = deps;
  agentBuilder.hooks.register({
    id: 'nightshift-round-failure',
    hooks: {
      [HookLifecycle.afterExecutionFailure]: {
        mode: HookExecutionMode.blocking,
        // A workflow marks its own run, and a stopped chat is not a failed investigation.
        handler: async ({
          agentId,
          conversationId,
          conversationAccess,
          request,
          roundId,
          error,
          aborted,
          workflowExecutionId,
        }) => {
          if (
            agentId !== NIGHTSHIFT_INVESTIGATION_AGENT_ID ||
            !conversationId ||
            conversationAccess === 'readOnly' ||
            workflowExecutionId ||
            aborted
          ) {
            return;
          }
          try {
            await getInvestigationsClient(request).markRoundFailed({
              investigationId: conversationId,
              roundId,
              reason: error.message.slice(0, MAX_FAILURE_REASON_LENGTH),
            });
          } catch (markError) {
            logger.warn(
              `Could not mark the round of investigation ${conversationId} as failed: ${
                markError instanceof Error ? markError.message : String(markError)
              }`
            );
          }
        },
      },
    },
  });
};
