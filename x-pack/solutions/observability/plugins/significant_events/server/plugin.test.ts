/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { of } from 'rxjs';
import { asSpaceId } from '@kbn/core-spaces-common';
import {
  knowledgeIndicatorsDataStream,
  KnowledgeIndicatorService,
  TopologySnapshotClient,
} from './lib/knowledge_indicators';
import { detectionsDataStream } from './lib/significant_events/detections';
import type {
  SignificantEventsPluginSetupDependencies,
  SignificantEventsPluginStartDependencies,
} from './types';
import { SignificantEventsPlugin } from './plugin';

jest.mock('./routes', () => ({ significantEventsRouteRepository: {} }));

const createPlugin = () =>
  new SignificantEventsPlugin(
    coreMock.createPluginInitializerContext({
      enabled: true,
      detectionsLearning: { enabled: false },
    })
  );

const createCoreSetup = () => {
  const core = coreMock.createSetup();
  core.pricing.isFeatureAvailable.mockResolvedValue(false);
  return core;
};

const createSetupDeps = ({
  onSourceChange = jest.fn(),
  workflowsExtensions,
}: {
  onSourceChange?: jest.Mock;
  workflowsExtensions?: {
    registerStepDefinition: jest.Mock;
    registerManagedWorkflowOwner: jest.Mock;
    registerTriggerDefinition: jest.Mock;
  };
} = {}) =>
  ({
    nightshiftSources: { onSourceChange },
    elasticApps: { registerProvider: jest.fn() },
    ...(workflowsExtensions ? { workflowsExtensions } : {}),
  }) as unknown as SignificantEventsPluginSetupDependencies;

describe('SignificantEventsPlugin setup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sets up without the investigations plugin', () => {
    const plugin = createPlugin();

    expect(() => plugin.setup(createCoreSetup(), createSetupDeps())).not.toThrow();
  });

  it('subscribes to source changes so deletes and toggles reach knowledge right away', () => {
    const onSourceChange = jest.fn();

    createPlugin().setup(createCoreSetup(), createSetupDeps({ onSourceChange }));

    expect(onSourceChange).toHaveBeenCalledWith(expect.any(Function));
  });

  it('registers its model resolver when the investigations plugin is absent', () => {
    const workflowsExtensions = {
      registerStepDefinition: jest.fn(),
      registerManagedWorkflowOwner: jest.fn(),
      registerTriggerDefinition: jest.fn(),
    };

    createPlugin().setup(createCoreSetup(), createSetupDeps({ workflowsExtensions }));

    expect(workflowsExtensions.registerStepDefinition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'significantEvents.resolveModel' })
    );
    expect(workflowsExtensions.registerStepDefinition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'significantEvents.detectionsLearningEnabled' })
    );
    expect(workflowsExtensions.registerStepDefinition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'significantEvents.loadInvestigationTranscript' })
    );
  });

  it('registers all Core data streams', () => {
    const core = createCoreSetup();

    createPlugin().setup(core, createSetupDeps());

    expect(
      core.dataStreams.registerDataStream.mock.calls.map(([definition]) => definition)
    ).toEqual([detectionsDataStream, knowledgeIndicatorsDataStream]);
  });
});

describe('SignificantEventsPlugin start contract', () => {
  const createStartDeps = () =>
    ({
      licensing: {
        license$: of({}),
        getLicense: jest.fn().mockResolvedValue({ getFeature: () => ({ isEnabled: false }) }),
      },
    }) as unknown as SignificantEventsPluginStartDependencies;

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('gives a topology snapshot client that reads the space as the internal user', async () => {
    const reader = {
      search: jest.fn().mockResolvedValue({ hits: [], total: 0 }),
    } as unknown as ReturnType<KnowledgeIndicatorService['getReader']>;
    const getReader = jest
      .spyOn(KnowledgeIndicatorService.prototype, 'getReader')
      .mockReturnValue(reader);
    const plugin = createPlugin();
    plugin.setup(createCoreSetup(), createSetupDeps());
    const coreStart = coreMock.createStart();

    const { getTopologySnapshotReader } = plugin.start(coreStart, createStartDeps());
    const client = getTopologySnapshotReader({ spaceId: asSpaceId('space-1') });

    expect(client).toBeInstanceOf(TopologySnapshotClient);
    expect(getReader).toHaveBeenCalledWith({
      esClient: coreStart.elasticsearch.client.asInternalUser,
      space: 'space-1',
    });
  });

  it('refuses a topology snapshot client before the plugin is set up', () => {
    const plugin = createPlugin();

    const { getTopologySnapshotReader } = plugin.start(coreMock.createStart(), createStartDeps());

    expect(() => getTopologySnapshotReader({ spaceId: asSpaceId('default') })).toThrow(
      'Knowledge indicators are read only after the plugin is set up'
    );
  });
});

describe('SignificantEventsPlugin alerting v2 rules client', () => {
  it('requests the alerting v2 rules client attributed to nightshift', async () => {
    const getRulesClientWithRequestInSpace = jest.fn().mockResolvedValue({});
    const core = createCoreSetup();
    core.getStartServices.mockResolvedValue([
      coreMock.createStart(),
      {
        inference: { getClient: jest.fn() },
        licensing: {
          getLicense: jest.fn().mockResolvedValue({ getFeature: () => ({ isEnabled: true }) }),
        },
        fieldsMetadata: { getClient: jest.fn().mockResolvedValue({}) },
        nightshiftSources: { getSourcesClient: jest.fn().mockResolvedValue({}) },
        alertingVTwo: { getRulesClientWithRequestInSpace },
      },
      {},
    ] as unknown as Awaited<ReturnType<typeof core.getStartServices>>);
    const plugin = createPlugin();
    plugin.setup(core, createSetupDeps());
    const request = httpServerMock.createKibanaRequest({ spaceId: 'default' });
    const getScopedClients = (
      plugin as unknown as {
        getScopedClients: (params: {
          request: typeof request;
        }) => Promise<{ getSignificantEventsAlertingContext: () => Promise<unknown> }>;
      }
    ).getScopedClients;

    const scoped = await getScopedClients({ request });
    await scoped.getSignificantEventsAlertingContext();

    expect(getRulesClientWithRequestInSpace).toHaveBeenCalledWith(request, 'default', {
      app: 'nightshift',
    });
  });
});
