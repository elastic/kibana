/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createLoggerService } from '../../lib/services/logger_service/logger_service.mock';
import { ALERTING_LOG_CODES } from '../../lib/errors/error_codes';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import type {
  Attachment,
  VersionedAttachmentWithOrigin,
} from '@kbn/agent-builder-common/attachments';
import {
  ALERT_EPISODE_STATUS,
  ALERT_ATTACHMENT_TYPE,
  type AlertEpisode,
  type AlertAttachmentData,
} from '@kbn/alerting-v2-schemas';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { ObjectInsightsResponse } from '@kbn/change-history-insights-plugin/server';
import type { KibanaRequest } from '@kbn/core-http-server';
import { ALERTING_V2_INSIGHTS_PROVIDER_ID } from '../../../common/rule_changes_history_constants';
import type { EpisodesClient } from '../../lib/episodes_client';
import type { RulesClient } from '../../lib/rules_client';
import type { PrivilegeChecker } from '../../lib/services/privilege_checker/privilege_checker';
import { getRuleToolId } from '../tools/get_rule';
import { getRuleChangeHistoryInsightsToolId } from '../tools/get_rule_change_history_insights';
import { getRuleEventsToolId } from '../tools/get_rule_events';
import { refreshAlertToolId } from '../tools/refresh_alert';
import { createAlertAttachmentType } from './alert_attachment_type';

const SPACE_ID = 'default';

const createResolveContext = (spaceId: string = SPACE_ID) => ({
  ...agentBuilderMocks.attachments.createResolveContextMock(),
  spaceId,
});

const baseEpisodeData: AlertAttachmentData = {
  '@timestamp': '2026-04-10T12:00:00.000Z',
  'alert.id': 'ep-1',
  'alert.status': ALERT_EPISODE_STATUS.ACTIVE,
  'rule.id': 'rule-1',
  group_hash: '98058cb569017ecb6b08b554ecbcb2524ff7dd8971828f4f2e5939c1e6667e56',
  first_timestamp: '2026-04-10T11:00:00.000Z',
  last_timestamp: '2026-04-10T12:00:00.000Z',
  duration: 3600000,
  severity: 'high',
  last_tags: ['ops'],
};

const baseEpisodeRow: AlertEpisode = {
  '@timestamp': '2026-04-10T12:00:00.000Z',
  'episode.id': 'ep-1',
  'episode.status': ALERT_EPISODE_STATUS.ACTIVE,
  'rule.id': 'rule-1',
  group_hash: '98058cb569017ecb6b08b554ecbcb2524ff7dd8971828f4f2e5939c1e6667e56',
  first_timestamp: '2026-04-10T11:00:00.000Z',
  last_timestamp: '2026-04-10T12:00:00.000Z',
  duration: 3600000,
  severity: 'high',
  last_tags: ['ops'],
};

type EpisodeVersionedAttachment = VersionedAttachmentWithOrigin<
  typeof ALERT_ATTACHMENT_TYPE,
  AlertAttachmentData
>;

const buildVersionedAttachment = (
  overrides: Partial<EpisodeVersionedAttachment> = {}
): EpisodeVersionedAttachment => ({
  id: 'attach-1',
  type: ALERT_ATTACHMENT_TYPE,
  current_version: 1,
  versions: [
    {
      version: 1,
      data: baseEpisodeData,
      created_at: '2026-04-10T12:00:00.000Z',
    } as never,
  ],
  origin: 'ep-1',
  origin_snapshot_at: '2026-04-10T12:00:00.000Z',
  ...overrides,
});

describe('createAlertAttachmentType', () => {
  let loggerService: ReturnType<typeof createLoggerService>['loggerService'];
  let mockLogger: ReturnType<typeof createLoggerService>['mockLogger'];
  let getEpisode: jest.Mock;
  let getRule: jest.Mock;
  let canRead: jest.Mock;
  let definition: AttachmentTypeDefinition<typeof ALERT_ATTACHMENT_TYPE, AlertAttachmentData>;

  const createPrivilegeCheckerMock = (canReadResult: boolean = true) => {
    canRead = jest.fn().mockResolvedValue(canReadResult);
    return {
      canRead,
      canWrite: jest.fn().mockResolvedValue(true),
    } as unknown as PrivilegeChecker;
  };

  beforeEach(() => {
    ({ loggerService, mockLogger } = createLoggerService());
    getEpisode = jest.fn();
    getRule = jest.fn();
    const episodesClient = { get: getEpisode } as unknown as EpisodesClient;
    const rulesClient = { getRule } as unknown as RulesClient;
    definition = createAlertAttachmentType({
      logger: loggerService,
      getEpisodesClient: () => episodesClient,
      getRulesClient: () => rulesClient,
      getPrivilegeChecker: () => createPrivilegeCheckerMock(true),
    });
  });

  describe('id', () => {
    it('uses the shared ALERT_ATTACHMENT_TYPE constant', () => {
      expect(definition.id).toBe(ALERT_ATTACHMENT_TYPE);
    });
  });

  describe('validate', () => {
    it('returns valid result when input matches schema', async () => {
      const result = await definition.validate(baseEpisodeData);
      expect(result).toEqual({
        valid: true,
        data: expect.objectContaining({ 'alert.id': 'ep-1' }),
      });
    });

    it('returns invalid result when input is missing required fields', async () => {
      const result = await definition.validate({ foo: 'bar' });
      expect(result.valid).toBe(false);
      if (!result.valid) {
        expect(result.error).toEqual(expect.any(String));
      }
    });
  });

  describe('resolve', () => {
    it('returns episode data parsed against the schema', async () => {
      getEpisode.mockResolvedValueOnce(baseEpisodeRow);

      const result = await definition.resolve!('ep-1', createResolveContext());

      expect(getEpisode).toHaveBeenCalledWith('ep-1');
      expect(result).toEqual(expect.objectContaining({ 'alert.id': 'ep-1' }));
    });

    it('includes the alert label when the rule can be loaded', async () => {
      getEpisode.mockResolvedValueOnce(baseEpisodeRow);
      getRule.mockResolvedValueOnce({ metadata: { name: 'Host CPU high' } });

      const result = await definition.resolve!('ep-1', createResolveContext());

      expect(getRule).toHaveBeenCalledWith({ id: 'rule-1' });
      expect(result).toEqual(expect.objectContaining({ 'alert.label': 'Host CPU high alert' }));
    });

    it('includes the rule name and group when both are available', async () => {
      getEpisode.mockResolvedValueOnce({
        ...baseEpisodeRow,
        episode_data: JSON.stringify({ host: { name: 'web-01' } }),
      });
      getRule.mockResolvedValueOnce({
        metadata: { name: 'Host CPU high' },
        grouping: { fields: ['host.name'] },
      });

      const result = await definition.resolve!('ep-1', createResolveContext());

      expect(result).toEqual(
        expect.objectContaining({ 'alert.label': 'Host CPU high alert for web-01' })
      );
    });

    it('falls back to rule ID label when the rule cannot be loaded and there is no group name', async () => {
      getEpisode.mockResolvedValueOnce(baseEpisodeRow);
      getRule.mockRejectedValueOnce(new Error('not found'));

      const result = await definition.resolve!('ep-1', createResolveContext());

      expect(result).toEqual(expect.objectContaining({ 'alert.label': 'Alert for rule rule-1' }));
    });

    it('falls back to rule ID label when the rule cannot be loaded and grouping fields are unknown', async () => {
      getEpisode.mockResolvedValueOnce({
        ...baseEpisodeRow,
        episode_data: JSON.stringify({ host: { name: 'web-01' } }),
      });
      getRule.mockRejectedValueOnce(new Error('not found'));

      const result = await definition.resolve!('ep-1', createResolveContext());

      expect(result).toEqual(expect.objectContaining({ 'alert.label': 'Alert for rule rule-1' }));
    });

    it('uses grouping fields from the rule when the rule name is missing', async () => {
      getEpisode.mockResolvedValueOnce({
        ...baseEpisodeRow,
        episode_data: JSON.stringify({ host: { name: 'web-01' }, cpu: 95 }),
      });
      getRule.mockResolvedValueOnce({
        metadata: { name: '' },
        grouping: { fields: ['host.name'] },
      });

      const result = await definition.resolve!('ep-1', createResolveContext());

      expect(result).toEqual(expect.objectContaining({ 'alert.label': 'web-01 alert' }));
    });

    it('normalizes null optional fields via alertEpisodeToAlertAttachment', async () => {
      const episodeWithNulls: AlertEpisode = {
        ...baseEpisodeRow,
        triggered_at: null,
        last_ack_action: null,
        last_assignee_uid: null,
        last_snooze_action: null,
        snoozed_until: null,
        last_tags: null,
        episode_data: null,
        severity: null,
      };
      getEpisode.mockResolvedValueOnce(episodeWithNulls);

      const result = await definition.resolve!('ep-1', createResolveContext());

      expect(result).toEqual(
        expect.objectContaining({
          'alert.id': 'ep-1',
          last_ack_action: undefined,
          last_assignee_uid: undefined,
          last_snooze_action: undefined,
          snoozed_until: undefined,
          last_tags: undefined,
          alert_data: undefined,
          severity: undefined,
        })
      );
    });

    it('returns undefined when the alert does not exist', async () => {
      getEpisode.mockResolvedValueOnce(undefined);

      const result = await definition.resolve!('ep-missing', createResolveContext());

      expect(result).toBeUndefined();
    });

    it('returns undefined and logs a warning when the client throws', async () => {
      getEpisode.mockRejectedValueOnce(new Error('boom'));

      const result = await definition.resolve!('ep-missing', createResolveContext());

      expect(result).toBeUndefined();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Failed to resolve episode attachment',
        expect.objectContaining({
          labels: {
            attachment_type: ALERT_ATTACHMENT_TYPE,
            alert_id: 'ep-missing',
            space_id: SPACE_ID,
            code: ALERTING_LOG_CODES.AGENT_BUILDER_EPISODE_RESOLVE_FAILED,
          },
          error: expect.objectContaining({
            message: 'boom',
            type: 'Error',
          }),
        })
      );
    });

    it('returns undefined without fetching when user lacks Alerts: Read', async () => {
      const unauthorizedDefinition = createAlertAttachmentType({
        logger: loggerService,
        getEpisodesClient: () => ({ get: getEpisode }) as unknown as EpisodesClient,
        getRulesClient: () => ({ getRule }) as unknown as RulesClient,
        getPrivilegeChecker: () => createPrivilegeCheckerMock(false),
      });

      const result = await unauthorizedDefinition.resolve!('ep-1', createResolveContext());

      expect(result).toBeUndefined();
      expect(getEpisode).not.toHaveBeenCalled();
      expect(mockLogger.debug).toHaveBeenCalledWith('Unauthorized to resolve episode attachment', {
        labels: {
          attachment_type: ALERT_ATTACHMENT_TYPE,
          alert_id: 'ep-1',
          space_id: SPACE_ID,
        },
      });
    });

    it('resolves episode data when user has Alerts: Read', async () => {
      getEpisode.mockResolvedValueOnce(baseEpisodeRow);

      const result = await definition.resolve!('ep-1', createResolveContext());

      expect(result).toEqual(expect.objectContaining({ 'alert.id': 'ep-1' }));
      expect(getEpisode).toHaveBeenCalledWith('ep-1');
      expect(canRead).toHaveBeenCalledWith('alerts');
    });
  });

  describe('isStale', () => {
    const attachmentWithStatus = (status: AlertAttachmentData['alert.status']) =>
      buildVersionedAttachment({
        versions: [
          {
            version: 1,
            data: { ...baseEpisodeData, 'alert.status': status },
            created_at: '2026-04-10T12:00:00.000Z',
          } as never,
        ],
      });

    it('returns false when origin is missing', async () => {
      const attachment = buildVersionedAttachment({ origin: undefined });

      const result = await definition.isStale!(attachment, createResolveContext());

      expect(result).toBe(false);
      expect(getEpisode).not.toHaveBeenCalled();
    });

    it('returns false when the alert does not exist', async () => {
      getEpisode.mockResolvedValueOnce(undefined);

      const result = await definition.isStale!(buildVersionedAttachment(), createResolveContext());

      expect(result).toBe(false);
    });

    it('returns false when live status matches the snapshot', async () => {
      getEpisode.mockResolvedValueOnce(baseEpisodeRow);

      const result = await definition.isStale!(buildVersionedAttachment(), createResolveContext());

      expect(result).toBe(false);
    });

    it('returns true when live status differs from the snapshot', async () => {
      getEpisode.mockResolvedValueOnce({
        ...baseEpisodeRow,
        'episode.status': ALERT_EPISODE_STATUS.INACTIVE,
      });

      const result = await definition.isStale!(buildVersionedAttachment(), createResolveContext());

      expect(result).toBe(true);
    });

    it('returns false when both snapshot and live episode are inactive', async () => {
      getEpisode.mockResolvedValueOnce({
        ...baseEpisodeRow,
        'episode.status': ALERT_EPISODE_STATUS.INACTIVE,
      });

      const result = await definition.isStale!(
        attachmentWithStatus(ALERT_EPISODE_STATUS.INACTIVE),
        createResolveContext()
      );

      expect(result).toBe(false);
    });

    it('returns true when current_version has no matching version entry', async () => {
      const attachment = buildVersionedAttachment({
        current_version: 99,
      });

      const result = await definition.isStale!(attachment, createResolveContext());

      expect(result).toBe(true);
      expect(getEpisode).not.toHaveBeenCalled();
    });

    it('returns false and logs a warning when the client throws', async () => {
      getEpisode.mockRejectedValueOnce(new Error('boom'));

      const result = await definition.isStale!(buildVersionedAttachment(), createResolveContext());

      expect(result).toBe(false);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Failed to check episode attachment staleness',
        expect.objectContaining({
          labels: {
            attachment_type: ALERT_ATTACHMENT_TYPE,
            alert_id: 'ep-1',
            space_id: SPACE_ID,
            code: ALERTING_LOG_CODES.AGENT_BUILDER_EPISODE_STALENESS_CHECK_FAILED,
          },
          error: expect.objectContaining({
            message: 'boom',
            type: 'Error',
          }),
        })
      );
    });
  });

  describe('format', () => {
    const buildAttachment = (
      data: AlertAttachmentData
    ): Attachment<typeof ALERT_ATTACHMENT_TYPE, AlertAttachmentData> => ({
      id: 'attach-1',
      type: ALERT_ATTACHMENT_TYPE,
      data,
      origin: data['alert.id'],
    });

    const formatValue = async (data: AlertAttachmentData): Promise<string> => {
      const formatted = await definition.format(buildAttachment(data), {
        request: {} as KibanaRequest,
        spaceId: 'default',
      });
      if (!formatted.getRepresentation) {
        throw new Error('expected format() to return getRepresentation');
      }
      const repr = await formatted.getRepresentation();
      return (repr as { type: 'text'; value: string }).value;
    };

    it('includes episode identity and status', async () => {
      const value = await formatValue(baseEpisodeData);
      expect(value).toContain('ep-1');
      expect(value).toContain('Status: active');
      expect(value).toContain('Rule ID: rule-1');
      expect(value).toContain('Severity: high');
      expect(value).toContain('Tags: ops');
    });

    it('identifies the alert as a platform alert, not Security', async () => {
      const value = await formatValue(baseEpisodeData);
      expect(value).toContain('platform alert');
      expect(value).not.toContain('v2');
      expect(value).toContain('not a Security/SIEM detection alert');
      expect(value).toContain('alert-analysis');
      expect(value).toContain('.alerts-security.alerts-*');
    });

    it('includes the alert label when present', async () => {
      const value = await formatValue({
        ...baseEpisodeData,
        'alert.label': 'Host CPU high alert',
      });
      expect(value).toContain('Alert label: Host CPU high alert');
    });

    it('mentions the attachment-scoped refresh, get_rule, and get_rule_events tools', async () => {
      const value = await formatValue(baseEpisodeData);
      expect(value).toContain(refreshAlertToolId('attach-1'));
      expect(value).toContain(getRuleToolId('attach-1'));
      expect(value).toContain(getRuleEventsToolId('attach-1'));
      expect(value).toContain('Call it with no arguments');
      expect(value).toContain('at most 100 rows');
      expect(value).toContain('Do not retry the same window');
      expect(value).toContain('rule-authoring');
    });

    it('exposes refresh_alert, get_rule, and get_rule_events bounded tools unique to the attachment', async () => {
      const formatted = await definition.format(buildAttachment(baseEpisodeData), {
        request: {} as KibanaRequest,
        spaceId: 'default',
      });
      expect(formatted.getBoundedTools).toBeDefined();
      const tools = await formatted.getBoundedTools!();
      expect(tools).toHaveLength(3);
      expect(tools[0]).toEqual(
        expect.objectContaining({
          id: refreshAlertToolId('attach-1'),
          description: expect.stringContaining('ep-1'),
        })
      );
      expect(tools[1]).toEqual(
        expect.objectContaining({
          id: getRuleToolId('attach-1'),
          description: expect.stringContaining('rule-1'),
        })
      );
      expect(tools[1].description).toContain('rule-authoring');
      expect(tools[2]).toEqual(
        expect.objectContaining({
          id: getRuleEventsToolId('attach-1'),
          description: expect.stringContaining('ep-1'),
        })
      );
    });

    it('does not mention change history insights without the plugin', async () => {
      const value = await formatValue(baseEpisodeData);
      expect(value).not.toContain(getRuleChangeHistoryInsightsToolId('attach-1'));
    });

    it('exposes a rule change history insights tool bound to the alert rule when the plugin is available', async () => {
      const insightsResponse = { versions: [] } as unknown as ObjectInsightsResponse;
      const getObjectInsights = jest.fn().mockResolvedValue(insightsResponse);
      definition = createAlertAttachmentType({
        logger: loggerService,
        getEpisodesClient: () => ({ get: getEpisode }) as unknown as EpisodesClient,
        getRulesClient: () => ({ getRule }) as unknown as RulesClient,
        getPrivilegeChecker: () => createPrivilegeCheckerMock(true),
        changeHistoryInsights: { getObjectInsights },
      });

      const formatted = await definition.format(buildAttachment(baseEpisodeData), {
        request: {} as KibanaRequest,
        spaceId: 'default',
      });
      const tools = await formatted.getBoundedTools!();
      expect(tools.map(({ id }) => id)).toEqual([
        refreshAlertToolId('attach-1'),
        getRuleToolId('attach-1'),
        getRuleEventsToolId('attach-1'),
        getRuleChangeHistoryInsightsToolId('attach-1'),
      ]);

      const insightsTool = tools[3];
      if (insightsTool.type !== ToolType.builtin) {
        throw new Error('expected a builtin tool');
      }
      const context = agentBuilderMocks.tools.createHandlerContext();
      const result = await insightsTool.handler({}, context);
      expect(getObjectInsights).toHaveBeenCalledWith(context.request, {
        providerId: ALERTING_V2_INSIGHTS_PROVIDER_ID,
        objectId: 'rule-1',
        limit: undefined,
      });
      expect(result).toEqual({
        results: [{ type: ToolResultType.other, data: insightsResponse }],
      });

      expect(await formatValue(baseEpisodeData)).toContain(
        `Use the ${getRuleChangeHistoryInsightsToolId('attach-1')} tool`
      );
    });
  });

  describe('getAgentDescription', () => {
    it('describes read-only episode context, bounded tools, and rule-authoring skill', () => {
      const description = definition.getAgentDescription!();
      expect(description).toContain('platform alert');
      expect(description).not.toContain('v2');
      expect(description).toContain('not a Security/SIEM detection alert');
      expect(description).toContain('read-only');
      expect(description).toContain('refresh_alert');
      expect(description).toContain('get_rule');
      expect(description).toContain('get_rule_events');
      expect(description).toContain('rule-authoring');
    });
  });

  describe('isReadonly', () => {
    it('is read-only', () => {
      expect(definition.isReadonly).toBe(true);
    });
  });

  describe('getTools', () => {
    it('returns an empty list', () => {
      expect(definition.getTools!()).toEqual([]);
    });
  });
});
