/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { NIGHTSHIFT_DETECTION_SNAPSHOT_EVENT } from './detection_snapshot_event';
import {
  reportDetectionSnapshots,
  type DetectionSnapshotSources,
  type SnapshotAutomation,
} from './detection_snapshot_task';
import type { SnapshotRule } from './is_rule_wired';

const automation = (
  row: SnapshotAutomation['trigger']['rows'][number],
  isEnabled = true,
  runtime: SnapshotAutomation['runtime'] = {}
): SnapshotAutomation => ({ isEnabled, workflowId: 'workflow', trigger: { rows: [row] }, runtime });

const setup = ({
  automations = [],
  rules = [],
  spaceIds = ['default'],
}: {
  automations?: SnapshotAutomation[];
  rules?: SnapshotRule[];
  spaceIds?: string[];
} = {}) => {
  const sources: jest.Mocked<DetectionSnapshotSources> = {
    listSpaceIds: jest.fn().mockResolvedValue(spaceIds),
    listAutomations: jest.fn().mockResolvedValue(automations),
    findEligibleRules: jest.fn(async (_spaceId, { page, perPage }) => ({
      rules: rules.slice((page - 1) * perPage, page * perPage),
      total: rules.length,
    })),
    listConnectors: jest.fn().mockResolvedValue([
      { actionTypeId: '.datadog', isInboundEventsEnabled: true },
      { actionTypeId: '.datadog', isInboundEventsEnabled: true },
      { actionTypeId: '.datadog', isInboundEventsEnabled: false },
      { actionTypeId: '.slack2', isInboundEventsEnabled: true },
    ]),
    getAlertActivity: jest.fn().mockResolvedValue({
      activeConnectorSources: ['datadog'],
      external_sources_active_24h: 2,
      external_alerts_24h: 7,
      significant_events_24h: 3,
    }),
    countMemoryPages: jest.fn().mockResolvedValue(undefined),
    getSettings: jest.fn().mockResolvedValue({
      custom_context_snippets: 4,
      sandbox_allowlist_hosts: 5,
      quota_enabled: true,
      quota_limit_total: 10,
      quota_limit_reached_today: false,
      decision_trees: 2,
      nightshift_sources_total: 3,
      nightshift_sources_enabled: 1,
    }),
    getKnowledgeCounts: jest.fn().mockResolvedValue(undefined),
  };
  const analytics = { reportEvent: jest.fn() };
  const logger = loggingSystemMock.createLogger();
  const run = (signal = new AbortController().signal) =>
    reportDetectionSnapshots({ analytics, sources, logger }, signal);
  return { sources, analytics, logger, run };
};

describe('reportDetectionSnapshots', () => {
  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(0));
  afterEach(() => jest.restoreAllMocks());

  it('counts the rules enabled automations match as wired in', async () => {
    const { analytics, run } = setup({
      automations: [
        automation({ kind: 'alert', tags: ['payments'] }),
        automation({ kind: 'alert', ruleNames: ['disk full'] }, false, { dailyDispatchLimit: 3 }),
      ],
      rules: [
        { id: '1', name: 'checkout latency', tags: ['payments'] },
        { id: '2', name: 'disk full', tags: [] },
        { id: '3', name: 'refund errors', tags: ['payments'] },
      ],
    });

    await run();

    expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
    expect(analytics.reportEvent).toHaveBeenCalledWith(NIGHTSHIFT_DETECTION_SNAPSHOT_EVENT, {
      space_id: 'default',
      rules_eligible: 3,
      rules_wired_in: 2,
      rules_truncated: false,
      automations_total: 2,
      automations_enabled: 1,
      automations_alert_total: 2,
      automations_alert_enabled: 1,
      automations_significant_event_total: 0,
      automations_significant_event_enabled: 0,
      automations_schedule_total: 0,
      automations_schedule_enabled: 0,
      automations_slack_total: 0,
      automations_slack_enabled: 0,
      automations_daily_limit_configured: 1,
      connectors_configured: 4,
      connectors_by_type: [
        { connector_type: '.datadog', count: 3 },
        { connector_type: '.slack2', count: 1 },
      ],
      external_connectors_configured: 2,
      external_connectors_active_24h: 2,
      external_sources_active_24h: 2,
      external_alerts_24h: 7,
      significant_events_24h: 3,
      memory_enabled: false,
      custom_context_snippets: 4,
      sandbox_allowlist_hosts: 5,
      quota_enabled: true,
      quota_limit_total: 10,
      quota_limit_reached_today: false,
      decision_trees: 2,
      nightshift_sources_total: 3,
      nightshift_sources_enabled: 1,
    });
  });

  it('counts an automation once under each trigger kind it has', async () => {
    const { analytics, run } = setup({
      automations: [
        {
          isEnabled: true,
          workflowId: 'workflow',
          runtime: {},
          trigger: {
            rows: [
              { kind: 'slack', event: 'message' },
              { kind: 'slack', event: 'message', channels: ['C1'] },
              { kind: 'schedule', schedulePreset: 'hourly' },
              { kind: 'significant_event' },
            ],
          },
        },
        automation({ kind: 'slack', event: 'message' }, false),
        automation({ kind: 'significant_event' }, false),
      ],
    });

    await run();

    expect(analytics.reportEvent).toHaveBeenCalledWith(
      NIGHTSHIFT_DETECTION_SNAPSHOT_EVENT,
      expect.objectContaining({
        automations_total: 3,
        automations_enabled: 1,
        automations_significant_event_total: 2,
        automations_significant_event_enabled: 1,
        automations_alert_total: 0,
        automations_alert_enabled: 0,
        automations_schedule_total: 1,
        automations_schedule_enabled: 1,
        automations_slack_total: 2,
        automations_slack_enabled: 1,
      })
    );
  });

  it('skips the rule scan when an automation has no rule filter', async () => {
    const { sources, analytics, run } = setup({
      automations: [automation({ kind: 'alert', severities: ['critical'] })],
      rules: Array.from({ length: 3 }, (_, index) => ({
        id: `${index}`,
        name: `rule ${index}`,
        tags: [],
      })),
    });

    await run();

    expect(analytics.reportEvent.mock.calls[0][1]).toMatchObject({
      rules_eligible: 3,
      rules_wired_in: 3,
    });
    expect(sources.findEligibleRules).toHaveBeenCalledTimes(1);
  });

  it('marks the snapshot truncated past the scan limit', async () => {
    const { sources, analytics, run } = setup({
      automations: [automation({ kind: 'alert', tags: ['payments'] })],
    });
    sources.findEligibleRules.mockImplementation(async (_spaceId, { page, perPage }) => ({
      rules: Array.from({ length: perPage }, (_, index) => ({
        id: `${page}-${index}`,
        name: 'rule',
        tags: ['payments'],
      })),
      total: 10_001,
    }));

    await run();

    expect(analytics.reportEvent.mock.calls[0][1]).toMatchObject({
      rules_eligible: 10_001,
      rules_wired_in: 10_000,
      rules_truncated: true,
    });
  });

  it('counts a rule that repeats across pages once', async () => {
    const { sources, analytics, run } = setup({
      automations: [automation({ kind: 'alert', tags: ['payments'] })],
    });
    const page = Array.from({ length: 500 }, (_, index) => ({
      id: `${index}`,
      name: 'rule',
      tags: ['payments'],
    }));
    sources.findEligibleRules
      .mockResolvedValueOnce({ rules: page, total: 501 })
      .mockResolvedValueOnce({ rules: [page[0]], total: 501 });

    await run();

    expect(analytics.reportEvent.mock.calls[0][1]).toMatchObject({
      rules_eligible: 501,
      rules_wired_in: 500,
      rules_truncated: false,
    });
  });

  it('adds memory and knowledge counts when they are available', async () => {
    const { sources, analytics, run } = setup();
    sources.countMemoryPages.mockResolvedValue(0);
    sources.getKnowledgeCounts.mockResolvedValue({
      knowledge_indicators_features: 10,
      knowledge_indicators_queries: 6,
      significant_event_rules: 4,
      significant_event_rules_active: 3,
      significant_events_total: 9,
      significant_events_open: 2,
    });

    await run();

    expect(analytics.reportEvent.mock.calls[0][1]).toMatchObject({
      memory_enabled: true,
      memory_pages: 0,
      knowledge_indicators_features: 10,
      significant_event_rules_active: 3,
      significant_events_open: 2,
    });
  });

  it('reports the snapshot without knowledge counts when their read fails', async () => {
    const { sources, analytics, run } = setup();
    sources.getKnowledgeCounts.mockRejectedValue(new Error('esql timeout'));

    await run();

    const [, event] = analytics.reportEvent.mock.calls[0];
    expect(event).toMatchObject({ space_id: 'default', external_alerts_24h: 7 });
    expect(event).not.toHaveProperty('knowledge_indicators_features');
  });

  it('skips a space whose read fails and reports the others', async () => {
    const { sources, analytics, run } = setup({ spaceIds: ['default', 'marketing'] });
    sources.getAlertActivity.mockRejectedValueOnce(new Error('shard failure'));

    await run();

    expect(analytics.reportEvent.mock.calls.map(([, event]) => event.space_id)).toEqual([
      'marketing',
    ]);
  });

  it('starts from a different space each day', async () => {
    const { analytics, run } = setup({ spaceIds: ['c', 'a', 'b'] });
    jest.spyOn(Date, 'now').mockReturnValue(4 * 24 * 60 * 60 * 1000);

    await run();

    expect(analytics.reportEvent.mock.calls.map(([, event]) => event.space_id)).toEqual([
      'b',
      'c',
      'a',
    ]);
  });

  it('passes the abort signal to the reads', async () => {
    const { sources, run } = setup();
    const { signal } = new AbortController();

    await run(signal);

    expect(sources.getAlertActivity).toHaveBeenCalledWith('default', expect.anything(), signal);
    expect(sources.countMemoryPages).toHaveBeenCalledWith('default', signal);
    expect(sources.getKnowledgeCounts).toHaveBeenCalledWith('default', signal);
  });

  it('stops and logs the spaces left on abort', async () => {
    const { sources, analytics, logger, run } = setup({ spaceIds: ['a', 'b', 'c'] });
    const controller = new AbortController();
    sources.countMemoryPages.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
      controller.abort();
      throw new Error('aborted');
    });

    await run(controller.signal);

    expect(analytics.reportEvent.mock.calls.map(([, event]) => event.space_id)).toEqual(['a']);
    expect(logger.warn).toHaveBeenCalledWith(
      'Detection snapshot aborted: 2 of 3 space(s) not reported'
    );
  });
});
