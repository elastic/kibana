/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLSearchResponse } from '@kbn/es-types';
import { loggerMock } from '@kbn/logging-mocks';
import Boom from '@hapi/boom';
import type { AlertActionsClientApi, AlertEventsClientApi } from '@kbn/alerting-v2-plugin/server';
import {
  ALERT_EPISODE_ACTION_TYPE,
  INVALID_ALERT_STATE_TRANSITION_CODE,
} from '@kbn/alerting-v2-schemas';
import type { SignificantEvent } from '@kbn/significant-events-schema';
import {
  EVENT_CREATED_TRIGGER_ID,
  EVENT_STATUS_CHANGED_TRIGGER_ID,
} from '../../../../common/workflows/triggers';
import { StatusChange } from './lifecycle/lifecycle_controller';
import { asRuleEventsClient } from './rule_events_client.mock';
import { RuleEventsClient } from './rule_events_client';
import { operatorFallbackAssessmentNote } from '@kbn/significant-events-schema';
import type { TriggerEmitter } from '../../../workflows/triggers/emit';

interface MockRow {
  source: Record<string, unknown>;
  dataJson: string;
  createdAt?: string;
  operatorClosed?: boolean;
}

const sourceResponse = (rows: MockRow[]): ESQLSearchResponse =>
  ({
    columns: [
      { name: '_source', type: 'object' },
      { name: 'data_json', type: 'keyword' },
      ...(rows[0]?.createdAt !== undefined ? [{ name: 'created_at', type: 'date' }] : []),
      ...(rows[0]?.operatorClosed !== undefined
        ? [{ name: 'operator_closed', type: 'boolean' }]
        : []),
    ],
    values: rows.map((row) => [
      row.source,
      row.dataJson,
      ...(row.createdAt !== undefined ? [row.createdAt] : []),
      ...(row.operatorClosed !== undefined ? [row.operatorClosed] : []),
    ]),
  }) as unknown as ESQLSearchResponse;

const dataJsonResponse = (dataJsonRows: string[]): ESQLSearchResponse =>
  ({
    columns: [{ name: 'data_json', type: 'keyword' }],
    values: dataJsonRows.map((dataJson) => [dataJson]),
  }) as unknown as ESQLSearchResponse;

const countResponse = (total: number): ESQLSearchResponse =>
  ({
    columns: [{ name: 'total', type: 'long' }],
    values: [[total]],
  }) as unknown as ESQLSearchResponse;

const dataDoc = {
  event_id: 'agent-event-1',
  title: 'Checkout errors',
  summary: 'Checkout is failing',
  source_ids: ['logs.checkout'],
  confidence: 0.8,
};

const ruleEventSource = (overrides: Record<string, unknown> = {}) => ({
  '@timestamp': '2026-01-02T00:00:00.000Z',
  group_hash: 'group-hash-1',
  space_id: 'default',
  type: 'alert',
  source: 'elastic.significant_events',
  severity: 'medium',
  alert: { status: 'active' },
  data: dataDoc,
  ...overrides,
});

interface EsqlRequest {
  query: string;
  params?: Array<Record<string, string>>;
}

const createClient = (queryImpl: (request: EsqlRequest) => Promise<ESQLSearchResponse>) => {
  const query = jest.fn(queryImpl);
  return {
    client: new RuleEventsClient({ esClient: { esql: { query } } as never, space: 'default' }),
    query,
  };
};

/** Returns the pipe commands and bound params of the page query (not the total count query). */
const getPageRequest = ({ mock }: ReturnType<typeof createClient>['query']) => {
  const [pageRequest] = mock.calls
    .map(([request]) => request)
    .filter((request) => !request.query.includes('STATS total'));
  return { commands: pageRequest.query.split(' | '), params: pageRequest.params };
};

const lastQuery = (query: jest.Mock, predicate: (q: string) => boolean = () => true): string => {
  const call = query.mock.calls
    .map((call_) => (call_[0] as { query: string }).query)
    .find((q) => predicate(q));
  if (!call) throw new Error('No matching query call found');
  return call;
};

const createStatusEvent = (overrides: Partial<SignificantEvent> = {}): SignificantEvent => ({
  '@timestamp': '2026-01-01T00:00:00.000Z',
  event_id: 'agent-event-1',
  status: 'active',
  source_ids: ['logs.test'],
  title: 'Test event',
  summary: 'Test summary',
  severity: 'medium',
  confidence: 0.8,
  ...overrides,
});

const makeStatusAlertEventsClient = (
  overrides: Partial<jest.Mocked<AlertEventsClientApi>> = {}
): jest.Mocked<AlertEventsClientApi> =>
  ({
    createAlertEvent: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  }) as jest.Mocked<AlertEventsClientApi>;

const makeStatusAlertActionsClient = (
  overrides: Partial<jest.Mocked<AlertActionsClientApi>> = {}
): jest.Mocked<AlertActionsClientApi> =>
  ({
    createEpisodeAction: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  }) as jest.Mocked<AlertActionsClientApi>;

const createStatusSearchClient = (
  latest: SignificantEvent | undefined,
  alertEventsClient: jest.Mocked<AlertEventsClientApi>,
  alertActionsClient: jest.Mocked<AlertActionsClientApi> = makeStatusAlertActionsClient()
) =>
  asRuleEventsClient(
    { findLatestByEventId: jest.fn().mockResolvedValue(latest) },
    {
      getAlertEventsClient: async () => alertEventsClient,
      getAlertActionsClient: async () => alertActionsClient,
    }
  );

const alertActionError = (statusCode: 409 | 500, code: string) =>
  Boom.boomify(new Error('rejected'), { statusCode, data: { code } });

const DEACTIVATE_STATUS: StatusChange = StatusChange.byOperator('inactive');
/** A change a system writer submits (not an operator), so it is written as a rule event. */
const SYSTEM_DEACTIVATE_STATUS: StatusChange = StatusChange.ruleDeleted();

const lastStatusWritten = (client: jest.Mocked<AlertEventsClientApi>) =>
  client.createAlertEvent.mock.calls[0][0] as {
    alert_status: string;
    data: Record<string, unknown>;
  };

describe('findDetectionsWrittenByRun', () => {
  it('scopes the query to the space, significant events, and workflow execution', async () => {
    const row: MockRow = {
      source: ruleEventSource(),
      dataJson: JSON.stringify({
        signals: [{ metadata: { detection_id: 'detection-a', rule_uuid: 'rule-a' } }],
      }),
    };
    const { client, query } = createClient(async () => dataJsonResponse([row.dataJson]));

    await expect(
      client.findDetectionsWrittenByRun({ workflowExecutionId: 'execution-1', limit: 1_000 })
    ).resolves.toEqual({
      pairs: [{ detection_id: 'detection-a', rule_uuid: 'rule-a' }],
      truncated: false,
    });

    expect(lastQuery(query)).toContain(
      'WHERE space_id == "default" AND type == "alert" AND source == "elastic.significant_events"'
    );
    expect(lastQuery(query)).toContain(
      'WHERE FIELD_EXTRACT(data, "workflow_execution_id") == "execution-1"'
    );
    expect(lastQuery(query)).toContain('EVAL data_json = JSON_EXTRACT(_source, "$.data")');
    expect(lastQuery(query)).toContain('KEEP data_json');
    expect(lastQuery(query)).not.toContain('KEEP _source');
  });

  it('skips an unparseable row and a malformed signal while keeping the valid pairs', async () => {
    const rows: MockRow[] = [
      { source: ruleEventSource(), dataJson: '{not json' },
      {
        source: ruleEventSource({ group_hash: 'group-hash-2' }),
        dataJson: JSON.stringify({
          signals: [
            { metadata: { detection_id: 'detection-a' } },
            { metadata: { detection_id: 'detection-b', rule_uuid: 'rule-b' } },
          ],
        }),
      },
    ];
    const { client } = createClient(async () =>
      dataJsonResponse(rows.map(({ dataJson }) => dataJson))
    );

    await expect(
      client.findDetectionsWrittenByRun({ workflowExecutionId: 'execution-1', limit: 1_000 })
    ).resolves.toEqual({
      pairs: [{ detection_id: 'detection-b', rule_uuid: 'rule-b' }],
      truncated: false,
    });
  });

  it('keeps the first capped rows and marks the result truncated', async () => {
    const rows: MockRow[] = [
      {
        source: ruleEventSource(),
        dataJson: JSON.stringify({
          signals: [{ metadata: { detection_id: 'detection-a', rule_uuid: 'rule-a' } }],
        }),
      },
      {
        source: ruleEventSource({ group_hash: 'group-hash-2' }),
        dataJson: JSON.stringify({
          signals: [{ metadata: { detection_id: 'detection-b', rule_uuid: 'rule-b' } }],
        }),
      },
    ];
    const { client, query } = createClient(async () =>
      dataJsonResponse(rows.map(({ dataJson }) => dataJson))
    );

    await expect(
      client.findDetectionsWrittenByRun({ workflowExecutionId: 'execution-1', limit: 1 })
    ).resolves.toEqual({
      pairs: [{ detection_id: 'detection-a', rule_uuid: 'rule-a' }],
      truncated: true,
    });

    expect(lastQuery(query)).toContain('LIMIT 2');
  });
});

describe('RuleEventsClient', () => {
  describe('updateEventStatus', () => {
    it('writes a system status as a rule event carrying the decided status', async () => {
      const existing = createStatusEvent({ status: 'active' });
      const alertEventsClient = makeStatusAlertEventsClient();
      const alertActionsClient = makeStatusAlertActionsClient();

      const result = await createStatusSearchClient(
        existing,
        alertEventsClient,
        alertActionsClient
      ).updateEventStatus({
        eventId: existing.event_id,
        change: SYSTEM_DEACTIVATE_STATUS,
        actor: 'rest_api',
      });

      expect(result).toEqual({ updated: 1, ignored: 0, status: 'inactive' });
      expect(alertEventsClient.createAlertEvent).toHaveBeenCalledTimes(1);
      expect(lastStatusWritten(alertEventsClient)).toMatchObject({ alert_status: 'inactive' });
      expect(alertActionsClient.createEpisodeAction).not.toHaveBeenCalled();
    });

    it('replaces prior workflow provenance with the workflow that writes the status version', async () => {
      const existing = createStatusEvent({
        status: 'active',
        workflow_execution_id: 'prior-workflow',
      });
      const alertEventsClient = makeStatusAlertEventsClient();

      await createStatusSearchClient(existing, alertEventsClient).updateEventStatus({
        eventId: existing.event_id,
        change: SYSTEM_DEACTIVATE_STATUS,
        actor: 'rest_api',
        workflowExecutionId: 'current-workflow',
      });

      expect(lastStatusWritten(alertEventsClient).data.workflow_execution_id).toBe(
        'current-workflow'
      );
    });

    it('clears prior workflow provenance when a standalone status update writes a version', async () => {
      const existing = createStatusEvent({
        status: 'active',
        workflow_execution_id: 'prior-workflow',
      });
      const alertEventsClient = makeStatusAlertEventsClient();

      await createStatusSearchClient(existing, alertEventsClient).updateEventStatus({
        eventId: existing.event_id,
        change: SYSTEM_DEACTIVATE_STATUS,
        actor: 'rest_api',
      });

      expect(lastStatusWritten(alertEventsClient).data.workflow_execution_id).toBeUndefined();
    });

    it('records the given note on a system write, and keeps the prior note when it is omitted or blank', async () => {
      const existing = createStatusEvent({ assessment_note: 'Operator dismissed as noise.' });
      const written = async (assessmentNote?: string) => {
        const alertEventsClient = makeStatusAlertEventsClient();
        await createStatusSearchClient(existing, alertEventsClient).updateEventStatus({
          eventId: existing.event_id,
          change: SYSTEM_DEACTIVATE_STATUS,
          actor: 'rest_api',
          assessmentNote,
        });
        return lastStatusWritten(alertEventsClient).data;
      };

      expect(await written('  Closed by cleanup.  ')).toMatchObject({
        assessment_note: 'Closed by cleanup.',
      });
      expect(await written('   ')).toMatchObject({
        assessment_note: 'Operator dismissed as noise.',
      });
      expect(await written()).toMatchObject({ assessment_note: 'Operator dismissed as noise.' });
    });

    describe('an operator change', () => {
      const withEpisode = (overrides: Partial<SignificantEvent> = {}) =>
        ({ ...createStatusEvent(overrides), episode_id: 'episode-7' }) as SignificantEvent;

      it.each<['inactive' | 'active', string]>([
        ['inactive', ALERT_EPISODE_ACTION_TYPE.DEACTIVATE],
        ['active', ALERT_EPISODE_ACTION_TYPE.ACTIVATE],
      ])(
        'creates a %s alert action for the stored head episode and writes no rule event',
        async (status, actionType) => {
          const existing = withEpisode({ status: status === 'active' ? 'inactive' : 'active' });
          const alertEventsClient = makeStatusAlertEventsClient();
          const alertActionsClient = makeStatusAlertActionsClient();

          const result = await createStatusSearchClient(
            existing,
            alertEventsClient,
            alertActionsClient
          ).updateEventStatus({
            eventId: existing.event_id,
            change: StatusChange.byOperator(status),
            actor: 'rest_api',
          });

          expect(result).toEqual({ updated: 1, ignored: 0, status });
          expect(alertActionsClient.createEpisodeAction).toHaveBeenCalledWith({
            episodeId: 'episode-7',
            action: { action_type: actionType, reason: operatorFallbackAssessmentNote(status) },
          });
          expect(alertEventsClient.createAlertEvent).not.toHaveBeenCalled();
        }
      );

      it('uses the trimmed note as the reason and the operator fallback when it is blank', async () => {
        const existing = withEpisode({ status: 'active' });
        const reasonOf = async (assessmentNote?: string) => {
          const alertActionsClient = makeStatusAlertActionsClient();
          await createStatusSearchClient(
            existing,
            makeStatusAlertEventsClient(),
            alertActionsClient
          ).updateEventStatus({
            eventId: existing.event_id,
            change: DEACTIVATE_STATUS,
            assessmentNote,
            actor: 'rest_api',
          });
          return alertActionsClient.createEpisodeAction.mock.calls[0][0].action;
        };

        expect(await reasonOf('  Duplicate of the payments event.  ')).toMatchObject({
          reason: 'Duplicate of the payments event.',
        });
        expect(await reasonOf('   ')).toMatchObject({
          reason: operatorFallbackAssessmentNote('inactive'),
        });
      });

      it('maps a not-latest episode to superseded and an already-inactive one to already_in_state', async () => {
        const existing = withEpisode({ status: 'active' });
        const resultFor = (code: string) =>
          createStatusSearchClient(
            existing,
            makeStatusAlertEventsClient(),
            makeStatusAlertActionsClient({
              createEpisodeAction: jest.fn().mockRejectedValue(alertActionError(409, code)),
            })
          ).updateEventStatus({
            eventId: existing.event_id,
            change: DEACTIVATE_STATUS,
            actor: 'rest_api',
          });

        expect(await resultFor('ALERT_NOT_LATEST')).toEqual({
          updated: 0,
          ignored: 1,
          status: 'active',
          reason: 'superseded',
        });
        expect(await resultFor(INVALID_ALERT_STATE_TRANSITION_CODE)).toEqual({
          updated: 0,
          ignored: 1,
          status: 'inactive',
          reason: 'already_in_state',
        });
      });

      it('propagates any other failure, including a rejected bulk write', async () => {
        const existing = withEpisode({ status: 'active' });
        const alertEventsClient = makeStatusAlertEventsClient();

        await expect(
          createStatusSearchClient(
            existing,
            alertEventsClient,
            makeStatusAlertActionsClient({
              createEpisodeAction: jest.fn().mockRejectedValue(alertActionError(500, 'INTERNAL')),
            })
          ).updateEventStatus({
            eventId: existing.event_id,
            change: DEACTIVATE_STATUS,
            actor: 'rest_api',
          })
        ).rejects.toThrow('rejected');
        expect(alertEventsClient.createAlertEvent).not.toHaveBeenCalled();
      });

      it('reports not_found and creates no action when the head has no episode id', async () => {
        const existing = createStatusEvent({ status: 'active' });
        const alertActionsClient = makeStatusAlertActionsClient();

        const result = await createStatusSearchClient(
          existing,
          makeStatusAlertEventsClient(),
          alertActionsClient
        ).updateEventStatus({
          eventId: existing.event_id,
          change: DEACTIVATE_STATUS,
          actor: 'rest_api',
        });

        expect(result).toEqual({ updated: 0, ignored: 1, status: 'active', reason: 'not_found' });
        expect(alertActionsClient.createEpisodeAction).not.toHaveBeenCalled();
      });

      it('runs the superseded and unchanged-status checks before creating any action', async () => {
        const alertActionsClient = makeStatusAlertActionsClient();
        const active = withEpisode({ status: 'active' });

        const superseded = await createStatusSearchClient(
          active,
          makeStatusAlertEventsClient(),
          alertActionsClient
        ).updateEventStatus({
          eventId: active.event_id,
          change: DEACTIVATE_STATUS,
          expectedTimestamp: '2000-01-01T00:00:00.000Z',
          actor: 'rest_api',
        });
        const unchanged = await createStatusSearchClient(
          withEpisode({ status: 'inactive' }),
          makeStatusAlertEventsClient(),
          alertActionsClient
        ).updateEventStatus({
          eventId: active.event_id,
          change: DEACTIVATE_STATUS,
          actor: 'rest_api',
        });

        expect(superseded).toMatchObject({ ignored: 1, reason: 'superseded' });
        expect(unchanged).toMatchObject({ ignored: 1, reason: 'already_in_state' });
        expect(alertActionsClient.createEpisodeAction).not.toHaveBeenCalled();
      });

      it('emits the status-changed trigger after the action succeeds', async () => {
        const existing = withEpisode({ status: 'active' });
        const emitTrigger = jest.fn().mockResolvedValue(undefined) as unknown as TriggerEmitter;
        const client = asRuleEventsClient(
          { findLatestByEventId: jest.fn().mockResolvedValue(existing) },
          {
            getAlertEventsClient: async () => makeStatusAlertEventsClient(),
            getAlertActionsClient: async () => makeStatusAlertActionsClient(),
            emitTrigger,
          }
        );

        await client.updateEventStatus({
          eventId: existing.event_id,
          change: DEACTIVATE_STATUS,
          actor: 'rest_api',
        });

        expect(emitTrigger).toHaveBeenCalledWith(
          EVENT_STATUS_CHANGED_TRIGGER_ID,
          expect.objectContaining({
            event_id: existing.event_id,
            previous_status: 'active',
            status: 'inactive',
          })
        );
      });
    });

    it.each<[string, StatusChange, string]>([
      ['an operator status', DEACTIVATE_STATUS, 'inactive'],
      ['a deleted rule', StatusChange.ruleDeleted(), 'inactive'],
      ['a recovery that timed out', StatusChange.recoveryTimedOut(), 'inactive'],
      ['an assessment', StatusChange.assessed('breached'), 'active'],
    ])('reports the status %s asks for when the event is not found', async (_l, change, status) => {
      const alertEventsClient = makeStatusAlertEventsClient();

      const result = await createStatusSearchClient(undefined, alertEventsClient).updateEventStatus(
        {
          eventId: 'missing-event',
          change,
          actor: 'rest_api',
        }
      );

      expect(result).toEqual({ updated: 0, ignored: 1, status, reason: 'not_found' });
      expect(alertEventsClient.createAlertEvent).not.toHaveBeenCalled();
    });

    it('skips with the lifecycle reason when the status is unchanged', async () => {
      const existing = createStatusEvent({ status: 'inactive' });
      const alertEventsClient = makeStatusAlertEventsClient();

      const result = await createStatusSearchClient(existing, alertEventsClient).updateEventStatus({
        eventId: existing.event_id,
        change: DEACTIVATE_STATUS,
        actor: 'rest_api',
      });

      expect(result).toEqual({
        updated: 0,
        ignored: 1,
        status: 'inactive',
        reason: 'already_in_state',
      });
      expect(alertEventsClient.createAlertEvent).not.toHaveBeenCalled();
    });

    it('drops a system write when another writer appended after the read', async () => {
      const existing = createStatusEvent({ status: 'active' });
      const newer = createStatusEvent({ '@timestamp': '2099-01-01T00:00:00.000Z' });
      const alertEventsClient = makeStatusAlertEventsClient();
      const eventSearchClient = asRuleEventsClient(
        {
          findLatestByEventId: jest
            .fn()
            .mockResolvedValueOnce(existing)
            .mockResolvedValueOnce(newer),
        },
        { getAlertEventsClient: async () => alertEventsClient }
      );

      const result = await eventSearchClient.updateEventStatus({
        eventId: existing.event_id,
        change: SYSTEM_DEACTIVATE_STATUS,
        actor: 'rest_api',
      });

      expect(result).toEqual({ updated: 0, ignored: 1, status: 'active', reason: 'superseded' });
      expect(alertEventsClient.createAlertEvent).not.toHaveBeenCalled();
    });

    it('writes only when the latest version is the one the caller read', async () => {
      const existing = createStatusEvent({ status: 'active' });
      const stale = makeStatusAlertEventsClient();

      const superseded = await createStatusSearchClient(existing, stale).updateEventStatus({
        eventId: existing.event_id,
        change: DEACTIVATE_STATUS,
        actor: 'rest_api',
        expectedTimestamp: '2000-01-01T00:00:00.000Z',
      });
      expect(superseded).toEqual({
        updated: 0,
        ignored: 1,
        status: 'active',
        reason: 'superseded',
      });
      expect(stale.createAlertEvent).not.toHaveBeenCalled();

      const current = await createStatusSearchClient(
        existing,
        makeStatusAlertEventsClient()
      ).updateEventStatus({
        eventId: existing.event_id,
        change: SYSTEM_DEACTIVATE_STATUS,
        actor: 'rest_api',
        expectedTimestamp: existing['@timestamp'],
      });
      expect(current.updated).toBe(1);
    });

    it('skips when an assessment only confirms the current status', async () => {
      const existing = createStatusEvent({ status: 'active' });
      const alertEventsClient = makeStatusAlertEventsClient();

      const result = await createStatusSearchClient(existing, alertEventsClient).updateEventStatus({
        eventId: existing.event_id,
        change: StatusChange.assessed('breached'),
        actor: 'rest_api',
      });

      expect(result).toEqual({
        updated: 0,
        ignored: 1,
        status: 'active',
        reason: 'already_in_state',
      });
      expect(alertEventsClient.createAlertEvent).not.toHaveBeenCalled();
    });
  });

  describe('status change telemetry', () => {
    const telemetry = { trackEventStatusChanged: jest.fn(), logger: loggerMock.create() };
    const withTelemetry = (latest: SignificantEvent | undefined) =>
      asRuleEventsClient(
        { findLatestByEventId: jest.fn().mockResolvedValue(latest) },
        {
          getAlertEventsClient: async () =>
            makeStatusAlertEventsClient({
              createAlertEvent: jest
                .fn()
                .mockResolvedValue({ group_hash: 'group-hash-1', alert_id: 'alert-1' }),
            }),
          getAlertActionsClient: async () => makeStatusAlertActionsClient(),
          telemetry,
        }
      );

    const withEpisode = (overrides: Partial<SignificantEvent> = {}) =>
      ({ ...createStatusEvent(overrides), episode_id: 'episode-1' }) as SignificantEvent;

    beforeEach(() => telemetry.trackEventStatusChanged.mockReset());

    it('reports an operator transition with the prior status, the actor and the quality fields', async () => {
      const existing = withEpisode({ status: 'active' });

      await withTelemetry(existing).updateEventStatus({
        eventId: existing.event_id,
        change: DEACTIVATE_STATUS,
        actor: 'rest_api',
      });

      const [[reported]] = telemetry.trackEventStatusChanged.mock.calls;
      expect(reported).toEqual({
        alert_source: 'elastic.significant_events',
        fingerprint: existing.event_id,
        space_id: 'default',
        entity_type: 'significant_event',
        previous_status: 'active',
        status: 'inactive',
        actor: 'rest_api',
        change_kind: 'operator',
        severity: 'medium',
        confidence: 0.8,
        signal_count: 0,
        confirmed_signal_count: 0,
        source_ids: ['logs.test'],
      });
    });

    it('attributes an operator transition to the calling workflow, not the prior writer', async () => {
      const existing = withEpisode({ status: 'active', workflow_execution_id: 'discovery-run' });

      await withTelemetry(existing).updateEventStatus({
        eventId: existing.event_id,
        change: DEACTIVATE_STATUS,
        actor: 'agent_tool',
        workflowExecutionId: 'caller-run',
      });
      await withTelemetry(existing).updateEventStatus({
        eventId: existing.event_id,
        change: DEACTIVATE_STATUS,
        actor: 'rest_api',
      });

      const [[viaWorkflow], [viaUi]] = telemetry.trackEventStatusChanged.mock.calls;
      expect(viaWorkflow).toMatchObject({ workflow_execution_id: 'caller-run' });
      expect(viaUi).not.toHaveProperty('workflow_execution_id');
    });

    it('reports a created version without a prior status and keeps the assessment outcome', async () => {
      await withTelemetry(undefined).createEvent({
        event: createStatusEvent(),
        origin: { actor: 'agent_tool', change: StatusChange.assessed('breached') },
      });

      const [[reported]] = telemetry.trackEventStatusChanged.mock.calls;
      expect(reported).toMatchObject({
        status: 'active',
        actor: 'agent_tool',
        change_kind: 'assessment',
        assessment_outcome: 'breached',
      });
      expect(reported).not.toHaveProperty('previous_status');
    });

    it('stays silent when a new version keeps the status', async () => {
      const existing = createStatusEvent();

      await withTelemetry(existing).updateEvent({
        event: { ...existing, summary: 'Refined summary' },
        prior: existing,
        origin: { actor: 'agent_tool' },
      });

      expect(telemetry.trackEventStatusChanged).not.toHaveBeenCalled();
    });

    it('never fails the write when reporting throws', async () => {
      telemetry.trackEventStatusChanged.mockImplementation(() => {
        throw new Error('ebt down');
      });
      const existing = withEpisode({ status: 'active' });

      const result = await withTelemetry(existing).updateEventStatus({
        eventId: existing.event_id,
        change: DEACTIVATE_STATUS,
        actor: 'rest_api',
      });

      expect(result).toEqual({ updated: 1, ignored: 0, status: 'inactive' });
    });
  });

  describe('findLatest', () => {
    it('targets RULE_EVENTS_INDEX, scopes by space_id, and groups by group_hash', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLatest({});

      const q = lastQuery(query);
      expect(q).toContain('FROM .rule-events');
      expect(q).toContain('space_id == "default"');
      expect(q).toContain('group_hash');
      expect(q).not.toContain('kibana.space_ids');
    });

    it('decodes the SignificantEvent payload from data_json plus top-level fields', async () => {
      const row: MockRow = {
        source: ruleEventSource(),
        dataJson: JSON.stringify(dataDoc),
      };
      const { client } = createClient(async () => sourceResponse([row]));

      const { hits } = await client.findLatest({});

      expect(hits).toEqual([
        {
          ...dataDoc,
          '@timestamp': '2026-01-02T00:00:00.000Z',
          status: 'active',
          severity: 'medium',
        },
      ]);
    });

    it('ignores the legacy investigations field of a stored row', async () => {
      const row: MockRow = {
        source: ruleEventSource(),
        dataJson: JSON.stringify({
          ...dataDoc,
          investigations: [
            { workflow_execution_id: 'wf-1', started_at: '2026-01-01T00:00:00.000Z' },
          ],
        }),
      };
      const { client } = createClient(async () => sourceResponse([row]));

      const { hits } = await client.findLatest({});

      expect(hits[0]).not.toHaveProperty('investigations');
    });

    it('normalizes a scalar source_ids string to a 1-element array', async () => {
      const scalarDataDoc = { ...dataDoc, source_ids: 'logs.bridge.only' };
      const row: MockRow = {
        source: ruleEventSource(),
        dataJson: JSON.stringify(scalarDataDoc),
      };
      const { client } = createClient(async () => sourceResponse([row]));

      const { hits } = await client.findLatest({});

      expect(hits[0].source_ids).toEqual(['logs.bridge.only']);
    });

    it('passes through an array source_ids unchanged', async () => {
      const row: MockRow = {
        source: ruleEventSource(),
        dataJson: JSON.stringify(dataDoc),
      };
      const { client } = createClient(async () => sourceResponse([row]));

      const { hits } = await client.findLatest({});

      expect(hits[0].source_ids).toEqual(dataDoc.source_ids);
    });

    it('decodes a missing source_ids field to an empty array, not undefined', async () => {
      const { source_ids: _omit, ...dataDocWithoutSourceIds } = dataDoc;
      const row: MockRow = {
        source: ruleEventSource(),
        dataJson: JSON.stringify(dataDocWithoutSourceIds),
      };
      const { client } = createClient(async () => sourceResponse([row]));

      const { hits } = await client.findLatest({});

      expect(hits[0].source_ids).toEqual([]);
    });
  });

  describe('findLatestByCurrentStatePaginated', () => {
    it('filters status on alert.status (not top-level alert_status), translated from SIGNIFICANT_EVENTS_STATUS_MAP', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({ status: ['active'] });

      const q = lastQuery(query, (query_) => !query_.includes('STATS total'));
      expect(q).toContain('COALESCE(`alert.status`, "active") IN ("active")');
      expect(q).not.toContain('alert_status');
    });

    it('decodes the persisted alert.status of each row rather than defaulting to open', async () => {
      const row: MockRow = {
        source: ruleEventSource({ alert: { status: 'inactive' } }),
        dataJson: JSON.stringify(dataDoc),
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      const { client } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(1) : sourceResponse([row])
      );

      const { hits } = await client.findLatestByCurrentStatePaginated({});

      expect(hits[0].status).toBe('inactive');
    });

    it('decodes a persisted recovering status instead of coercing it to active', async () => {
      const row: MockRow = {
        source: ruleEventSource({ alert: { status: 'recovering' } }),
        dataJson: JSON.stringify(dataDoc),
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      const { client } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(1) : sourceResponse([row])
      );

      const { hits } = await client.findLatestByCurrentStatePaginated({});

      expect(hits[0].status).toBe('recovering');
    });

    it('filters severity on top-level severity, translated from SIGNIFICANT_EVENTS_SEVERITY_MAP', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({ severity: ['critical'] });

      const q = lastQuery(query, (query_) => !query_.includes('STATS total'));
      expect(q).toContain('severity IN ("critical")');
    });

    it('filters sourceIds via MV_INTERSECTS against FIELD_EXTRACT(data, "source_ids")', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({ sourceIds: ['logs.a', 'logs.b'] });

      const q = lastQuery(query, (query_) => !query_.includes('STATS total'));
      expect(q).toContain('MV_INTERSECTS(FIELD_EXTRACT(data, "source_ids"), ["logs.a", "logs.b"])');
    });

    it('filters eventIds via the FIELD_EXTRACT(data, "event_id") IN (...) predicate', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({
        eventIds: ['agent-event-1', 'agent-event-2'],
      });

      const q = lastQuery(query, (query_) => !query_.includes('STATS total'));
      expect(q).toContain('FIELD_EXTRACT(data, "event_id") IN ("agent-event-1", "agent-event-2")');
    });

    it('filters ruleUuids via MV_INTERSECTS against FIELD_EXTRACT(data, "signals.metadata.rule_uuid")', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({ ruleUuids: ['rule-A', 'rule-B'] });

      const q = lastQuery(query, (query_) => !query_.includes('STATS total'));
      expect(q).toContain(
        'MV_INTERSECTS(FIELD_EXTRACT(data, "signals.metadata.rule_uuid"), ["rule-A", "rule-B"])'
      );
    });

    it('filters topologyFeatureIds via MV_INTERSECTS against feature ids and dependency endpoints', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({ topologyFeatureIds: ['feat-1'] });

      const q = lastQuery(query, (query_) => !query_.includes('STATS total'));
      for (const path of [
        'causal_features.feature_id',
        'blast_radius.feature_id',
        'blast_radius.source',
        'blast_radius.target',
      ]) {
        expect(q).toContain(`MV_INTERSECTS(FIELD_EXTRACT(data, "${path}"), ["feat-1"])`);
      }
    });

    it('filters search, time range and status against the latest revision of each series', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-02T00:00:00.000Z',
        search: 'checkout',
        status: ['inactive'],
      });

      const { commands, params } = getPageRequest(query);
      expect(commands).toEqual([
        'FROM .rule-events METADATA _id, _source',
        'WHERE space_id == "default" AND type == "alert" AND source == "elastic.significant_events"',
        'INLINE STATS created_at = MIN(@timestamp) BY group_hash',
        // Latest revision per series.
        'INLINE STATS latest_ts = MAX(@timestamp) BY group_hash',
        'WHERE @timestamp == latest_ts',
        'INLINE STATS tiebreaker_id = MAX(_id) BY group_hash',
        'WHERE _id == tiebreaker_id',
        'WHERE TO_LOWER(FIELD_EXTRACT(data, "title")) LIKE "*checkout*" OR TO_LOWER(FIELD_EXTRACT(data, "summary")) LIKE "*checkout*" OR TO_LOWER(FIELD_EXTRACT(data, "symptom_hypothesis")) LIKE "*checkout*" OR TO_LOWER(FIELD_EXTRACT(data, "event_id")) == TO_LOWER("checkout")',
        // Created before the range ends, and still active or updated after it starts.
        'WHERE created_at <= TO_DATETIME(?overlapToIso)',
        'WHERE (COALESCE(`alert.status`, "active") IN ("active", "recovering")) OR @timestamp >= TO_DATETIME(?overlapFromIso)',
        'WHERE COALESCE(`alert.status`, "active") IN ("inactive")',
        'EVAL data_json = JSON_EXTRACT(_source, "$.data")',
        'SORT @timestamp DESC, _id ASC',
        'LIMIT 25',
        'KEEP _source, data_json, created_at',
      ]);
      expect(params).toEqual([
        { overlapToIso: '2026-01-02T00:00:00.000Z' },
        { overlapFromIso: '2026-01-01T00:00:00.000Z' },
      ]);
    });

    it('returns hits decorated with the lineage creation timestamp', async () => {
      const createdAt = '2026-01-01T00:00:00.000Z';
      const row: MockRow = {
        source: ruleEventSource(),
        dataJson: JSON.stringify(dataDoc),
        createdAt,
      };
      const { client } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(1) : sourceResponse([row])
      );

      const result = await client.findLatestByCurrentStatePaginated({});

      expect(result).toEqual({
        hits: [
          {
            ...dataDoc,
            '@timestamp': '2026-01-02T00:00:00.000Z',
            status: 'active',
            severity: 'medium',
            created_at: createdAt,
          },
        ],
        page: 1,
        perPage: 25,
        total: 1,
      });
    });
  });

  describe('episode id on listed events', () => {
    it('returns the series current episode so an operator action can address it', async () => {
      const row: MockRow = {
        source: ruleEventSource({ alert: { id: 'episode-7', status: 'active' } }),
        dataJson: JSON.stringify(dataDoc),
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      const { client } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(1) : sourceResponse([row])
      );

      const { hits } = await client.findLatestByCurrentStatePaginated({});

      expect(hits[0]).toMatchObject({ episode_id: 'episode-7' });
    });
  });

  describe('list sorting and investigation filter', () => {
    it('sorts by severity rank, then newest first', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({ sortField: 'severity', sortOrder: 'desc' });

      const { commands } = getPageRequest(query);
      expect(commands).toContainEqual(
        'EVAL sort_rank = CASE(severity == "critical", 4, severity == "high", 3, severity == "low", 1, 2)'
      );
      expect(commands).toContainEqual('SORT sort_rank DESC, created_at DESC, _id ASC');
    });

    it('sorts by the latest update timestamp', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({
        sortField: 'updated_at',
        sortOrder: 'desc',
      });

      const { commands } = getPageRequest(query);
      expect(commands).toContainEqual('SORT @timestamp DESC, created_at DESC, _id ASC');
    });

    it('sorts missing alert statuses as active', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      await client.findLatestByCurrentStatePaginated({ sortField: 'status', sortOrder: 'desc' });

      const { commands } = getPageRequest(query);
      expect(commands).toContainEqual(
        'EVAL sort_rank = CASE(COALESCE(`alert.status`, "active") == "inactive", 1, COALESCE(`alert.status`, "active") == "recovering", 2, 3)'
      );
    });

    describe('investigation state filter', () => {
      const filterQuery = async (episodes: {
        inProgress: string[];
        failed: string[];
        completed: string[];
      }) => {
        const { client, query } = createClient(async (request) =>
          request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
        );
        await client.findLatestByCurrentStatePaginated({
          investigation: { states: ['in_progress'], episodes },
        });
        return lastQuery(query, (query_) => !query_.includes('STATS total'));
      };

      it('derives the state from the episode id of the current revision', async () => {
        const q = await filterQuery({
          inProgress: ['ep-1'],
          failed: ['ep-4'],
          completed: ['ep-2', 'ep-3'],
        });

        expect(q).toContain(
          'EVAL investigation_state = CASE(`alert.id` IN ("ep-1"), "in_progress", `alert.id` IN ("ep-4"), "failed", `alert.id` IN ("ep-2", "ep-3"), "completed", "not_started")'
        );
        expect(q).toContain('WHERE investigation_state IN ("in_progress")');
      });

      it.each([
        {
          name: 'only running episodes',
          episodes: { inProgress: ['ep-1'], failed: [], completed: [] },
          expected: 'CASE(`alert.id` IN ("ep-1"), "in_progress", "not_started")',
        },
        {
          name: 'only failed episodes',
          episodes: { inProgress: [], failed: ['ep-4'], completed: [] },
          expected: 'CASE(`alert.id` IN ("ep-4"), "failed", "not_started")',
        },
        {
          name: 'only finished episodes',
          episodes: { inProgress: [], failed: [], completed: ['ep-2'] },
          expected: 'CASE(`alert.id` IN ("ep-2"), "completed", "not_started")',
        },
        {
          name: 'no episodes at all',
          episodes: { inProgress: [], failed: [], completed: [] },
          expected: 'EVAL investigation_state = "not_started"',
        },
      ])('builds valid ES|QL for $name', async ({ episodes, expected }) => {
        const q = await filterQuery(episodes);

        expect(q).toContain(expected);
        expect(q).not.toContain('IN ()');
      });
    });
  });

  describe('syncSeverity', () => {
    const stored = createStatusEvent({ severity: 'low', workflow_execution_id: 'discovery-run' });
    const episodeId = 'episode-1';
    const setup = ({
      latest = stored as SignificantEvent | undefined,
      headEpisodeId = episodeId,
      updates = [{ updated: true }] as Array<{ updated: boolean }>,
    } = {}) => {
      const findLatestWithEpisodeByEventIds = jest.fn(
        async () =>
          new Map(latest ? [[latest.event_id, { event: latest, episodeId: headEpisodeId }]] : [])
      );
      const updateEvent = jest.fn();
      updates.forEach((update) => updateEvent.mockResolvedValueOnce(update));
      return {
        client: asRuleEventsClient({ findLatestWithEpisodeByEventIds, updateEvent }),
        findLatestWithEpisodeByEventIds,
        updateEvent,
      };
    };

    it('writes a new version with the severity, copied but for the workflow that wrote the prior one', async () => {
      const { client, updateEvent } = setup();

      expect(
        await client.syncSeverity({ eventId: stored.event_id, severity: 'high', episodeId })
      ).toBe('updated');
      expect(updateEvent).toHaveBeenCalledWith({
        event: {
          ...stored,
          severity: 'high',
          '@timestamp': expect.any(String),
          assessment_note: 'Severity set to high by its investigation.',
          workflow_execution_id: undefined,
        },
        prior: stored,
        origin: { actor: 'agent_tool' },
      });
    });

    it.each([
      ['the severity already matches', stored, stored.event_id, 'low', 'unchanged'],
      ['the event is unknown', stored, 'gone', 'low', 'not_found'],
      [
        'the event is closed',
        { ...stored, status: 'inactive' as const },
        stored.event_id,
        'high',
        'closed',
      ],
    ] as const)('writes nothing when %s', async (_name, latest, eventId, severity, expected) => {
      const { client, updateEvent } = setup({ latest });

      expect(await client.syncSeverity({ eventId, severity, episodeId })).toBe(expected);
      expect(updateEvent).not.toHaveBeenCalled();
    });

    it('leaves a head that moved to another episode, as a reopen landed after the investigation was read', async () => {
      const { client, updateEvent } = setup({ headEpisodeId: 'episode-2' });

      expect(
        await client.syncSeverity({ eventId: stored.event_id, severity: 'high', episodeId })
      ).toBe('superseded');
      expect(updateEvent).not.toHaveBeenCalled();
    });

    it.each([
      ['succeeds on a retry', [{ updated: false }, { updated: true }], 'updated', 2],
      [
        'gives up after two retries',
        [{ updated: false }, { updated: false }, { updated: false }],
        'superseded',
        3,
      ],
    ])('re-reads a moved head and %s', async (_name, updates, expected, writes) => {
      const { client, updateEvent } = setup({ updates });

      expect(
        await client.syncSeverity({ eventId: stored.event_id, severity: 'high', episodeId })
      ).toBe(expected);
      expect(updateEvent).toHaveBeenCalledTimes(writes);
    });

    it('leaves a head whose severity another writer changed meanwhile', async () => {
      const findLatestWithEpisodeByEventIds = jest
        .fn()
        .mockResolvedValueOnce(new Map([[stored.event_id, { event: stored, episodeId }]]))
        .mockResolvedValueOnce(
          new Map([
            [stored.event_id, { event: { ...stored, severity: 'critical' as const }, episodeId }],
          ])
        );
      const updateEvent = jest.fn().mockResolvedValue({ updated: false });
      const client = asRuleEventsClient({ findLatestWithEpisodeByEventIds, updateEvent });

      expect(
        await client.syncSeverity({ eventId: stored.event_id, severity: 'high', episodeId })
      ).toBe('superseded');
      expect(updateEvent).toHaveBeenCalledTimes(1);
    });
  });

  describe('episode lookups', () => {
    it('maps each event to the episode of its latest version, and leaves an event whose latest version has none out', async () => {
      const { client, query } = createClient(async () =>
        sourceResponse([
          {
            source: ruleEventSource({ alert: { status: 'active', id: 'episode-2' } }),
            dataJson: JSON.stringify({ ...dataDoc, event_id: 'event-1' }),
          },
          {
            source: ruleEventSource({ alert: { status: 'active' } }),
            dataJson: JSON.stringify({ ...dataDoc, event_id: 'event-2' }),
          },
        ])
      );

      const episodeIds = await client.findCurrentEpisodeIdsByEventIds(['event-1', 'event-2']);

      expect(Object.fromEntries(episodeIds)).toEqual({ 'event-1': 'episode-2' });
      expect(lastQuery(query)).toContain(
        'FIELD_EXTRACT(data, "event_id") IN ("event-1", "event-2")'
      );
    });

    it.each(['findCurrentEpisodeIdsByEventIds', 'findEventIdsByEpisodeIds'] as const)(
      '%s reads nothing for no ids',
      async (method) => {
        const { client, query } = createClient(async () => sourceResponse([]));

        expect((await client[method]([])).size).toBe(0);
        expect(query).not.toHaveBeenCalled();
      }
    );

    it.each(['findCurrentEpisodeIdsByEventIds', 'findEventIdsByEpisodeIds'] as const)(
      '%s returns an empty map when the index does not exist yet',
      async (method) => {
        const { client, query } = createClient(async () => {
          throw new Error('verification_exception: Unknown index [.rule-events]');
        });

        expect((await client[method](['id-1'])).size).toBe(0);
        expect(query).toHaveBeenCalled();
      }
    );

    it('findEventIdsByEpisodeIds throws rather than return a truncated mapping', async () => {
      const { client, query } = createClient(
        async () =>
          ({
            columns: [
              { name: 'n', type: 'long' },
              { name: 'event_id', type: 'keyword' },
              { name: 'episode_id', type: 'keyword' },
            ],
            values: Array.from({ length: 10_000 }, (_, index) => [1, 'event-1', `ep-${index}`]),
          }) as unknown as ESQLSearchResponse
      );

      await expect(client.findEventIdsByEpisodeIds(['id-1'])).rejects.toThrow(
        '10000 event-episode pairs'
      );
      expect(lastQuery(query)).toContain('LIMIT 10000');
    });
  });

  describe('findEventIdsByEpisodeIds', () => {
    it('maps each episode to the event ids that carry it, and leaves an unknown episode out', async () => {
      const { client } = createClient(
        async () =>
          ({
            columns: [
              { name: 'n', type: 'long' },
              { name: 'episode_id', type: 'keyword' },
              { name: 'event_id', type: 'keyword' },
            ],
            values: [
              [2, 'episode-1', 'event-1'],
              [1, 'episode-2', 'event-2'],
              [1, 'episode-2', 'event-3'],
            ],
          }) as unknown as ESQLSearchResponse
      );

      const eventIdsByEpisode = await client.findEventIdsByEpisodeIds([
        'episode-1',
        'episode-2',
        'unknown',
      ]);

      expect(Object.fromEntries(eventIdsByEpisode)).toEqual({
        'episode-1': ['event-1'],
        'episode-2': ['event-2', 'event-3'],
      });
    });
  });

  describe('countFacets', () => {
    it('counts each dimension without its own filter and fills missing options with zero', async () => {
      const { client, query } = createClient(async (request) => {
        if (request.query.includes('BY severity')) {
          return {
            columns: [
              { name: 'count', type: 'long' },
              { name: 'severity', type: 'keyword' },
            ],
            values: [[3, 'high']],
          } as unknown as ESQLSearchResponse;
        }
        return { columns: [], values: [] } as unknown as ESQLSearchResponse;
      });

      const facets = await client.countFacets({
        severity: ['critical'],
        status: ['active'],
        investigation: {
          states: ['completed'],
          episodes: { inProgress: ['ep-1'], failed: [], completed: ['ep-2'] },
        },
        investigationEpisodes: Promise.resolve({
          inProgress: ['ep-1'],
          failed: [],
          completed: ['ep-2'],
        }),
      });

      expect(facets.severity).toEqual({ critical: 0, high: 3, medium: 0, low: 0 });
      expect(facets.status).toEqual({ active: 0, recovering: 0, inactive: 0 });
      const queries = query.mock.calls.map(([request]) => request.query);
      const severityQuery = queries.find((q) => q.includes('BY severity'));
      const statusQuery = queries.find((q) => q.includes('BY event_status'));
      const investigationQuery = queries.find((q) => q.includes('BY investigation_state'));
      expect(severityQuery).not.toContain('severity IN');
      expect(severityQuery).toContain('COALESCE(`alert.status`, "active") IN ("active")');
      expect(statusQuery).not.toContain('`alert.status` IN');
      expect(investigationQuery).not.toContain('investigation_state IN');
      expect(investigationQuery).toContain(
        'CASE(`alert.id` IN ("ep-1"), "in_progress", `alert.id` IN ("ep-2"), "completed", "not_started")'
      );
      expect(investigationQuery).toContain('severity IN ("critical")');
    });

    it('leaves the investigation counts out, and runs no query for them, when the episodes could not be read', async () => {
      const { client, query } = createClient(
        async () => ({ columns: [], values: [] }) as unknown as ESQLSearchResponse
      );

      const facets = await client.countFacets({
        investigationEpisodes: Promise.resolve(undefined),
      });

      expect(facets.investigation).toBeUndefined();
      expect(
        query.mock.calls.some(([request]) => request.query.includes('BY investigation_state'))
      ).toBe(false);
    });
  });

  describe('findLatestPaginated', () => {
    it('delegates to findLatestByCurrentStatePaginated with no filters', async () => {
      const { client, query } = createClient(async (request) =>
        request.query.includes('STATS total') ? countResponse(0) : sourceResponse([])
      );

      const result = await client.findLatestPaginated();

      expect(result).toEqual({ hits: [], page: 1, perPage: 25, total: 0 });
      expect(query).toHaveBeenCalled();
    });
  });

  describe('findLatestLive', () => {
    it('filters alert.status to the live statuses (active and recovering), not the top-level status', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLatestLive({});

      const q = lastQuery(query);
      expect(q).toContain('COALESCE(`alert.status`, "active") IN ("active", "recovering")');
      expect(q).not.toContain('status IN ("open")');
    });

    it('narrows by sourceIds via FIELD_EXTRACT(data, "source_ids")', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLatestLive({ sourceIds: ['logs.checkout'] });

      const q = lastQuery(query);
      expect(q).toContain('MV_INTERSECTS(FIELD_EXTRACT(data, "source_ids"), ["logs.checkout"])');
    });

    it('narrows by ruleUuids via FIELD_EXTRACT(data, "signals.metadata.rule_uuid")', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLatestLive({ ruleUuids: ['rule-A'] });

      const q = lastQuery(query);
      expect(q).toContain(
        'MV_INTERSECTS(FIELD_EXTRACT(data, "signals.metadata.rule_uuid"), ["rule-A"])'
      );
    });

    it('decodes hits the same way as findLatest', async () => {
      const row: MockRow = { source: ruleEventSource(), dataJson: JSON.stringify(dataDoc) };
      const { client } = createClient(async () => sourceResponse([row]));

      const { hits } = await client.findLatestLive({});

      expect(hits).toEqual([
        {
          ...dataDoc,
          '@timestamp': '2026-01-02T00:00:00.000Z',
          status: 'active',
          severity: 'medium',
        },
      ]);
    });
  });

  describe('findLatestInactiveByIdentity', () => {
    const identity = {
      sourceIds: ['logs.checkout'],
      ruleUuids: ['rule-A'],
      inactiveSince: '2026-10-26T12:00:00.000Z',
    };

    it('reads only closed series, after picking the latest version of each series', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLatestInactiveByIdentity(identity);

      const q = lastQuery(query);
      expect(q).toContain('COALESCE(`alert.status`, "active") == "inactive"');
      expect(q.indexOf('WHERE @timestamp == latest_ts')).toBeLessThan(
        q.indexOf('WHERE @timestamp >= TO_DATETIME(')
      );
    });

    it('requires both the sources and the rules to intersect', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLatestInactiveByIdentity(identity);

      const q = lastQuery(query);
      expect(q).toContain('MV_INTERSECTS(FIELD_EXTRACT(data, "source_ids"), ["logs.checkout"])');
      expect(q).toContain(
        'MV_INTERSECTS(FIELD_EXTRACT(data, "signals.metadata.rule_uuid"), ["rule-A"])'
      );
    });

    it.each([
      ['sources', { sourceIds: [] }],
      ['rules', { ruleUuids: [] }],
    ])('reads nothing, and runs no query, when there are no %s to match', async (_name, empty) => {
      const { client, query } = createClient(async () => sourceResponse([]));

      const { hits } = await client.findLatestInactiveByIdentity({ ...identity, ...empty });

      expect(hits).toEqual([]);
      expect(query).not.toHaveBeenCalled();
    });

    it('returns the group_hash and episode each closed series is on, for deactivation lookups', async () => {
      const row: MockRow = {
        source: ruleEventSource({ alert: { id: 'episode-1', status: 'inactive' } }),
        dataJson: JSON.stringify(dataDoc),
      };
      const { client } = createClient(async () => sourceResponse([row]));

      const { heads } = await client.findLatestInactiveByIdentity(identity);

      expect(heads).toEqual([
        { eventId: expect.any(String), groupHash: 'group-hash-1', episodeId: 'episode-1' },
      ]);
    });
  });

  describe('findOperatorDeactivations', () => {
    type ActionType = 'deactivate' | 'activate';
    interface ActionDoc {
      at: string;
      groupHash?: string;
      episodeId?: string;
      type?: ActionType;
      actor?: string;
      reason?: string | null;
    }
    const actionColumns = [
      '@timestamp',
      'group_hash',
      'alert_id',
      'action_type',
      'actor.type',
      'reason',
    ];
    const actionsResponse = (docs: ActionDoc[]): ESQLSearchResponse =>
      ({
        columns: actionColumns.map((name) => ({ name, type: 'keyword' })),
        values: docs.map(
          ({
            at,
            groupHash = 'series-1',
            episodeId = 'episode-1',
            type = 'deactivate',
            actor = 'user',
            reason = 'noise',
          }) => [at, groupHash, episodeId, type, actor, reason]
        ),
      }) as unknown as ESQLSearchResponse;

    const heads = [{ groupHash: 'series-1', episodeId: 'episode-1' }];
    const setup = (docs: ActionDoc[] | Error) => {
      const query = jest.fn(async (_request: EsqlRequest) => {
        if (docs instanceof Error) throw docs;
        return actionsResponse(docs);
      });
      const logger = { warn: jest.fn(), error: jest.fn() };
      const client = new RuleEventsClient({
        esClient: { esql: { query } } as never,
        space: 'default',
        logger: logger as never,
      });
      return { client, query, logger };
    };

    it('reads a user deactivate of the episode the series is on', async () => {
      const { client } = setup([{ at: '2026-10-28T10:00:00.000Z', reason: 'known noise' }]);

      const { deactivations, failed } = await client.findOperatorDeactivations({ heads });

      expect(failed).toBe(false);
      expect(deactivations.get('series-1')).toEqual({
        groupHash: 'series-1',
        episodeId: 'episode-1',
        reason: 'known noise',
        deactivatedAt: '2026-10-28T10:00:00.000Z',
      });
    });

    it('scopes the read to the space, the series and the lifecycle actions only', async () => {
      const { client, query } = setup([]);

      await client.findOperatorDeactivations({ heads });

      const text = lastQuery(query);
      expect(text).toContain('.alert-actions');
      expect(text).toContain('space_id == "default"');
      expect(text).toContain('group_hash IN ("series-1")');
      expect(text).toContain('action_type IN ("deactivate", "activate")');
    });

    it('reads with the internal client when one is given', async () => {
      const internalQuery = jest.fn(async () => actionsResponse([]));
      const { query } = setup([]);
      const client = new RuleEventsClient({
        esClient: { esql: { query } } as never,
        internalEsClient: { esql: { query: internalQuery } } as never,
        space: 'default',
      });

      await client.findOperatorDeactivations({ heads });

      expect(internalQuery).toHaveBeenCalledTimes(1);
      expect(query).not.toHaveBeenCalled();
    });

    it('does not read a deactivation of an older episode once the series is on a new one', async () => {
      const { client } = setup([{ at: '2026-10-28T10:00:00.000Z', episodeId: 'episode-0' }]);

      expect((await client.findOperatorDeactivations({ heads })).deactivations.size).toBe(0);
    });

    it('does not read an engine deactivate as an operator deactivation', async () => {
      const { client } = setup([{ at: '2026-10-28T10:00:00.000Z', actor: 'internal' }]);

      expect((await client.findOperatorDeactivations({ heads })).deactivations.size).toBe(0);
    });

    it('lets a later activate cancel the deactivation, and a later deactivate restore it', async () => {
      const cancelled = setup([
        { at: '2026-10-28T10:00:00.000Z', type: 'deactivate' },
        { at: '2026-10-28T11:00:00.000Z', type: 'activate' },
      ]);
      const restored = setup([
        { at: '2026-10-28T11:00:00.000Z', type: 'deactivate', reason: 'second' },
        { at: '2026-10-28T10:00:00.000Z', type: 'activate' },
      ]);

      expect((await cancelled.client.findOperatorDeactivations({ heads })).deactivations.size).toBe(
        0
      );
      expect(
        (await restored.client.findOperatorDeactivations({ heads })).deactivations.get('series-1')
          ?.reason
      ).toBe('second');
    });

    it('reports a failed read as failed, with a tagged error, instead of throwing', async () => {
      const { client, logger } = setup(new Error('index_not_found_exception'));

      expect(await client.findOperatorDeactivations({ heads })).toEqual({
        deactivations: new Map(),
        failed: true,
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('deactivation_check_failed')
      );
    });

    it('reads the standard no-reason note as a deactivation without a reason', async () => {
      const { client } = setup([
        {
          at: '2026-10-28T10:00:00.000Z',
          reason: operatorFallbackAssessmentNote('inactive'),
        },
      ]);

      const { deactivations } = await client.findOperatorDeactivations({ heads });
      expect(deactivations.get('series-1')?.reason).toBe('');
    });
  });

  describe('findEventDeactivations', () => {
    const groupResponse = (hashes: string[]): ESQLSearchResponse =>
      ({
        columns: [{ name: 'group_hash', type: 'keyword' }],
        values: hashes.map((hash) => [hash]),
      }) as unknown as ESQLSearchResponse;
    const actionResponse = (
      rows: Array<[string, string | null, string | null]>
    ): ESQLSearchResponse =>
      ({
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: 'alert_id', type: 'keyword' },
          { name: 'reason', type: 'text' },
        ],
        values: rows,
      }) as unknown as ESQLSearchResponse;
    const setup = (actions: ESQLSearchResponse, hashes: string[] = ['group-1']) => {
      const logger = { error: jest.fn() };
      const query = jest.fn(async (request: EsqlRequest) =>
        request.query.includes('.alert-actions') ? actions : groupResponse(hashes)
      );
      const client = new RuleEventsClient({
        esClient: { esql: { query } } as never,
        space: 'default',
        logger: logger as never,
      });
      return { client, query, logger };
    };

    it('returns the operator deactivations of the event with episode, time and reason', async () => {
      const { client } = setup(
        actionResponse([
          ['2026-10-28T12:48:35.184Z', 'episode-1', '  Known noise  '],
          ['2026-10-28T15:00:00.000Z', 'episode-2', null],
        ])
      );

      expect(await client.findEventDeactivations('event-1')).toEqual([
        {
          '@timestamp': '2026-10-28T12:48:35.184Z',
          episode_id: 'episode-1',
          reason: 'Known noise',
        },
        { '@timestamp': '2026-10-28T15:00:00.000Z', episode_id: 'episode-2', reason: '' },
      ]);
    });

    it('reads only user deactivations of the event series in the space', async () => {
      const { client, query } = setup(actionResponse([]));

      await client.findEventDeactivations('event-1');

      const text = lastQuery(query, (q) => q.includes('.alert-actions'));
      expect(text).toContain('space_id == "default"');
      expect(text).toContain('group_hash == "group-1"');
      expect(text).toContain('action_type == "deactivate" AND actor.type == "user"');
    });
  });

  describe('findLatestBreachedSignals', () => {
    const latestResponse = (rows: Array<[string, string]>): ESQLSearchResponse =>
      ({
        columns: [
          { name: 'latest', type: 'date' },
          { name: 'rule.id', type: 'keyword' },
        ],
        values: rows.map(([ruleId, latest]) => [latest, ruleId]),
      }) as unknown as ESQLSearchResponse;

    it('returns an empty map without querying when no rules are requested', async () => {
      const { client, query } = createClient(async () => latestResponse([]));

      const latest = await client.findLatestBreachedSignals({
        ruleUuids: [],
        from: '2026-10-01T00:00:00.000Z',
      });

      expect(latest.size).toBe(0);
      expect(query).not.toHaveBeenCalled();
    });

    it('rejects partial results, so a failed shard cannot read as rules with no breach', async () => {
      const { client, query } = createClient(async () => latestResponse([]));

      await client.findLatestBreachedSignals({
        ruleUuids: ['rule-A'],
        from: '2026-10-01T00:00:00.000Z',
      });

      expect(query).toHaveBeenCalledWith(expect.objectContaining({ allow_partial_results: false }));
    });

    it('asks for the newest breached signal of each requested rule since the bound', async () => {
      const { client, query } = createClient(async () => latestResponse([]));

      await client.findLatestBreachedSignals({
        ruleUuids: ['rule-A', 'rule-B'],
        from: '2026-10-01T00:00:00.000Z',
      });

      const { query: q, params } = query.mock.calls[0][0] as {
        query: string;
        params: unknown[];
      };
      expect(q).toContain('space_id == "default"');
      expect(q).toContain('type == "signal"');
      expect(q).toContain('status == "breached"');
      expect(q).toContain('`rule.id` IN ("rule-A", "rule-B")');
      expect(q).toContain('@timestamp >= TO_DATETIME(?from)');
      expect(q).toContain('STATS latest = MAX(@timestamp) BY `rule.id`');
      expect(params).toEqual([{ from: '2026-10-01T00:00:00.000Z' }]);
    });

    it('maps each rule to the time of its newest breach, as milliseconds', async () => {
      const { client } = createClient(async () =>
        latestResponse([['rule-A', '2026-10-19T11:58:00.000Z']])
      );

      const latest = await client.findLatestBreachedSignals({
        ruleUuids: ['rule-A', 'rule-B'],
        from: '2026-10-19T11:50:00.000Z',
      });

      expect(latest).toEqual(new Map([['rule-A', Date.parse('2026-10-19T11:58:00.000Z')]]));
    });

    it('fails when a breach row has an invalid timestamp', async () => {
      const { client } = createClient(async () => latestResponse([['rule-A', 'not a time']]));

      await expect(
        client.findLatestBreachedSignals({
          ruleUuids: ['rule-A'],
          from: '2026-10-01T00:00:00.000Z',
        })
      ).rejects.toThrow('invalid breach row');
    });

    it('fails when the breach index is missing', async () => {
      const { client } = createClient(async () => {
        throw new Error('verification_exception: Unknown index [.rule-events]');
      });

      await expect(
        client.findLatestBreachedSignals({
          ruleUuids: ['rule-A'],
          from: '2026-10-01T00:00:00.000Z',
        })
      ).rejects.toThrow('Unknown index');
    });
  });

  describe('findLiveMemberships', () => {
    const detectionSignal = ({
      ruleUuid,
      verdict,
      esqlQuery,
    }: {
      ruleUuid: string;
      verdict: string;
      esqlQuery?: string;
    }) => ({
      type: 'detection',
      source_id: 'logs.checkout',
      description: 'Observed rows',
      verdict,
      metadata: { rule_uuid: ruleUuid },
      ...(esqlQuery ? { evidence: { esql_query: esqlQuery, result: 'found' } } : {}),
    });

    const seriesRow = ({
      eventId,
      status = 'active',
      signals,
    }: {
      eventId: string;
      status?: string;
      signals: unknown[];
    }): MockRow => ({
      source: ruleEventSource({ alert: { status } }),
      dataJson: JSON.stringify({ ...dataDoc, event_id: eventId, signals }),
    });

    it('returns an empty map without querying when no rules are requested', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      const members = await client.findLiveMemberships({
        ruleUuids: [],
        from: '2000-01-01T00:00:00.000Z',
      });

      expect(members.size).toBe(0);
      expect(query).not.toHaveBeenCalled();
    });

    it('narrows to live series that contain the requested rules', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLiveMemberships({
        ruleUuids: ['rule-A'],
        from: '2026-10-01T00:00:00.000Z',
      });

      const q = lastQuery(query);
      // Bounded on the latest version, after created_at is computed over the whole lineage.
      expect(q.indexOf('INLINE STATS created_at')).toBeLessThan(
        q.indexOf('@timestamp >= TO_DATETIME(?fromIso)')
      );
      expect(q).toContain('COALESCE(`alert.status`, "active") IN ("active", "recovering")');
      expect(q.indexOf('COALESCE(`alert.status`, "active")')).toBeLessThan(q.indexOf('LIMIT 500'));
      expect(q).toContain('SORT @timestamp DESC');
      expect(q).toContain(
        'MV_INTERSECTS(FIELD_EXTRACT(data, "signals.metadata.rule_uuid"), ["rule-A"])'
      );
    });

    it('pairs each requested rule with its series status, verdict and stored query', async () => {
      const rows = [
        seriesRow({
          eventId: 'event-1',
          signals: [
            detectionSignal({ ruleUuid: 'rule-A', verdict: 'confirms', esqlQuery: 'FROM $.a' }),
            detectionSignal({ ruleUuid: 'rule-other', verdict: 'refutes', esqlQuery: 'FROM $.o' }),
          ],
        }),
      ];
      const { client } = createClient(async () => sourceResponse(rows));

      const members = await client.findLiveMemberships({
        ruleUuids: ['rule-A'],
        from: '2000-01-01T00:00:00.000Z',
      });

      expect([...members.keys()]).toEqual(['rule-A']);
      expect(members.get('rule-A')).toEqual([
        {
          eventId: 'event-1',
          status: 'active',
          verdict: 'confirms',
          esqlQuery: 'FROM $.a',
          evidenceFound: true,
          createdAt: undefined,
          sourceIds: ['logs.checkout'],
          eventTitle: 'Checkout errors',
        },
      ]);
    });

    it.each([
      [
        'prefers the explicit collection timestamp',
        '2026-10-19T10:00:00.000Z',
        '2026-10-19T11:00:00.000Z',
        '2026-10-19T10:00:00.000Z',
      ],
      [
        'falls back to evidence time',
        undefined,
        '2026-10-19T11:00:00.000Z',
        '2026-10-19T11:00:00.000Z',
      ],
      ['leaves the verdict time unknown without either timestamp', undefined, undefined, undefined],
    ])('%s', async (_name, collectedAt, evidenceTo, expected) => {
      const rows = [
        seriesRow({
          eventId: 'event-1',
          signals: [
            {
              ...detectionSignal({ ruleUuid: 'rule-A', verdict: 'confirms' }),
              collected_at: collectedAt,
              evidence: {
                esql_query: 'FROM $.a',
                result: 'found',
                time_range: evidenceTo
                  ? { from: '2026-10-19T09:00:00.000Z', to: evidenceTo }
                  : undefined,
              },
            },
          ],
        }),
      ];
      const { client } = createClient(async () => sourceResponse(rows));

      const live = await client.findLiveMemberships({
        ruleUuids: ['rule-A'],
        from: '2000-01-01T00:00:00.000Z',
      });

      expect(live.get('rule-A')?.[0].verifiedAt).toBe(expected);
    });

    it('returns one entry per live series when a rule is a member of several', async () => {
      const rows = [
        seriesRow({
          eventId: 'event-1',
          signals: [detectionSignal({ ruleUuid: 'rule-A', verdict: 'confirms', esqlQuery: 'q' })],
        }),
        seriesRow({
          eventId: 'event-2',
          status: 'recovering',
          signals: [detectionSignal({ ruleUuid: 'rule-A', verdict: 'refutes', esqlQuery: 'q' })],
        }),
      ];
      const { client } = createClient(async () => sourceResponse(rows));

      const members = await client.findLiveMemberships({
        ruleUuids: ['rule-A'],
        from: '2000-01-01T00:00:00.000Z',
      });

      expect(
        members.get('rule-A')?.map(({ eventId, status, verdict }) => [eventId, status, verdict])
      ).toEqual([
        ['event-1', 'active', 'confirms'],
        ['event-2', 'recovering', 'refutes'],
      ]);
    });

    describe('time bounds', () => {
      const requestOf = (query: jest.Mock) => query.mock.calls[0][0] as EsqlRequest;
      const LOOKBACK_FILTER = '@timestamp >= TO_DATETIME(?lookbackIso)';
      const FROM_FILTER = '@timestamp >= TO_DATETIME(?fromIso)';

      it('applies a lookback after the lineage is aggregated, with its own parameter', async () => {
        const { client, query } = createClient(async () => sourceResponse([]));

        await client.findLiveMemberships({
          ruleUuids: ['rule-A'],
          lookback: '2026-08-01T00:00:00.000Z',
        });

        const { query: q, params } = requestOf(query);
        expect(q.indexOf(LOOKBACK_FILTER)).toBeGreaterThan(-1);
        expect(q.indexOf('INLINE STATS created_at')).toBeLessThan(q.indexOf(LOOKBACK_FILTER));
        expect(q).not.toContain('?fromIso');
        expect(params).toContainEqual({ lookbackIso: '2026-08-01T00:00:00.000Z' });
      });

      it('adds no time filter when neither bound is given', async () => {
        const { client, query } = createClient(async () => sourceResponse([]));

        await client.findLiveMemberships({ ruleUuids: ['rule-A'] });

        expect(requestOf(query).query).not.toContain('@timestamp >=');
      });

      it('applies each bound at its own position with its own value when both are given', async () => {
        const { client, query } = createClient(async () => sourceResponse([]));

        await client.findLiveMemberships({
          ruleUuids: ['rule-A'],
          lookback: '2026-08-01T00:00:00.000Z',
          from: '2026-10-01T00:00:00.000Z',
        });

        const { query: q, params } = requestOf(query);
        expect(q.indexOf('INLINE STATS created_at')).toBeLessThan(q.indexOf(LOOKBACK_FILTER));
        expect(q.indexOf(LOOKBACK_FILTER)).toBeLessThan(q.indexOf(FROM_FILTER));
        expect(params).toEqual(
          expect.arrayContaining([
            { lookbackIso: '2026-08-01T00:00:00.000Z' },
            { fromIso: '2026-10-01T00:00:00.000Z' },
          ])
        );
      });
    });
  });

  describe('findLatestByCurrentStateBatch', () => {
    it('applies a group_hash keyset when afterGroupHash is present', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLatestByCurrentStateBatch({ batchSize: 10, afterGroupHash: 'hash-5' });

      const q = lastQuery(query);
      expect(q).toContain('group_hash > "hash-5"');
    });

    it('omits the keyset WHERE clause when afterGroupHash is undefined', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      await client.findLatestByCurrentStateBatch({ batchSize: 10 });

      const q = lastQuery(query);
      expect(q).not.toContain('group_hash >');
    });

    it('returns the last row group_hash as the next cursor', async () => {
      const dataJson = JSON.stringify(dataDoc);
      const { client } = createClient(async () =>
        sourceResponse([
          {
            source: ruleEventSource({ group_hash: 'hash-1' }),
            dataJson,
            createdAt: '2026-01-02T00:00:00.000Z',
          },
          {
            source: ruleEventSource({ group_hash: 'hash-2' }),
            dataJson,
            createdAt: '2026-01-02T00:00:00.000Z',
          },
        ])
      );

      const result = await client.findLatestByCurrentStateBatch({ batchSize: 2 });

      expect(result.hits).toHaveLength(2);
      expect(result.lastGroupHash).toBe('hash-2');
    });

    it('returns an undefined cursor for an empty batch', async () => {
      const { client } = createClient(async () => sourceResponse([]));

      const result = await client.findLatestByCurrentStateBatch({ batchSize: 10 });

      expect(result.lastGroupHash).toBeUndefined();
    });
  });

  describe('findByEventId', () => {
    it('filters via FIELD_EXTRACT(data, "event_id") and decodes the result', async () => {
      const row: MockRow = {
        source: ruleEventSource(),
        dataJson: JSON.stringify(dataDoc),
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      const { client, query } = createClient(async () => sourceResponse([row]));

      const { hits } = await client.findByEventId('agent-event-1');

      const q = lastQuery(query);
      expect(q).toContain('FIELD_EXTRACT(data, "event_id") == "agent-event-1"');
      expect(hits).toHaveLength(1);
      expect(hits[0].event_id).toBe('agent-event-1');
      expect(hits[0].created_at).toBe('2026-01-01T00:00:00.000Z');
    });
  });

  describe('findLatestByEventIds', () => {
    it('returns an empty map without querying when given no ids', async () => {
      const { client, query } = createClient(async () => sourceResponse([]));

      const result = await client.findLatestByEventIds([]);

      expect(result.size).toBe(0);
      expect(query).not.toHaveBeenCalled();
    });

    it('builds a FIELD_EXTRACT IN filter and keys the map by event_id', async () => {
      const row: MockRow = { source: ruleEventSource(), dataJson: JSON.stringify(dataDoc) };
      const { client, query } = createClient(async () => sourceResponse([row]));

      const result = await client.findLatestByEventIds(['agent-event-1', 'agent-event-2']);

      const q = lastQuery(query);
      expect(q).toContain('FIELD_EXTRACT(data, "event_id") IN ("agent-event-1", "agent-event-2")');
      expect(result.get('agent-event-1')?.title).toBe('Checkout errors');
    });
  });

  describe('createEvent and updateEvent', () => {
    const version = (overrides: Partial<SignificantEvent> = {}): SignificantEvent => ({
      ...(dataDoc as SignificantEvent),
      '@timestamp': '2026-01-01T00:00:00.000Z',
      event_id: 'agent-event-1',
      status: 'active',
      severity: 'medium',
      ...overrides,
    });
    const makeWriter = () =>
      ({
        createAlertEvent: jest
          .fn()
          .mockResolvedValue({ group_hash: 'hash-1', alert_id: 'alert-1' }),
      }) as jest.Mocked<Pick<AlertEventsClientApi, 'createAlertEvent'>>;
    const clientWith = ({
      head,
      writer,
      emitTrigger,
    }: {
      head?: SignificantEvent;
      writer: Pick<AlertEventsClientApi, 'createAlertEvent'>;
      emitTrigger?: TriggerEmitter;
    }) =>
      asRuleEventsClient(
        { findLatestByEventId: jest.fn().mockResolvedValue(head) },
        { getAlertEventsClient: async () => writer as AlertEventsClientApi, emitTrigger }
      );

    it('createEvent writes without reading the head, returns its series identity, and notifies its creation', async () => {
      const writer = makeWriter();
      const emitTrigger = jest.fn();
      const client = clientWith({ writer, emitTrigger });

      const result = await client.createEvent({
        event: version(),
        origin: { actor: 'agent_tool' },
      });

      expect(result).toEqual({ groupHash: 'hash-1', alertId: 'alert-1' });
      expect(writer.createAlertEvent).toHaveBeenCalledWith(
        expect.objectContaining({ fingerprint: 'agent-event-1' })
      );
      expect(client.findLatestByEventId).not.toHaveBeenCalled();
      expect(emitTrigger).toHaveBeenCalledWith(
        EVENT_CREATED_TRIGGER_ID,
        expect.objectContaining({ event_id: 'agent-event-1' })
      );
    });

    it('updateEvent writes while the prior version is still the latest', async () => {
      const prior = version();
      const writer = makeWriter();

      const result = await clientWith({ head: prior, writer }).updateEvent({
        event: version({ '@timestamp': '2026-01-02T00:00:00.000Z', status: 'inactive' }),
        prior,
        origin: { actor: 'agent_tool' },
      });

      expect(result).toEqual({ updated: true });
      expect(writer.createAlertEvent).toHaveBeenCalledWith(
        expect.objectContaining({ fingerprint: 'agent-event-1', alert_status: 'inactive' })
      );
    });

    it('updateEvent drops a version another writer superseded, writing and notifying nothing', async () => {
      const prior = version();
      const head = version({ '@timestamp': '2099-01-01T00:00:00.000Z' });
      const writer = makeWriter();
      const emitTrigger = jest.fn();

      const result = await clientWith({ head, writer, emitTrigger }).updateEvent({
        event: version({ status: 'inactive' }),
        prior,
        origin: { actor: 'agent_tool' },
      });

      expect(result).toEqual({ updated: false, head });
      expect(writer.createAlertEvent).not.toHaveBeenCalled();
      expect(emitTrigger).not.toHaveBeenCalled();
    });

    it('updateEvent writes nothing when the head cannot be read back', async () => {
      const writer = makeWriter();

      const result = await clientWith({ writer }).updateEvent({
        event: version({ status: 'inactive' }),
        prior: version(),
        origin: { actor: 'agent_tool' },
      });

      expect(result).toEqual({ updated: false, head: undefined });
      expect(writer.createAlertEvent).not.toHaveBeenCalled();
    });

    it('updateEvent notifies a status change', async () => {
      const prior = version({ status: 'active' });
      const emitTrigger = jest.fn();

      await clientWith({ head: prior, writer: makeWriter(), emitTrigger }).updateEvent({
        event: version({ '@timestamp': '2026-01-02T00:00:00.000Z', status: 'inactive' }),
        prior,
        origin: { actor: 'agent_tool' },
      });

      expect(emitTrigger).toHaveBeenCalledWith(
        EVENT_STATUS_CHANGED_TRIGGER_ID,
        expect.objectContaining({ event_id: 'agent-event-1', previous_status: 'active' })
      );
    });

    it.each(['createEvent', 'updateEvent'] as const)(
      '%s propagates the error and notifies nothing when the write rejects',
      async (method) => {
        const prior = version();
        const emitTrigger = jest.fn();
        const writer = {
          createAlertEvent: jest.fn().mockRejectedValue(new Error('index unavailable')),
        };
        const client = clientWith({ head: prior, writer, emitTrigger });

        await expect(
          method === 'createEvent'
            ? client.createEvent({ event: version(), origin: { actor: 'agent_tool' } })
            : client.updateEvent({ event: version(), prior, origin: { actor: 'agent_tool' } })
        ).rejects.toThrow('index unavailable');
        expect(emitTrigger).not.toHaveBeenCalled();
      }
    );

    it('refuses to write when the client was created without a writer', async () => {
      const client = asRuleEventsClient({ findLatestByEventId: jest.fn() });

      await expect(
        client.createEvent({ event: version(), origin: { actor: 'agent_tool' } })
      ).rejects.toThrow('without a writer');
    });
  });
});
