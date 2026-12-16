/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkResponse } from '@elastic/elasticsearch/lib/api/types';
import { ALERT_ACTIONS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { DeeplyMockedApi } from '@kbn/core-elasticsearch-client-server-mocks';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { WorkflowDetailDto } from '@kbn/workflows';
import type {
  BulkScheduleWorkflowItem,
  WorkflowsServerPluginSetup,
} from '@kbn/workflows-management-plugin/server';
import moment from 'moment';
import type { AlertAction } from '../../resources/datastreams/alert_actions';
import type {
  ActionPolicySavedObjectAttributes,
  RuleSavedObjectAttributes,
} from '../../saved_objects';
import type { ActionPolicySavedObjectServiceContract } from '../services/action_policy_saved_object_service/action_policy_saved_object_service';
import { createActionPolicySavedObjectService } from '../services/action_policy_saved_object_service/action_policy_saved_object_service.mock';
import type { EventLogServiceContract } from '../services/event_log_service/event_log_service';
import { createEventLogService } from '../services/event_log_service/event_log_service.mock';
import type { LicenseServiceContract } from '../services/license_service/license_service';
import { createMockLicenseService } from '../services/license_service/license_service.mock';
import type { LoggerServiceContract } from '../services/logger_service/logger_service';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import type { MaintenanceWindowServiceContract } from '../services/maintenance_window_service/maintenance_window_service';
import { createMaintenanceWindowServiceMock } from '../services/maintenance_window_service/maintenance_window_service.mock';
import type { QueryServiceContract } from '../services/query_service/query_service';
import { createQueryService } from '../services/query_service/query_service.mock';
import type { RulesSavedObjectServiceContract } from '../services/rules_saved_object_service/rules_saved_object_service';
import { createRulesSavedObjectService } from '../services/rules_saved_object_service/rules_saved_object_service.mock';
import type { StorageServiceContract } from '../services/storage_service/storage_service';
import { createStorageService } from '../services/storage_service/storage_service.mock';
import { createRuleSoAttributes } from '../test_utils';
import {
  DISPATCH_CHUNK_SIZE,
  MAX_STALENESS_HORIZON_MS,
  MAX_WINDOW_MINUTES,
  MAX_WINDOW_SHRINK_LEVEL,
  OVERLAP_WINDOW_MINUTES,
  PRE_FETCH_STUCK_ADVANCE_LAG_MS,
  STUCK_TICK_LIMIT,
  TRANSIENT_STREAK_GAP_MS,
  getScanWindowMs,
  getTickBackoffMs,
  getTickDeadlineMs,
} from './constants';
import { DispatcherService } from './dispatcher';
import { DispatcherPipeline, type DispatcherPipelineContract } from './execution_pipeline';
import {
  createDispatchableAlertEventsResponse,
  createAlertDataResponse,
  createAlertSuppressionsResponse,
  createAlreadyNotifiedResponse,
  createLastNotifiedTimestampsResponse,
  createSeriesSuppressionsResponse,
  type DispatchableAlertEventRow,
} from './fixtures/dispatcher';
import {
  createAlert,
  createAlertSuppressionRow,
  createDispatcherConfigService,
  createDispatcherTelemetryMock,
  createWorkflowDetailDto,
  MOCK_KIBANA_BASE_URL,
} from './fixtures/test_utils';
import { AlertScan } from './state';
import { ESQL_QUERY_ROW_LIMIT, getDispatchableAlertEventsQuery } from './queries';
import {
  ApplyAlreadyNotifiedStep,
  ApplyMaintenanceWindowStep,
  ApplySuppressionStep,
  ApplyThrottlingStep,
  BuildGroupsStep,
  DispatchStep,
  EvaluateMatchersStep,
  FetchAlertsStep,
  FetchPoliciesStep,
  FetchRulesStep,
  FetchSuppressionsStep,
  FETCH_ALERTS_STEP_NAME,
  HydrateAlertDataStep,
} from './steps';
import type {
  Alert,
  AlreadyNotifiedRecord,
  DispatcherHaltReason,
  AlertSuppressionRow,
  SeriesSuppressionRow,
} from './types';

function mockRulesFindByIds(
  spy: jest.SpyInstance,
  ruleIds: string[],
  overrides?: Partial<RuleSavedObjectAttributes>
) {
  spy.mockResolvedValue(
    ruleIds.map((id) => ({
      id,
      attributes: createRuleSoAttributes(overrides),
      namespaces: ['default'],
    }))
  );
}

function mockNpFindAllDecrypted(
  spy: jest.SpyInstance,
  policies: Array<string | { id: string; spaceId: string; apiKey?: string }>,
  overrides: Partial<ActionPolicySavedObjectAttributes> = {}
) {
  spy.mockResolvedValue(
    policies.map((policy) => {
      const {
        id,
        spaceId,
        apiKey = 'test-api-key',
      } = typeof policy === 'string' ? { id: policy, spaceId: 'default' } : policy;

      return {
        id,
        attributes: {
          name: `Policy ${id}`,
          description: `Description for ${id}`,
          enabled: true,
          destinations: [{ type: 'workflow', id: 'workflow-test-id' }],
          apiKey,
          apiKeyOwner: 'elastic',
          apiKeyCreatedByUser: false,
          createdBy: null,
          updatedBy: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          ...overrides,
        },
        namespaces: [spaceId],
      };
    })
  );
}

const createMockWorkflowsManagement = ({
  workflows = [],
  bulkScheduleWorkflow = jest.fn().mockResolvedValue([]),
}: {
  workflows?: WorkflowDetailDto[];
  bulkScheduleWorkflow?: jest.Mock;
} = {}): jest.Mocked<WorkflowsServerPluginSetup['management']> =>
  ({
    getWorkflowsByIdsForRequests: jest.fn(
      async (
        lookups: Parameters<
          WorkflowsServerPluginSetup['management']['getWorkflowsByIdsForRequests']
        >[0]
      ) => lookups.map(() => ({ status: 'fulfilled' as const, value: workflows }))
    ),
    getClient: jest.fn(() => ({ bulkScheduleWorkflow })),
  }) as unknown as jest.Mocked<WorkflowsServerPluginSetup['management']>;

function buildDispatcherService(deps: {
  queryService: QueryServiceContract;
  storageService: StorageServiceContract;
  rulesSoService: RulesSavedObjectServiceContract;
  npSoService: ActionPolicySavedObjectServiceContract;
  workflowsManagement: WorkflowsServerPluginSetup['management'];
  maintenanceWindowService: MaintenanceWindowServiceContract;
  eventLogService: EventLogServiceContract;
  licenseService?: LicenseServiceContract;
  loggerService?: LoggerServiceContract;
}): DispatcherService {
  const pipeline = new DispatcherPipeline([
    new FetchAlertsStep(
      deps.queryService,
      MOCK_KIBANA_BASE_URL,
      createDispatcherConfigService(),
      createDispatcherTelemetryMock()
    ),
    new FetchSuppressionsStep(deps.queryService),
    new ApplySuppressionStep(),
    new HydrateAlertDataStep(
      deps.queryService,
      createDispatcherConfigService(),
      createDispatcherTelemetryMock()
    ),
    new FetchRulesStep(deps.rulesSoService),
    new ApplyMaintenanceWindowStep(deps.maintenanceWindowService),
    new FetchPoliciesStep(deps.npSoService),
    new EvaluateMatchersStep(),
    new BuildGroupsStep(),
    new ApplyAlreadyNotifiedStep(deps.queryService),
    new ApplyThrottlingStep(deps.queryService),
    new DispatchStep(
      deps.workflowsManagement,
      deps.licenseService ?? createMockLicenseService(),
      deps.storageService,
      deps.eventLogService
    ),
  ]);
  return new DispatcherService(
    pipeline,
    deps.storageService,
    deps.loggerService ?? createLoggerService().loggerService,
    createDispatcherConfigService()
  );
}

describe('DispatcherService', () => {
  let dispatcherService: DispatcherService;
  let queryService: QueryServiceContract;
  let storageService: StorageServiceContract;
  let queryEsClient: DeeplyMockedApi<ElasticsearchClient>;
  let storageEsClient: jest.Mocked<ElasticsearchClient>;
  let rulesSoService: RulesSavedObjectServiceContract;
  let npSoService: ActionPolicySavedObjectServiceContract;
  let mockFindByIds: jest.SpyInstance;
  let mockFindAllDecrypted: jest.SpyInstance;
  let mockWfm: jest.Mocked<WorkflowsServerPluginSetup['management']>;
  let mockMwService: jest.Mocked<MaintenanceWindowServiceContract>;
  let mockEventLogService: EventLogServiceContract;
  let mockLicenseService: ReturnType<typeof createMockLicenseService>;

  const bulkOperations = () =>
    storageEsClient.bulk.mock.calls.flatMap(([{ operations }]) => operations ?? []);
  const docsOfBulkCall = (callIndex: number) =>
    (storageEsClient.bulk.mock.calls[callIndex][0].operations ?? []).filter(
      (_, index) => index % 2 === 1
    ) as AlertAction[];
  const indexedDocs = () =>
    storageEsClient.bulk.mock.calls.flatMap((_, callIndex) => docsOfBulkCall(callIndex));

  const FIXED_NOW = new Date('2026-01-22T08:00:00.000Z');
  const DATE_ONLY_FAKE_TIMERS: Parameters<typeof jest.useFakeTimers>[0] = {
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
    now: FIXED_NOW,
  };

  beforeEach(() => {
    jest.useFakeTimers(DATE_ONLY_FAKE_TIMERS);
    ({ queryService, mockEsClient: queryEsClient } = createQueryService());
    ({ storageService, mockEsClient: storageEsClient } = createStorageService());

    const rulesMock = createRulesSavedObjectService();
    rulesSoService = rulesMock.rulesSavedObjectService;
    mockFindByIds = rulesMock.mockFindByIds;
    mockRulesFindByIds(mockFindByIds, ['rule-1', 'rule-2']);

    const npMock = createActionPolicySavedObjectService();
    npSoService = npMock.actionPolicySavedObjectService;
    mockFindAllDecrypted = npMock.mockFindAllDecrypted;
    mockNpFindAllDecrypted(mockFindAllDecrypted, ['policy_456']);

    mockWfm = createMockWorkflowsManagement();
    mockMwService = createMaintenanceWindowServiceMock();
    ({ eventLogService: mockEventLogService } = createEventLogService());
    mockLicenseService = createMockLicenseService();

    dispatcherService = buildDispatcherService({
      queryService,
      storageService,
      rulesSoService,
      npSoService,
      workflowsManagement: mockWfm,
      maintenanceWindowService: mockMwService,
      eventLogService: mockEventLogService,
      licenseService: mockLicenseService,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('run', () => {
    it('indexes fire actions for dispatchable alerts when no suppressions exist', async () => {
      const alerts: DispatchableAlertEventRow[] = [
        {
          last_event_timestamp: '2026-01-22T07:10:00.000Z',
          rule_id: 'rule-1',
          source: 'internal',
          space_id: 'default',
          group_hash: 'hash-1',
          alert_id: 'alert-1',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-22T07:15:00.000Z',
          rule_id: 'rule-2',
          source: 'internal',
          space_id: 'default',
          group_hash: 'hash-2',
          alert_id: 'alert-2',
          alert_status: 'inactive',
        },
      ];

      const suppressions: AlertSuppressionRow[] = [
        {
          rule_id: 'rule-1',
          source: 'internal',
          space_id: 'default',
          group_hash: 'hash-1',
          alert_id: 'alert-1',
          should_suppress: false,
        },
        {
          rule_id: 'rule-2',
          source: 'internal',
          space_id: 'default',
          group_hash: 'hash-2',
          alert_id: 'alert-2',
          should_suppress: false,
        },
      ];

      queryEsClient.esql.query
        .mockResolvedValueOnce(createDispatchableAlertEventsResponse(alerts))
        .mockResolvedValueOnce(createAlertSuppressionsResponse(suppressions))
        .mockResolvedValueOnce(createSeriesSuppressionsResponse())
        .mockResolvedValueOnce(
          createAlertDataResponse([
            { alert_id: 'alert-1', data_json: null },
            { alert_id: 'alert-2', data_json: null },
          ])
        )
        .mockResolvedValueOnce(createAlreadyNotifiedResponse())
        .mockResolvedValueOnce(createLastNotifiedTimestampsResponse());

      storageEsClient.bulk.mockResolvedValue({
        items: [{ create: { _id: '1', status: 201 } }, { create: { _id: '2', status: 201 } }],
        errors: false,
      } as BulkResponse);

      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');

      await dispatcherService.run({
        eventWatermark,
        taskId: 'task-1',
      });

      // windowStart = eventWatermark − OVERLAP_WINDOW_MINUTES
      // windowEnd   = windowStart + MAX_WINDOW_MINUTES (< now − settle since watermark is far in the past)
      const expectedWindowStart = moment(eventWatermark)
        .subtract(OVERLAP_WINDOW_MINUTES, 'minutes')
        .toISOString();
      const expectedWindowEnd = moment(expectedWindowStart)
        .add(MAX_WINDOW_MINUTES, 'minutes')
        .toISOString();

      expect(queryEsClient.esql.query).toHaveBeenCalledTimes(6);
      expect(queryEsClient.esql.query).toHaveBeenCalledWith(
        {
          query: getDispatchableAlertEventsQuery({
            gte: expectedWindowStart,
            lte: expectedWindowEnd,
            limit: ESQL_QUERY_ROW_LIMIT,
          }).query,
          drop_null_columns: true,
          filter: {
            range: {
              '@timestamp': {
                gte: expectedWindowStart,
              },
            },
          },
          params: undefined,
        },
        { signal: expect.any(AbortSignal), requestTimeout: 60_000 }
      );

      expect(storageEsClient.bulk).toHaveBeenCalledWith({
        operations: expect.any(Array),
        refresh: false,
        require_data_stream: true,
      });

      const createOperations = bulkOperations().filter((_, index) => index % 2 === 0);
      const docs = indexedDocs();
      expect(createOperations).toEqual(
        expect.arrayContaining([{ create: { _index: ALERT_ACTIONS_DATA_STREAM } }])
      );

      const fireActions = docs.filter((d: any) => d.action_type === 'fire');
      const notifiedActions = docs.filter((d: any) => d.action_type === 'notified');
      expect(fireActions).toHaveLength(alerts.length);
      expect(notifiedActions).toHaveLength(alerts.length);

      expect(docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            group_hash: 'hash-1',
            last_series_event_timestamp: '2026-01-22T07:10:00.000Z',
            actor: { type: 'internal' },
            action_type: 'fire',
            rule_id: 'rule-1',
            source: 'internal',
          }),
          expect.objectContaining({
            group_hash: 'hash-2',
            last_series_event_timestamp: '2026-01-22T07:15:00.000Z',
            actor: { type: 'internal' },
            action_type: 'fire',
            rule_id: 'rule-2',
            source: 'internal',
          }),
        ])
      );
    });

    it('records alert actions but schedules no workflow when the license does not support action policies', async () => {
      mockLicenseService.getActionPoliciesLicenseState.mockResolvedValue({
        isValid: false,
        type: 'basic',
        status: 'active',
      });
      const logEventSpy = jest.spyOn(mockEventLogService, 'logEvent');

      const secondAlert = {
        rule_id: 'rule-2',
        group_hash: 'hash-2',
        alert_id: 'alert-2',
      };
      queryEsClient.esql.query
        .mockResolvedValueOnce(
          createDispatchableAlertEventsResponse([
            createAlert(),
            createAlert({
              ...secondAlert,
              last_event_timestamp: '2026-01-22T07:15:00.000Z',
            }),
          ])
        )
        .mockResolvedValueOnce(
          createAlertSuppressionsResponse([
            createAlertSuppressionRow({ should_suppress: true }),
            createAlertSuppressionRow({
              rule_id: secondAlert.rule_id,
              group_hash: secondAlert.group_hash,
              alert_id: secondAlert.alert_id,
            }),
          ])
        )
        .mockResolvedValueOnce(createSeriesSuppressionsResponse())
        .mockResolvedValueOnce(createAlertDataResponse([{ alert_id: 'alert-2', data_json: null }]))
        .mockResolvedValueOnce(createAlreadyNotifiedResponse())
        .mockResolvedValueOnce(createLastNotifiedTimestampsResponse());

      storageEsClient.bulk.mockResolvedValue({
        items: [
          { create: { _id: '1', status: 201 } },
          { create: { _id: '2', status: 201 } },
          { create: { _id: '3', status: 201 } },
        ],
        errors: false,
      } as BulkResponse);

      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const result = await dispatcherService.run({ eventWatermark, taskId: 'task-1' });

      expect(mockWfm.getWorkflowsByIdsForRequests).not.toHaveBeenCalled();
      expect(mockWfm.getClient).not.toHaveBeenCalled();

      const docs = indexedDocs();
      expect(docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ group_hash: 'hash-1', action_type: 'suppress' }),
          expect.objectContaining({ group_hash: 'hash-2', action_type: 'fire' }),
          expect.objectContaining({ group_hash: 'hash-2', action_type: 'notified' }),
        ])
      );
      expect(docs).toHaveLength(3);

      expect(logEventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event: { action: 'dispatch_failed', outcome: 'failure' },
          kibana: expect.objectContaining({
            alerting_v2: {
              dispatcher: expect.objectContaining({
                failure_reason: 'license_not_supported',
                workflow_ids: ['workflow-test-id'],
                alert_ids: ['alert-2'],
              }),
            },
          }),
        })
      );
      expect(result.nextWatermark.getTime()).toBeGreaterThan(eventWatermark.getTime());
    });

    it('handles empty alert responses', async () => {
      queryEsClient.esql.query.mockResolvedValue(createDispatchableAlertEventsResponse([]));

      const result = await dispatcherService.run({
        eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
        taskId: 'task-1',
      });

      expect(queryEsClient.esql.query).toHaveBeenCalledTimes(1);
      expect(storageEsClient.bulk).not.toHaveBeenCalled();
      // windowEnd = eventWatermark − OVERLAP_WINDOW_MINUTES + MAX_WINDOW_MINUTES
      expect(result.nextWatermark.toISOString()).toBe('2026-01-22T07:35:00.000Z');
      expect(result.nextStuckTicks).toBe(0);
    });

    it('dispatches correct fire/suppress actions across 5 rules with ack, unack, snooze, and deactivate suppressions', async () => {
      jest.setSystemTime(new Date('2026-01-27T16:20:00.000Z'));
      mockRulesFindByIds(mockFindByIds, [
        'rule-001',
        'rule-002',
        'rule-003',
        'rule-004',
        'rule-005',
      ]);
      mockNpFindAllDecrypted(mockFindAllDecrypted, ['policy_456'], {
        throttle: { interval: '1h' },
      });

      // Dataset: 5 rules, 9 alerts total
      // rule-001: single series, ack then unack → fire
      // rule-002: single series, ack with no unack → suppress
      // rule-003: two series (series-1 active, series-2 recovered + new alert) → all fire (no actions)
      // rule-004: two series, both snoozed (null alert_id) → both suppress
      // rule-005: two series, series-1 deactivated → suppress; series-2 no actions → fire
      const alerts: DispatchableAlertEventRow[] = [
        {
          last_event_timestamp: '2026-01-27T16:15:00.000Z',
          rule_id: 'rule-001',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-001-series-1',
          alert_id: 'rule-001-series-1-alert-1',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-27T16:15:00.000Z',
          rule_id: 'rule-002',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-002-series-1',
          alert_id: 'rule-002-series-1-alert-1',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-27T16:15:00.000Z',
          rule_id: 'rule-003',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-003-series-1',
          alert_id: 'rule-003-series-1-alert-1',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-27T16:00:00.000Z',
          rule_id: 'rule-003',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-003-series-2',
          alert_id: 'rule-003-series-2-alert-1',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-27T16:05:00.000Z',
          rule_id: 'rule-003',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-003-series-2',
          alert_id: 'rule-003-series-2-alert-1',
          alert_status: 'inactive',
        },
        {
          last_event_timestamp: '2026-01-27T16:15:00.000Z',
          rule_id: 'rule-003',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-003-series-2',
          alert_id: 'rule-003-series-2-alert-2',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-27T16:15:00.000Z',
          rule_id: 'rule-004',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-004-series-1',
          alert_id: 'rule-004-series-1-alert-1',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-27T16:15:00.000Z',
          rule_id: 'rule-004',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-004-series-2',
          alert_id: 'rule-004-series-2-alert-1',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-27T16:15:00.000Z',
          rule_id: 'rule-005',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-005-series-1',
          alert_id: 'rule-005-series-1-alert-1',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-27T16:15:00.000Z',
          rule_id: 'rule-005',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-005-series-2',
          alert_id: 'rule-005-series-2-alert-1',
          alert_status: 'active',
        },
      ];

      // Alert suppression query results:
      // - rule-001: ack at 16:03, then unack at 16:08 → should_suppress: false
      // - rule-002: ack at 16:03, no unack → should_suppress: true
      // - rule-003: no actions → no suppression records
      // - rule-005 series-1: deactivated at 16:08 → should_suppress: true
      // - rule-005 series-2: no actions → no suppression record
      const alertSuppressions: AlertSuppressionRow[] = [
        {
          rule_id: 'rule-001',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-001-series-1',
          alert_id: 'rule-001-series-1-alert-1',
          should_suppress: false,
          last_ack_action: 'unack',
        },
        {
          rule_id: 'rule-002',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-002-series-1',
          alert_id: 'rule-002-series-1-alert-1',
          should_suppress: true,
          last_ack_action: 'ack',
        },
        {
          rule_id: 'rule-005',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-005-series-1',
          alert_id: 'rule-005-series-1-alert-1',
          should_suppress: true,
          last_lifecycle_action: 'deactivate',
        },
      ];

      // Series suppression query results:
      // - rule-004: both series snoozed at 16:03 (series-level, applies to every alert)
      const seriesSuppressions: SeriesSuppressionRow[] = [
        {
          rule_id: 'rule-004',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-004-series-1',
          should_suppress: true,
          last_snooze_action: 'snooze',
        },
        {
          rule_id: 'rule-004',
          source: 'internal',
          space_id: 'default',
          group_hash: 'rule-004-series-2',
          should_suppress: true,
          last_snooze_action: 'snooze',
        },
      ];

      queryEsClient.esql.query
        .mockResolvedValueOnce(createDispatchableAlertEventsResponse(alerts))
        .mockResolvedValueOnce(createAlertSuppressionsResponse(alertSuppressions))
        .mockResolvedValueOnce(createSeriesSuppressionsResponse(seriesSuppressions))
        .mockResolvedValueOnce(createAlertDataResponse([]))
        .mockResolvedValueOnce(createAlreadyNotifiedResponse())
        .mockResolvedValueOnce(createLastNotifiedTimestampsResponse());

      storageEsClient.bulk.mockResolvedValue({
        items: Array.from({ length: 10 }, (_, i) => ({
          create: { _id: String(i + 1), status: 201 },
        })),
        errors: false,
      } as BulkResponse);

      await dispatcherService.run({
        eventWatermark: new Date('2026-01-25T00:00:00.000Z'),
        taskId: 'task-1',
      });

      expect(queryEsClient.esql.query).toHaveBeenCalledTimes(6);

      const docs = indexedDocs();

      const fireActions = docs.filter((doc) => doc.action_type === 'fire');
      const suppressActions = docs.filter((doc) => doc.action_type === 'suppress');
      const notifiedActions = docs.filter((doc) => doc.action_type === 'notified');
      expect(fireActions).toHaveLength(6);
      expect(suppressActions).toHaveLength(4);
      // One notification per alert of each dispatched (non-suppressed) group.
      expect(notifiedActions.map(({ group_hash: groupHash }) => groupHash).sort()).toEqual([
        'rule-001-series-1',
        'rule-003-series-1',
        'rule-003-series-2',
        'rule-003-series-2',
        'rule-003-series-2',
        'rule-005-series-2',
      ]);

      // rule-001: fire (ack then unack cancels suppression)
      expect(docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rule_id: 'rule-001',
            group_hash: 'rule-001-series-1',
            last_series_event_timestamp: '2026-01-27T16:15:00.000Z',
            action_type: 'fire',
            actor: { type: 'internal' },
            source: 'internal',
          }),
        ])
      );

      // rule-002: suppress (ack with no unack)
      expect(docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rule_id: 'rule-002',
            group_hash: 'rule-002-series-1',
            last_series_event_timestamp: '2026-01-27T16:15:00.000Z',
            action_type: 'suppress',
          }),
        ])
      );

      // rule-003: all fire (no actions exist)
      expect(docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rule_id: 'rule-003',
            group_hash: 'rule-003-series-1',
            last_series_event_timestamp: '2026-01-27T16:15:00.000Z',
            action_type: 'fire',
          }),
          expect.objectContaining({
            rule_id: 'rule-003',
            group_hash: 'rule-003-series-2',
            last_series_event_timestamp: '2026-01-27T16:00:00.000Z',
            action_type: 'fire',
          }),
          expect.objectContaining({
            rule_id: 'rule-003',
            group_hash: 'rule-003-series-2',
            last_series_event_timestamp: '2026-01-27T16:05:00.000Z',
            action_type: 'fire',
          }),
          expect.objectContaining({
            rule_id: 'rule-003',
            group_hash: 'rule-003-series-2',
            last_series_event_timestamp: '2026-01-27T16:15:00.000Z',
            action_type: 'fire',
          }),
        ])
      );

      // rule-004: both suppress (snoozed with null alert_id)
      expect(docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rule_id: 'rule-004',
            group_hash: 'rule-004-series-1',
            last_series_event_timestamp: '2026-01-27T16:15:00.000Z',
            action_type: 'suppress',
          }),
          expect.objectContaining({
            rule_id: 'rule-004',
            group_hash: 'rule-004-series-2',
            last_series_event_timestamp: '2026-01-27T16:15:00.000Z',
            action_type: 'suppress',
          }),
        ])
      );

      // rule-005: series-1 suppress (deactivated), series-2 fire (no actions)
      expect(docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rule_id: 'rule-005',
            group_hash: 'rule-005-series-1',
            last_series_event_timestamp: '2026-01-27T16:15:00.000Z',
            action_type: 'suppress',
          }),
          expect.objectContaining({
            rule_id: 'rule-005',
            group_hash: 'rule-005-series-2',
            last_series_event_timestamp: '2026-01-27T16:15:00.000Z',
            action_type: 'fire',
          }),
        ])
      );
    });

    it('keeps external alerts isolated per space when a vendor group_hash collides', async () => {
      // The same PagerDuty incident is ingested into two spaces: identical source,
      // group_hash and alert_id. Only space-a has acked it.
      const externalAlert = (spaceId: string): DispatchableAlertEventRow => ({
        last_event_timestamp: '2026-01-22T07:10:00.000Z',
        rule_id: null,
        source: 'pagerduty',
        space_id: spaceId,
        group_hash: 'pd-incident-P1234567',
        alert_id: 'pd-ep-1',
        alert_status: 'active',
      });

      const suppressions: AlertSuppressionRow[] = [
        {
          rule_id: null,
          source: 'pagerduty',
          space_id: 'space-a',
          group_hash: 'pd-incident-P1234567',
          alert_id: 'pd-ep-1',
          should_suppress: true,
          last_ack_action: 'ack',
        },
      ];

      mockNpFindAllDecrypted(mockFindAllDecrypted, [
        { id: 'policy_space_a', spaceId: 'space-a' },
        { id: 'policy_space_b', spaceId: 'space-b' },
      ]);

      queryEsClient.esql.query
        .mockResolvedValueOnce(
          createDispatchableAlertEventsResponse([
            externalAlert('space-a'),
            externalAlert('space-b'),
          ])
        )
        .mockResolvedValueOnce(createAlertSuppressionsResponse(suppressions))
        .mockResolvedValueOnce(createSeriesSuppressionsResponse())
        .mockResolvedValueOnce(createAlertDataResponse([{ alert_id: 'pd-ep-1', data_json: null }]))
        .mockResolvedValueOnce(createAlreadyNotifiedResponse())
        .mockResolvedValueOnce(createLastNotifiedTimestampsResponse());

      storageEsClient.bulk.mockResolvedValue({
        items: [{ create: { _id: '1', status: 201 } }],
        errors: false,
      } as BulkResponse);

      await dispatcherService.run({
        eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
        taskId: 'task-1',
      });

      const docs = indexedDocs();

      expect(docs.filter((doc) => doc.action_type === 'fire')).toEqual([
        expect.objectContaining({
          action_type: 'fire',
          rule_id: null,
          source: 'pagerduty',
          space_id: 'space-b',
          group_hash: 'pd-incident-P1234567',
        }),
      ]);
      expect(docs.filter((doc) => doc.action_type === 'suppress')).toEqual([
        expect.objectContaining({
          action_type: 'suppress',
          source: 'pagerduty',
          space_id: 'space-a',
          reason: 'ack',
        }),
      ]);
    });

    it('only matches alerts whose hydrated data satisfies a KQL matcher', async () => {
      mockNpFindAllDecrypted(mockFindAllDecrypted, ['policy_456'], {
        matcher: { expression: 'data.severity: "critical"' },
      });

      const alerts: DispatchableAlertEventRow[] = [
        {
          last_event_timestamp: '2026-01-22T07:10:00.000Z',
          rule_id: 'rule-1',
          source: 'internal',
          space_id: 'default',
          group_hash: 'hash-1',
          alert_id: 'alert-critical',
          alert_status: 'active',
        },
        {
          last_event_timestamp: '2026-01-22T07:10:00.000Z',
          rule_id: 'rule-1',
          source: 'internal',
          space_id: 'default',
          group_hash: 'hash-2',
          alert_id: 'alert-low',
          alert_status: 'active',
        },
      ];

      const suppressions: AlertSuppressionRow[] = [
        {
          rule_id: 'rule-1',
          source: 'internal',
          space_id: 'default',
          group_hash: 'hash-1',
          alert_id: 'alert-critical',
          should_suppress: false,
        },
        {
          rule_id: 'rule-1',
          source: 'internal',
          space_id: 'default',
          group_hash: 'hash-2',
          alert_id: 'alert-low',
          should_suppress: false,
        },
      ];

      queryEsClient.esql.query
        .mockResolvedValueOnce(createDispatchableAlertEventsResponse(alerts))
        .mockResolvedValueOnce(createAlertSuppressionsResponse(suppressions))
        .mockResolvedValueOnce(createSeriesSuppressionsResponse())
        .mockResolvedValueOnce(
          createAlertDataResponse([
            { alert_id: 'alert-critical', data_json: JSON.stringify({ severity: 'critical' }) },
            { alert_id: 'alert-low', data_json: JSON.stringify({ severity: 'low' }) },
          ])
        )
        .mockResolvedValueOnce(createAlreadyNotifiedResponse())
        .mockResolvedValueOnce(createLastNotifiedTimestampsResponse());

      storageEsClient.bulk.mockResolvedValue({
        items: [{ create: { _id: '1', status: 201 } }],
        errors: false,
      } as BulkResponse);

      await dispatcherService.run({
        eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
        taskId: 'task-1',
      });

      const docs = indexedDocs();

      const fireActions = docs.filter((d: any) => d.action_type === 'fire');
      expect(fireActions).toHaveLength(1);
      expect(fireActions[0]).toEqual(
        expect.objectContaining({ group_hash: 'hash-1', rule_id: 'rule-1' })
      );

      const unmatchedActions = docs.filter((d: any) => d.action_type === 'unmatched');
      expect(unmatchedActions).toHaveLength(1);
      expect(unmatchedActions[0]).toEqual(expect.objectContaining({ group_hash: 'hash-2' }));
    });
  });

  describe('executionUuid', () => {
    function buildMockPipeline(): jest.Mocked<DispatcherPipelineContract> {
      return {
        execute: jest.fn().mockResolvedValue({
          completed: true,
          finalState: {
            input: {
              startedAt: new Date(),
              eventWatermark: new Date(),
              windowStart: new Date(),
              windowEnd: new Date(),
              executionUuid: 'unused-in-result',
              signal: new AbortController().signal,
            },
          },
        }),
      };
    }

    it('generates a fresh UUID on every run', async () => {
      const { storageService: noopStorage } = createStorageService();
      const mockPipeline = buildMockPipeline();
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      await service.run({
        eventWatermark: new Date(),
        taskId: 'task-1',
      });
      await service.run({
        eventWatermark: new Date(),
        taskId: 'task-1',
      });

      const [firstCall] = mockPipeline.execute.mock.calls[0];
      const [secondCall] = mockPipeline.execute.mock.calls[1];
      expect(firstCall.executionUuid).not.toBe(secondCall.executionUuid);
    });

    const COLD_START_MESSAGE = 'no persisted watermark';

    const hasColdStartInfoLog = (
      mockLogger: ReturnType<typeof createLoggerService>['mockLogger']
    ) =>
      mockLogger.info.mock.calls.some(([message]) =>
        (typeof message === 'function' ? message() : message).includes(COLD_START_MESSAGE)
      );

    it('logs cold start at info level when no watermark is provided', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: noopStorage } = createStorageService();
      const mockPipeline = buildMockPipeline();
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        loggerService,
        createDispatcherConfigService()
      );

      await service.run({ taskId: 'task-1' });

      expect(hasColdStartInfoLog(mockLogger)).toBe(true);
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('does not log cold start when a watermark is provided', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: noopStorage } = createStorageService();
      const mockPipeline = buildMockPipeline();
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        loggerService,
        createDispatcherConfigService()
      );

      await service.run({
        eventWatermark: new Date(),
        taskId: 'task-1',
      });

      expect(mockLogger.warn).not.toHaveBeenCalled();
      expect(hasColdStartInfoLog(mockLogger)).toBe(false);
    });

    it('logs DISPATCHER_INVALID_WATERMARK when the watermark is an Invalid Date', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: noopStorage } = createStorageService();
      const mockPipeline = buildMockPipeline();
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        loggerService,
        createDispatcherConfigService()
      );

      await service.run({ eventWatermark: new Date('invalid'), taskId: 'task-1' });

      // LoggerService.warn forwards (message, { labels: { code } }) to the raw logger
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({
          labels: expect.objectContaining({ code: 'DISPATCHER_INVALID_WATERMARK' }),
        })
      );
      expect(hasColdStartInfoLog(mockLogger)).toBe(false);
    });
  });

  // ── rna-program#436 regression ──────────────────────────────────────────────
  // Before the fix, a truncated tick left nextWatermark = startedAt (wall clock),
  // skipping the deferred tail permanently. After the fix, nextWatermark must be
  // the last returned alert's timestamp so the tail is re-read next tick.
  describe('rna-program#436 regression: truncated tick must not advance watermark past deferred tail', () => {
    function buildMockTruncatedPipeline(
      lastAlertTs: string
    ): jest.Mocked<DispatcherPipelineContract> {
      const alerts = [
        createAlert({ alert_id: 'e1', last_event_timestamp: '2026-01-22T07:21:00.000Z' }),
        createAlert({ alert_id: 'e2', last_event_timestamp: lastAlertTs }),
      ];
      const mockInput = {
        startedAt: new Date('2026-01-22T08:00:00.000Z'),
        eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
        windowStart: new Date('2026-01-22T07:20:00.000Z'),
        windowEnd: new Date('2026-01-22T07:35:00.000Z'),
        executionUuid: 'test-uuid',
        signal: new AbortController().signal,
      };
      return {
        execute: jest.fn().mockResolvedValue({
          completed: true,
          finalState: {
            input: mockInput,
            scan: AlertScan.of({ alerts, truncated: true }),
          },
        }),
      };
    }

    it('tick 1 truncated: nextWatermark is the last alert ts, not startedAt', async () => {
      const { storageService: noopStorage } = createStorageService();
      const lastAlertTs = '2026-01-22T07:33:00.000Z';
      const mockPipeline = buildMockTruncatedPipeline(lastAlertTs);
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
        taskId: 'task-1',
      });

      expect(result.nextWatermark.toISOString()).toBe(lastAlertTs);
    });
  });

  // ── Phase 4: soft deadline ───────────────────────────────────────────────────
  describe('soft deadline (getTickDeadlineMs of the configured timeout)', () => {
    function buildNeverResolvingPipeline(): jest.Mocked<DispatcherPipelineContract> {
      return {
        // Pipeline that fires the deadline by returning an aborted result after
        // the fake-timer advance triggers the deadline controller's timeout.
        execute: jest.fn().mockImplementation(({ signal }: { signal: AbortSignal }) => {
          return new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              resolve({
                completed: false,
                haltReason: 'aborted',
                finalState: {
                  input: {
                    startedAt: new Date(),
                    eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
                    windowStart: new Date('2026-01-22T07:20:00.000Z'),
                    windowEnd: new Date('2026-01-22T07:35:00.000Z'),
                    executionUuid: 'test',
                    signal,
                  },
                  // aborted before DispatchStep concluded every group
                },
              });
            });
          });
        }),
      };
    }

    beforeEach(() => {
      jest.useRealTimers();
      jest.useFakeTimers({ now: FIXED_NOW });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('aborts the pipeline signal at the default 1m-timeout deadline and holds the watermark', async () => {
      const { storageService: noopStorage } = createStorageService();
      const mockPipeline = buildNeverResolvingPipeline();
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const resultPromise = service.run({ eventWatermark, taskId: 'task-1' });
      const [[{ signal }]] = mockPipeline.execute.mock.calls;

      jest.advanceTimersByTime(getTickDeadlineMs('1m') - 1);
      expect(signal.aborted).toBe(false);

      jest.advanceTimersByTime(1);
      expect(signal.aborted).toBe(true);

      const result = await resultPromise;

      // Aborted → no advance
      expect(result.nextWatermark.toISOString()).toBe(eventWatermark.toISOString());
    });

    it('derives the deadline from the configured dispatcher timeout', async () => {
      const { storageService: noopStorage } = createStorageService();
      const mockPipeline = buildNeverResolvingPipeline();
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService({ run: { timeout: '3m' } })
      );

      const resultPromise = service.run({
        eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
        taskId: 'task-1',
      });
      const [[{ signal }]] = mockPipeline.execute.mock.calls;

      jest.advanceTimersByTime(164_999);
      expect(signal.aborted).toBe(false);

      jest.advanceTimersByTime(1);
      expect(signal.aborted).toBe(true);

      await resultPromise;
    });

    it('logs DISPATCHER_TICK_DEADLINE_EXCEEDED on deadline abort', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: noopStorage } = createStorageService();
      const mockPipeline = buildNeverResolvingPipeline();
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        loggerService,
        createDispatcherConfigService()
      );

      const resultPromise = service.run({
        eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
        taskId: 'task-1',
      });
      jest.advanceTimersByTime(getTickDeadlineMs('1m') + 1);
      await resultPromise;

      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({
          labels: expect.objectContaining({ code: 'DISPATCHER_TICK_DEADLINE_EXCEEDED' }),
        })
      );
    });

    it('propagates a TM signal abort to the pipeline without logging a deadline warning', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: noopStorage } = createStorageService();
      const mockPipeline = buildNeverResolvingPipeline();
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        loggerService,
        createDispatcherConfigService()
      );

      const tmController = new AbortController();
      const resultPromise = service.run({
        eventWatermark: new Date('2026-01-22T07:30:00.000Z'),
        signal: tmController.signal,
        taskId: 'task-1',
      });
      const [[{ signal }]] = mockPipeline.execute.mock.calls;
      expect(signal.aborted).toBe(false);

      // Abort via TM signal before the deadline fires
      tmController.abort();
      expect(signal.aborted).toBe(true);

      await resultPromise;

      expect(mockLogger.warn).not.toHaveBeenCalled();
    });
  });

  describe('abort mid-dispatch', () => {
    const workflow = createWorkflowDetailDto({ id: 'workflow-test-id' });
    const alerts = Array.from({ length: DISPATCH_CHUNK_SIZE + 1 }, (_, i) =>
      createAlert({
        alert_id: `alert-${i}`,
        group_hash: `hash-${i}`,
        last_event_timestamp: '2026-01-22T07:25:00.000Z',
      })
    );
    const eventWatermark = new Date('2026-01-22T07:30:00.000Z');

    const mockTickQueries = (tickAlerts: Alert[], alreadyNotified: AlreadyNotifiedRecord[]) =>
      queryEsClient.esql.query
        .mockResolvedValueOnce(createDispatchableAlertEventsResponse(tickAlerts))
        .mockResolvedValueOnce(createAlertSuppressionsResponse([]))
        .mockResolvedValueOnce(createSeriesSuppressionsResponse())
        .mockResolvedValueOnce(createAlertDataResponse([]))
        .mockResolvedValueOnce(createAlreadyNotifiedResponse(alreadyNotified))
        .mockResolvedValueOnce(createLastNotifiedTimestampsResponse());

    const toAlreadyNotifiedRecords = (docs: AlertAction[]): AlreadyNotifiedRecord[] =>
      docs
        .filter((doc) => doc.action_type === 'notified')
        .map((doc) => ({
          action_group_id: doc.action_group_id ?? '',
          alert_id: doc.alert_id ?? '',
          notified_through: doc.last_series_event_timestamp,
        }));

    const scheduleAll = (bulkScheduleWorkflow: jest.Mock, onSchedule: () => void = () => {}) =>
      bulkScheduleWorkflow.mockImplementationOnce(async (items: BulkScheduleWorkflowItem[]) => {
        onSchedule();
        return items.map((_, i) => ({ status: 'scheduled', workflowExecutionId: `exec-${i}` }));
      });

    const buildAbortableService = (
      bulkScheduleWorkflow: jest.Mock,
      loggerService?: LoggerServiceContract
    ) =>
      buildDispatcherService({
        queryService,
        storageService,
        rulesSoService,
        npSoService,
        workflowsManagement: createMockWorkflowsManagement({
          workflows: [workflow],
          bulkScheduleWorkflow,
        }),
        maintenanceWindowService: mockMwService,
        eventLogService: mockEventLogService,
        loggerService,
      });

    beforeEach(() => {
      storageEsClient.bulk.mockResolvedValue({ errors: false, items: [], took: 0 });
    });

    it('keeps the progress of an aborted tick and dispatches only the rest on the next one', async () => {
      const bulkScheduleWorkflow = jest.fn();
      const logEventSpy = jest.spyOn(mockEventLogService, 'logEvent');
      const service = buildAbortableService(bulkScheduleWorkflow);

      // Tick 1: the deadline fires while the first chunk is being scheduled.
      const controller = new AbortController();
      scheduleAll(bulkScheduleWorkflow, () => controller.abort());
      mockTickQueries(alerts, []);

      const tick1 = await service.run({
        eventWatermark,
        signal: controller.signal,
        taskId: 'task-1',
      });

      expect(tick1.pipelineResult.haltReason).toBe('aborted');
      expect(tick1.pipelineResult.abortedStep).toBe('dispatch');
      expect(tick1.pipelineResult.progressed).toBe(true);
      expect(tick1.nextBackoffTicks).toBe(0);
      expect(tick1.nextWatermark).toEqual(eventWatermark);
      expect(bulkScheduleWorkflow).toHaveBeenCalledTimes(1);
      expect(storageEsClient.bulk).toHaveBeenCalledTimes(1);
      const committed = docsOfBulkCall(0);
      const notified = committed.filter((doc) => doc.action_type === 'notified');
      const fired = committed.filter((doc) => doc.action_type === 'fire');
      expect(notified).toHaveLength(DISPATCH_CHUNK_SIZE);
      expect(notified.every((doc) => doc.alert_id !== undefined)).toBe(true);
      expect(fired).toHaveLength(DISPATCH_CHUNK_SIZE);
      expect(fired.map((doc) => doc.group_hash)).not.toContain(`hash-${DISPATCH_CHUNK_SIZE}`);
      const dispatchedEvents = logEventSpy.mock.calls.filter(
        ([event]) => event?.event?.action === 'dispatched'
      );
      expect(dispatchedEvents).toHaveLength(1);
      expect(dispatchedEvents[0][0]?.kibana?.alerting_v2?.dispatcher?.alert_count).toBe(
        DISPATCH_CHUNK_SIZE
      );

      // Tick 2: the recorded series are deduped by the scan; only the unconcluded alert returns.
      scheduleAll(bulkScheduleWorkflow);
      mockTickQueries([alerts[DISPATCH_CHUNK_SIZE]], []);

      const tick2 = await service.run({ eventWatermark, taskId: 'task-1' });

      expect(tick2.pipelineResult.completed).toBe(true);
      expect(tick2.nextWatermark.getTime()).toBeGreaterThan(eventWatermark.getTime());
      expect(bulkScheduleWorkflow).toHaveBeenCalledTimes(2);
      const [tick2Items] = bulkScheduleWorkflow.mock.calls[1];
      expect(tick2Items).toHaveLength(1);
      expect(tick2Items[0].inputs.payload.alerts[0].alert_id).toBe(`alert-${DISPATCH_CHUNK_SIZE}`);
      expect(docsOfBulkCall(1).map((doc) => doc.action_type)).toEqual(['notified', 'fire']);
    });

    it('still dispatches a shared alert to the policy the aborted tick never reached', async () => {
      const sharedAlerts = alerts.slice(0, 2);
      mockNpFindAllDecrypted(mockFindAllDecrypted, [
        { id: 'policy-a', spaceId: 'default', apiKey: 'key-a' },
        { id: 'policy-b', spaceId: 'default', apiKey: 'key-b' },
      ]);
      const bulkScheduleWorkflow = jest.fn();
      const service = buildAbortableService(bulkScheduleWorkflow);

      const controller = new AbortController();
      scheduleAll(bulkScheduleWorkflow, () => controller.abort());
      mockTickQueries(sharedAlerts, []);

      await service.run({ eventWatermark, signal: controller.signal, taskId: 'task-1' });

      expect(bulkScheduleWorkflow).toHaveBeenCalledTimes(1);
      const committed = docsOfBulkCall(0);
      expect(committed.map((doc) => doc.action_type)).toEqual(['notified', 'notified']);
      expect(new Set(committed.map((doc) => doc.reason))).toEqual(
        new Set(['notified by policy policy-a'])
      );

      scheduleAll(bulkScheduleWorkflow);
      mockTickQueries(sharedAlerts, toAlreadyNotifiedRecords(committed));

      await service.run({ eventWatermark, taskId: 'task-1' });

      expect(bulkScheduleWorkflow).toHaveBeenCalledTimes(2);
      const [tick2Items] = bulkScheduleWorkflow.mock.calls[1];
      expect(
        tick2Items.map(
          (item: { inputs: { payload: { policyId: string } } }) => item.inputs.payload.policyId
        )
      ).toEqual(['policy-b', 'policy-b']);
      const fires = docsOfBulkCall(1).filter((doc) => doc.action_type === 'fire');
      expect(fires.map((doc) => doc.reason).sort()).toEqual([
        'already notified by policy policy-a',
        'already notified by policy policy-a',
        'dispatched by policy policy-b',
        'dispatched by policy policy-b',
      ]);
    });

    it('stops dispatching and holds the watermark when a commit cannot be written', async () => {
      const bulkScheduleWorkflow = jest.fn();
      const logEventSpy = jest.spyOn(mockEventLogService, 'logEvent');
      const { loggerService, mockLogger } = createLoggerService();
      const service = buildAbortableService(bulkScheduleWorkflow, loggerService);
      storageEsClient.bulk.mockRejectedValueOnce(new Error('es unavailable'));
      scheduleAll(bulkScheduleWorkflow);
      mockTickQueries(alerts, []);

      const result = await service.run({
        eventWatermark,
        stuckTicks: 2,
        backoffTicks: 1,
        taskId: 'task-1',
      });

      expect(result.nextWatermark.toISOString()).toBe(eventWatermark.toISOString());
      expect(result.nextStuckTicks).toBe(2);
      expect(result.nextBackoffTicks).toBe(2);
      expect(bulkScheduleWorkflow).toHaveBeenCalledTimes(1);
      const dispatchedEvents = logEventSpy.mock.calls.filter(
        ([event]) => event?.event?.action === 'dispatched'
      );
      expect(dispatchedEvents).toHaveLength(1);
      expect(dispatchedEvents[0][0]?.kibana?.alerting_v2?.dispatcher?.alert_count).toBe(
        DISPATCH_CHUNK_SIZE
      );
      const errorCodes = mockLogger.error.mock.calls.map(([, meta]) => meta?.labels?.code);
      expect(errorCodes.filter((code) => code === 'DISPATCH_COMMIT_FAILED')).toHaveLength(1);
      expect(errorCodes).not.toContain('DISPATCH_STEP_FAILED');
    });
  });

  // ── Phase 5: stuck-watermark escape hatch ────────────────────────────────────
  describe('stuck-watermark escape hatch (STUCK_TICK_LIMIT)', () => {
    function buildHaltedPipeline(
      alerts: Alert[],
      haltReason: DispatcherHaltReason = 'aborted',
      progressed?: boolean
    ): jest.Mocked<DispatcherPipelineContract> {
      return {
        execute: jest
          .fn()
          .mockImplementation(
            ({ signal, eventWatermark, windowStart, windowEnd, startedAt, executionUuid }) => {
              const input = {
                startedAt,
                eventWatermark,
                windowStart,
                windowEnd,
                executionUuid,
                signal,
              };
              return Promise.resolve({
                completed: false,
                haltReason,
                progressed,
                finalState: {
                  input,
                  scan: AlertScan.of({ alerts }),
                },
              });
            }
          ),
      };
    }

    function buildTruncatedStuckPipeline(alerts: Alert[]): jest.Mocked<DispatcherPipelineContract> {
      return {
        execute: jest
          .fn()
          .mockImplementation(
            ({ signal, eventWatermark, windowStart, windowEnd, startedAt, executionUuid }) => {
              const input = {
                startedAt,
                eventWatermark,
                windowStart,
                windowEnd,
                executionUuid,
                signal,
              };
              return Promise.resolve({
                completed: true,
                finalState: {
                  input,
                  scan: AlertScan.of({ alerts, truncated: true }),
                },
              });
            }
          ),
      };
    }

    it('increments nextStuckTicks and resets nextBackoffTicks on non-transient truncated stall', async () => {
      const { storageService: noopStorage } = createStorageService();
      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const mockPipeline = buildTruncatedStuckPipeline([
        createAlert({ alert_id: 'e1', last_event_timestamp: '2026-01-22T07:30:00.000Z' }),
      ]);
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark,
        stuckTicks: 4,
        backoffTicks: 3,
        taskId: 'task-1',
      });

      expect(result.nextStuckTicks).toBe(5);
      expect(result.nextBackoffTicks).toBe(0);
      expect(result.nextWatermark.toISOString()).toBe(eventWatermark.toISOString());
    });

    it('increments nextStuckTicks and resets nextBackoffTicks on inline_stats_too_large', async () => {
      const { storageService: noopStorage } = createStorageService();
      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const mockPipeline = buildHaltedPipeline([], 'inline_stats_too_large');
      const service = new DispatcherService(
        mockPipeline,
        noopStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark,
        stuckTicks: 4,
        backoffTicks: 2,
        taskId: 'task-1',
      });

      expect(result.nextStuckTicks).toBe(5);
      expect(result.nextBackoffTicks).toBe(0);
      expect(result.nextWatermark.toISOString()).toBe(eventWatermark.toISOString());
    });

    it.each<DispatcherHaltReason>(['aborted', 'commit_failed'])(
      'holds nextStuckTicks, increments nextBackoffTicks, and never fires escape hatch on transient halt (%s)',
      async (haltReason) => {
        const { loggerService, mockLogger } = createLoggerService();
        const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
          createStorageService();
        const eventWatermark = new Date(Date.now() - PRE_FETCH_STUCK_ADVANCE_LAG_MS - 60_000);

        const postFetchPipeline = buildHaltedPipeline(
          [createAlert({ alert_id: 'e1', last_event_timestamp: eventWatermark.toISOString() })],
          haltReason
        );
        const postFetchService = new DispatcherService(
          postFetchPipeline,
          escapeStorage,
          loggerService,
          createDispatcherConfigService()
        );

        const postFetchResult = await postFetchService.run({
          eventWatermark,
          stuckTicks: STUCK_TICK_LIMIT - 1,
          backoffTicks: 50,
          taskId: 'task-1',
        });

        expect(postFetchResult.nextWatermark).toEqual(eventWatermark);
        expect(postFetchResult.nextStuckTicks).toBe(STUCK_TICK_LIMIT - 1);
        expect(postFetchResult.nextBackoffTicks).toBe(51);
        expect(escapeMockEsClient.bulk).not.toHaveBeenCalled();

        const preFetchPipeline = buildHaltedPipeline([], haltReason);
        const preFetchService = new DispatcherService(
          preFetchPipeline,
          escapeStorage,
          loggerService,
          createDispatcherConfigService()
        );

        const preFetchResult = await preFetchService.run({
          eventWatermark,
          stuckTicks: STUCK_TICK_LIMIT - 1,
          backoffTicks: 0,
          taskId: 'task-1',
        });

        expect(preFetchResult.nextWatermark).toEqual(eventWatermark);
        expect(preFetchResult.nextStuckTicks).toBe(STUCK_TICK_LIMIT - 1);
        expect(preFetchResult.nextBackoffTicks).toBe(1);
        expect(escapeMockEsClient.bulk).not.toHaveBeenCalled();
        expect(mockLogger.error).not.toHaveBeenCalled();
        const warnCodes = mockLogger.warn.mock.calls.map(([, meta]) => meta?.labels?.code);
        expect(warnCodes).not.toContain('DISPATCHER_ESCAPE_HATCH_PRE_FETCH_STUCK');
      }
    );

    it('holds nextStuckTicks and resets nextBackoffTicks on an aborted halt that made progress', async () => {
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const service = new DispatcherService(
        buildHaltedPipeline(
          [createAlert({ alert_id: 'e1', last_event_timestamp: eventWatermark.toISOString() })],
          'aborted',
          true
        ),
        escapeStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        backoffTicks: 3,
        taskId: 'task-1',
      });

      expect(result.nextWatermark).toEqual(eventWatermark);
      expect(result.nextStuckTicks).toBe(STUCK_TICK_LIMIT - 1);
      expect(result.nextBackoffTicks).toBe(0);
      expect(escapeMockEsClient.bulk).not.toHaveBeenCalled();
    });

    it('resets both nextStuckTicks and nextBackoffTicks to 0 when watermark advances', async () => {
      const { storageService: noopStorage } = createStorageService();
      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');

      const advancingPipeline: jest.Mocked<DispatcherPipelineContract> = {
        execute: jest
          .fn()
          .mockImplementation(
            ({ signal, eventWatermark: ew, windowStart, windowEnd, startedAt, executionUuid }) => {
              return Promise.resolve({
                completed: true,
                haltReason: 'no_alerts',
                finalState: {
                  input: {
                    startedAt,
                    eventWatermark: ew,
                    windowStart,
                    windowEnd,
                    executionUuid,
                    signal,
                  },
                },
              });
            }
          ),
      };
      const service = new DispatcherService(
        advancingPipeline,
        noopStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark,
        stuckTicks: 5,
        backoffTicks: 4,
        taskId: 'task-1',
      });

      expect(result.nextStuckTicks).toBe(0);
      expect(result.nextBackoffTicks).toBe(0);
      expect(result.nextWatermark.getTime()).toBeGreaterThan(eventWatermark.getTime());
    });

    it('isolates counters so 9 aborted ticks followed by 1 truncated stuck tick does not fire escape hatch', async () => {
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const abortedService = new DispatcherService(
        buildHaltedPipeline([], 'aborted'),
        escapeStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      let stuckTicks = 0;
      let backoffTicks = 0;
      for (let i = 0; i < STUCK_TICK_LIMIT - 1; i++) {
        const res = await abortedService.run({
          eventWatermark,
          stuckTicks,
          backoffTicks,
          taskId: 'task-1',
        });
        stuckTicks = res.nextStuckTicks;
        backoffTicks = res.nextBackoffTicks;
      }

      expect(stuckTicks).toBe(0);
      expect(backoffTicks).toBe(STUCK_TICK_LIMIT - 1);

      const truncatedService = new DispatcherService(
        buildTruncatedStuckPipeline([
          createAlert({ alert_id: 'e1', last_event_timestamp: '2026-01-22T07:30:00.000Z' }),
        ]),
        escapeStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );
      const afterStuck = await truncatedService.run({
        eventWatermark,
        stuckTicks,
        backoffTicks,
        taskId: 'task-1',
      });

      expect(afterStuck.nextStuckTicks).toBe(1);
      expect(afterStuck.nextBackoffTicks).toBe(0);
      expect(escapeMockEsClient.bulk).not.toHaveBeenCalled();

      const advancingService = new DispatcherService(
        {
          execute: jest.fn<
            ReturnType<DispatcherPipelineContract['execute']>,
            Parameters<DispatcherPipelineContract['execute']>
          >(async (input) => ({
            completed: true,
            haltReason: 'no_alerts',
            finalState: { input },
          })),
        },
        escapeStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );
      const afterRecovery = await advancingService.run({
        eventWatermark,
        stuckTicks: afterStuck.nextStuckTicks,
        backoffTicks: 5,
        taskId: 'task-1',
      });

      expect(afterRecovery.nextStuckTicks).toBe(0);
      expect(afterRecovery.nextBackoffTicks).toBe(0);
    });

    it('fires escape hatch after STUCK_TICK_LIMIT non-transient ticks: writes unmatched marks and resets counters', async () => {
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      escapeMockEsClient.bulk.mockResolvedValue({ errors: false, took: 0, items: [] });

      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const blockingAlert = createAlert({
        alert_id: 'blocked-e1',
        last_event_timestamp: '2026-01-22T07:30:00.000Z',
        space_id: 'default',
      });

      const mockPipeline = buildTruncatedStuckPipeline([blockingAlert]);
      const service = new DispatcherService(
        mockPipeline,
        escapeStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        backoffTicks: 2,
        taskId: 'task-1',
      });

      expect(result.nextWatermark.toISOString()).toBe('2026-01-22T07:30:00.000Z');
      expect(result.nextStuckTicks).toBe(0);
      expect(result.nextBackoffTicks).toBe(0);
      expect(escapeMockEsClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          operations: expect.arrayContaining([
            expect.objectContaining({ create: expect.any(Object) }),
            expect.objectContaining({
              group_hash: blockingAlert.group_hash,
              action_type: 'unmatched',
              actor: { type: 'internal' },
              rule_id: blockingAlert.rule_id,
              reason: expect.stringContaining('escape hatch'),
            }),
          ]),
        })
      );
    });

    it('logs DISPATCHER_WATERMARK_STUCK at error level when escape hatch fires', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      escapeMockEsClient.bulk.mockResolvedValue({ errors: false, took: 0, items: [] });

      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');

      const mockPipeline = buildTruncatedStuckPipeline([
        createAlert({ alert_id: 'e1', last_event_timestamp: '2026-01-22T07:30:00.000Z' }),
      ]);
      const service = new DispatcherService(
        mockPipeline,
        escapeStorage,
        loggerService,
        createDispatcherConfigService()
      );

      await service.run({
        eventWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        taskId: 'task-1',
      });

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          labels: expect.objectContaining({ code: 'DISPATCHER_WATERMARK_STUCK' }),
        })
      );
    });

    it('holds the watermark when the pre-fetch hatch fires within one max window on inline_stats_too_large', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      const eventWatermark = new Date(Date.now() - 60_000);

      const mockPipeline = buildHaltedPipeline([], 'inline_stats_too_large');
      const service = new DispatcherService(
        mockPipeline,
        escapeStorage,
        loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        backoffTicks: 3,
        taskId: 'task-1',
      });

      expect(result.nextWatermark.toISOString()).toBe(eventWatermark.toISOString());
      expect(result.nextStuckTicks).toBe(0);
      expect(result.nextBackoffTicks).toBe(0);
      expect(escapeMockEsClient.bulk).not.toHaveBeenCalled();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({
          labels: expect.objectContaining({ code: 'DISPATCHER_ESCAPE_HATCH_PRE_FETCH_STUCK' }),
        })
      );
    });

    it('force-advances when the pre-fetch hatch fires past one max window on inline_stats_too_large', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      const eventWatermark = new Date(Date.now() - PRE_FETCH_STUCK_ADVANCE_LAG_MS - 60_000);

      const mockPipeline = buildHaltedPipeline([], 'inline_stats_too_large');
      const service = new DispatcherService(
        mockPipeline,
        escapeStorage,
        loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        backoffTicks: 3,
        taskId: 'task-1',
      });

      expect(result.nextWatermark.getTime()).toBe(
        eventWatermark.getTime() + (MAX_WINDOW_MINUTES - OVERLAP_WINDOW_MINUTES) * 60_000
      );
      expect(result.nextStuckTicks).toBe(0);
      expect(result.nextBackoffTicks).toBe(0);
      expect(escapeMockEsClient.bulk).not.toHaveBeenCalled();
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          labels: expect.objectContaining({
            code: 'DISPATCHER_ESCAPE_HATCH_PRE_FETCH_FORCED_ADVANCE',
          }),
        })
      );
    });

    it('advances to windowEnd when escape hatch fires on a non-truncated stuck scan', async () => {
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      escapeMockEsClient.bulk.mockResolvedValue({ errors: false, took: 0, items: [] });
      const caughtUpWatermark = new Date(FIXED_NOW.getTime() - 5_000);
      const alert = createAlert({
        alert_id: 'non-trunc-1',
        last_event_timestamp: caughtUpWatermark.toISOString(),
      });
      const nonTruncatedStuckPipeline: jest.Mocked<DispatcherPipelineContract> = {
        execute: jest.fn(async (input, _logger) => ({
          completed: true,
          finalState: {
            input,
            scan: AlertScan.of({ alerts: [alert], truncated: false }),
          },
        })),
      };
      const service = new DispatcherService(
        nonTruncatedStuckPipeline,
        escapeStorage,
        createLoggerService().loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark: caughtUpWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        taskId: 'task-1',
      });

      expect(result.nextWatermark).toEqual(caughtUpWatermark);
      expect(result.nextStuckTicks).toBe(0);
      expect(result.nextBackoffTicks).toBe(0);
      expect(escapeMockEsClient.bulk).toHaveBeenCalledTimes(1);
    });

    it('clamps corrupt last_event_timestamp to eventWatermark without throwing RangeError when escape hatch fires', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      escapeMockEsClient.bulk.mockResolvedValue({ errors: false, took: 0, items: [] });
      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const corruptAlert = createAlert({
        alert_id: 'corrupt-ts-1',
        last_event_timestamp: 'not-a-valid-date',
      });
      const service = new DispatcherService(
        buildTruncatedStuckPipeline([corruptAlert]),
        escapeStorage,
        loggerService,
        createDispatcherConfigService()
      );

      const result = await service.run({
        eventWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        taskId: 'task-1',
      });

      expect(result.nextWatermark).toEqual(eventWatermark);
      expect(result.nextStuckTicks).toBe(0);
      expect(result.nextBackoffTicks).toBe(0);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          labels: expect.objectContaining({ code: 'DISPATCHER_WATERMARK_STUCK' }),
        })
      );
    });

    it('holds watermark, resets stuckTicks, and increments nextBackoffTicks when escape hatch bulk write throws or rejects all items', async () => {
      const { loggerService, mockLogger } = createLoggerService();
      const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
        createStorageService();
      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const blockingAlert = createAlert({
        alert_id: 'e1',
        last_event_timestamp: '2026-01-22T07:30:00.000Z',
      });
      const service = new DispatcherService(
        buildTruncatedStuckPipeline([blockingAlert]),
        escapeStorage,
        loggerService,
        createDispatcherConfigService()
      );

      escapeMockEsClient.bulk.mockRejectedValueOnce(new Error('es write down'));
      const thrownResult = await service.run({
        eventWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        backoffTicks: 1,
        taskId: 'task-1',
      });

      expect(thrownResult.nextWatermark).toEqual(eventWatermark);
      expect(thrownResult.nextStuckTicks).toBe(0);
      expect(thrownResult.nextBackoffTicks).toBe(2);

      escapeMockEsClient.bulk.mockResolvedValueOnce({
        errors: true,
        took: 1,
        items: [
          {
            create: {
              _index: ALERT_ACTIONS_DATA_STREAM,
              _id: '1',
              status: 429,
              error: { type: 'es_rejected_execution_exception', reason: 'queue full' },
            },
          },
        ],
      });
      const rejectedResult = await service.run({
        eventWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        backoffTicks: thrownResult.nextBackoffTicks,
        taskId: 'task-1',
      });

      expect(rejectedResult.nextWatermark).toEqual(eventWatermark);
      expect(rejectedResult.nextStuckTicks).toBe(0);
      expect(rejectedResult.nextBackoffTicks).toBe(3);

      const errorCodes = mockLogger.error.mock.calls.map(([, meta]) => meta?.labels?.code);
      expect(
        errorCodes.filter((code) => code === 'DISPATCHER_ESCAPE_HATCH_WRITE_FAILED')
      ).toHaveLength(2);
    });

    describe('transient failure streak', () => {
      const eventWatermark = new Date('2026-01-22T07:30:00.000Z');
      const ongoingStreak = {
        transientFailingSince: new Date('2026-01-22T06:00:00.000Z'),
        lastTransientHaltAt: new Date('2026-01-22T07:59:00.000Z'),
      };

      const runWith = async (
        pipeline: jest.Mocked<DispatcherPipelineContract>,
        params: { transientFailingSince?: Date; lastTransientHaltAt?: Date; stuckTicks?: number }
      ) => {
        const { storageService: noopStorage } = createStorageService();
        const service = new DispatcherService(
          pipeline,
          noopStorage,
          createLoggerService().loggerService,
          createDispatcherConfigService()
        );
        return service.run({ eventWatermark, taskId: 'task-1', ...params });
      };

      it.each<DispatcherHaltReason>(['aborted', 'commit_failed'])(
        'starts the streak at startedAt on a %s halt without progress',
        async (haltReason) => {
          const result = await runWith(buildHaltedPipeline([], haltReason), {});

          expect(result.nextTransientFailingSince).toEqual(FIXED_NOW);
          expect(result.nextLastTransientHaltAt).toEqual(FIXED_NOW);
        }
      );

      it('keeps the streak start and moves lastTransientHaltAt to the tick end on a further halt', async () => {
        const pipeline = buildHaltedPipeline([], 'aborted');
        const tickEnd = new Date(FIXED_NOW.getTime() + 45_000);
        pipeline.execute.mockImplementationOnce(async (input) => {
          jest.setSystemTime(tickEnd);
          return { completed: false, haltReason: 'aborted', finalState: { input } };
        });

        const result = await runWith(pipeline, ongoingStreak);

        expect(result.nextTransientFailingSince).toEqual(ongoingStreak.transientFailingSince);
        expect(result.nextLastTransientHaltAt).toEqual(tickEnd);
      });

      it('restarts the streak when the gap since the last halt exceeds TRANSIENT_STREAK_GAP_MS', async () => {
        const result = await runWith(buildHaltedPipeline([], 'aborted'), {
          transientFailingSince: ongoingStreak.transientFailingSince,
          lastTransientHaltAt: new Date(FIXED_NOW.getTime() - TRANSIENT_STREAK_GAP_MS - 1),
        });

        expect(result.nextTransientFailingSince).toEqual(FIXED_NOW);
      });

      it('clears the streak on an aborted halt that made progress', async () => {
        const result = await runWith(buildHaltedPipeline([], 'aborted', true), ongoingStreak);

        expect(result.nextTransientFailingSince).toBeUndefined();
        expect(result.nextLastTransientHaltAt).toBeUndefined();
      });

      it('clears the streak when the watermark advances (no_alerts)', async () => {
        const result = await runWith(buildHaltedPipeline([], 'no_alerts'), ongoingStreak);

        expect(result.nextTransientFailingSince).toBeUndefined();
        expect(result.nextLastTransientHaltAt).toBeUndefined();
      });

      const nonTransientStalls: Array<[string, () => jest.Mocked<DispatcherPipelineContract>]> = [
        ['a truncated stall', () => buildTruncatedStuckPipeline([createAlert({ alert_id: 'e1' })])],
        ['inline_stats_too_large', () => buildHaltedPipeline([], 'inline_stats_too_large')],
      ];

      it.each(nonTransientStalls)(
        'keeps an ongoing streak and moves lastTransientHaltAt to the tick end on %s',
        async (_, buildPipeline) => {
          const result = await runWith(buildPipeline(), ongoingStreak);

          expect(result.nextTransientFailingSince).toEqual(ongoingStreak.transientFailingSince);
          expect(result.nextLastTransientHaltAt).toEqual(FIXED_NOW);
        }
      );

      it.each(nonTransientStalls)('does not start a streak on %s', async (_, buildPipeline) => {
        const result = await runWith(buildPipeline(), {});

        expect(result.nextTransientFailingSince).toBeUndefined();
        expect(result.nextLastTransientHaltAt).toBeUndefined();
      });

      it('keeps the streak started by an escape hatch write failure through the following stuck ticks', async () => {
        const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
          createStorageService();
        escapeMockEsClient.bulk.mockRejectedValue(new Error('es write down'));
        const service = new DispatcherService(
          buildTruncatedStuckPipeline([
            createAlert({ alert_id: 'e1', last_event_timestamp: eventWatermark.toISOString() }),
          ]),
          escapeStorage,
          createLoggerService().loggerService,
          createDispatcherConfigService()
        );

        let result = await service.run({
          eventWatermark,
          stuckTicks: STUCK_TICK_LIMIT - 1,
          taskId: 'task-1',
        });
        expect(result.nextTransientFailingSince).toEqual(FIXED_NOW);

        for (let tick = 1; tick <= STUCK_TICK_LIMIT; tick++) {
          jest.setSystemTime(new Date(FIXED_NOW.getTime() + tick * 60_000));
          result = await service.run({
            eventWatermark,
            stuckTicks: result.nextStuckTicks,
            transientFailingSince: result.nextTransientFailingSince,
            lastTransientHaltAt: result.nextLastTransientHaltAt,
            taskId: 'task-1',
          });
          expect(result.nextTransientFailingSince).toEqual(FIXED_NOW);
        }
      });

      it('starts the streak when the escape hatch write fails and clears it when the write succeeds', async () => {
        const { storageService: escapeStorage, mockEsClient: escapeMockEsClient } =
          createStorageService();
        const service = new DispatcherService(
          buildTruncatedStuckPipeline([
            createAlert({ alert_id: 'e1', last_event_timestamp: eventWatermark.toISOString() }),
          ]),
          escapeStorage,
          createLoggerService().loggerService,
          createDispatcherConfigService()
        );

        escapeMockEsClient.bulk.mockResolvedValue({ errors: false, took: 0, items: [] });
        escapeMockEsClient.bulk.mockRejectedValueOnce(new Error('es write down'));
        const failed = await service.run({
          eventWatermark,
          stuckTicks: STUCK_TICK_LIMIT - 1,
          taskId: 'task-1',
        });

        expect(failed.nextTransientFailingSince).toEqual(FIXED_NOW);
        expect(failed.nextLastTransientHaltAt).toEqual(FIXED_NOW);

        const escaped = await service.run({
          eventWatermark,
          stuckTicks: STUCK_TICK_LIMIT - 1,
          transientFailingSince: failed.nextTransientFailingSince,
          lastTransientHaltAt: failed.nextLastTransientHaltAt,
          taskId: 'task-1',
        });

        expect(escaped.nextTransientFailingSince).toBeUndefined();
        expect(escaped.nextLastTransientHaltAt).toBeUndefined();
      });
    });
  });

  describe('staleness horizon (MAX_STALENESS_HORIZON_MS)', () => {
    function buildCompletedPipeline(): jest.Mocked<DispatcherPipelineContract> {
      return {
        execute: jest.fn(async (input, logger) => ({
          completed: true,
          finalState: {
            input,
            logger,
            scan: AlertScan.empty(),
          },
        })),
      };
    }

    const expiredStreak = {
      transientFailingSince: new Date(FIXED_NOW.getTime() - 25 * 60 * 60_000),
      lastTransientHaltAt: new Date(FIXED_NOW.getTime() - 60_000),
    };

    it('clamps eventWatermark older than 24h after a 24h transient-failure streak so windowStart equals startedAt - 24h, resets stuckTicks, and warns once', async () => {
      const mockPipeline = buildCompletedPipeline();
      const { loggerService, mockLogger } = createLoggerService();
      const service = new DispatcherService(
        mockPipeline,
        storageService,
        loggerService,
        createDispatcherConfigService()
      );

      const staleWatermark = new Date(FIXED_NOW.getTime() - 30 * 60 * 60_000);
      const expectedScanFloor = new Date(FIXED_NOW.getTime() - MAX_STALENESS_HORIZON_MS);
      const expectedClampedWatermark = new Date(
        expectedScanFloor.getTime() + OVERLAP_WINDOW_MINUTES * 60_000
      );
      const expectedWindowEnd = new Date(expectedScanFloor.getTime() + MAX_WINDOW_MINUTES * 60_000);

      const result = await service.run({
        eventWatermark: staleWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        ...expiredStreak,
        taskId: 'task-1',
      });

      const [[executedInput]] = mockPipeline.execute.mock.calls;
      expect(executedInput.eventWatermark).toEqual(expectedClampedWatermark);
      expect(executedInput.windowStart).toEqual(expectedScanFloor);
      expect(executedInput.windowEnd).toEqual(expectedWindowEnd);
      expect(result.nextWatermark).toEqual(expectedWindowEnd);
      expect(result.nextStuckTicks).toBe(0);
      expect(result.nextBackoffTicks).toBe(0);
      expect(mockLogger.warn).toHaveBeenCalledTimes(1);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          labels: expect.objectContaining({
            code: 'DISPATCHER_WATERMARK_STALENESS_SKIPPED',
            task_id: 'task-1',
          }),
        })
      );
    });

    it('clamps with hysteresis so subsequent aborted ticks neither re-warn nor creep windowStart, keeps the streak, and resets prior stuckTicks', async () => {
      const mockPipeline: jest.Mocked<DispatcherPipelineContract> = {
        execute: jest.fn<
          ReturnType<DispatcherPipelineContract['execute']>,
          Parameters<DispatcherPipelineContract['execute']>
        >(async (input) => ({
          completed: false,
          haltReason: 'aborted',
          finalState: {
            input,
            scan: AlertScan.empty(),
          },
        })),
      };
      const { loggerService, mockLogger } = createLoggerService();
      const service = new DispatcherService(
        mockPipeline,
        storageService,
        loggerService,
        createDispatcherConfigService()
      );

      const staleWatermark = new Date(FIXED_NOW.getTime() - 30 * 60 * 60_000);
      const expectedScanFloor = new Date(FIXED_NOW.getTime() - MAX_STALENESS_HORIZON_MS);
      const expectedClampedWatermark = new Date(
        expectedScanFloor.getTime() + OVERLAP_WINDOW_MINUTES * 60_000
      );

      const tick1 = await service.run({
        eventWatermark: staleWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        backoffTicks: 0,
        ...expiredStreak,
        taskId: 'task-1',
      });

      expect(tick1.nextWatermark).toEqual(expectedClampedWatermark);
      expect(tick1.nextStuckTicks).toBe(0);
      expect(tick1.nextBackoffTicks).toBe(1);
      expect(tick1.nextTransientFailingSince).toEqual(expiredStreak.transientFailingSince);
      expect(mockLogger.warn).toHaveBeenCalledTimes(1);

      jest.setSystemTime(
        new Date(
          FIXED_NOW.getTime() + getTickDeadlineMs('1m') + getTickBackoffMs(tick1.nextBackoffTicks)
        )
      );
      const tick2 = await service.run({
        eventWatermark: tick1.nextWatermark,
        stuckTicks: tick1.nextStuckTicks,
        backoffTicks: tick1.nextBackoffTicks,
        transientFailingSince: tick1.nextTransientFailingSince,
        lastTransientHaltAt: tick1.nextLastTransientHaltAt,
        taskId: 'task-1',
      });

      expect(tick2.nextWatermark).toEqual(expectedClampedWatermark);
      expect(tick2.nextStuckTicks).toBe(0);
      expect(tick2.nextBackoffTicks).toBe(2);
      expect(mockPipeline.execute.mock.calls[1][0].windowStart).toEqual(expectedScanFloor);
      expect(tick2.nextTransientFailingSince).toEqual(expiredStreak.transientFailingSince);
      expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    });

    it.each<[string, { transientFailingSince?: Date; lastTransientHaltAt?: Date }]>([
      ['no streak (outage or pause recovery)', {}],
      [
        'a streak broken by a gap longer than TRANSIENT_STREAK_GAP_MS',
        {
          transientFailingSince: expiredStreak.transientFailingSince,
          lastTransientHaltAt: new Date(FIXED_NOW.getTime() - TRANSIENT_STREAK_GAP_MS - 60_000),
        },
      ],
      [
        'a streak shorter than 24h',
        {
          transientFailingSince: new Date(FIXED_NOW.getTime() - MAX_STALENESS_HORIZON_MS + 60_000),
          lastTransientHaltAt: expiredStreak.lastTransientHaltAt,
        },
      ],
      [
        'invalid streak dates',
        { transientFailingSince: new Date('invalid'), lastTransientHaltAt: new Date('invalid') },
      ],
    ])(
      'replays eventWatermark older than 24h without clamping or warning given %s',
      async (_, streak) => {
        const mockPipeline = buildCompletedPipeline();
        const { loggerService, mockLogger } = createLoggerService();
        const service = new DispatcherService(
          mockPipeline,
          storageService,
          loggerService,
          createDispatcherConfigService()
        );

        const staleWatermark = new Date(FIXED_NOW.getTime() - 72 * 60 * 60_000);
        const result = await service.run({
          eventWatermark: staleWatermark,
          ...streak,
          taskId: 'task-1',
        });

        const [[executedInput]] = mockPipeline.execute.mock.calls;
        expect(executedInput.eventWatermark).toEqual(staleWatermark);
        expect(executedInput.windowStart).toEqual(
          new Date(staleWatermark.getTime() - OVERLAP_WINDOW_MINUTES * 60_000)
        );
        expect(result.nextWatermark.getTime()).toBeGreaterThan(staleWatermark.getTime());
        expect(mockLogger.warn).not.toHaveBeenCalled();
      }
    );

    it('clamps once the streak reaches exactly 24h', async () => {
      const mockPipeline = buildCompletedPipeline();
      const { loggerService, mockLogger } = createLoggerService();
      const service = new DispatcherService(
        mockPipeline,
        storageService,
        loggerService,
        createDispatcherConfigService()
      );

      await service.run({
        eventWatermark: new Date(FIXED_NOW.getTime() - 30 * 60 * 60_000),
        transientFailingSince: new Date(FIXED_NOW.getTime() - MAX_STALENESS_HORIZON_MS),
        lastTransientHaltAt: expiredStreak.lastTransientHaltAt,
        taskId: 'task-1',
      });

      const [[executedInput]] = mockPipeline.execute.mock.calls;
      expect(executedInput.windowStart).toEqual(
        new Date(FIXED_NOW.getTime() - MAX_STALENESS_HORIZON_MS)
      );
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          labels: expect.objectContaining({ code: 'DISPATCHER_WATERMARK_STALENESS_SKIPPED' }),
        })
      );
    });

    it('leaves eventWatermark at the exact 24h boundary untouched without warning', async () => {
      const mockPipeline = buildCompletedPipeline();
      const { loggerService, mockLogger } = createLoggerService();
      const service = new DispatcherService(
        mockPipeline,
        storageService,
        loggerService,
        createDispatcherConfigService()
      );

      const boundaryWatermark = new Date(FIXED_NOW.getTime() - MAX_STALENESS_HORIZON_MS);
      await service.run({
        eventWatermark: boundaryWatermark,
        ...expiredStreak,
        taskId: 'task-1',
      });

      const [[executedInput]] = mockPipeline.execute.mock.calls;
      expect(executedInput.eventWatermark).toEqual(boundaryWatermark);
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it.each([5 * 60, 23 * 60 + 59])(
      'leaves eventWatermark within 24h (%im lag) untouched without warning',
      async (lagMinutes) => {
        const mockPipeline = buildCompletedPipeline();
        const { loggerService, mockLogger } = createLoggerService();
        const service = new DispatcherService(
          mockPipeline,
          storageService,
          loggerService,
          createDispatcherConfigService()
        );

        const freshWatermark = new Date(FIXED_NOW.getTime() - lagMinutes * 60_000);
        await service.run({
          eventWatermark: freshWatermark,
          ...expiredStreak,
          taskId: 'task-1',
        });

        const [[executedInput]] = mockPipeline.execute.mock.calls;
        expect(executedInput.eventWatermark).toEqual(freshWatermark);
        expect(mockLogger.warn).not.toHaveBeenCalled();
      }
    );

    it('preserves cold-start and Invalid Date fallback without staleness warning', async () => {
      const mockPipeline = buildCompletedPipeline();
      const { loggerService, mockLogger } = createLoggerService();
      const service = new DispatcherService(
        mockPipeline,
        storageService,
        loggerService,
        createDispatcherConfigService()
      );
      const expectedSeed = new Date(FIXED_NOW.getTime() - OVERLAP_WINDOW_MINUTES * 60_000);

      await service.run({ eventWatermark: undefined, taskId: 'task-1' });
      await service.run({ eventWatermark: new Date('invalid'), taskId: 'task-1' });

      const { calls } = mockPipeline.execute.mock;
      expect(calls[0][0].eventWatermark).toEqual(expectedSeed);
      expect(calls[1][0].eventWatermark).toEqual(expectedSeed);
      const warnCodes = mockLogger.warn.mock.calls.map(([, meta]) => meta?.labels?.code);
      expect(warnCodes).toEqual(['DISPATCHER_INVALID_WATERMARK']);
    });
  });

  describe('adaptive scan window (windowShrinkLevel)', () => {
    const lagWatermark = new Date(FIXED_NOW.getTime() - 60 * 60_000);

    const buildPipeline = (
      execute: DispatcherPipelineContract['execute']
    ): jest.Mocked<DispatcherPipelineContract> => ({ execute: jest.fn(execute) });

    const buildHaltingPipeline = (haltReason: DispatcherHaltReason, scan?: AlertScan) =>
      buildPipeline(async (input) => ({
        completed: false,
        haltReason,
        finalState: { input, scan },
      }));

    const buildAbortedOnSignalPipeline = (abortedStep: string | undefined, scan?: AlertScan) =>
      buildPipeline(
        (input) =>
          new Promise((resolve) => {
            input.signal.addEventListener('abort', () =>
              resolve({
                completed: false,
                haltReason: 'aborted',
                abortedStep,
                finalState: { input, scan },
              })
            );
          })
      );

    const createService = (pipeline: jest.Mocked<DispatcherPipelineContract>) => {
      const { loggerService, mockLogger } = createLoggerService();
      const service = new DispatcherService(
        pipeline,
        storageService,
        loggerService,
        createDispatcherConfigService()
      );
      return { service, mockLogger };
    };

    const runPastDeadline = (
      service: DispatcherService,
      params: Parameters<DispatcherService['run']>[0]
    ) => {
      const resultPromise = service.run(params);
      jest.advanceTimersByTime(getTickDeadlineMs('1m'));
      return resultPromise;
    };

    beforeEach(() => {
      jest.useRealTimers();
      jest.useFakeTimers({ now: FIXED_NOW });
    });

    it.each([0, 1, 2, MAX_WINDOW_SHRINK_LEVEL])(
      'halves overlap and span together at shrink level %i',
      async (windowShrinkLevel) => {
        const pipeline = buildHaltingPipeline('no_alerts');
        const { service } = createService(pipeline);
        const { overlapMs, spanMs } = getScanWindowMs(windowShrinkLevel);

        const result = await service.run({
          eventWatermark: lagWatermark,
          windowShrinkLevel,
          taskId: 'task-1',
        });

        const [[executedInput]] = pipeline.execute.mock.calls;
        expect(executedInput.windowStart).toEqual(new Date(lagWatermark.getTime() - overlapMs));
        expect(executedInput.windowEnd).toEqual(
          new Date(lagWatermark.getTime() - overlapMs + spanMs)
        );
        expect(result.nextWatermark).toEqual(executedInput.windowEnd);
        expect(result.nextWindowShrinkLevel).toBe(Math.max(windowShrinkLevel - 1, 0));
      }
    );

    it('shrinks one level, holds the watermark, and backs off when the alert scan hits the soft deadline', async () => {
      const pipeline = buildAbortedOnSignalPipeline(FETCH_ALERTS_STEP_NAME);
      const { service, mockLogger } = createService(pipeline);

      const result = await runPastDeadline(service, {
        eventWatermark: lagWatermark,
        stuckTicks: 3,
        windowShrinkLevel: 1,
        taskId: 'task-1',
      });

      expect(result.nextWindowShrinkLevel).toBe(2);
      expect(result.nextWatermark).toEqual(lagWatermark);
      expect(result.nextStuckTicks).toBe(3);
      expect(result.nextBackoffTicks).toBe(1);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({
          labels: expect.objectContaining({ code: 'DISPATCHER_TICK_DEADLINE_EXCEEDED' }),
        })
      );
    });

    it('caps the shrink level at MAX_WINDOW_SHRINK_LEVEL and clamps corrupt persisted levels', async () => {
      const pipeline = buildAbortedOnSignalPipeline(FETCH_ALERTS_STEP_NAME);
      const { service } = createService(pipeline);
      const { overlapMs } = getScanWindowMs(MAX_WINDOW_SHRINK_LEVEL);

      const result = await runPastDeadline(service, {
        eventWatermark: lagWatermark,
        windowShrinkLevel: 1_000,
        taskId: 'task-1',
      });

      expect(pipeline.execute.mock.calls[0][0].windowStart).toEqual(
        new Date(lagWatermark.getTime() - overlapMs)
      );
      expect(result.nextWindowShrinkLevel).toBe(MAX_WINDOW_SHRINK_LEVEL);
    });

    it.each([
      ['a step before the scan', 'wait_for_resources', undefined],
      ['between steps before the scan', undefined, undefined],
      ['a step after the completed scan', 'apply_throttling', AlertScan.empty()],
    ])(
      'holds the shrink level when the soft deadline aborts %s',
      async (_label, abortedStep, scan) => {
        const pipeline = buildAbortedOnSignalPipeline(abortedStep, scan);
        const { service } = createService(pipeline);

        const result = await runPastDeadline(service, {
          eventWatermark: lagWatermark,
          windowShrinkLevel: 2,
          taskId: 'task-1',
        });

        expect(result.nextWindowShrinkLevel).toBe(2);
        expect(result.nextWatermark).toEqual(lagWatermark);
      }
    );

    it('holds the shrink level when a Task Manager signal (not the deadline) aborts the scan', async () => {
      const pipeline = buildAbortedOnSignalPipeline(FETCH_ALERTS_STEP_NAME);
      const { service } = createService(pipeline);
      const tmController = new AbortController();

      const resultPromise = service.run({
        eventWatermark: lagWatermark,
        windowShrinkLevel: 2,
        signal: tmController.signal,
        taskId: 'task-1',
      });
      tmController.abort();
      const result = await resultPromise;

      expect(result.nextWindowShrinkLevel).toBe(2);
    });

    it.each<[DispatcherHaltReason, AlertScan | undefined]>([
      ['inline_stats_too_large', undefined],
      ['commit_failed', AlertScan.empty()],
    ])('holds the shrink level on a %s halt', async (haltReason, scan) => {
      const pipeline = buildHaltingPipeline(haltReason, scan);
      const { service } = createService(pipeline);

      const result = await service.run({
        eventWatermark: lagWatermark,
        windowShrinkLevel: 2,
        taskId: 'task-1',
      });

      expect(result.nextWindowShrinkLevel).toBe(2);
    });

    it('carries the next shrink level through the escape hatch', async () => {
      const pipeline = buildHaltingPipeline('inline_stats_too_large');
      const { service } = createService(pipeline);

      const result = await service.run({
        eventWatermark: lagWatermark,
        stuckTicks: STUCK_TICK_LIMIT - 1,
        windowShrinkLevel: 2,
        taskId: 'task-1',
      });

      expect(result.nextStuckTicks).toBe(0);
      expect(result.nextWindowShrinkLevel).toBe(2);
    });
  });
});
