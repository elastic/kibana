/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { spacesMock } from '@kbn/spaces-plugin/server/mocks';
import {
  ALERTZERO_ENABLED_SETTING_ID,
  TEMPLATE_ID_ESCALATION,
  TEMPLATE_ID_INVESTIGATION,
} from '@kbn/alertzero-common';
import { loggerMock } from '@kbn/logging-mocks';
import { BehaviorSubject } from 'rxjs';
import type { AlertZeroConfig } from './config';
import { ALERTZERO_API_PRIVILEGE_READ, ALERTZERO_API_PRIVILEGE_WRITE } from '../common/constants';
import { AlertZeroPlugin } from './plugin';
import { initializeManagedWorkflows } from './managed_workflows/initialize_managed_workflows';
import { registerOwner } from './managed_workflows/register_owner';
import { registerRoutes } from './routes/register_routes';
import { ensureAgentSafe, registerAgentType } from './agent';
import { registerAlertZeroInferenceFeatures } from './inference_features';
import { ALERTZERO_TELEMETRY_EVENT_TYPES } from './telemetry';
import { ReportWorkerOutcomeStepId } from '../common/step_types';
import { WORKER_SERVER_DEFINITIONS } from './workers';
import { createWorkerServerContextMock } from './workers/worker_server_context.mock';
import {
  TRIAGE_GROUPING_KILL_SWITCH,
  alertTriageServerDefinition,
} from './alert_triage/worker_server';

jest.mock('./managed_workflows/register_owner', () => ({
  registerOwner: jest.fn(),
}));

jest.mock('./inference_features', () => ({
  registerAlertZeroInferenceFeatures: jest.fn(),
}));

jest.mock('./managed_workflows/initialize_managed_workflows', () => ({
  initializeManagedWorkflows: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('./agent', () => ({
  agentType: { id: 'mock-alertzero-type', baseConfiguration: {} },
  ensureAgentSafe: jest.fn().mockResolvedValue(undefined),
  registerAgentType: jest.fn(),
}));

jest.mock('./routes/register_routes', () => ({
  registerRoutes: jest.fn(),
}));

const createConfig = (overrides: Partial<AlertZeroConfig> = {}): AlertZeroConfig => ({
  enabled: false,
  ...overrides,
});

const createContext = (config: AlertZeroConfig) => {
  const context = {
    env: { packageInfo: { buildFlavor: 'traditional' } },
    logger: { get: () => loggerMock.create() },
    config: { get: () => config },
  } as unknown as ConstructorParameters<typeof AlertZeroPlugin>[0];
  return context;
};

const setupWithSteps = (
  plugin: AlertZeroPlugin,
  workflowsExtensions: {
    registerManagedWorkflowOwner: jest.Mock;
    registerStepDefinition: jest.Mock;
  }
) =>
  plugin.setup(
    coreMock.createSetup() as never,
    {
      features: { registerKibanaFeature: jest.fn() },
      workflowsExtensions,
      workflowsManagement: { management: {} },
    } as never
  );

describe('AlertZeroPlugin feature-flag gating', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('when xpack.alertzero.enabled is false', () => {
    // Registration sits after the config guard, which is the only thing keeping the AlertZero
    // section off the Feature settings page: the inference registry is not space-filtered and
    // `visibilityCondition` keys off a uiSetting, so plugin config cannot hide it any other way.
    it('does not register managed-workflow ownership, features, inference tiers, or HTTP routes', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: false })));
      const coreSetup = coreMock.createSetup();
      const features = { registerKibanaFeature: jest.fn() };
      const workflowsExtensions = {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      };
      const skills = { register: jest.fn() };

      const result = plugin.setup(
        coreSetup as never,
        {
          features,
          workflowsExtensions,
          workflowsManagement: undefined,
          agentBuilder: { skills },
        } as never
      );

      expect(result).toEqual({
        isEnabled: false,
        setServerlessTierAvailable: expect.any(Function),
      });
      expect(registerOwner).not.toHaveBeenCalled();
      expect(skills.register).not.toHaveBeenCalled();
      expect(features.registerKibanaFeature).not.toHaveBeenCalled();
      expect(registerRoutes).not.toHaveBeenCalled();
      expect(coreSetup.http.createRouter).not.toHaveBeenCalled();
      expect(registerAgentType).not.toHaveBeenCalled();
      expect(registerAlertZeroInferenceFeatures).not.toHaveBeenCalled();
      expect(coreSetup.uiSettings.register).not.toHaveBeenCalled();
    });

    // Serverless allowlists `securitySolution:enableAlertZero` off this contract; a wrong answer
    // here fails Kibana startup in dev with "in the allowlist but is not registered".
    it('reports isEnabled false so consumers do not allowlist an unregistered setting', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: false })));

      const contract = plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          workflowsManagement: undefined,
        } as never
      );

      expect(contract).toEqual({
        isEnabled: false,
        setServerlessTierAvailable: expect.any(Function),
      });
    });

    it('does not register the investigations AI index with Context Engine', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: false })));
      const contextEngine = { registerAiIndex: jest.fn() };

      plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: { registerManagedWorkflowOwner: jest.fn() },
          workflowsManagement: undefined,
          contextEngine,
        } as never
      );

      expect(contextEngine.registerAiIndex).not.toHaveBeenCalled();
    });

    it('does not register any telemetry event type', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: false })));
      const coreSetup = coreMock.createSetup();

      plugin.setup(
        coreSetup as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          workflowsManagement: undefined,
        } as never
      );

      expect(coreSetup.analytics.registerEventType).not.toHaveBeenCalled();
    });

    it('does not register the reportWorkerOutcome workflow step', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: false })));
      const workflowsExtensions = {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      };

      plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions,
          workflowsManagement: undefined,
        } as never
      );

      expect(workflowsExtensions.registerStepDefinition).not.toHaveBeenCalled();
    });

    it('does not install managed worker workflows on start', async () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: false })));
      const coreStart = coreMock.createStart();

      await plugin.start(coreStart, {
        spaces: undefined,
        workflowsExtensions: { initManagedWorkflowsClient: jest.fn() },
      } as never);

      expect(initializeManagedWorkflows).not.toHaveBeenCalled();
      expect(ensureAgentSafe).not.toHaveBeenCalled();
    });
  });

  describe('when xpack.alertzero.enabled is true', () => {
    it('checks execution retention at start without blocking it', async () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const getExecutionRetention = jest.fn().mockRejectedValue(new Error('engine not ready'));
      plugin.setup(coreMock.createSetup(), {
        features: { registerKibanaFeature: jest.fn() },
        workflowsExtensions: {
          registerManagedWorkflowOwner: jest.fn(),
          registerStepDefinition: jest.fn(),
        },
        taskManager: { registerTaskDefinitions: jest.fn() },
        workflowsManagement: {
          management: { registerExecutionLabelNamespace: jest.fn(), getExecutionRetention },
        },
      } as never);

      expect(() => plugin.start(coreMock.createStart(), {} as never)).not.toThrow();

      expect(getExecutionRetention).toHaveBeenCalledTimes(1);
    });

    it.each(['agentBuilder', 'proposals', 'agenticInvestigations'] as const)(
      'preserves workflow ownership without starting feature work when %s is absent',
      async (missingDependency) => {
        const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
        const coreSetup = coreMock.createSetup();
        const workflowsExtensions = {
          registerManagedWorkflowOwner: jest.fn(),
          registerStepDefinition: jest.fn(),
        };
        const dependencies = {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions,
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          agentBuilder: {},
          proposals: {},
          agenticInvestigations: {},
          [missingDependency]: undefined,
        };
        const result = plugin.setup(coreSetup, dependencies as never);
        await plugin.start(coreMock.createStart(), {} as never);
        expect(result.isEnabled).toBe(true);
        expect(registerRoutes).toHaveBeenCalled();
        expect(registerOwner).toHaveBeenCalledWith({ workflowsExtensions });
        // Step definitions register regardless: an installed workflow that reaches one of these
        // steps must fail on the named missing dependency, not on an unregistered step type.
        // The outcome step too, since the browser offers it whenever AlertZero is enabled.
        expect(
          workflowsExtensions.registerStepDefinition.mock.calls.map(([definition]) => definition.id)
        ).toContain('alertzero.reportWorkerOutcome');
        expect(registerAgentType).not.toHaveBeenCalled();
        expect(initializeManagedWorkflows).not.toHaveBeenCalled();
        expect(ensureAgentSafe).not.toHaveBeenCalled();
      }
    );

    it('registers the hunt execution-label namespace with the workflows management API', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const registerExecutionLabelNamespace = jest.fn();

      plugin.setup(coreMock.createSetup(), {
        features: { registerKibanaFeature: jest.fn() },
        workflowsExtensions: {
          registerManagedWorkflowOwner: jest.fn(),
          registerStepDefinition: jest.fn(),
        },
        taskManager: { registerTaskDefinitions: jest.fn() },
        workflowsManagement: { management: { registerExecutionLabelNamespace } },
      } as never);

      expect(registerExecutionLabelNamespace).toHaveBeenCalledWith('hunt', 'alertzero');
    });

    // Hunt writes indicators straight to the backing index, so without this registration
    // `context-engine.updateKi` cannot resolve `security-investigations`.
    it('registers the investigations AI index with Context Engine during setup', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const contextEngine = { registerAiIndex: jest.fn() };

      plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          contextEngine,
        } as never
      );

      expect(contextEngine.registerAiIndex).toHaveBeenCalledTimes(3);
      expect(contextEngine.registerAiIndex).toHaveBeenCalledWith(
        'security-investigations',
        expect.objectContaining({
          dest: { type: 'index', value: 'ai-index-idx-security-investigations' },
        })
      );
      expect(contextEngine.registerAiIndex).toHaveBeenCalledWith(
        'security-attack-fingerprints',
        expect.objectContaining({
          dest: { type: 'index', value: 'ai-index-idx-security-attack-fingerprints' },
        })
      );
      expect(contextEngine.registerAiIndex).toHaveBeenCalledWith(
        'security-triage-decisions',
        expect.objectContaining({
          dest: { type: 'index', value: '.ai-index-idx-security-triage-decisions' },
        })
      );
    });

    it('sets up without Context Engine installed', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));

      const result = plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          contextEngine: undefined,
        } as never
      );

      expect(result.isEnabled).toBe(true);
    });

    it('registers ownership, feature privileges, and routes during setup', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreSetup = coreMock.createSetup();
      const features = { registerKibanaFeature: jest.fn() };
      const workflowsExtensions = {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      };
      const skills = { register: jest.fn() };
      const tools = { register: jest.fn() };

      const result = plugin.setup(
        coreSetup as never,
        {
          features,
          workflowsExtensions,
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          proposals: {},
          agenticInvestigations: {},
          agentBuilder: {
            skills,
            tools,
            attachments: { registerType: jest.fn() },
            conversationTemplates: { register: jest.fn() },
            conversations: { enableUpdatedTrigger: jest.fn() },
          },
        } as never
      );

      expect(result).toEqual({ isEnabled: true, setServerlessTierAvailable: expect.any(Function) });
      expect(skills.register).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'alertzero-action-discovery',
          availability: expect.objectContaining({ cacheMode: 'space-user' }),
        })
      );
      expect(tools.register.mock.calls.map(([tool]) => tool.id)).toEqual([
        'security.alertzero.actions.list',
      ]);
      expect(registerOwner).toHaveBeenCalledWith({ workflowsExtensions });
      expect(workflowsExtensions.registerStepDefinition).toHaveBeenCalled();
      expect(features.registerKibanaFeature).toHaveBeenCalledWith(
        expect.objectContaining({
          privileges: expect.objectContaining({
            all: expect.objectContaining({
              api: expect.arrayContaining([
                ALERTZERO_API_PRIVILEGE_READ,
                ALERTZERO_API_PRIVILEGE_WRITE,
              ]),
              ui: expect.arrayContaining(['write']),
            }),
            read: expect.objectContaining({
              api: expect.arrayContaining([ALERTZERO_API_PRIVILEGE_READ]),
            }),
          }),
        })
      );
      expect(features.registerKibanaFeature.mock.calls[0][0].subFeatures).toBeUndefined();
      expect(registerRoutes).toHaveBeenCalled();
      expect(registerAgentType).toHaveBeenCalled();
    });

    const setupEnabled = (plugin: AlertZeroPlugin) =>
      plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          workflowsManagement: { management: {} },
          proposals: {},
          agenticInvestigations: {},
          agentBuilder: {
            skills: { register: jest.fn() },
            tools: { register: jest.fn() },
            attachments: { registerType: jest.fn() },
            conversationTemplates: { register: jest.fn() },
            conversations: { enableUpdatedTrigger: jest.fn() },
          },
        } as never
      );

    const routeDependencies = () => jest.mocked(registerRoutes).mock.calls[0][0];

    it('reports the request space as unsupported when its solution view is not Security or Classic', async () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreSetup = coreMock.createSetup();
      const spaces = spacesMock.createStart();
      spaces.spacesService.getActiveSpace.mockResolvedValue({
        id: DEFAULT_SPACE_ID,
        name: 'Default',
        disabledFeatures: [],
        solution: 'oblt',
      });
      coreSetup.getStartServices.mockResolvedValue([
        coreMock.createStart(),
        { spaces },
        {},
      ] as never);

      plugin.setup(
        coreSetup as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          workflowsManagement: { management: {} },
        } as never
      );

      expect(coreSetup.http.registerRouteHandlerContext).toHaveBeenCalledTimes(1);
      const [[contextName, provider]] = coreSetup.http.registerRouteHandlerContext.mock.calls;
      expect(contextName).toBe('alertzero');
      const request = httpServerMock.createKibanaRequest();

      await expect(
        provider(
          { licensing: Promise.resolve({ license: undefined }) } as never,
          request,
          httpServerMock.createResponseFactory()
        )
      ).resolves.toEqual(expect.objectContaining({ isSpaceSupported: false }));
      expect(spaces.spacesService.getActiveSpace).toHaveBeenCalledWith(request);
    });

    it('hands routes a cluster-client getter that throws before start', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      setupEnabled(plugin);

      expect(() => routeDependencies().getClusterClient()).toThrow(
        'CoreStart is not available until the AlertZero plugin has started'
      );
    });

    it('hands routes a cluster-client getter that returns the core start client after start', async () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      setupEnabled(plugin);
      const coreStart = coreMock.createStart();

      await plugin.start(coreStart, {} as never);

      expect(routeDependencies().getClusterClient()).toBe(coreStart.elasticsearch.client);
    });

    it('grants no agentic investigations or escalations API privileges with the feature', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const features = { registerKibanaFeature: jest.fn() };

      plugin.setup(
        coreMock.createSetup() as never,
        {
          features,
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
        } as never
      );

      const { privileges } = features.registerKibanaFeature.mock.calls[0][0];
      // Investigation and escalation privileges come only from Agentic Investigations.
      expect(privileges.all.api).toEqual([
        ALERTZERO_API_PRIVILEGE_READ,
        ALERTZERO_API_PRIVILEGE_WRITE,
      ]);
      expect(privileges.read.api).toEqual([ALERTZERO_API_PRIVILEGE_READ]);
    });

    it('registers every AlertZero telemetry event type during setup', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreSetup = coreMock.createSetup();

      plugin.setup(
        coreSetup as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          agentBuilder: {
            tools: { register: jest.fn() },
            skills: { register: jest.fn() },
            attachments: { registerType: jest.fn() },
          },
        } as never
      );

      expect(coreSetup.analytics.registerEventType.mock.calls.map(([opts]) => opts)).toEqual(
        ALERTZERO_TELEMETRY_EVENT_TYPES
      );
    });

    it('registers the reportWorkerOutcome workflow step during setup', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const workflowsExtensions = {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      };

      plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions,
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          proposals: {},
          agenticInvestigations: {},
          agentBuilder: {
            tools: { register: jest.fn() },
            skills: { register: jest.fn() },
            attachments: { registerType: jest.fn() },
            conversations: { enableUpdatedTrigger: jest.fn() },
          },
        } as never
      );

      expect(
        workflowsExtensions.registerStepDefinition.mock.calls.map(([def]) => def.id)
      ).toContain(ReportWorkerOutcomeStepId);
    });

    it('registers every shared and Worker step type during setup', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const workflowsExtensions = {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      };

      setupWithSteps(plugin, workflowsExtensions);

      const workerStepIds = WORKER_SERVER_DEFINITIONS.flatMap(
        (worker) => worker.getStepDefinitions?.(createWorkerServerContextMock()) ?? []
      ).map((definition) => ('id' in definition ? definition.id : undefined));
      expect(
        workflowsExtensions.registerStepDefinition.mock.calls.map(([def]) => def.id).sort()
      ).toEqual(
        [
          'alertzero.investigation.summarize',
          'alertzero.reportWorkerOutcome',
          'alertzero.resolveProposals',
          'alertzero.resolveRemoteIndexTargets',
          ...workerStepIds,
        ].sort()
      );
    });

    it('subscribes to each Worker feature flag in start and drops it in stop', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreStart = coreMock.createStart();
      const booleanFlag$ = new BehaviorSubject(true);
      const stringFlag$ = new BehaviorSubject('');
      jest.mocked(coreStart.featureFlags.getBooleanValue$).mockReturnValue(booleanFlag$);
      jest.mocked(coreStart.featureFlags.getStringValue$).mockReturnValue(stringFlag$);
      const flags = WORKER_SERVER_DEFINITIONS.flatMap(({ featureFlags = [] }) => featureFlags);

      plugin.start(coreStart, {} as never);

      for (const { key, fallback } of flags) {
        expect(
          typeof fallback === 'boolean'
            ? coreStart.featureFlags.getBooleanValue$
            : coreStart.featureFlags.getStringValue$
        ).toHaveBeenCalledWith(key, fallback);
      }

      plugin.stop();

      expect(booleanFlag$.observed).toBe(false);
      expect(stringFlag$.observed).toBe(false);
    });

    it('keeps the Worker context unstarted when start returns early', () => {
      const getStepDefinitions = jest.spyOn(alertTriageServerDefinition, 'getStepDefinitions');
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      setupWithSteps(plugin, {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      });
      const [[context]] = getStepDefinitions.mock.calls;

      expect(() => context.assertStarted()).toThrow('AlertZero has not finished starting');
      plugin.start(coreMock.createStart(), {} as never);
      expect(() => context.assertStarted()).toThrow('AlertZero has not finished starting');

      plugin.stop();
      getStepDefinitions.mockRestore();
    });

    it('hands a flag value that changes after start to the Worker steps', () => {
      const getStepDefinitions = jest.spyOn(alertTriageServerDefinition, 'getStepDefinitions');
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      setupWithSteps(plugin, {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      });
      const [[context]] = getStepDefinitions.mock.calls;
      const coreStart = coreMock.createStart();
      const flag$ = new BehaviorSubject(true);
      jest.mocked(coreStart.featureFlags.getBooleanValue$).mockReturnValue(flag$);

      plugin.start(coreStart, {} as never);
      flag$.next(false);

      expect(context.getFeatureFlag(TRIAGE_GROUPING_KILL_SWITCH)).toBe(false);
      plugin.stop();
      getStepDefinitions.mockRestore();
    });

    it('registers the per-space enablement advanced setting', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreSetup = coreMock.createSetup();

      plugin.setup(
        coreSetup as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          proposals: {},
          agenticInvestigations: {},
          agentBuilder: {
            skills: { register: jest.fn() },
            tools: { register: jest.fn() },
            attachments: { registerType: jest.fn() },
            conversationTemplates: { register: jest.fn() },
            conversations: { enableUpdatedTrigger: jest.fn() },
          },
        } as never
      );

      expect(coreSetup.uiSettings.register).toHaveBeenCalledWith(
        expect.objectContaining({
          [ALERTZERO_ENABLED_SETTING_ID]: expect.objectContaining({ value: false }),
        })
      );
    });

    it('reports isEnabled true so consumers can allowlist the setting', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));

      const contract = plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          proposals: {},
          agenticInvestigations: {},
          agentBuilder: {
            skills: { register: jest.fn() },
            tools: { register: jest.fn() },
            attachments: { registerType: jest.fn() },
            conversationTemplates: { register: jest.fn() },
            conversations: { enableUpdatedTrigger: jest.fn() },
          },
        } as never
      );

      expect(contract).toEqual({
        isEnabled: true,
        setServerlessTierAvailable: expect.any(Function),
      });
    });

    it('registers the AlertZero thin agent type when Agent Builder is available at setup', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreSetup = coreMock.createSetup();
      const features = { registerKibanaFeature: jest.fn() };
      const workflowsExtensions = {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      };
      const skills = { register: jest.fn() };
      const agentBuilder = {
        skills,
        agents: { registerType: jest.fn() },
        tools: { register: jest.fn() },
        attachments: { registerType: jest.fn() },
        conversationTemplates: { register: jest.fn() },
        conversations: { enableUpdatedTrigger: jest.fn() },
      };

      plugin.setup(
        coreSetup as never,
        {
          features,
          workflowsExtensions,
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          proposals: {},
          agenticInvestigations: {},
          agentBuilder,
        } as never
      );

      expect(registerAgentType).toHaveBeenCalledWith(agentBuilder);
      expect(agentBuilder.attachments.registerType).toHaveBeenCalledTimes(4);
    });

    describe('ai.conversation.updated opt-in', () => {
      const setupWithAgentBuilder = (coreSetup: ReturnType<typeof coreMock.createSetup>) => {
        const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
        const enableUpdatedTrigger = jest.fn();

        plugin.setup(
          coreSetup as never,
          {
            features: { registerKibanaFeature: jest.fn() },
            workflowsExtensions: {
              registerManagedWorkflowOwner: jest.fn(),
              registerStepDefinition: jest.fn(),
            },
            taskManager: { registerTaskDefinitions: jest.fn() },
            workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
            proposals: {},
            agenticInvestigations: {},
            agentBuilder: {
              skills: { register: jest.fn() },
              tools: { register: jest.fn() },
              attachments: { registerType: jest.fn() },
              conversationTemplates: { register: jest.fn() },
              conversations: { enableUpdatedTrigger },
            },
          } as never
        );

        return enableUpdatedTrigger;
      };

      it('opts in to the trigger for investigation and escalation conversations', () => {
        const enableUpdatedTrigger = setupWithAgentBuilder(coreMock.createSetup());

        expect(enableUpdatedTrigger).toHaveBeenCalledTimes(1);
        expect(enableUpdatedTrigger).toHaveBeenCalledWith({
          templateIds: [TEMPLATE_ID_INVESTIGATION, TEMPLATE_ID_ESCALATION],
          isEnabled: expect.any(Function),
        });
      });

      describe('resolves the opt-in for the requesting space', () => {
        const resolveOptIn = async ({
          solution,
          settingEnabled = true,
        }: {
          solution?: 'security' | 'classic' | 'oblt' | 'es';
          settingEnabled?: boolean;
        }) => {
          const coreSetup = coreMock.createSetup();
          const coreStart = coreMock.createStart();
          const uiSettingsClient = coreStart.uiSettings.asScopedToClient({} as never);
          (uiSettingsClient.get as jest.Mock).mockResolvedValue(settingEnabled);
          const spaces = spacesMock.createStart();
          spaces.spacesService.getActiveSpace.mockResolvedValue({
            id: DEFAULT_SPACE_ID,
            name: 'Default',
            disabledFeatures: [],
            ...(solution && { solution }),
          });
          coreSetup.getStartServices.mockResolvedValue([coreStart, { spaces }, {}] as never);
          const enableUpdatedTrigger = setupWithAgentBuilder(coreSetup);
          const request = httpServerMock.createKibanaRequest();

          const [{ isEnabled }] = enableUpdatedTrigger.mock.calls[0];

          return { enabled: await isEnabled(request), coreStart, uiSettingsClient, request };
        };

        it('uses the AlertZero setting in a Security space', async () => {
          const { enabled, coreStart, uiSettingsClient, request } = await resolveOptIn({
            solution: 'security',
          });

          expect(enabled).toBe(true);
          expect(coreStart.savedObjects.getScopedClient).toHaveBeenCalledWith(request);
          expect(uiSettingsClient.get).toHaveBeenCalledWith(ALERTZERO_ENABLED_SETTING_ID);
        });

        it('is off in a Security space with the setting off', async () => {
          const { enabled } = await resolveOptIn({ solution: 'security', settingEnabled: false });

          expect(enabled).toBe(false);
        });

        it.each([['classic' as const], [undefined]])(
          'uses the AlertZero setting in a Classic space (%s)',
          async (solution) => {
            const { enabled, uiSettingsClient } = await resolveOptIn({ solution });

            expect(enabled).toBe(true);
            expect(uiSettingsClient.get).toHaveBeenCalledWith(ALERTZERO_ENABLED_SETTING_ID);
          }
        );

        it.each([['oblt' as const], ['es' as const]])(
          'is off in a space with another solution view even with the setting on (%s)',
          async (solution) => {
            const { enabled, uiSettingsClient } = await resolveOptIn({ solution });

            expect(enabled).toBe(false);
            expect(uiSettingsClient.get).not.toHaveBeenCalled();
          }
        );
      });
    });

    it('registers the inference tiers with the optional searchInferenceEndpoints setup contract', () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const searchInferenceEndpoints = { features: { register: jest.fn() } };
      const skills = { register: jest.fn() };

      plugin.setup(
        coreMock.createSetup() as never,
        {
          features: { registerKibanaFeature: jest.fn() },
          workflowsExtensions: {
            registerManagedWorkflowOwner: jest.fn(),
            registerStepDefinition: jest.fn(),
          },
          taskManager: { registerTaskDefinitions: jest.fn() },
          workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
          proposals: {},
          agenticInvestigations: {},
          agentBuilder: {
            skills,
            tools: { register: jest.fn() },
            attachments: { registerType: jest.fn() },
            conversationTemplates: { register: jest.fn() },
            conversations: { enableUpdatedTrigger: jest.fn() },
          },
          searchInferenceEndpoints,
        } as never
      );

      expect(registerAlertZeroInferenceFeatures).toHaveBeenCalledWith(
        searchInferenceEndpoints,
        expect.anything()
      );
    });

    it('does not install managed worker workflows when service accounts are disabled', async () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreStart = coreMock.createStart();
      jest.spyOn(coreStart.security.serviceAccounts, 'isEnabled').mockReturnValue(false);

      await plugin.start(coreStart, {
        spaces: undefined,
        agentBuilder: { agents: { ensure: jest.fn() } },
        workflowsExtensions: { initManagedWorkflowsClient: jest.fn() },
        proposals: { getProposalsService: jest.fn().mockReturnValue({}) },
        agenticInvestigations: { getImpactClient: jest.fn() },
        inference: {},
      } as never);

      expect(initializeManagedWorkflows).not.toHaveBeenCalled();
      expect(ensureAgentSafe).not.toHaveBeenCalled();
    });

    it('installs managed worker workflows during start', async () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreStart = coreMock.createStart();
      jest.spyOn(coreStart.security.serviceAccounts, 'isEnabled').mockReturnValue(true);
      const workflowsExtensions = { initManagedWorkflowsClient: jest.fn() };

      await plugin.start(coreStart, {
        spaces: undefined,
        agentBuilder: { agents: { ensure: jest.fn() } },
        workflowsExtensions,
        proposals: { getProposalsService: jest.fn().mockReturnValue({}) },
        agenticInvestigations: {
          getImpactClient: jest.fn(),
        },
        inference: {},
      } as never);

      expect(initializeManagedWorkflows).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowsExtensions,
        })
      );
    });

    it.each([
      [false, 'keeps the Worker context unstarted'],
      [true, 'marks the Worker context started'],
    ])('with service accounts enabled: %s, %s', async (serviceAccountsEnabled) => {
      const getStepDefinitions = jest.spyOn(alertTriageServerDefinition, 'getStepDefinitions');
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      setupWithSteps(plugin, {
        registerManagedWorkflowOwner: jest.fn(),
        registerStepDefinition: jest.fn(),
      });
      const [[context]] = getStepDefinitions.mock.calls;
      const coreStart = coreMock.createStart();
      jest
        .spyOn(coreStart.security.serviceAccounts, 'isEnabled')
        .mockReturnValue(serviceAccountsEnabled);

      await plugin.start(coreStart, {
        spaces: undefined,
        agentBuilder: { agents: { ensure: jest.fn() } },
        workflowsExtensions: { initManagedWorkflowsClient: jest.fn() },
        proposals: { getProposalsService: jest.fn().mockReturnValue({}) },
        agenticInvestigations: { getImpactClient: jest.fn() },
        inference: {},
      } as never);

      if (serviceAccountsEnabled) {
        expect(() => context.assertStarted()).not.toThrow();
      } else {
        expect(() => context.assertStarted()).toThrow('AlertZero has not finished starting');
      }
      plugin.stop();
      getStepDefinitions.mockRestore();
    });

    it('ensures the thin agent in the default space', async () => {
      const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
      const coreStart = coreMock.createStart();
      jest.spyOn(coreStart.security.serviceAccounts, 'isEnabled').mockReturnValue(true);
      const agentBuilder = { agents: { ensure: jest.fn() } };

      await plugin.start(coreStart, {
        spaces: undefined,
        workflowsExtensions: { initManagedWorkflowsClient: jest.fn() },
        agentBuilder,
        proposals: { getProposalsService: jest.fn().mockReturnValue({}) },
        agenticInvestigations: {
          getImpactClient: jest.fn(),
        },
        inference: {},
      } as never);

      expect(ensureAgentSafe).toHaveBeenCalledWith(
        expect.objectContaining({
          agentBuilder,
          spaceId: DEFAULT_SPACE_ID,
        })
      );
    });
  });
});

describe('AlertZeroPlugin Hunt handoff sweeper', () => {
  const setupEnabled = () => {
    const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: true })));
    const registerTaskDefinitions = jest.fn();
    plugin.setup(
      coreMock.createSetup() as never,
      {
        features: { registerKibanaFeature: jest.fn() },
        workflowsExtensions: {
          registerManagedWorkflowOwner: jest.fn(),
          registerStepDefinition: jest.fn(),
        },
        taskManager: { registerTaskDefinitions },
        workflowsManagement: { management: { registerExecutionLabelNamespace: jest.fn() } },
      } as never
    );
    return { plugin, registerTaskDefinitions };
  };

  it('registers the sweeper task definition when enabled', () => {
    const { registerTaskDefinitions } = setupEnabled();

    expect(registerTaskDefinitions).toHaveBeenCalledWith({
      'alertzero:hunt_handoff_sweeper': expect.objectContaining({
        title: expect.any(String),
        timeout: '2m',
        createTaskRunner: expect.any(Function),
      }),
    });
  });

  it('does not register it when disabled', () => {
    const plugin = new AlertZeroPlugin(createContext(createConfig({ enabled: false })));
    const registerTaskDefinitions = jest.fn();

    plugin.setup(
      coreMock.createSetup() as never,
      {
        features: { registerKibanaFeature: jest.fn() },
        workflowsExtensions: {},
        taskManager: { registerTaskDefinitions },
        workflowsManagement: undefined,
      } as never
    );

    expect(registerTaskDefinitions).not.toHaveBeenCalled();
  });

  it('schedules the task at start without blocking it, and survives a scheduling failure', async () => {
    const { plugin } = setupEnabled();
    const ensureScheduled = jest.fn().mockRejectedValue(new Error('scheduling failed'));

    expect(() =>
      plugin.start(coreMock.createStart(), { taskManager: { ensureScheduled } } as never)
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'alertzero-hunt-handoff-sweeper',
        taskType: 'alertzero:hunt_handoff_sweeper',
        schedule: { interval: '5m' },
      })
    );
  });
});
