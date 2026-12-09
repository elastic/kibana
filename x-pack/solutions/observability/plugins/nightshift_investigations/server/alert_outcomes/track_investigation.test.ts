/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  ELASTIC_V1_ADAPTER_ID,
  ELASTICSEARCH_CONNECTOR_TYPE_ID,
  elasticV1AlertsAdapter,
} from './adapters/elastic_v1';
import {
  connectorHost,
  slackTsToIso,
  trackInvestigationAlertOutcome,
  type ConversationRoundContext,
  type TrackInvestigationDeps,
} from './track_investigation';
import type { AlertOutcomeTrackingStore } from './tracking_store';
import { INITIAL_CHECK_DELAY_MS } from './types';

jest.mock('./adapters/elastic_v1', () => ({
  ...jest.requireActual('./adapters/elastic_v1'),
  elasticV1AlertsAdapter: { id: 'elastic_v1', source: 'elastic', resolve: jest.fn() },
}));

const resolve = elasticV1AlertsAdapter.resolve as jest.Mock;
const NOW = new Date('2026-11-24T10:05:00.000Z');
const POST_ISO = '2026-11-24T10:00:00.000Z';
const SLACK_TS = String(Date.parse(POST_ISO) / 1000);
const REF = {
  adapter: ELASTIC_V1_ADAPTER_ID,
  connector_id: 'remote-es',
  metadata: {
    alert_uuid: 'alert-1',
    rule_id: 'rule-1',
  },
};

const modelOutput = (overrides: Record<string, unknown> = {}) => ({
  source: 'elastic',
  connector_id: 'remote-es',
  alert_id: 'alert-1',
  rule_id: '',
  instance_key: '',
  ...overrides,
});

const setup = ({
  enabled = true,
  existing = false,
  subjects = [
    {
      subjectType: 'slack_thread',
      slack: { thread_ts: SLACK_TS, permalink: 'https://slack/p1' },
    },
  ],
  conversationContext = {
    isFollowUp: false,
    roundStartedAt: '2026-11-24T10:00:30.000Z',
    automationId: 'auto-1',
  },
  allowedConnectorIds = ['remote-es', 'slack'],
  connectors = [
    {
      id: 'remote-es',
      name: 'Prod cluster',
      actionTypeId: ELASTICSEARCH_CONNECTOR_TYPE_ID,
      config: {
        url: 'https://user:secret@prod.es.example.com:9243/proxy-token?foo=bar',
        selectedActions: ['search'],
      },
    },
    {
      id: 'unassigned-es',
      name: 'Unassigned cluster',
      actionTypeId: ELASTICSEARCH_CONNECTOR_TYPE_ID,
      config: { url: 'https://secret.es.example.com', selectedActions: ['search'] },
    },
    { id: 'slack', name: 'Slack', actionTypeId: '.slack_api', config: { url: 'secret' } },
  ],
  output = modelOutput(),
}: {
  enabled?: boolean;
  existing?: boolean;
  subjects?: Array<{ subjectType: string; slack?: { thread_ts?: string; permalink?: string } }>;
  conversationContext?: ConversationRoundContext;
  allowedConnectorIds?: string[];
  connectors?: Array<Record<string, unknown>>;
  output?: unknown;
} = {}) => {
  resolve.mockReset().mockResolvedValue({ ref: REF });
  const trackingStore = {
    get: jest.fn().mockResolvedValue(existing ? { record: {} } : undefined),
    create: jest.fn().mockResolvedValue(true),
  };
  const inferenceClient = { output: jest.fn().mockResolvedValue({ output }) };
  const telemetry = { reportAlertOutcome: jest.fn() };
  const deps = {
    trackingStore: trackingStore as unknown as AlertOutcomeTrackingStore,
    isEnabled: () => enabled,
    listSubjects: jest.fn().mockResolvedValue(subjects),
    getConversationContext: jest.fn().mockResolvedValue(conversationContext),
    getAllowedConnectorIds: jest.fn().mockResolvedValue(allowedConnectorIds),
    actionsClient: {
      get: jest.fn(),
      execute: jest.fn(),
      getAll: jest.fn().mockResolvedValue(connectors),
    },
    getInferenceClient: jest.fn().mockResolvedValue(inferenceClient),
    telemetry,
    logger: loggingSystemMock.createLogger(),
    now: () => NOW,
  } as unknown as TrackInvestigationDeps;
  const track = (params: Partial<Parameters<typeof trackInvestigationAlertOutcome>[1]> = {}) =>
    trackInvestigationAlertOutcome(deps, {
      spaceId: 'default',
      investigationId: 'inv-1',
      roundId: 'round-1',
      prompt: 'Slack message from Kibana in channel C1:\n\n🔥 High error rate is active',
      toolCalls: [],
      executionStartedAt: '2026-11-24T10:04:50.000Z',
      ...params,
    });
  return { deps, trackingStore, inferenceClient, telemetry, track };
};

describe('trackInvestigationAlertOutcome', () => {
  it('records an alert the adapter verified, with host-only prompt metadata and initial backoff delay', async () => {
    const { track, trackingStore, inferenceClient, telemetry } = setup();
    await expect(track()).resolves.toEqual({ state: 'tracking', source: 'elastic' });

    expect(resolve).toHaveBeenCalledWith(
      {
        source: 'elastic',
        connector_id: 'remote-es',
        identifying_metadata: { alert_id: 'alert-1' },
      },
      { postReceivedAt: POST_ISO },
      expect.anything()
    );
    expect(trackingStore.create).toHaveBeenCalledWith({
      investigation_id: 'inv-1',
      space_id: 'default',
      automation_id: 'auto-1',
      subject_type: 'slack_thread',
      post_received_at: POST_ISO,
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
      state: 'tracking',
      source: 'elastic',
      adapter: ELASTIC_V1_ADAPTER_ID,
      connector_id: 'remote-es',
      proposal: {
        source: 'elastic',
        connector_id: 'remote-es',
        identifying_metadata: { alert_id: 'alert-1' },
      },
      ref: REF,
      check_count: 0,
      next_check_at: new Date(Date.parse(POST_ISO) + INITIAL_CHECK_DELAY_MS).toISOString(),
      consecutive_failures: 0,
    });
    expect(telemetry.reportAlertOutcome).toHaveBeenCalledWith({
      transition: 'tracked',
      source: 'elastic',
      automation_id: 'auto-1',
    });

    const { input } = inferenceClient.output.mock.calls[0][0];
    expect(input).toContain('High error rate is active');
    expect(input).toContain('https://slack/p1');
    expect(input).toContain(
      'id=remote-es type=.elasticsearch name="Prod cluster" host=prod.es.example.com:9243'
    );
    // Never leaks userinfo, path tokens, or unassigned connectors into the prompt.
    expect(input).not.toContain('user:secret');
    expect(input).not.toContain('proxy-token');
    expect(input).not.toContain('unassigned-es');
    expect(input).not.toContain('secret.es.example.com');
  });

  it('refuses to verify a connector not assigned to the investigation agent', async () => {
    const { track, trackingStore } = setup({
      output: modelOutput({ connector_id: 'unassigned-es' }),
    });
    await expect(track()).resolves.toEqual({
      state: 'untrackable',
      source: 'elastic',
      reason: 'no_readable_connector',
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(trackingStore.create).toHaveBeenCalledWith(
      expect.objectContaining({
        state: 'untrackable',
        untrackable_reason: 'no_readable_connector',
      })
    );
  });

  it('prioritizes Elasticsearch connectors ahead of the 50-connector cap', async () => {
    const manyNonEs = Array.from({ length: 60 }, (_, i) => ({
      id: `webhook-${i}`,
      name: `Webhook ${i}`,
      actionTypeId: '.webhook',
      config: {},
    }));
    const targetEs = {
      id: 'late-es',
      name: 'Late ES',
      actionTypeId: ELASTICSEARCH_CONNECTOR_TYPE_ID,
      config: { url: 'https://late.es.example.com' },
    };
    const { track, inferenceClient } = setup({
      allowedConnectorIds: [...manyNonEs.map((c) => c.id), 'late-es'],
      connectors: [...manyNonEs, targetEs],
      output: modelOutput({ connector_id: 'late-es' }),
    });
    await track();
    const { input } = inferenceClient.output.mock.calls[0][0];
    expect(input).toContain(
      'id=late-es type=.elasticsearch name="Late ES" host=late.es.example.com'
    );
  });

  it('leaves no permanent untrackable record on transient verification errors', async () => {
    const { track, trackingStore, telemetry } = setup();
    resolve.mockResolvedValue({ transient_error: 'connect ECONNREFUSED' });
    await expect(track()).resolves.toEqual({ skip_reason: 'failed' });
    expect(trackingStore.create).not.toHaveBeenCalled();
    expect(telemetry.reportAlertOutcome).toHaveBeenCalledWith({
      transition: 'resolve_failed',
      source: 'elastic',
      automation_id: 'auto-1',
    });
  });

  it('records why an alert is untrackable', async () => {
    const { track, trackingStore, telemetry } = setup();
    resolve.mockResolvedValue({ untrackable: 'not_found', detail: 'no alert' });
    await expect(track()).resolves.toEqual({
      state: 'untrackable',
      source: 'elastic',
      reason: 'not_found',
    });
    expect(trackingStore.create).toHaveBeenCalledWith(
      expect.objectContaining({
        state: 'untrackable',
        untrackable_reason: 'not_found',
        untrackable_detail: 'no alert',
      })
    );
    expect(trackingStore.create.mock.calls[0][0]).not.toHaveProperty('next_check_at');
    expect(telemetry.reportAlertOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ transition: 'untrackable', reason: 'not_found' })
    );
  });

  it.each([
    ['a provider without an adapter', modelOutput({ source: 'pagerduty' }), 'unsupported_source'],
    ['an unknown source', modelOutput({ source: 'unknown' }), 'insufficient_identity'],
  ])('does not verify %s', async (_, output, reason) => {
    const { track } = setup({ output });
    await expect(track()).resolves.toMatchObject({ state: 'untrackable', reason });
    expect(resolve).not.toHaveBeenCalled();
  });

  it.each([
    ['a follow-up', {}, { conversationContext: { isFollowUp: true } }, 'follow_up'],
    ['alert outcome tracking turned off', {}, { enabled: false }, 'disabled'],
    ['an investigation already tracked', {}, { existing: true }, 'already_tracked'],
    [
      'an investigation of an alert on this cluster',
      {},
      { subjects: [{ subjectType: 'alert' }] },
      'local_alert_subject',
    ],
    [
      'an investigation of a significant event on this cluster',
      {},
      { subjects: [{ subjectType: 'significant_event' }] },
      'local_alert_subject',
    ],
  ])('skips %s without calling the model', async (_, params, options, skipReason) => {
    const { track, inferenceClient, trackingStore } = setup(options);
    await expect(track(params)).resolves.toEqual({ skip_reason: skipReason });
    expect(inferenceClient.output).not.toHaveBeenCalled();
    expect(trackingStore.create).not.toHaveBeenCalled();
  });

  it('skips when the model is unavailable or the prompt is missing', async () => {
    const missingModel = setup();
    (missingModel.deps.getInferenceClient as jest.Mock).mockResolvedValue(undefined);
    await expect(missingModel.track()).resolves.toEqual({ skip_reason: 'model_unavailable' });

    const missingPrompt = setup();
    await expect(missingPrompt.track({ prompt: '   ' })).resolves.toEqual({
      skip_reason: 'no_round',
    });
  });

  it('falls back to the round start without a Slack thread', async () => {
    const { track, trackingStore } = setup({ subjects: [{ subjectType: 'manual' }] });
    await track();
    expect(trackingStore.create).toHaveBeenCalledWith(
      expect.objectContaining({
        post_received_at: '2026-11-24T10:00:30.000Z',
        subject_type: 'manual',
      })
    );
  });

  it('reports a failed extraction and never throws', async () => {
    const { track, telemetry, trackingStore } = setup({ output: { source: 'not-a-source' } });
    await expect(track()).resolves.toEqual({ skip_reason: 'failed' });
    expect(telemetry.reportAlertOutcome).toHaveBeenCalledWith({
      transition: 'extract_failed',
      automation_id: 'auto-1',
    });
    expect(trackingStore.create).not.toHaveBeenCalled();
  });

  it('treats a concurrent write as already tracked', async () => {
    const { track, trackingStore, telemetry } = setup();
    trackingStore.create.mockResolvedValue(false);
    await expect(track()).resolves.toEqual({ skip_reason: 'already_tracked' });
    expect(telemetry.reportAlertOutcome).not.toHaveBeenCalled();
  });
});

describe('slackTsToIso', () => {
  it('reads Slack message timestamps', () => {
    expect(slackTsToIso('1795600000.000100')).toBe('2026-11-25T09:46:40.000Z');
    expect(slackTsToIso('')).toBeUndefined();
    expect(slackTsToIso('abc')).toBeUndefined();
  });
});

describe('connectorHost', () => {
  it('strips credentials, paths, and query parameters', () => {
    expect(connectorHost('https://user:pass@es.example.com:9243/secret?token=1')).toBe(
      'es.example.com:9243'
    );
    expect(connectorHost('not-a-url')).toBeUndefined();
  });
});
