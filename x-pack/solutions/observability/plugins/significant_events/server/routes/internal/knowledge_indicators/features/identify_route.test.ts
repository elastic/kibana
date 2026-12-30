/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { createRequestAbortedError } from '@kbn/agent-builder-common';
import { NightshiftModelNotFoundError } from '@kbn/significant-events-schema';
import {
  EVENT_CHAIN_DEPTH_HEADER,
  EVENT_CHAIN_SOURCE_EXECUTION_HEADER,
} from '@kbn/workflows-extensions/server';
import type { SignificantEventsMaintenanceState } from '../../../../../common/maintenance/state_machine';
import { FEATURE_IDENTIFICATION_AGENT_ID } from '../../../../agent_builder/agents/feature_identification';
import {
  MAX_INFERENCE_DOCUMENT_BYTES,
  MAX_INFERENCE_DOCUMENT_FIELDS,
  MAX_INFERENCE_FIELD_NAME_LENGTH,
} from '../../../../lib/significant_events/features';
import { identifyInferredFeatures } from '../../../../lib/significant_events/features/identify_inferred_features';
import { SourceWriteConflictError } from '../../../../lib/errors/source_write_conflict_error';
import { assertSignificantEventsAccess } from '../../../utils/assert_significant_events_access';
import { internalIdentifyKIFeaturesRoutes } from './identify_route';

jest.mock('../../../utils/assert_significant_events_access', () => ({
  assertSignificantEventsAccess: jest.fn().mockResolvedValue(undefined),
}));

const mockGetStreamTypeFromDefinition = jest.fn();
const mockIdentifyInferredFeatures = jest.fn();
const mockIdentifyComputedFeatures = jest.fn();
const mockShouldIdentifyFeatures = jest.fn();
const mockResolveNightshiftModelForRequest = jest.fn(
  async ({ requestedId }: { requestedId?: string }) => requestedId ?? 'default-connector'
);

jest.mock('@kbn/streams-schema', () => ({
  getStreamTypeFromDefinition: (...args: unknown[]) => mockGetStreamTypeFromDefinition(...args),
}));

jest.mock('../../../../lib/significant_events/features', () => ({
  MS_PER_DAY: 86_400_000,
  MAX_ENTITY_FILTERS: jest.requireActual(
    '../../../../lib/significant_events/features/get_entity_filters'
  ).MAX_ENTITY_FILTERS,
  MAX_INFERENCE_DOCUMENTS_BYTES: 288 * 1024,
  MAX_INFERENCE_DOCUMENT_BYTES: 32 * 1024,
  MAX_INFERENCE_DOCUMENT_FIELDS: 100,
  MAX_INFERENCE_FIELD_NAME_LENGTH: 1024,
  ...jest.requireActual('../../../../lib/significant_events/features/identify_inferred_features'),
  prepareInferredSampling: jest.fn(),
  identifyInferredFeatures: (...args: unknown[]) => mockIdentifyInferredFeatures(...args),
  identifyComputedFeatures: (...args: unknown[]) => mockIdentifyComputedFeatures(...args),
}));

jest.mock('../../../../lib/significant_events/features/should_identify_features', () => ({
  shouldIdentifyFeatures: (...args: unknown[]) => mockShouldIdentifyFeatures(...args),
}));

jest.mock('@kbn/nightshift-ai', () => ({
  ...jest.requireActual('@kbn/nightshift-ai'),
  resolveNightshiftModelForRequest: (options: { requestedId?: string }) =>
    mockResolveNightshiftModelForRequest(options),
}));

const prepareRoute =
  internalIdentifyKIFeaturesRoutes[
    'POST /internal/streams/{sourceId}/features/_identify/inferred/prepare'
  ];
const inferredRoute =
  internalIdentifyKIFeaturesRoutes['POST /internal/streams/{sourceId}/features/_identify/inferred'];
const computedRoute =
  internalIdentifyKIFeaturesRoutes['POST /internal/streams/{sourceId}/features/_identify/computed'];
const shouldIdentifyRoute =
  internalIdentifyKIFeaturesRoutes['GET /internal/streams/{sourceId}/features/_should_identify'];

type InferredHandlerParams = Parameters<typeof inferredRoute.handler>[0];
type ComputedHandlerParams = Parameters<typeof computedRoute.handler>[0];
type ShouldIdentifyHandlerParams = Parameters<typeof shouldIdentifyRoute.handler>[0];

const createInferredParams = (
  documents: Array<{ _id: string; fields: Record<string, unknown> }>
) => ({
  path: { sourceId: 'logs.test' },
  body: {
    documents,
    samplingTelemetry: {
      totalFilters: 0,
      filtersCapped: false,
      hasFilteredDocuments: false,
    },
    maxExcludedFeaturesInPrompt: 10,
  },
});

const makeMaintenanceService = (state: SignificantEventsMaintenanceState = 'enabled') => ({
  getState: jest.fn().mockResolvedValue(state),
});

const makeRequest = () => ({
  spaceId: 'default',
  events: {
    aborted$: new Subject<void>(),
  },
});

const makeRouteLogger = () => ({
  debug: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
});

const makeInferredHandlerParams = ({
  ensureEnabled = jest.fn().mockResolvedValue(undefined),
}: {
  ensureEnabled?: jest.Mock;
} = {}) => {
  const request = makeRequest();
  const routeLogger = makeRouteLogger();
  const source = {
    id: 'logs.test',
    title: 'logs.test',
    description: 'Checkout logs',
    view_name: '$.nightshift.sources.default.logs',
  };
  const kiClient = {
    getFeatures: jest.fn(),
    getExcludedFeatures: jest.fn().mockResolvedValue({ hits: [] }),
  };
  const agentBuilder = { agents: { ensure: jest.fn().mockResolvedValue(undefined) } };
  const server = {
    agentBuilder,
    inference: {},
    core: { savedObjects: {}, uiSettings: {} },
  };
  const licensing = {};
  const maintenanceService = makeMaintenanceService();
  const telemetry = { trackFeaturesIdentified: jest.fn() };
  const identifyResult = { features: [], documentsSampled: 10 };

  mockGetStreamTypeFromDefinition.mockReturnValue('logs');
  mockIdentifyInferredFeatures.mockResolvedValue(identifyResult);

  const handlerParams = {
    params: {
      path: { sourceId: 'logs.test' },
      body: {
        connectorId: 'connector-1',
        runId: 'run-1',
        iteration: 2,
        documents: [{ _id: 'document-1', fields: { message: 'test message' } }],
        samplingTelemetry: {
          totalFilters: 3,
          filtersCapped: false,
          hasFilteredDocuments: true,
        },
        maxExcludedFeaturesInPrompt: 5,
        maxPreviouslyIdentifiedFeatures: 6,
      },
    },
    request,
    getScopedClients: jest.fn().mockResolvedValue({
      scopedClusterClient: { asCurrentUser: {} },
      streamDataEsClient: {},
      sourcesClient: { get: jest.fn().mockResolvedValue({ source }) },
      soClient: {},
      tuningConfig: {},
      licensing,
      getKnowledgeIndicatorClient: jest.fn().mockResolvedValue(kiClient),
    }),
    server,
    logger: { get: jest.fn().mockReturnValue(routeLogger) },
    telemetry,
    syncWorkflowService: { ensureEnabled },
    maintenanceService,
  } as unknown as InferredHandlerParams;

  return {
    handlerParams,
    request,
    routeLogger,
    source,
    kiClient,
    agentBuilder,
    server,
    licensing,
    maintenanceService,
    telemetry,
    identifyResult,
    ensureEnabled,
  };
};

const makeComputedHandlerParams = () => {
  const request = makeRequest();
  const routeLogger = makeRouteLogger();
  const source = {
    id: 'logs.test',
    title: 'logs.test',
    description: 'Checkout logs',
    view_name: '$.nightshift.sources.default.logs',
  };
  const kiClient = {};
  const streamDataEsClient = {};
  const server = { agentBuilder: undefined };
  const licensing = {};
  const maintenanceService = makeMaintenanceService();
  const identifyResult = {
    features: [{ id: 'document-count' }],
    errors: [{ featureType: 'service-name', error: 'field unavailable' }],
  };

  mockIdentifyComputedFeatures.mockResolvedValue(identifyResult);

  const handlerParams = {
    params: {
      path: { sourceId: 'logs.test' },
      body: {
        start: 100,
        end: 200,
        runId: 'run-1',
        computedFeaturesTimeoutMs: 7_000,
      },
    },
    request,
    getScopedClients: jest.fn().mockResolvedValue({
      streamDataEsClient,
      sourcesClient: { get: jest.fn().mockResolvedValue({ source }) },
      tuningConfig: {},
      licensing,
      getKnowledgeIndicatorClient: jest.fn().mockResolvedValue(kiClient),
    }),
    server,
    logger: { get: jest.fn().mockReturnValue(routeLogger) },
    telemetry: {},
    maintenanceService,
  } as unknown as ComputedHandlerParams;

  return {
    handlerParams,
    request,
    routeLogger,
    source,
    kiClient,
    streamDataEsClient,
    server,
    licensing,
    maintenanceService,
    identifyResult,
  };
};

describe('feature identification route schemas', () => {
  it('bounds ratios and timeouts', () => {
    const prepareParams = {
      path: { sourceId: 'logs.test' },
      body: {
        sampleSize: 20,
        entityFilteredRatio: 0,
        diverseRatio: 1,
        maxEntityFilters: 10,
        samplingTimeoutMs: 1_000,
      },
    };

    expect(prepareRoute.params.safeParse(prepareParams).success).toBe(true);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, maxEntityFilters: undefined },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, maxEntityFilters: 51 },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, samplingTimeoutMs: undefined },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { entityFilteredRatio: 0 },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, entityFilteredRatio: undefined },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, diverseRatio: undefined },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, sampleSize: 101 },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, entityFilteredRatio: -0.1 },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, diverseRatio: 1.1 },
      }).success
    ).toBe(false);
    expect(
      prepareRoute.params.safeParse({
        ...prepareParams,
        body: { ...prepareParams.body, samplingTimeoutMs: 999 },
      }).success
    ).toBe(false);
    expect(
      computedRoute.params.safeParse({
        path: { sourceId: 'logs.test' },
        body: { computedFeaturesTimeoutMs: 240_001 },
      }).success
    ).toBe(false);
    expect(
      computedRoute.params.safeParse({
        path: { sourceId: 'logs.test' },
        body: { computedFeaturesTimeoutMs: 60_000 },
      }).success
    ).toBe(true);
    expect(
      computedRoute.params.safeParse({
        path: { sourceId: 'logs.test' },
        body: {},
      }).success
    ).toBe(false);
  });

  it('requires maxExcludedFeaturesInPrompt on the inferred route', () => {
    const params = createInferredParams([{ _id: '1', fields: { message: 'ok' } }]);
    expect(inferredRoute.params.safeParse(params).success).toBe(true);
    expect(
      inferredRoute.params.safeParse({
        ...params,
        body: { ...params.body, maxExcludedFeaturesInPrompt: undefined },
      }).success
    ).toBe(false);
    expect(
      inferredRoute.params.safeParse({
        ...params,
        body: { ...params.body, maxExcludedFeaturesInPrompt: 51 },
      }).success
    ).toBe(false);
  });

  it('enforces the compact inference document contract', () => {
    expect(
      inferredRoute.params.safeParse(
        createInferredParams([{ _id: '1', fields: { message: 'ok' } }])
      ).success
    ).toBe(true);
    expect(inferredRoute.params.safeParse(createInferredParams([])).success).toBe(false);
    expect(
      inferredRoute.params.safeParse(
        createInferredParams([
          {
            _id: '1',
            fields: Object.fromEntries(
              Array.from({ length: MAX_INFERENCE_DOCUMENT_FIELDS + 1 }, (_, index) => [
                `field-${index}`,
                'value',
              ])
            ),
          },
        ])
      ).success
    ).toBe(false);
    expect(
      inferredRoute.params.safeParse(
        createInferredParams([
          {
            _id: '1',
            fields: { ['x'.repeat(MAX_INFERENCE_FIELD_NAME_LENGTH + 1)]: 'value' },
          },
        ])
      ).success
    ).toBe(false);
    expect(
      inferredRoute.params.safeParse(
        createInferredParams([
          { _id: '1', fields: { message: 'x'.repeat(MAX_INFERENCE_DOCUMENT_BYTES) } },
        ])
      ).success
    ).toBe(false);
    expect(
      inferredRoute.params.safeParse(
        createInferredParams(
          Array.from({ length: 30 }, (_, index) => ({
            _id: `${index}`,
            fields: { message: 'x'.repeat(30_000) },
          }))
        )
      ).success
    ).toBe(false);
  });
});

describe('inferred feature identification route', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects _identify/inferred with 409 while paused before touching inference', async () => {
    const getKnowledgeIndicatorClient = jest.fn();
    const handlerParams = {
      params: { path: { sourceId: 'logs.test' }, body: null },
      request: { spaceId: 'default' },
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        getKnowledgeIndicatorClient,
      }),
      server: {},
      maintenanceService: makeMaintenanceService('paused'),
    } as unknown as InferredHandlerParams;

    await expect(inferredRoute.handler(handlerParams)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(mockIdentifyInferredFeatures).not.toHaveBeenCalled();
    expect(getKnowledgeIndicatorClient).not.toHaveBeenCalled();
  });

  it('identifies inferred features and bootstraps the sync workflow while enabled', async () => {
    const {
      handlerParams,
      request,
      kiClient,
      agentBuilder,
      server,
      licensing,
      maintenanceService,
      telemetry,
      identifyResult,
      ensureEnabled,
    } = makeInferredHandlerParams();

    await expect(inferredRoute.handler(handlerParams)).resolves.toEqual({
      ...identifyResult,
      connectorId: 'connector-1',
    });

    expect(assertSignificantEventsAccess).toHaveBeenCalledWith({ server, licensing });
    expect(maintenanceService.getState).toHaveBeenCalledWith({ request });
    expect(mockIdentifyInferredFeatures).toHaveBeenCalledWith(
      expect.objectContaining({
        agentBuilder,
        request,
        kiClient,
        sourceId: 'logs.test',
        connectorId: 'connector-1',
        runId: 'run-1',
        iteration: 2,
        documents: [{ _id: 'document-1', fields: { message: 'test message' } }],
        totalFilters: 3,
        filtersCapped: false,
        hasFilteredDocuments: true,
        tuning: {
          maxExcludedFeaturesInPrompt: 5,
          maxPreviouslyIdentifiedFeatures: 6,
        },
        trackFeaturesIdentified: expect.any(Function),
      })
    );
    expect(telemetry.trackFeaturesIdentified).not.toHaveBeenCalled();
    expect(ensureEnabled).toHaveBeenCalledWith({ request, spaceId: 'default' });
  });

  it('installs the feature identification agent in the request space before identifying', async () => {
    const { handlerParams, agentBuilder } = makeInferredHandlerParams();

    await inferredRoute.handler(handlerParams);

    expect(agentBuilder.agents.ensure).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'default',
        agent: expect.objectContaining({ id: FEATURE_IDENTIFICATION_AGENT_ID }),
      })
    );
    expect(agentBuilder.agents.ensure.mock.invocationCallOrder[0]).toBeLessThan(
      mockIdentifyInferredFeatures.mock.invocationCallOrder[0]
    );
  });

  it('fails the request when the agent cannot be installed', async () => {
    const { handlerParams, agentBuilder } = makeInferredHandlerParams();
    agentBuilder.agents.ensure.mockRejectedValue(new Error('agents index unavailable'));

    await expect(inferredRoute.handler(handlerParams)).rejects.toThrow('agents index unavailable');
    expect(mockIdentifyInferredFeatures).not.toHaveBeenCalled();
  });

  it('normalizes a blank run id before identifying inferred features', async () => {
    const { handlerParams } = makeInferredHandlerParams();
    handlerParams.params.body.runId = '';

    await inferredRoute.handler(handlerParams);

    const { runId } = mockIdentifyInferredFeatures.mock.calls[0][0];
    expect(runId).toEqual(expect.any(String));
    expect(runId).not.toBe('');
  });

  it('uses trusted workflow request provenance independently of the legacy run id', async () => {
    const { handlerParams, telemetry } = makeInferredHandlerParams();
    Object.assign(handlerParams.request, {
      isInternalApiRequest: true,
      headers: {
        [EVENT_CHAIN_DEPTH_HEADER]: '0',
        [EVENT_CHAIN_SOURCE_EXECUTION_HEADER]: 'workflow-run-1',
      },
    });
    handlerParams.params.body.parentWorkflowExecutionId = 'onboarding-run-1';

    await inferredRoute.handler(handlerParams);
    const track = mockIdentifyInferredFeatures.mock.calls[0][0].trackFeaturesIdentified;
    track?.({ run_id: 'run-1' } as never);

    expect(telemetry.trackFeaturesIdentified).toHaveBeenCalledWith(
      expect.objectContaining({
        run_id: 'run-1',
        workflow_execution_id: 'workflow-run-1',
        parent_workflow_execution_id: 'onboarding-run-1',
      }),
      expect.anything()
    );
  });

  it('reports an Agent Builder abort as a cancellation and rethrows it', async () => {
    const { handlerParams, request, routeLogger, telemetry, ensureEnabled } =
      makeInferredHandlerParams();
    const error = createRequestAbortedError('Converse request was aborted');
    mockIdentifyInferredFeatures.mockRejectedValueOnce(error);

    await expect(inferredRoute.handler(handlerParams)).rejects.toBe(error);

    expect(routeLogger.debug).toHaveBeenCalledWith(
      'Inferred feature identification canceled for source [logs.test]'
    );
    expect(routeLogger.error).not.toHaveBeenCalled();
    expect(telemetry.trackFeaturesIdentified).toHaveBeenCalledTimes(1);
    expect(telemetry.trackFeaturesIdentified).toHaveBeenCalledWith(
      expect.objectContaining({
        state: 'canceled',
        error_code: 'aborted',
        source_id: 'logs.test',
        run_id: 'run-1',
      }),
      request
    );
    expect(ensureEnabled).not.toHaveBeenCalled();
  });

  it('reports a plain error with the abort message as a failure', async () => {
    const { handlerParams, request, routeLogger, telemetry } = makeInferredHandlerParams();
    const error = new Error('Converse request was aborted');
    mockIdentifyInferredFeatures.mockRejectedValueOnce(error);

    await expect(inferredRoute.handler(handlerParams)).rejects.toBe(error);

    expect(routeLogger.error).toHaveBeenCalledWith(
      'Inferred feature identification failed for source [logs.test]: Converse request was aborted'
    );
    expect(telemetry.trackFeaturesIdentified).toHaveBeenCalledTimes(1);
    expect(telemetry.trackFeaturesIdentified).toHaveBeenCalledWith(
      expect.objectContaining({
        state: 'failure',
        error_code: 'internal_error',
        source_id: 'logs.test',
        run_id: 'run-1',
      }),
      request
    );
  });

  it('reports cancellation during a feature read', async () => {
    const { handlerParams, request, kiClient, routeLogger, telemetry } =
      makeInferredHandlerParams();
    const error = new Error('feature read interrupted');
    kiClient.getFeatures.mockImplementationOnce(async () => {
      request.events.aborted$.next();
      throw error;
    });
    mockIdentifyInferredFeatures.mockImplementationOnce(identifyInferredFeatures);

    await expect(inferredRoute.handler(handlerParams)).rejects.toBe(error);
    expect(routeLogger.error).not.toHaveBeenCalled();
    expect(telemetry.trackFeaturesIdentified).toHaveBeenCalledTimes(1);
    expect(telemetry.trackFeaturesIdentified).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'canceled', error_code: 'aborted' }),
      request
    );
  });

  it('returns identification results when sync workflow bootstrap fails', async () => {
    const ensureEnabled = jest.fn().mockRejectedValue(new Error('workflow unavailable'));
    const { handlerParams, routeLogger, identifyResult } = makeInferredHandlerParams({
      ensureEnabled,
    });

    await expect(inferredRoute.handler(handlerParams)).resolves.toEqual({
      ...identifyResult,
      connectorId: 'connector-1',
    });
    expect(routeLogger.warn).toHaveBeenCalledWith(
      'Failed to ensure KI sync workflow is enabled: workflow unavailable'
    );
  });

  it('maps an unknown connector override to a 400 response', async () => {
    const { handlerParams } = makeInferredHandlerParams();
    mockResolveNightshiftModelForRequest.mockRejectedValueOnce(
      new NightshiftModelNotFoundError('missing-model')
    );
    handlerParams.params.body.connectorId = 'missing-model';

    await expect(inferredRoute.handler(handlerParams)).rejects.toMatchObject({
      output: { statusCode: 400 },
    });
    expect(mockIdentifyInferredFeatures).not.toHaveBeenCalled();
  });
});

describe('computed feature identification route', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects _identify/computed with 409 while paused', async () => {
    const getKnowledgeIndicatorClient = jest.fn();
    const handlerParams = {
      params: { path: { sourceId: 'logs.test' }, body: null },
      request: { spaceId: 'default' },
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        getKnowledgeIndicatorClient,
      }),
      server: {},
      maintenanceService: makeMaintenanceService('paused'),
    } as unknown as ComputedHandlerParams;

    await expect(computedRoute.handler(handlerParams)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(getKnowledgeIndicatorClient).not.toHaveBeenCalled();
  });

  it('identifies computed features and maps the route response while enabled', async () => {
    const {
      handlerParams,
      request,
      kiClient,
      streamDataEsClient,
      server,
      licensing,
      maintenanceService,
      identifyResult,
    } = makeComputedHandlerParams();

    await expect(computedRoute.handler(handlerParams)).resolves.toEqual({
      computedFeatures: identifyResult.features,
      computedFeaturesCount: identifyResult.features.length,
      errors: identifyResult.errors,
    });

    expect(assertSignificantEventsAccess).toHaveBeenCalledWith({ server, licensing });
    expect(maintenanceService.getState).toHaveBeenCalledWith({ request });
    expect(mockIdentifyComputedFeatures).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: 'logs.test',
        target: {
          id: 'logs.test',
          name: 'logs.test',
          description: 'Checkout logs',
          sources: ['$.nightshift.sources.default.logs'],
          samplingSource: '$.nightshift.sources.default.logs',
        },
        start: 100,
        end: 200,
        esClient: streamDataEsClient,
        kiClient,
        runId: 'run-1',
        timeoutMs: 7_000,
        signal: expect.any(AbortSignal),
      })
    );
  });

  it('logs a canceled computed request at debug and rethrows the abort', async () => {
    const { handlerParams, request, routeLogger } = makeComputedHandlerParams();
    const error = new DOMException('This operation was aborted', 'AbortError');
    mockIdentifyComputedFeatures.mockImplementationOnce(
      async ({ signal }: { signal: AbortSignal }) => {
        request.events.aborted$.next();
        expect(signal.aborted).toBe(true);
        throw error;
      }
    );

    await expect(computedRoute.handler(handlerParams)).rejects.toBe(error);
    expect(routeLogger.debug).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Computed feature identification canceled for source \[logs\.test\]: .*This operation was aborted$/
      )
    );
    expect(routeLogger.warn).not.toHaveBeenCalled();
    expect(routeLogger.error).not.toHaveBeenCalled();
  });

  it('logs an interrupted lease wait at debug and preserves the 409 handler mapping', async () => {
    const { handlerParams, request, routeLogger } = makeComputedHandlerParams();
    mockIdentifyComputedFeatures.mockImplementationOnce(async () => {
      request.events.aborted$.next();
      throw new SourceWriteConflictError('lease_held', 'Source knowledge is being updated');
    });

    await expect(computedRoute.handler(handlerParams)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(routeLogger.debug).toHaveBeenCalledWith(
      'Computed feature identification canceled for source [logs.test]: Source knowledge is being updated'
    );
    expect(routeLogger.warn).not.toHaveBeenCalled();
    expect(routeLogger.error).not.toHaveBeenCalled();
  });

  it('logs an AbortError as an error while the request is active', async () => {
    const { handlerParams, routeLogger } = makeComputedHandlerParams();
    const error = new DOMException('This operation was aborted', 'AbortError');
    mockIdentifyComputedFeatures.mockRejectedValueOnce(error);

    await expect(computedRoute.handler(handlerParams)).rejects.toBe(error);
    expect(routeLogger.error).toHaveBeenCalledWith(expect.stringContaining(error.message));
    expect(routeLogger.debug).not.toHaveBeenCalled();
  });

  it('logs a refused source write as a warning and answers 409', async () => {
    const { handlerParams, routeLogger } = makeComputedHandlerParams();
    mockIdentifyComputedFeatures.mockRejectedValueOnce(
      new SourceWriteConflictError('lease_held', 'Source knowledge is being updated')
    );

    await expect(computedRoute.handler(handlerParams)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });

    expect(routeLogger.warn).toHaveBeenCalledWith(
      'Computed feature identification failed for source [logs.test]: Source knowledge is being updated'
    );
    expect(routeLogger.error).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'returns an empty result and warns for a missing index (request aborted: %s)',
    async (aborted) => {
      const { handlerParams, request, routeLogger } = makeComputedHandlerParams();
      const message =
        'All computed feature generators failed: verification_exception\n\tRoot causes:\n\t\tverification_exception: Unknown index [logs.otel.platform] referenced by view [$.nightshift.sources.default.logs-otel-platform]';
      mockIdentifyComputedFeatures.mockImplementationOnce(async () => {
        if (aborted) {
          request.events.aborted$.next();
        }
        throw new Error(message);
      });

      await expect(computedRoute.handler(handlerParams)).resolves.toEqual({
        computedFeatures: [],
        computedFeaturesCount: 0,
        errors: [],
      });

      expect(routeLogger.warn).toHaveBeenCalledWith(
        `Computed feature identification failed for source [logs.test]: ${message}`
      );
      expect(routeLogger.debug).not.toHaveBeenCalled();
      expect(routeLogger.error).not.toHaveBeenCalled();
    }
  );

  it('logs any other computed identification failure as an error and rethrows', async () => {
    const { handlerParams, routeLogger } = makeComputedHandlerParams();
    mockIdentifyComputedFeatures.mockRejectedValueOnce(new Error('boom'));

    await expect(computedRoute.handler(handlerParams)).rejects.toThrow('boom');

    expect(routeLogger.error).toHaveBeenCalledWith(
      'Computed feature identification failed for source [logs.test]: boom'
    );
  });
});

describe('should identify features route', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('allows _should_identify while paused', async () => {
    const kiClient = {};
    const maintenanceService = makeMaintenanceService('paused');
    mockShouldIdentifyFeatures.mockResolvedValue(true);
    const handlerParams = {
      params: {
        path: { sourceId: 'logs.test' },
        query: { thresholdHours: 24 },
      },
      request: { spaceId: 'default' },
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        sourcesClient: { get: jest.fn().mockResolvedValue({ source: { id: 'logs.test' } }) },
        getKnowledgeIndicatorClient: jest.fn().mockResolvedValue(kiClient),
      }),
      server: {},
      maintenanceService,
    } as unknown as ShouldIdentifyHandlerParams;

    await expect(shouldIdentifyRoute.handler(handlerParams)).resolves.toBe(true);
    expect(maintenanceService.getState).not.toHaveBeenCalled();
    expect(mockShouldIdentifyFeatures).toHaveBeenCalledWith({
      kiClient,
      sourceId: 'logs.test',
      thresholdHours: 24,
    });
  });
});
