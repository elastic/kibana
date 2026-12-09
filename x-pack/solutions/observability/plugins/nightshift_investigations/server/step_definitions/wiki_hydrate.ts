/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { AnalyticsServiceSetup, CoreStart, Logger } from '@kbn/core/server';
import type { NightshiftSandboxStart } from '../sandbox_audit';
import { hydrateWikiWorkspace } from '../wiki/register_wiki';
import { WIKI_WORKSPACE_ROOT } from '../wiki/materialize';
import { degradeOnWriterFailure } from '../lib/hydrate_notification';
import { withNightshiftBackgroundSpan } from '../tracing';
import { scopeConversationId, unscopeConversationId } from '../tools/sandbox_bash/tool_utils';
import { getSandboxStepCaller } from './sandbox_caller';
import { withTimeout } from './with_timeout';
import { wikiHydrateStepCommonDefinition } from '../../common/workflows/steps/wiki_hydrate';

/** Caps a stuck write so it cannot stall the rest of the parallel hydrate. */
const HYDRATE_TIMEOUT_MS = 45_000;

export const wikiHydrateStepDefinition = ({
  getSandboxStart,
  getSavedObjects,
  getUiSettings,
  analytics,
  logger,
  isEnabled,
}: {
  getSandboxStart: () => NightshiftSandboxStart | undefined;
  getSavedObjects?: () => CoreStart['savedObjects'] | undefined;
  getUiSettings?: () => CoreStart['uiSettings'] | undefined;
  analytics: AnalyticsServiceSetup;
  logger: Logger;
  isEnabled?: () => boolean;
}) =>
  createServerStepDefinition({
    ...wikiHydrateStepCommonDefinition,
    handler: async (context) => {
      const { sandbox_id: providedSandboxId, conversation_id: conversationId } = context.input;
      const workflowContext = context.contextManager.getContext();
      const { spaceId } = workflowContext.workflow;
      const executionId = workflowContext.execution?.id;
      const sandboxId =
        providedSandboxId ??
        (conversationId !== undefined ? scopeConversationId(spaceId, conversationId) : undefined);
      if (sandboxId === undefined) {
        throw new Error('Either sandbox_id or conversation_id is required.');
      }
      const resolvedConversationId = conversationId ?? unscopeConversationId(spaceId, sandboxId);

      if (isEnabled && !isEnabled()) {
        context.logger.info(`Skipped Wiki hydrate for sandbox ${sandboxId} (flag off)`);
        return {
          output: {
            sandbox_id: sandboxId,
            conversation_id: resolvedConversationId,
            skipped: true,
            notification: '',
          },
        };
      }

      const sandboxStart = getSandboxStart();

      if (!sandboxStart) {
        throw new Error(
          'The sandbox is not configured — ' +
            'ensure the sandbox plugin is installed and configured.'
        );
      }

      const session = sandboxStart.getSessionForSpace(
        spaceId,
        unscopeConversationId(spaceId, sandboxId),
        getSandboxStepCaller(context)
      );

      context.logger.info(`Hydrating Wiki into sandbox ${sandboxId} (space ${spaceId})`);

      // A failed write degrades to a system_update line rather than a failed step:
      // this is a before-agent hook, and aborting the investigator round because one
      // writer could not reach the sandbox is worse than telling the model the
      // directory may be incomplete.
      let hydrateResult: Awaited<ReturnType<typeof hydrateWikiWorkspace>> | undefined;
      try {
        hydrateResult = await withNightshiftBackgroundSpan(
          {
            name: 'nightshift.wikiHydrate',
            traceId: executionId,
            conversationId: resolvedConversationId,
            spaceId,
            workflowExecutionId: executionId,
            request: context.contextManager?.getFakeRequest?.(),
            getSavedObjects,
            getUiSettings,
            logger,
          },
          async (span) => {
            const res = await withTimeout(
              (signal) =>
                hydrateWikiWorkspace({
                  session,
                  esClient: context.contextManager.getScopedEsClient(),
                  spaceId,
                  signal,
                  analytics,
                  conversationId: resolvedConversationId,
                  logger,
                }),
              HYDRATE_TIMEOUT_MS,
              `Wiki hydrate timed out after ${HYDRATE_TIMEOUT_MS}ms`
            );
            if (res && Array.isArray(res.hydratedIds)) {
              span?.setAttribute('nightshift.hydrated_ids', JSON.stringify(res.hydratedIds));
            }
            return res;
          }
        );
      } catch (error) {
        return {
          output: {
            sandbox_id: sandboxId,
            conversation_id: resolvedConversationId,
            ...degradeOnWriterFailure({
              logger: context.logger,
              label: 'Wiki hydrate',
              sandboxId,
              directory: WIKI_WORKSPACE_ROOT,
              error,
            }),
          },
        };
      }

      const hydratedIds =
        typeof hydrateResult === 'object' &&
        hydrateResult !== null &&
        Array.isArray(hydrateResult.hydratedIds)
          ? hydrateResult.hydratedIds
          : undefined;

      return {
        output: {
          sandbox_id: sandboxId,
          conversation_id: resolvedConversationId,
          notification: '',
          ...(hydratedIds ? { hydrated_ids: hydratedIds } : {}),
        },
      };
    },
  });
