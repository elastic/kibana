/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type {
  ChangeHistoryInsightsPluginStart,
  ObjectInsightsResponse,
} from '@kbn/change-history-insights-plugin/server';
import { ALERTING_V2_INSIGHTS_PROVIDER_ID } from '../../../../common/rule_changes_history_constants';
import { ALERTING_LOG_CODES } from '../../../lib/errors/error_codes';
import { createLoggerService } from '../../../lib/services/logger_service/logger_service.mock';
import {
  getRuleChangeHistoryInsightsTool,
  getRuleChangeHistoryInsightsToolId,
} from './get_rule_change_history_insights';

const insightsResponse: ObjectInsightsResponse = {
  providerId: ALERTING_V2_INSIGHTS_PROVIDER_ID,
  objectId: 'rule-1',
  objectTitle: 'High CPU',
  metricDefinitions: [],
  versions: [],
  hasMore: false,
};

describe('getRuleChangeHistoryInsightsTool', () => {
  let loggerService: ReturnType<typeof createLoggerService>['loggerService'];
  let mockLogger: ReturnType<typeof createLoggerService>['mockLogger'];
  let getObjectInsights: jest.MockedFunction<ChangeHistoryInsightsPluginStart['getObjectInsights']>;

  beforeEach(() => {
    ({ loggerService, mockLogger } = createLoggerService());
    getObjectInsights = jest.fn();
  });

  const createTool = () =>
    getRuleChangeHistoryInsightsTool({
      attachmentId: 'attach-1',
      ruleId: 'rule-1',
      logger: loggerService,
      changeHistoryInsights: { getObjectInsights },
    });

  describe('id', () => {
    it('is unique per attachment instance', () => {
      expect(getRuleChangeHistoryInsightsToolId('attach-1')).toBe(
        'platform.alerting.get_rule_change_history_insights.attach-1'
      );
      expect(createTool().id).toBe(getRuleChangeHistoryInsightsToolId('attach-1'));
    });
  });

  describe('definition', () => {
    it('is a builtin read-only tool that explains the comparison verdicts', () => {
      const tool = createTool();
      expect(tool.type).toBe(ToolType.builtin);
      expect(tool.description).toContain('rule-1');
      expect(tool.description).toContain('read-only');
      expect(tool.description).toContain('insufficient_data');
    });

    it.each([
      [{}, true],
      [{ limit: 1 }, true],
      [{ limit: 25 }, true],
      [{ limit: 0 }, false],
      [{ limit: 26 }, false],
      [{ limit: 2.5 }, false],
    ])('schema accepts %j: %s', (args, valid) => {
      expect(createTool().schema.safeParse(args).success).toBe(valid);
    });
  });

  describe('handler', () => {
    it('returns insights for the attached rule as the requesting user', async () => {
      getObjectInsights.mockResolvedValueOnce(insightsResponse);
      const context = agentBuilderMocks.tools.createHandlerContext();

      const result = await createTool().handler({}, context);

      expect(getObjectInsights).toHaveBeenCalledWith(context.request, {
        providerId: ALERTING_V2_INSIGHTS_PROVIDER_ID,
        objectId: 'rule-1',
        limit: undefined,
      });
      expect(result).toEqual({
        results: [{ type: ToolResultType.other, data: insightsResponse }],
      });
    });

    it('forwards the requested limit', async () => {
      getObjectInsights.mockResolvedValueOnce(insightsResponse);

      await createTool().handler({ limit: 3 }, agentBuilderMocks.tools.createHandlerContext());

      expect(getObjectInsights).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ limit: 3 })
      );
    });

    it.each([
      [Boom.notFound('Rule not found'), 'Rule not found'],
      [Boom.forbidden('Missing privileges'), 'Missing privileges'],
    ])('returns %s to the agent without logging', async (error, reason) => {
      getObjectInsights.mockRejectedValueOnce(error);

      const result = await createTool().handler({}, agentBuilderMocks.tools.createHandlerContext());

      expect(result).toEqual({
        results: [
          {
            type: ToolResultType.error,
            data: {
              message: `Failed to get change history insights for rule "rule-1": ${reason}`,
            },
          },
        ],
      });
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it.each([
      ['a Boom 503', Boom.serverUnavailable('index .kibana_change_history is not ready')],
      ['an unexpected error', new Error('search failed on .kibana_change_history')],
    ])('hides the internal message of %s and logs a warning', async (_label, error) => {
      getObjectInsights.mockRejectedValueOnce(error);

      const result = await createTool().handler({}, agentBuilderMocks.tools.createHandlerContext());

      expect(result).toEqual({
        results: [
          {
            type: ToolResultType.error,
            data: {
              message:
                'Failed to get change history insights for rule "rule-1": change history is currently unavailable',
            },
          },
        ],
      });
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Failed to get rule change history insights',
        expect.objectContaining({
          labels: {
            rule_id: 'rule-1',
            space_id: 'default',
            code: ALERTING_LOG_CODES.AGENT_BUILDER_GET_RULE_CHANGE_HISTORY_INSIGHTS_FAILED,
          },
          error: expect.objectContaining({ message: error.message }),
        })
      );
    });
  });
});
