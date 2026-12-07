/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { CoreStart } from '@kbn/core/server';
import { composeHydrateNotificationContext } from '../lib/hydrate_notification';
import {
  isValidOtelTraceId,
  toDeterministicTraceId,
  withNightshiftBackgroundSpan,
} from '../tracing';
import { composeHydrateNotificationsStepCommonDefinition } from '../../common/workflows/steps/compose_hydrate_notifications';

export const composeHydrateNotificationsStepDefinition = ({
  getSavedObjects,
  getUiSettings,
}: {
  getSavedObjects?: () => CoreStart['savedObjects'] | undefined;
  getUiSettings?: () => CoreStart['uiSettings'] | undefined;
} = {}) =>
  createServerStepDefinition({
    ...composeHydrateNotificationsStepCommonDefinition,
    handler: async (context) => {
      const { model_context: modelContext } = composeHydrateNotificationContext({
        writers: context.input.writers,
      });
      const workflowCtx = context.contextManager.getContext();
      const executionId = workflowCtx?.execution?.id;
      const spaceId = workflowCtx?.workflow?.spaceId ?? 'default';
      const isUuidExecutionId =
        typeof executionId === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(executionId);
      const candidateTraceId = isUuidExecutionId ? toDeterministicTraceId(executionId) : undefined;
      const hasValidOtelTraceId = isValidOtelTraceId(candidateTraceId);
      if (hasValidOtelTraceId && executionId) {
        await withNightshiftBackgroundSpan(
          {
            name: 'nightshift.composeHydrateNotifications',
            traceId: candidateTraceId,
            spaceId,
            workflowExecutionId: executionId,
            request: context.contextManager?.getFakeRequest?.(),
            getSavedObjects,
            getUiSettings,
            logger: context.logger,
            attributes: {
              'nightshift.recalled_ids': JSON.stringify(context.input.recalled_ids),
            },
          },
          async () => undefined
        );
      }
      return {
        output: {
          ...(modelContext ? { model_context: modelContext } : {}),
          workflow_context: {
            'nightshift.semantic_memory.recall': {
              version: 1 as const,
              data: {
                recalled_ids: context.input.recalled_ids,
                ...(hasValidOtelTraceId && executionId
                  ? {
                      materialize_execution_id: executionId,
                      background_trace_id: candidateTraceId,
                    }
                  : {}),
              },
            },
          },
        },
      };
    },
  });
