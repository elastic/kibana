/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import { InvestigationQuotaDeniedError } from '../client/errors';
import type { GetInvestigationsClient } from '../routes/types';
import {
  fetchInvestigationAlertSnapshots,
  parseAlertSnapshot,
  type EnrichAlertSnapshot,
} from '../lib/alert_snapshot';
import { createAlertContextProviderRegistry } from '../lib/alert_context_providers';
import { notifyInvestigationNotStarted } from '../lib/notifications/notify_investigation_not_started';
import { triggerInvestigationStepDefinition } from './trigger_investigation';

jest.mock('../lib/notifications/notify_investigation_not_started', () => ({
  ...jest.requireActual('../lib/notifications/notify_investigation_not_started'),
  notifyInvestigationNotStarted: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../lib/alert_snapshot', () => ({
  fetchInvestigationAlertSnapshots: jest.fn(),
  parseAlertSnapshot: jest.requireActual('../lib/alert_snapshot').parseAlertSnapshot,
}));

jest.mock('@kbn/workflows-extensions/server', () => ({
  createServerStepDefinition: jest.fn((definition) => definition),
}));

const request = {} as KibanaRequest;
const alertsClient = {};
const logger = loggingSystemMock.createLogger();
const burnRateAlert = {
  'kibana.alert.uuid': 'alert-1',
  'kibana.alert.rule.uuid': 'rule-1',
  'kibana.alert.rule.name': 'Checkout burn rate',
  'kibana.alert.rule.rule_type_id': 'slo.rules.burnRate',
  'kibana.alert.rule.category': 'SLO burn rate',
  'kibana.alert.status': 'active',
  'kibana.alert.start': '2026-12-07T14:17:00.000Z',
};
const createContext = (
  input: Record<string, unknown>,
  triggeredBy = 'scheduled',
  metadata: Record<string, string> = {},
  event?: Record<string, unknown>
) =>
  ({
    input,
    logger,
    contextManager: {
      getFakeRequest: jest.fn().mockReturnValue(request),
      getContext: jest.fn().mockReturnValue({
        workflow: { id: 'wf-1', spaceId: 'test-space' },
        execution: { triggeredBy },
        event,
        metadata,
        kibanaUrl: 'https://kibana.example.com',
      }),
    },
  }) as never;

const createDefinition = (
  start: jest.Mock,
  soClient = savedObjectsClientMock.create(),
  alertContextProviders?: Parameters<typeof triggerInvestigationStepDefinition>[7]
) => {
  const getInvestigationsClient = jest
    .fn()
    .mockReturnValue({ start }) as unknown as GetInvestigationsClient;
  const getAutomationsSoClient = jest.fn().mockReturnValue(soClient);
  const getAlertsClient = jest.fn().mockResolvedValue(alertsClient);
  const getEpisodeLookup = jest.fn().mockReturnValue({ spaceId: 'test-space' });
  const getActions = jest.fn().mockReturnValue(undefined);
  const settingsLocator = { getRedirectUrl: jest.fn() } as never;
  const telemetry = { reportInvestigationSkipped: jest.fn() };
  return {
    telemetry,
    getAutomationsSoClient,
    getAlertsClient,
    getEpisodeLookup,
    definition: triggerInvestigationStepDefinition(
      getInvestigationsClient,
      getAutomationsSoClient,
      getAlertsClient,
      getEpisodeLookup,
      getActions,
      settingsLocator,
      telemetry as never,
      alertContextProviders
    ),
    getActions,
    getInvestigationsClient,
  };
};

describe('triggerInvestigationStepDefinition', () => {
  describe('alert subjects', () => {
    describe('with an alert context provider', () => {
      const suppliedAlert = {
        id: 'alert-1',
        rule_id: 'rule-1',
        rule_name: 'Checkout availability burn rate',
        rule_type_id: 'slo.rules.burnRate',
        rule_category: 'SLO burn rate',
        status: 'active',
        start: '2026-12-07T14:17:00.000+00:00',
      };
      const alertSource = {
        'kibana.alert.uuid': 'alert-1',
        'kibana.alert.rule.uuid': 'rule-1',
        'kibana.alert.rule.name': 'Checkout availability burn rate',
        'kibana.alert.rule.rule_type_id': 'slo.rules.burnRate',
        'kibana.alert.rule.category': 'SLO burn rate',
        'kibana.alert.reason': 'CRITICAL: The burn rate for the past 1h is 14.5',
        'kibana.alert.status': 'active',
        'kibana.alert.start': '2026-12-07T14:17:00.000Z',
        'slo.id': 'checkout-availability',
      };
      const createAlertContext = (ruleTypeIds: string[]) => {
        const registry = createAlertContextProviderRegistry(logger);
        const provide = jest.fn().mockResolvedValue('<slo_context>…</slo_context>');
        registry.register({ ruleTypeIds, provide });
        return { registry, provide };
      };
      const readAlertDocument = () =>
        (fetchInvestigationAlertSnapshots as jest.Mock).mockImplementation(
          async ({ enrich }: { enrich?: EnrichAlertSnapshot }) => {
            const snapshot = parseAlertSnapshot(alertSource);
            return snapshot ? [enrich ? await enrich(snapshot, alertSource) : snapshot] : [];
          }
        );
      const run = async (
        alertContext: ReturnType<typeof createAlertContext>,
        suppliedContext: Record<string, unknown> = { alerts: [suppliedAlert] }
      ) => {
        const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
        const { definition, getAlertsClient } = createDefinition(
          start,
          undefined,
          alertContext.registry
        );
        await definition.handler(
          createContext({
            subject_type: 'alert',
            subject_id: 'alert-1',
            context: suppliedContext,
          })
        );
        return { start, getAlertsClient };
      };

      beforeEach(() => {
        jest.clearAllMocks();
      });

      it('reads the alert document with the workflow request and adds its context', async () => {
        readAlertDocument();
        const alertContext = createAlertContext(['slo.rules.burnRate']);

        const { start, getAlertsClient } = await run(alertContext);

        expect(getAlertsClient).toHaveBeenCalledWith(request);
        expect(fetchInvestigationAlertSnapshots).toHaveBeenCalledWith(
          expect.objectContaining({ alertsClient, alertIds: ['alert-1'] })
        );
        expect(alertContext.provide).toHaveBeenCalledWith({
          alert: alertSource,
          spaceId: 'test-space',
          request,
          signal: expect.any(AbortSignal),
        });
        expect(start).toHaveBeenCalledWith(
          expect.objectContaining({
            context: {
              alerts: [
                expect.objectContaining({
                  id: 'alert-1',
                  reason: 'CRITICAL: The burn rate for the past 1h is 14.5',
                  rule_type_context: '<slo_context>…</slo_context>',
                }),
              ],
            },
          }),
          expect.anything()
        );
      });

      it('keeps the other supplied alerts and context keys when it enriches the subject alert', async () => {
        readAlertDocument();
        const otherAlert = { ...suppliedAlert, id: 'alert-2' };

        const { start } = await run(createAlertContext(['slo.rules.burnRate']), {
          alerts: [suppliedAlert, otherAlert],
          service: 'checkout',
        });

        expect(start).toHaveBeenCalledWith(
          expect.objectContaining({
            context: {
              service: 'checkout',
              alerts: [
                expect.objectContaining({
                  id: 'alert-1',
                  rule_type_context: '<slo_context>…</slo_context>',
                }),
                otherAlert,
              ],
            },
          }),
          expect.anything()
        );
      });

      it('enriches the subject alert wherever it sits among the supplied alerts', async () => {
        readAlertDocument();
        const otherAlert = { ...suppliedAlert, id: 'alert-2' };

        const { start } = await run(createAlertContext(['slo.rules.burnRate']), {
          alerts: [otherAlert, suppliedAlert],
        });

        expect(start).toHaveBeenCalledWith(
          expect.objectContaining({
            context: {
              alerts: [
                otherAlert,
                expect.objectContaining({
                  id: 'alert-1',
                  rule_type_context: '<slo_context>…</slo_context>',
                }),
              ],
            },
          }),
          expect.anything()
        );
      });

      it('keeps the supplied alerts when none of them is the subject alert', async () => {
        const otherAlert = { ...suppliedAlert, id: 'alert-2' };

        const { start } = await run(createAlertContext(['slo.rules.burnRate']), {
          alerts: [otherAlert],
        });

        expect(fetchInvestigationAlertSnapshots).not.toHaveBeenCalled();
        expect(start).toHaveBeenCalledWith(
          expect.objectContaining({ context: { alerts: [otherAlert] } }),
          expect.anything()
        );
      });

      it('keeps the supplied alerts of a rule type without a provider', async () => {
        const { start } = await run(createAlertContext(['other.rule']));

        expect(fetchInvestigationAlertSnapshots).not.toHaveBeenCalled();
        expect(start).toHaveBeenCalledWith(
          expect.objectContaining({ context: { alerts: [suppliedAlert] } }),
          expect.anything()
        );
      });

      it('keeps the supplied alerts when the alert document cannot be read', async () => {
        (fetchInvestigationAlertSnapshots as jest.Mock).mockRejectedValue(
          new Error('index_not_found')
        );

        const { start } = await run(createAlertContext(['slo.rules.burnRate']));

        expect(start).toHaveBeenCalledWith(
          expect.objectContaining({ context: { alerts: [suppliedAlert] } }),
          expect.anything()
        );
        expect(logger.warn).toHaveBeenCalledWith(
          'Could not add the rule type context to alert alert-1: index_not_found'
        );
      });

      describe('for an automation', () => {
        const runAutomation = async (used: number) => {
          readAlertDocument();
          const soClient = savedObjectsClientMock.create();
          soClient.get.mockImplementation(async (type, id) => ({
            id,
            type,
            references: [],
            version: 'v1',
            attributes:
              type === 'nightshift-automation'
                ? {
                    name: 'Checkout burn rate',
                    workflowId: 'wf-1',
                    isEnabled: true,
                    trigger: { rows: [{ kind: 'alert' }] },
                    runtime: { dailyDispatchLimit: 2 },
                  }
                : { automationId: 'a1', date: new Date().toISOString().slice(0, 10), used },
          }));
          const alertContext = createAlertContext(['slo.rules.burnRate']);
          const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
          const { definition } = createDefinition(start, soClient, alertContext.registry);

          await definition.handler(
            createContext({
              automation_id: 'a1',
              subject_type: 'alert',
              subject_id: 'alert-1',
              message: 'Review the burn rate alert.',
            })
          );
          return alertContext;
        };

        it('computes the alert context while the daily limit is not reached', async () => {
          const { provide } = await runAutomation(1);

          expect(provide).toHaveBeenCalledTimes(1);
        });

        it('does not compute it once the daily limit is reached, as the dispatch is skipped', async () => {
          const { provide } = await runAutomation(2);

          expect(provide).not.toHaveBeenCalled();
        });
      });
    });

    const snapshots = [{ alert_version: 'v2', id: 'episode-1' }];

    it('resolves the alert by id when the step carries no alerts, in the workflow space', async () => {
      (fetchInvestigationAlertSnapshots as jest.Mock).mockResolvedValue(snapshots);
      const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
      const { definition, getEpisodeLookup } = createDefinition(start);

      await definition.handler(createContext({ subject_type: 'alert', subject_id: 'episode-1' }));

      expect(getEpisodeLookup).toHaveBeenCalledWith(request, 'test-space');
      expect(fetchInvestigationAlertSnapshots).toHaveBeenCalledWith(
        expect.objectContaining({ alertIds: ['episode-1'] })
      );
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({ context: { alerts: snapshots } }),
        expect.anything()
      );
    });

    it('reads the producer run from significant event alert data, ignoring the step context', async () => {
      const significantEventAlerts = [
        {
          alert_version: 'v2',
          id: 'episode-1',
          source: 'elastic.significant_events',
          data: { workflow_execution_id: 'discovery-run-1' },
        },
      ];
      (fetchInvestigationAlertSnapshots as jest.Mock).mockResolvedValue(significantEventAlerts);
      const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
      const { definition } = createDefinition(start);

      await definition.handler(
        createContext({
          subject_type: 'alert',
          subject_id: 'episode-1',
          context: { source_workflow_execution_id: 'forged-run' },
        })
      );

      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({
          context: {
            alerts: significantEventAlerts,
            source_workflow_execution_id: 'discovery-run-1',
          },
        }),
        expect.anything()
      );
    });

    describe('title fallback', () => {
      it.each([
        ['an empty title', 'elastic.significant_events', undefined, 'Checkout event'],
        [
          'a title equal to the alert id',
          'elastic.significant_events',
          'episode-1',
          'Checkout event',
        ],
        ['a provided title', 'elastic.significant_events', 'Rule name', 'Rule name'],
        ['another v2 source', 'other.source', 'episode-1', 'episode-1'],
      ])(
        'uses the alert data title for %s only when needed',
        async (_name, source, title, expected) => {
          (fetchInvestigationAlertSnapshots as jest.Mock).mockResolvedValue([
            { alert_version: 'v2', id: 'episode-1', source, data: { title: 'Checkout event' } },
          ]);
          const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
          const { definition } = createDefinition(start);

          await definition.handler(
            createContext({ subject_type: 'alert', subject_id: 'episode-1', title })
          );

          expect(start).toHaveBeenCalledWith(
            expect.objectContaining({ title: expected }),
            expect.anything()
          );
        }
      );
    });

    it('retries the lookup while the episode is not searchable yet', async () => {
      (fetchInvestigationAlertSnapshots as jest.Mock)
        .mockRejectedValueOnce(Boom.notFound('Alert with id episode-1 not found'))
        .mockResolvedValueOnce(snapshots);
      (fetchInvestigationAlertSnapshots as jest.Mock).mockClear();
      const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
      const { definition } = createDefinition(start);

      await definition.handler(createContext({ subject_type: 'alert', subject_id: 'episode-1' }));

      expect(fetchInvestigationAlertSnapshots).toHaveBeenCalledTimes(2);
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({ context: { alerts: snapshots } }),
        expect.anything()
      );
    });

    it('does not retry a lookup that fails for another reason', async () => {
      const failure = new Error('lookup failed');
      (fetchInvestigationAlertSnapshots as jest.Mock).mockRejectedValueOnce(failure);
      (fetchInvestigationAlertSnapshots as jest.Mock).mockClear();
      const { definition } = createDefinition(jest.fn());

      await expect(
        definition.handler(createContext({ subject_type: 'alert', subject_id: 'episode-1' }))
      ).rejects.toBe(failure);
      expect(fetchInvestigationAlertSnapshots).toHaveBeenCalledTimes(1);
    });

    it('keeps the caller-provided alerts without looking anything up', async () => {
      (fetchInvestigationAlertSnapshots as jest.Mock).mockClear();
      const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
      const { definition } = createDefinition(start);
      const context = { alerts: [{ id: 'alert-1' }] };

      await definition.handler(
        createContext({ subject_type: 'alert', subject_id: 'alert-1', context })
      );

      expect(fetchInvestigationAlertSnapshots).not.toHaveBeenCalled();
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ context }), expect.anything());
    });
  });

  it.each([
    [undefined, 'Legacy focus'],
    ['', ''],
    ['New focus', 'New focus'],
  ])(
    'uses explicit instructions ahead of legacy alert messages: %p',
    async (instructions, expected) => {
      const soClient = savedObjectsClientMock.create();
      soClient.get.mockResolvedValue({
        id: 'a1',
        type: 'nightshift-automation',
        references: [],
        attributes: { workflowId: 'wf-1', isEnabled: true, runtime: {} },
      });
      const start = jest.fn().mockResolvedValue({ investigation_id: 'inv-1' });
      const { definition } = createDefinition(start, soClient);
      await definition.handler(
        createContext({
          automation_id: 'a1',
          subject_type: 'alert',
          subject_id: 'alert-1',
          context: { alerts: [{ id: 'alert-1' }] },
          message: 'Legacy focus',
          instructions,
        })
      );
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({ instructions: expected }),
        expect.anything()
      );
    }
  );

  it('passes the automation name to the start, so the investigation records what started it', async () => {
    const soClient = savedObjectsClientMock.create();
    soClient.get.mockResolvedValue({
      id: 'a1',
      type: 'nightshift-automation',
      references: [],
      attributes: { name: 'Payments alerts', workflowId: 'wf-1', isEnabled: true, runtime: {} },
    });
    const start = jest.fn().mockResolvedValue({ investigation_id: 'inv-1' });
    const { definition } = createDefinition(start, soClient);
    await definition.handler(
      createContext({ automation_id: 'a1', subject_type: 'manual', message: 'Review errors.' })
    );
    expect(start).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ automationId: 'a1', automationName: 'Payments alerts' })
    );
  });

  it('rejects oversized instructions before starting an investigation', async () => {
    const start = jest.fn();
    const { definition } = createDefinition(start);
    await expect(
      definition.handler(
        createContext({
          subject_type: 'manual',
          message: 'Review errors.',
          instructions: 'x'.repeat(5001),
        })
      )
    ).rejects.toThrow();
    expect(start).not.toHaveBeenCalled();
  });

  it('defaults an omitted trigger type to automatic', async () => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);

    await definition.handler(
      createContext({
        subject_type: 'significant_event',
        subject_id: 'event-1',
        title: 'Checkout latency breach',
      })
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger_type: 'automatic',
      }),
      expect.anything()
    );
  });

  it.each([
    [
      'slack',
      {
        subject_type: 'slack_thread',
        message: 'Review',
        slack_thread: { workspace: 'T1', channel: 'C1', thread_ts: '1.1' },
      },
    ],
    ['automation', { subject_type: 'significant_event', subject_id: 'event-1' }],
    ['automation', { subject_type: 'manual', message: 'Review errors.' }],
  ])('starts with entry point %s for %j', async (entryPoint, input) => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);

    await definition.handler(createContext(input));

    expect(start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ entryPoint }));
  });

  it('starts without a title, which Agent Builder generates', async () => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);

    await definition.handler(
      createContext({ subject_type: 'significant_event', subject_id: 'event-1' })
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ title: undefined }),
      expect.anything()
    );
  });

  it('preserves an explicit manual trigger type', async () => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);

    await definition.handler(
      createContext({
        subject_type: 'significant_event',
        subject_id: 'event-1',
        title: 'Checkout latency breach',
        trigger_type: 'manual',
      })
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger_type: 'manual',
      }),
      expect.anything()
    );
  });

  it('forwards an explicit prompt unchanged', async () => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);

    await definition.handler(
      createContext({
        subject_type: 'significant_event',
        subject_id: 'event-1',
        title: 'Checkout latency breach',
        message: 'Checkout latency breach\n\nThe probable cause is Redis saturation.',
      })
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Checkout latency breach\n\nThe probable cause is Redis saturation.',
      }),
      expect.anything()
    );
  });

  it('forwards notification destinations to the client', async () => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);
    const notificationDestinations = [
      {
        type: 'slack',
        connector_id: 'elastic-apps-slack',
        params: { channel: '#alerts' },
        automation_id: 'a1',
      },
    ];

    await definition.handler(
      createContext({
        subject_type: 'significant_event',
        subject_id: 'event-1',
        title: 'Checkout latency breach',
        notificationDestinations,
      })
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ notificationDestinations }),
      expect.anything()
    );
  });

  it('forwards the Slack thread to the client', async () => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);
    const slackThread = { workspace: 'T1', channel: 'C1', thread_ts: '1.1' };

    await definition.handler(
      createContext({
        subject_type: 'manual',
        subject_id: 'slack:C1:1.1',
        message: 'Investigate the service errors reported in this Slack thread.',
        slack_thread: slackThread,
      })
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ slack_thread: slackThread }),
      expect.anything()
    );
  });

  it.each([
    ['the Relay key when it sent one', 'slack:T1:C1:1.1-relay', 'slack:T1:C1:1.1-relay'],
    ['the same key built from the thread when the Relay sent none', '', 'slack:T1:C1:1.1'],
  ])('keys a Slack thread subject by %s', async (_, externalConversationId, expectedId) => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);
    const slackThread = {
      workspace: 'T1',
      channel: 'C1',
      thread_ts: '1.1',
      external_conversation_id: externalConversationId,
    };

    await definition.handler(
      createContext({
        subject_type: 'slack_thread',
        message: 'Investigate this alert.',
        slack_thread: slackThread,
      })
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: { type: 'slack_thread', id: expectedId, summary: undefined },
        slack_thread: slackThread,
      }),
      expect.anything()
    );
  });

  it('summarizes a Slack thread by the message that started the run, not the step summary', async () => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);

    await definition.handler(
      createContext(
        {
          subject_type: 'slack_thread',
          summary: 'Investigate alerts posted in #alerts',
          message: 'Slack message from O11y Alert in channel C1: ...',
          slack_thread: { workspace: 'T1', channel: 'C1', thread_ts: '1.1' },
        },
        'slack2.message',
        {},
        { text: '*CRITICAL:* burn rate above 20 <https://kibana.example.com/a|Alert details>' }
      )
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: expect.objectContaining({
          summary: 'CRITICAL: burn rate above 20 Alert details',
        }),
      }),
      expect.anything()
    );
  });

  it('keeps emoji shortcodes in a Slack thread summary, for the UI to convert', async () => {
    const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
    const { definition } = createDefinition(start);

    await definition.handler(
      createContext(
        {
          subject_type: 'slack_thread',
          message: 'Slack message from Cloud Analytics in channel C1: ...',
          slack_thread: { workspace: 'T1', channel: 'C1', thread_ts: '1.1' },
        },
        'slack2.message',
        {},
        { text: ':cloud-analytics-alert-prod: :large_orange_circle: Kibana ECH migration failed' }
      )
    );

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: expect.objectContaining({
          summary: ':cloud-analytics-alert-prod: :large_orange_circle: Kibana ECH migration failed',
        }),
      }),
      expect.anything()
    );
  });

  it('rejects a Slack thread without a workspace', async () => {
    const start = jest.fn();
    const { definition } = createDefinition(start);

    await expect(
      definition.handler(
        createContext({
          subject_type: 'manual',
          subject_id: 'slack:C1:1.1',
          message: 'Investigate the service errors reported in this Slack thread.',
          slack_thread: { workspace: '', channel: 'C1', thread_ts: '1.1' },
        })
      )
    ).rejects.toThrow();
    expect(start).not.toHaveBeenCalled();
  });

  it('rejects a destination without a connector or channel', async () => {
    const start = jest.fn();
    const { definition } = createDefinition(start);

    await expect(
      definition.handler(
        createContext({
          subject_type: 'significant_event',
          subject_id: 'event-1',
          title: 'Checkout latency breach',
          notificationDestinations: [{ type: 'slack', params: { channel: '#alerts' } }],
        })
      )
    ).rejects.toThrow();
    expect(start).not.toHaveBeenCalled();
  });

  it('rejects invalid prompts before starting', async () => {
    const start = jest.fn();
    const { definition } = createDefinition(start);

    await expect(
      definition.handler(
        createContext({
          subject_type: 'significant_event',
          subject_id: 'event-1',
          title: 'Checkout latency breach',
          message: '',
        })
      )
    ).rejects.toThrow();
    await expect(
      definition.handler(
        createContext({
          subject_type: 'significant_event',
          subject_id: 'event-1',
          title: 'Checkout latency breach',
          message: 'x'.repeat(MAX_TEXT_LENGTH + 1),
        })
      )
    ).rejects.toThrow();

    expect(start).not.toHaveBeenCalled();
  });

  it('skips a start denied by the global limit without retrying', async () => {
    const start = jest.fn().mockRejectedValue(new InvestigationQuotaDeniedError('all'));
    const { definition } = createDefinition(start);

    expect(
      await definition.handler(
        createContext({
          subject_type: 'significant_event',
          subject_id: 'event-1',
          title: 'Checkout latency breach',
        })
      )
    ).toEqual({ output: { skip_reason: 'investigation_limit' } });
    expect(start).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      'Skipped investigation of significant_event/event-1: The daily limit for all investigations has been reached'
    );
  });
});

describe('investigation quota notice', () => {
  const slackThread = { workspace: 'W1', channel: 'C1', thread_ts: '1700000000.000100' };
  const slackInput = {
    subject_type: 'slack_thread',
    slack_thread: slackThread,
    message: 'Check this.',
  };
  const channelDestination = {
    type: 'slack',
    connector_id: 'slack-connector',
    params: { channel: 'C2' },
  };
  const alertInput = { subject_type: 'alert', subject_id: 'alert-1', context: { alerts: [] } };

  beforeEach(() => jest.mocked(notifyInvestigationNotStarted).mockClear());

  it('passes the denying limit, the workflow space and its saved objects client', async () => {
    const error = new InvestigationQuotaDeniedError('all', 5);
    const soClient = savedObjectsClientMock.create();
    const { definition, getActions } = createDefinition(
      jest.fn().mockRejectedValue(error),
      soClient
    );

    expect(await definition.handler(createContext(slackInput))).toEqual({
      output: { skip_reason: 'investigation_limit' },
    });

    const [params] = jest.mocked(notifyInvestigationNotStarted).mock.calls[0];
    expect(params).toEqual(
      expect.objectContaining({
        getActions,
        spaceId: 'test-space',
        kibanaUrl: 'https://kibana.example.com',
        notice: { type: 'limit_reached', reason: { type: 'quota', deniedBy: 'all', limit: 5 } },
      })
    );
    expect(params.getSoClient()).toBe(soClient);
  });

  it.each([
    [
      'a Slack message, in its thread',
      { ...slackInput, notificationDestinations: [channelDestination] },
      [{ connectorId: 'elastic-apps-slack', channel: 'C1', threadTs: slackThread.thread_ts }],
    ],
    [
      'an alert, in the channels its automation posts to',
      { ...alertInput, notificationDestinations: [channelDestination] },
      [{ connectorId: 'slack-connector', channel: 'C2' }],
    ],
    [
      'a scheduled question with a thread-mode destination, nowhere',
      {
        subject_type: 'manual',
        message: 'Review errors.',
        notificationDestinations: [
          { ...channelDestination, params: { channel: 'C2', thread_ts: '1.1' } },
        ],
      },
      [],
    ],
    ['an alert without a Slack destination, nowhere', alertInput, []],
  ])('tells %s', async (_name, input, targets) => {
    const error = new InvestigationQuotaDeniedError('all');
    const { definition } = createDefinition(jest.fn().mockRejectedValue(error));

    await definition.handler(createContext(input));

    expect(notifyInvestigationNotStarted).toHaveBeenCalledWith(
      expect.objectContaining({ targets })
    );
  });

  it('does not post for other start failures', async () => {
    const error = new Error('boom');
    const { definition } = createDefinition(jest.fn().mockRejectedValue(error));

    await expect(definition.handler(createContext(slackInput))).rejects.toBe(error);

    expect(notifyInvestigationNotStarted).not.toHaveBeenCalled();
  });
});

it('starts a manual question with a fresh subject and forwards context and timeout', async () => {
  const start = jest.fn().mockResolvedValue({ investigation_id: 'investigation-1' });
  const { definition } = createDefinition(start);
  await definition.handler(
    createContext({
      subject_type: 'manual',
      message: 'Review checkout errors.',
      context: { service: 'checkout' },
      timeout_seconds: 30,
    })
  );
  expect(start).toHaveBeenCalledWith(
    expect.objectContaining({
      subject: { type: 'manual', id: 'manual', summary: undefined },
      message: 'Review checkout errors.',
      trigger_type: 'automatic',
      context: { service: 'checkout' },
      timeout_seconds: 30,
    }),
    expect.anything()
  );
});

it.each([
  { subject_type: 'manual' },
  { subject_type: 'manual', message: '   ' },
  { subject_type: 'alert' },
  { subject_type: 'significant_event' },
  { subject_type: 'manual', message: 'Review', timeout_seconds: 0 },
  { subject_type: 'slack_thread', message: 'Review' },
  {
    subject_type: 'slack_thread',
    slack_thread: { workspace: 'T1', channel: 'C1', thread_ts: '1.1' },
  },
  {
    subject_type: 'slack_thread',
    subject_id: 'slack:T1:C1:1.1',
    message: 'Review',
    slack_thread: { workspace: 'T1', channel: 'C1', thread_ts: '1.1' },
  },
])('rejects an incomplete investigation before starting: %j', async (input) => {
  const start = jest.fn();
  const { definition } = createDefinition(start);
  await expect(definition.handler(createContext(input))).rejects.toThrow();
  expect(start).not.toHaveBeenCalled();
});

describe('automation budget enforcement before dispatch', () => {
  beforeEach(() => jest.mocked(notifyInvestigationNotStarted).mockClear());

  const input = { automation_id: 'a1', subject_type: 'manual', message: 'Review errors.' };
  const setup = (limit: number, used: number) => {
    const soClient = savedObjectsClientMock.create();
    soClient.get.mockImplementation(async (type, id) => ({
      id,
      type,
      references: [],
      version: 'v1',
      attributes:
        type === 'nightshift-automation'
          ? {
              name: 'Checkout errors',
              workflowId: 'wf-1',
              isEnabled: true,
              trigger: { rows: [{ kind: 'schedule' }] },
              runtime: { dailyDispatchLimit: limit },
            }
          : { automationId: 'a1', date: new Date().toISOString().slice(0, 10), used },
    }));
    const start = jest.fn().mockResolvedValue({ investigation_id: 'inv-1' });
    return { start, soClient, ...createDefinition(start, soClient) };
  };

  it.each(['manual', 'alert', 'significant_event'])(
    'skips %s dispatches when the limit is reached',
    async (subjectType) => {
      const { start, definition, soClient, telemetry } = setup(2, 2);
      start.mockImplementation(async (_request, { automationBudget }) => {
        await automationBudget.consume();
        return { investigation_id: 'inv-1' };
      });
      expect(
        await definition.handler(
          createContext({
            ...input,
            subject_type: subjectType,
            subject_id: 'subject-1',
            notificationDestinations: [
              { type: 'slack', connector_id: 'slack-connector', params: { channel: 'C2' } },
            ],
          })
        )
      ).toEqual({
        output: { skip_reason: 'daily_limit', daily_limit: 2 },
      });
      expect(telemetry.reportInvestigationSkipped).toHaveBeenCalledWith({
        trigger: 'automation',
        origin: subjectType,
        automation_id: 'a1',
        skip_reason: 'automation_daily_limit',
        event_id: subjectType === 'significant_event' ? 'subject-1' : undefined,
        ...(subjectType === 'alert'
          ? { alert_version: 'v2', alert_source: 'other.source', source_kind: 'external' }
          : {}),
      });
      expect(soClient.update).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('for automation a1: daily limit of 2 reached')
      );
      expect(notifyInvestigationNotStarted).toHaveBeenCalledWith(
        expect.objectContaining({
          targets: [{ connectorId: 'slack-connector', channel: 'C2' }],
          notice: {
            type: 'limit_reached',
            reason: {
              type: 'automation',
              automationId: 'a1',
              automationName: 'Checkout errors',
              limit: 2,
            },
          },
        })
      );
    }
  );

  it('dispatches a manual automation with a fresh subject and manual accounting', async () => {
    const { definition, soClient, start } = setup(1, 1);
    soClient.get.mockResolvedValueOnce({
      id: 'a1',
      type: 'nightshift-automation',
      references: [],
      attributes: {
        workflowId: 'wf-1',
        isEnabled: true,
        trigger: { rows: [{ kind: 'schedule' }] },
        runtime: { dailyDispatchLimit: 1 },
      },
    });
    await definition.handler(
      createContext(
        {
          ...input,
          subject_id: 'shared-old-subject',
          trigger_type: 'automatic',
          timeout_seconds: 30,
          notificationDestinations: [
            { type: 'slack', connector_id: 'slack', params: { channel: 'C1' } },
          ],
        },
        'nightshift-automation-manual'
      )
    );
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: expect.objectContaining({ type: 'manual', id: 'manual' }),
        trigger_type: 'manual',
        timeout_seconds: 30,
        message: 'Review errors.',
        notificationDestinations: [
          { type: 'slack', connector_id: 'slack', params: { channel: 'C1' } },
        ],
      }),
      expect.objectContaining({ automationBudget: undefined, entryPoint: 'automation' })
    );
    expect(soClient.update).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    { triggeredBy: 'nightshift-automation-manual', nightshiftManualAutomationId: 'a1' },
  ])('keeps Workflows UI runs on automatic accounting despite metadata: %j', async (metadata) => {
    const { definition, start } = setup(1, 1);
    start.mockImplementation(async (_request, { automationBudget }) => {
      await automationBudget.consume();
      return { investigation_id: 'inv-1' };
    });
    expect(await definition.handler(createContext(input, 'manual', metadata))).toEqual({
      output: { skip_reason: 'daily_limit', daily_limit: 1 },
    });
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ trigger_type: 'automatic' }),
      expect.objectContaining({ automationBudget: expect.anything() })
    );
  });

  it('rejects a manual invocation of a non-scheduled automation', async () => {
    const { definition, soClient, start } = setup(1, 1);
    soClient.get.mockResolvedValueOnce({
      id: 'a1',
      type: 'nightshift-automation',
      references: [],
      attributes: { workflowId: 'wf-1', isEnabled: true, trigger: { rows: [{ kind: 'alert' }] } },
    });
    await expect(
      definition.handler(createContext(input, 'nightshift-automation-manual'))
    ).rejects.toThrow('Only automations with a schedule');
    expect(start).not.toHaveBeenCalled();
  });

  it('leaves the deployment quota denial to the client', async () => {
    const { start, definition, telemetry } = setup(2, 0);
    start.mockRejectedValue(new InvestigationQuotaDeniedError('automatic'));
    await definition.handler(createContext(input));
    expect(telemetry.reportInvestigationSkipped).not.toHaveBeenCalled();
  });

  it('charges the budget only when the client opens a new investigation', async () => {
    const { start, definition, soClient } = setup(2, 1);
    start.mockImplementation(async (_request, { automationBudget }) => {
      await automationBudget.consume();
      expect(soClient.update).toHaveBeenCalledWith(
        'nightshift-automation-budget',
        'a1',
        expect.objectContaining({ used: 2 }),
        { version: 'v1' }
      );
      return { investigation_id: 'inv-1' };
    });
    await definition.handler(createContext(input));
    expect(soClient.update).toHaveBeenCalledTimes(1);
  });

  it('does not charge the budget when the client continues an open investigation', async () => {
    const { definition, soClient } = setup(2, 2);
    expect(await definition.handler(createContext(input))).toEqual({
      output: { investigation_id: 'inv-1' },
    });
    expect(soClient.update).not.toHaveBeenCalled();
  });

  it('starts within the budget and leaves ordinary investigation output unchanged', async () => {
    const { definition, getAutomationsSoClient } = setup(2, 1);
    expect(await definition.handler(createContext(input))).toEqual({
      output: { investigation_id: 'inv-1' },
    });
    expect(getAutomationsSoClient).toHaveBeenCalledWith(request, 'test-space');
  });

  it('refuses to consume the budget of an automation belonging to another workflow', async () => {
    const { definition, start, soClient } = setup(2, 0);
    soClient.get.mockResolvedValueOnce({
      id: 'a1',
      type: 'nightshift-automation',
      references: [],
      attributes: { workflowId: 'another-workflow', runtime: {} },
    });
    await expect(definition.handler(createContext(input))).rejects.toThrow('does not belong');
    expect(start).not.toHaveBeenCalled();
    expect(soClient.create).not.toHaveBeenCalled();
  });

  it('does not dispatch when the owning automation was deleted or storage is unavailable', async () => {
    const { definition, start, soClient } = setup(2, 0);
    const error = SavedObjectsErrorHelpers.createGenericNotFoundError(
      'nightshift-automation',
      'a1'
    );
    soClient.get.mockRejectedValueOnce(error);
    await expect(definition.handler(createContext(input))).rejects.toBe(error);
    expect(start).not.toHaveBeenCalled();
  });

  it('skips a Slack message the regex filter rejects before reading the budget', async () => {
    const { definition, start, soClient } = setup(2, 0);
    soClient.get.mockResolvedValueOnce({
      id: 'a1',
      type: 'nightshift-automation',
      references: [],
      attributes: {
        workflowId: 'wf-1',
        trigger: {
          rows: [
            {
              kind: 'slack',
              event: 'message',
              messageFilter: '^FIRING',
              messageFilterMatchMode: 'regex',
            },
          ],
        },
        runtime: { dailyDispatchLimit: 2 },
      },
    });
    const slackInput = {
      automation_id: 'a1',
      subject_type: 'slack_thread',
      message: 'RESOLVED: Elevated 5xx',
      slack_thread: { workspace: 'T1', channel: 'C1', thread_ts: '1.1' },
    };
    expect(
      await definition.handler(
        createContext(
          slackInput,
          'slack2.message',
          {},
          { workspace: 'T1', channel: 'C1', text: 'RESOLVED: Elevated 5xx' }
        )
      )
    ).toEqual({ output: { skip_reason: 'message_filter' } });
    expect(start).not.toHaveBeenCalled();
    expect(soClient.get).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['starts', 'CRITICAL: The burn rate for the past 1h is 14.5', undefined],
    ['skips', 'HIGH: The burn rate for the past 6h is 6.94', 'message_filter'],
  ])(
    '%s an alert by the regex on its reason before reading the budget',
    async (_name, reason, skipReason) => {
      const { definition, start, soClient } = setup(2, 0);
      soClient.get.mockResolvedValueOnce({
        id: 'a1',
        type: 'nightshift-automation',
        references: [],
        attributes: {
          workflowId: 'wf-1',
          trigger: {
            rows: [
              {
                kind: 'alert',
                ruleTypeIds: ['slo.rules.burnRate'],
                messageFilter: '^CRITICAL:',
                messageFilterMatchMode: 'regex',
              },
            ],
          },
          runtime: {},
        },
      });
      jest
        .mocked(fetchInvestigationAlertSnapshots)
        .mockResolvedValueOnce([{ ...parseAlertSnapshot(burnRateAlert), reason } as never]);
      const result = await definition.handler(
        createContext(
          {
            automation_id: 'a1',
            subject_type: 'alert',
            subject_id: 'alert-1',
            context: { alerts: [parseAlertSnapshot(burnRateAlert)] },
          },
          'alerting.v1.alertStatusChanged',
          {},
          {
            rule: { id: 'rule-1', name: 'Checkout burn rate', ruleTypeId: 'slo.rules.burnRate' },
            alert: { uuid: 'alert-1', status: 'active', actionGroup: 'slo.burnRate.alert' },
          }
        )
      );
      expect(fetchInvestigationAlertSnapshots).toHaveBeenCalledWith(
        expect.objectContaining({ alertIds: ['alert-1'] })
      );
      if (skipReason) {
        expect(result).toEqual({ output: { skip_reason: skipReason } });
        expect(start).not.toHaveBeenCalled();
      } else {
        expect(start).toHaveBeenCalledTimes(1);
      }
    }
  );

  describe('an alert the reason filter cannot check', () => {
    const runFilteredAlert = async (ruleTypeId: string) => {
      const { definition, start, soClient } = setup(2, 0);
      soClient.get.mockResolvedValueOnce({
        id: 'a1',
        type: 'nightshift-automation',
        references: [],
        attributes: {
          workflowId: 'wf-1',
          trigger: {
            rows: [{ kind: 'alert', messageFilter: '^CRITICAL:', messageFilterMatchMode: 'regex' }],
          },
          runtime: {},
        },
      });
      const result = await definition.handler(
        createContext(
          { automation_id: 'a1', subject_type: 'alert', subject_id: 'alert-1' },
          'alerting.v1.alertStatusChanged',
          {},
          {
            rule: { id: 'rule-1', name: 'Checkout latency', ruleTypeId },
            alert: { uuid: 'alert-1', status: 'active', actionGroup: 'threshold_met' },
          }
        )
      );
      return { result, start };
    };

    beforeEach(() => {
      jest.mocked(fetchInvestigationAlertSnapshots).mockReset();
    });

    it('skips a rule type it does not support as a non-match, without a lookup', async () => {
      const { result, start } = await runFilteredAlert('apm.transaction_duration');
      expect(result).toEqual({ output: { skip_reason: 'message_filter' } });
      expect(fetchInvestigationAlertSnapshots).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    });

    it('skips an alert the lookup cannot find as not found, with a warning, without failing', async () => {
      jest
        .mocked(fetchInvestigationAlertSnapshots)
        .mockRejectedValue(Boom.notFound('Alert with id alert-1 not found'));
      logger.warn.mockClear();
      const { result, start } = await runFilteredAlert('slo.rules.burnRate');
      expect(result).toEqual({ output: { skip_reason: 'alert_not_found' } });
      expect(start).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not find alert alert-1 (rule type slo.rules.burnRate)')
      );
    });

    it.each([
      ['a forbidden lookup', Boom.forbidden('Unauthorized to find alerts')],
      [
        'an Elasticsearch security exception',
        Object.assign(new Error('security_exception'), {
          statusCode: 403,
        }),
      ],
    ])('skips %s as unreadable, without failing or retrying', async (_name, error) => {
      jest.mocked(fetchInvestigationAlertSnapshots).mockRejectedValue(error);
      const { result, start } = await runFilteredAlert('slo.rules.burnRate');
      expect(result).toEqual({ output: { skip_reason: 'alert_unreadable' } });
      expect(fetchInvestigationAlertSnapshots).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not read alert alert-1 (rule type slo.rules.burnRate)')
      );
      expect(start).not.toHaveBeenCalled();
    });

    it('still fails on other lookup errors', async () => {
      const failure = new Error('lookup failed');
      jest.mocked(fetchInvestigationAlertSnapshots).mockRejectedValue(failure);
      await expect(runFilteredAlert('slo.rules.burnRate')).rejects.toBe(failure);
    });
  });
});
