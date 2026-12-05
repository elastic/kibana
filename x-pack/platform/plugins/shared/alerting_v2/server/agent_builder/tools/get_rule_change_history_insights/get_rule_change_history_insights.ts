/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { BuiltinAttachmentBoundedTool } from '@kbn/agent-builder-server/attachments';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { ALERTING_NAMESPACE } from '@kbn/alerting-v2-constants';
import {
  DEFAULT_INSIGHTS_LIMIT,
  MAX_INSIGHTS_LIMIT,
} from '@kbn/change-history-insights-plugin/common';
import type { ChangeHistoryInsightsPluginStart } from '@kbn/change-history-insights-plugin/server';
import { lazySchema, z } from '@kbn/zod/v4';
import { ALERTING_V2_INSIGHTS_PROVIDER_ID } from '../../../../common/rule_changes_history_constants';
import { ALERTING_LOG_CODES } from '../../../lib/errors/error_codes';
import type { LoggerServiceContract } from '../../../lib/services/logger_service/logger_service';

const getRuleChangeHistoryInsightsSchema = lazySchema(() =>
  z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_INSIGHTS_LIMIT)
      .optional()
      .describe(
        `Number of recent versions to inspect (1 to ${MAX_INSIGHTS_LIMIT}, default ${DEFAULT_INSIGHTS_LIMIT}).`
      ),
  })
);

/** Bounded tool id, unique per attachment instance when several rules or alerts are attached. */
export const getRuleChangeHistoryInsightsToolId = (attachmentId: string): string =>
  `${ALERTING_NAMESPACE}.get_rule_change_history_insights.${attachmentId}`;

export interface GetRuleChangeHistoryInsightsToolParams {
  attachmentId: string;
  ruleId: string;
  logger: LoggerServiceContract;
  changeHistoryInsights: ChangeHistoryInsightsPluginStart;
}

const isDenied = (error: unknown): boolean =>
  Boom.isBoom(error) && [403, 404].includes(error.output.statusCode);

/** Only client errors carry a message meant for the caller; others may name internal indices. */
const toAgentMessage = (error: unknown): string =>
  Boom.isBoom(error) && error.output.statusCode < 500
    ? error.output.payload.message
    : 'change history is currently unavailable';

export const getRuleChangeHistoryInsightsTool = ({
  attachmentId,
  ruleId,
  logger,
  changeHistoryInsights,
}: GetRuleChangeHistoryInsightsToolParams): BuiltinAttachmentBoundedTool<
  typeof getRuleChangeHistoryInsightsSchema
> => ({
  id: getRuleChangeHistoryInsightsToolId(attachmentId),
  type: ToolType.builtin,
  description: `Inspect how recent edits to platform alert rule "${ruleId}" (attachment "${attachmentId}") affected its alert volume. This tool is read-only. Returns the rule's recent versions newest first. Each version has a window (from, to, durationMs, and state: active, inactive, or deleted), the actor who made the change, a changeSummary, optional field-level changes (path, before, after) between consecutive snapshots, and metrics breached_events, unique_alerts, and recovered_events. Each metric has its value, a perDay rate, and a server-computed comparison with the nearest older active version: improved, regressed, changed, no_change, or insufficient_data with a reason of window_too_short or low_sample_count. insufficient_data means the version did not run long enough or produce enough events to call a regression, so do not claim one. Inactive versions (rule disabled) report counts without a rate and are skipped as comparison baselines.`,
  schema: getRuleChangeHistoryInsightsSchema,
  handler: async ({ limit }, toolContext) => {
    try {
      const data = await changeHistoryInsights.getObjectInsights(toolContext.request, {
        providerId: ALERTING_V2_INSIGHTS_PROVIDER_ID,
        objectId: ruleId,
        limit,
      });

      return {
        results: [
          {
            type: ToolResultType.other,
            data,
          },
        ],
      };
    } catch (error) {
      if (!isDenied(error)) {
        logger.warn({
          message: 'Failed to get rule change history insights',
          code: ALERTING_LOG_CODES.AGENT_BUILDER_GET_RULE_CHANGE_HISTORY_INSIGHTS_FAILED,
          labels: { rule_id: ruleId, space_id: toolContext.spaceId },
          error,
        });
      }
      return {
        results: [
          {
            type: ToolResultType.error,
            data: {
              message: `Failed to get change history insights for rule "${ruleId}": ${toAgentMessage(
                error
              )}`,
            },
          },
        ],
      };
    }
  },
});
