/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_BUCKET_INTERVAL_MINUTES,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_LOOKBACK_MINUTES,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_TARGET_COVERAGE_MINUTES,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_REVIEW_INTERVAL_MINUTES,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DISCOVERY_BATCH_SIZE,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_MAX_REVIEW_PASSES,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_FLAKY_RULE_DETECTION_THRESHOLD,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_FLAKY_RULE_PROBE_AFTER_MINUTES,
  OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_FLAKY_RULE_EXEMPT_SEVERITY_SCORE,
} from '@kbn/management-settings-ids';
import type { SignificantEventsMaintenanceState } from '../../../../common/maintenance/state_machine';
import { internalScheduledDiscoveryRoutes } from './route';
import { installDiscoveryAgents } from '../../../agent_builder/agents/discovery';

jest.mock('../../utils/assert_significant_events_access', () => ({
  assertSignificantEventsAccess: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../agent_builder/agents/discovery', () => ({
  installDiscoveryAgents: jest.fn().mockResolvedValue(undefined),
}));

const installDiscoveryAgentsMock = installDiscoveryAgents as jest.MockedFunction<
  typeof installDiscoveryAgents
>;

const route =
  internalScheduledDiscoveryRoutes[
    'PUT /internal/streams/_significant_events/scheduled_discovery/settings'
  ];

type HandlerParams = Parameters<typeof route.handler>[0];

const createHandlerParams = ({
  scheduledDiscovery,
  scheduledWorkflowError,
  maintenanceState = 'enabled',
  isDiscoveryEnabled = true,
  isDiscoveryRetired = false,
  spaceSettings = {
    [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: false,
    [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 30,
    [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_REVIEW_INTERVAL_MINUTES]: 10,
    [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DISCOVERY_BATCH_SIZE]: 3,
    [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_MAX_REVIEW_PASSES]: 3,
    [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_FLAKY_RULE_DETECTION_THRESHOLD]: 10,
    [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_FLAKY_RULE_PROBE_AFTER_MINUTES]: 360,
    [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_FLAKY_RULE_EXEMPT_SEVERITY_SCORE]: 80,
  },
}: {
  scheduledDiscovery: NonNullable<HandlerParams['params']>['body']['scheduledDiscovery'];
  scheduledWorkflowError?: Error;
  maintenanceState?: SignificantEventsMaintenanceState;
  /** `xpack.significantEvents.discovery.enabled`. */
  isDiscoveryEnabled?: boolean;
  /** Whether Discovery was handed over to the detection engine in the space. */
  isDiscoveryRetired?: boolean;
  spaceSettings?: Record<string, boolean | number>;
}) => {
  const uiSettingsClient = {
    getAll: jest.fn().mockResolvedValue(spaceSettings),
    get: jest.fn(async (key: string) => spaceSettings[key]),
    set: jest.fn().mockResolvedValue(undefined),
    setMany: jest.fn().mockResolvedValue(undefined),
  };
  const scheduledWorkflowService = {
    ensureWorkflow: jest
      .fn()
      .mockImplementation(() =>
        scheduledWorkflowError ? Promise.reject(scheduledWorkflowError) : Promise.resolve()
      ),
  };
  const maintenanceService = {
    getState: jest.fn().mockResolvedValue(maintenanceState),
    isDiscoveryRetired: jest.fn().mockResolvedValue(isDiscoveryRetired),
  };
  const agentBuilder = { agents: { ensure: jest.fn() } };

  const handlerParams = {
    params: { body: { scheduledDiscovery } },
    request: { spaceId: 'default' },
    getScopedClients: jest.fn().mockResolvedValue({
      licensing: {},
      uiSettingsClient,
    }),
    server: { agentBuilder, isDiscoveryEnabled },
    significantEventsScheduledWorkflowsService: scheduledWorkflowService,
    maintenanceService,
    getSpaceId: jest.fn().mockResolvedValue('space-a'),
    logger: { warn: jest.fn() },
    telemetry: {
      reportStreamsStateError: jest.fn(),
    },
    response: {},
    context: {},
  } as unknown as HandlerParams;

  return {
    handlerParams,
    uiSettingsClient,
    scheduledWorkflowService,
    maintenanceService,
    agentBuilder,
  };
};

describe('scheduled significant events discovery settings route', () => {
  beforeEach(() => {
    installDiscoveryAgentsMock.mockClear();
  });

  it('persists scheduled discovery settings and reconciles per-space workflows on enable', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService, agentBuilder } =
      createHandlerParams({
        scheduledDiscovery: {
          enabled: true,
          detectionIntervalMinutes: 45,
          targetCoverageMinutes: 60,
          reviewIntervalMinutes: 15,
          discoveryBatchSize: 6,
          maxReviewPasses: 4,
        },
      });

    await route.handler(handlerParams);

    expect(uiSettingsClient.setMany).toHaveBeenCalledWith({
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 45,
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_TARGET_COVERAGE_MINUTES]: 60,
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_REVIEW_INTERVAL_MINUTES]: 15,
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DISCOVERY_BATCH_SIZE]: 6,
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_MAX_REVIEW_PASSES]: 4,
    });
    expect(uiSettingsClient.set).toHaveBeenCalledWith(
      OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED,
      true
    );
    expect(installDiscoveryAgentsMock).toHaveBeenCalledWith({
      agentBuilder,
      spaceId: 'space-a',
    });
    expect(installDiscoveryAgentsMock.mock.invocationCallOrder[0]).toBeLessThan(
      (scheduledWorkflowService.ensureWorkflow as jest.Mock).mock.invocationCallOrder[0]
    );
    expect(scheduledWorkflowService.ensureWorkflow).toHaveBeenCalledWith({
      enabled: true,
      request: handlerParams.request,
      spaceId: 'space-a',
      config: {
        detectionIntervalMinutes: 45,
        detectionBucketIntervalMinutes: 1,
        detectionLookbackMinutes: 40,
        targetCoverageMinutes: 60,
        reviewIntervalMinutes: 15,
        discoveryBatchSize: 6,
        maxReviewPasses: 4,
        flakyRuleDetectionThreshold: 10,
        flakyRuleProbeAfterMinutes: 360,
        flakyRuleExemptSeverityScore: 80,
      },
    });
  });

  it('reconciles a teardown when scheduled discovery is disabled', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: {
        enabled: false,
      },
      spaceSettings: {
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: true,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 30,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_REVIEW_INTERVAL_MINUTES]: 10,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DISCOVERY_BATCH_SIZE]: 3,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_MAX_REVIEW_PASSES]: 3,
      },
    });

    await route.handler(handlerParams);

    expect(uiSettingsClient.setMany).not.toHaveBeenCalled();
    expect(uiSettingsClient.set).toHaveBeenCalledWith(
      OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED,
      false
    );
    expect(installDiscoveryAgentsMock).not.toHaveBeenCalled();
    expect(scheduledWorkflowService.ensureWorkflow).toHaveBeenCalledWith({
      enabled: false,
      request: handlerParams.request,
      spaceId: 'space-a',
      config: {
        detectionIntervalMinutes: 30,
        detectionBucketIntervalMinutes: 1,
        detectionLookbackMinutes: 40,
        targetCoverageMinutes: 30,
        reviewIntervalMinutes: 10,
        discoveryBatchSize: 3,
        maxReviewPasses: 3,
        flakyRuleDetectionThreshold: 10,
        flakyRuleProbeAfterMinutes: 360,
        flakyRuleExemptSeverityScore: 80,
      },
    });
  });

  it('reconciles a config-only update while enabled, merging request values over stored settings', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService, agentBuilder } =
      createHandlerParams({
        scheduledDiscovery: {
          detectionIntervalMinutes: 45,
        },
        spaceSettings: {
          [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: true,
          [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 30,
          [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_REVIEW_INTERVAL_MINUTES]: 10,
          [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DISCOVERY_BATCH_SIZE]: 3,
          [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_MAX_REVIEW_PASSES]: 3,
        },
      });

    await route.handler(handlerParams);

    expect(uiSettingsClient.setMany).toHaveBeenCalledWith({
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 45,
    });
    expect(installDiscoveryAgentsMock).toHaveBeenCalledWith({
      agentBuilder,
      spaceId: 'space-a',
    });
    expect(scheduledWorkflowService.ensureWorkflow).toHaveBeenCalledWith({
      enabled: true,
      request: handlerParams.request,
      spaceId: 'space-a',
      config: {
        detectionIntervalMinutes: 45,
        detectionBucketIntervalMinutes: 1,
        detectionLookbackMinutes: 40,
        targetCoverageMinutes: 30,
        reviewIntervalMinutes: 10,
        discoveryBatchSize: 3,
        maxReviewPasses: 3,
        flakyRuleDetectionThreshold: 10,
        flakyRuleProbeAfterMinutes: 360,
        flakyRuleExemptSeverityScore: 80,
      },
    });
  });

  it('does not reconcile workflows for a config-only update while disabled', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: {
        detectionIntervalMinutes: 45,
      },
      spaceSettings: {
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: false,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 30,
      },
    });

    await route.handler(handlerParams);

    expect(uiSettingsClient.setMany).toHaveBeenCalledWith({
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 45,
    });
    expect(scheduledWorkflowService.ensureWorkflow).not.toHaveBeenCalled();
  });

  it('does not reconcile workflows when the enabled state is re-sent unchanged with no config change', async () => {
    const { handlerParams, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: {
        enabled: true,
      },
      spaceSettings: {
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: true,
      },
    });

    await route.handler(handlerParams);

    expect(scheduledWorkflowService.ensureWorkflow).not.toHaveBeenCalled();
  });

  it('persists and applies detection bucket interval and lookback when provided', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: {
        detectionBucketIntervalMinutes: 5,
        detectionLookbackMinutes: 150,
      },
      spaceSettings: {
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: true,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 30,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_REVIEW_INTERVAL_MINUTES]: 10,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DISCOVERY_BATCH_SIZE]: 3,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_MAX_REVIEW_PASSES]: 3,
      },
    });

    await route.handler(handlerParams);

    expect(uiSettingsClient.setMany).toHaveBeenCalledWith({
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_BUCKET_INTERVAL_MINUTES]: 5,
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_LOOKBACK_MINUTES]: 150,
    });
    expect(scheduledWorkflowService.ensureWorkflow).toHaveBeenCalledWith({
      enabled: true,
      request: handlerParams.request,
      spaceId: 'space-a',
      config: {
        detectionIntervalMinutes: 30,
        detectionBucketIntervalMinutes: 5,
        detectionLookbackMinutes: 150,
        targetCoverageMinutes: 30,
        reviewIntervalMinutes: 10,
        discoveryBatchSize: 3,
        maxReviewPasses: 3,
        flakyRuleDetectionThreshold: 10,
        flakyRuleProbeAfterMinutes: 360,
        flakyRuleExemptSeverityScore: 80,
      },
    });
  });

  it('refuses to turn scheduled discovery on when Discovery is off in the deployment', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: { enabled: true },
      isDiscoveryEnabled: false,
    });

    await expect(route.handler(handlerParams)).rejects.toThrow(
      'Scheduled discovery is off in this deployment'
    );
    expect(uiSettingsClient.set).not.toHaveBeenCalled();
    expect(scheduledWorkflowService.ensureWorkflow).not.toHaveBeenCalled();
  });

  it('refuses to turn scheduled discovery on in a space handed over to the detection engine', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: { enabled: true },
      isDiscoveryRetired: true,
    });

    await expect(route.handler(handlerParams)).rejects.toThrow(
      'the detection engine watches it now'
    );
    expect(uiSettingsClient.set).not.toHaveBeenCalled();
    expect(scheduledWorkflowService.ensureWorkflow).not.toHaveBeenCalled();
  });

  it('rejects a lookback that is not an exact multiple of the bucket interval', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: {
        detectionBucketIntervalMinutes: 7,
        detectionLookbackMinutes: 150,
      },
    });

    await expect(route.handler(handlerParams)).rejects.toThrow(
      'must be an exact multiple of detectionBucketIntervalMinutes'
    );

    expect(uiSettingsClient.setMany).not.toHaveBeenCalled();
    expect(scheduledWorkflowService.ensureWorkflow).not.toHaveBeenCalled();
  });

  it('rejects a bucket interval / lookback pair yielding too few change_point buckets', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: {
        detectionBucketIntervalMinutes: 5,
        detectionLookbackMinutes: 40,
      },
    });

    await expect(route.handler(handlerParams)).rejects.toThrow(
      'must yield between 22 and 1000 buckets'
    );

    expect(uiSettingsClient.setMany).not.toHaveBeenCalled();
    expect(scheduledWorkflowService.ensureWorkflow).not.toHaveBeenCalled();
  });

  it('validates the resolved pair when only one of the two detection tuning fields is updated', async () => {
    const { handlerParams } = createHandlerParams({
      // Stored bucket interval is 5m; a 40m lookback would leave only 8 buckets.
      scheduledDiscovery: {
        detectionLookbackMinutes: 40,
      },
      spaceSettings: {
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: true,
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_BUCKET_INTERVAL_MINUTES]: 5,
      },
    });

    await expect(route.handler(handlerParams)).rejects.toThrow(
      'must yield between 22 and 1000 buckets'
    );
  });

  it('rolls back scheduled discovery settings when workflow reconciliation fails', async () => {
    const previousSettings = {
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: false,
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 30,
    };
    const { handlerParams, uiSettingsClient } = createHandlerParams({
      scheduledDiscovery: {
        enabled: true,
        detectionIntervalMinutes: 45,
      },
      scheduledWorkflowError: new Error('workflow sync failed'),
      spaceSettings: previousSettings,
    });

    await expect(route.handler(handlerParams)).rejects.toThrow('workflow sync failed');

    expect(uiSettingsClient.setMany).toHaveBeenNthCalledWith(1, {
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 45,
    });
    expect(uiSettingsClient.set).toHaveBeenNthCalledWith(
      1,
      OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED,
      true
    );
    expect(uiSettingsClient.set).toHaveBeenNthCalledWith(
      2,
      OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED,
      false
    );
    expect(uiSettingsClient.setMany).toHaveBeenNthCalledWith(2, {
      [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_DETECTION_INTERVAL_MINUTES]: 30,
    });
  });

  it('rejects with 409 and persists nothing when enabling while paused', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: { enabled: true },
      maintenanceState: 'paused',
    });

    // The route wrapper maps the paused (409) StatusError to a Boom conflict.
    await expect(route.handler(handlerParams)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    // The guard runs before any persistence or reconciliation.
    expect(uiSettingsClient.setMany).not.toHaveBeenCalled();
    expect(uiSettingsClient.set).not.toHaveBeenCalled();
    expect(scheduledWorkflowService.ensureWorkflow).not.toHaveBeenCalled();
  });

  it('rejects with 409 when a config-only change would keep discovery enabled while paused', async () => {
    const { handlerParams, uiSettingsClient } = createHandlerParams({
      scheduledDiscovery: { detectionIntervalMinutes: 45 },
      maintenanceState: 'paused',
      spaceSettings: {
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: true,
      },
    });

    await expect(route.handler(handlerParams)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(uiSettingsClient.setMany).not.toHaveBeenCalled();
    expect(uiSettingsClient.set).not.toHaveBeenCalled();
  });

  it('rejects with 409 when disabling scheduled discovery while paused', async () => {
    const { handlerParams, uiSettingsClient, scheduledWorkflowService } = createHandlerParams({
      scheduledDiscovery: { enabled: false },
      maintenanceState: 'paused',
      spaceSettings: {
        [OBSERVABILITY_STREAMS_SIGNIFICANT_EVENTS_SCHEDULED_DISCOVERY_ENABLED]: true,
      },
    });

    await expect(route.handler(handlerParams)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(uiSettingsClient.setMany).not.toHaveBeenCalled();
    expect(uiSettingsClient.set).not.toHaveBeenCalled();
    expect(scheduledWorkflowService.ensureWorkflow).not.toHaveBeenCalled();
  });
});
