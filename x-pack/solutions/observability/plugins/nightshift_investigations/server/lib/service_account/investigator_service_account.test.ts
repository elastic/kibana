/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID,
  NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { NonTerminalExecutionStatuses } from '@kbn/workflows';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { createAgentNotFoundError } from '@kbn/agent-builder-common';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import type { LockManagerService } from '@kbn/lock-manager';
import { NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER } from '../managed_workflows/constants';
import { OBSERVABILITY_NIGHTSHIFT_SET_UP } from '@kbn/management-settings-ids';
import { of } from 'rxjs';
import { nightshiftSpaceGate } from '../assert_nightshift_space';
import { BOUND_WORKFLOW_IDS } from './bound_workflows';
import { getBoundInvestigationWorkflowId } from './constants';
import { createInvestigatorServiceAccountService } from './investigator_service_account';

const request = {} as KibanaRequest;
// Nightshift only sets up the default space; every other space is refused.
const SPACE_ID = 'default';
// Serverless (UIAM) assigns opaque ids; nothing may derive them from the account names.
const AGENT_ACCOUNT = 'uiam-sa-7f3c2a';
const AUTOMATIONS_ACCOUNT = 'uiam-sa-91be04';
const IDS = { agent: AGENT_ACCOUNT, automations: AUTOMATIONS_ACCOUNT };
const AVAILABILITY: AgentAvailabilityConfig = {
  handler: async () => ({ status: 'available' }),
  cacheMode: 'global',
};
const ENTRY_POINT_ID = `${NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID}-${SPACE_ID}`;

const setup = ({
  serviceAccountsEnabled = true,
  canManageSecurity = true,
  isServerless = false,
  spaceExists = true,
  runAs = AGENT_ACCOUNT,
  enabled = true,
  installError,
  agentRunAs = AGENT_ACCOUNT,
  assistantEnabled = false,
  automations,
}: {
  serviceAccountsEnabled?: boolean;
  canManageSecurity?: boolean;
  isServerless?: boolean;
  spaceExists?: boolean;
  runAs?: string;
  enabled?: boolean;
  installError?: Error;
  /** The account the installed investigation agent runs as; null for an unbound agent. */
  agentRunAs?: string | null;
  /** Whether the deployment has the assistant agent, which setup binds alongside the investigator. */
  assistantEnabled?: boolean;
  /** Automation saved objects in the space; omit to run without automations. */
  automations?: Array<{ id: string; attributes: Record<string, unknown> }>;
} = {}) => {
  const automationsSoClient = {
    createPointInTimeFinder: jest.fn(() => ({
      async *find() {
        yield { saved_objects: automations ?? [] };
      },
      close: jest.fn(),
    })),
  };
  const esClient = {
    security: {
      hasPrivileges: jest.fn().mockResolvedValue({ has_all_requested: canManageSecurity }),
    },
  };
  const serviceAccounts = {
    isEnabled: jest.fn(() => serviceAccountsEnabled),
    create: jest.fn(),
  };
  // The space's advanced settings, as the internal client the service writes them with sees them.
  const settings = new Map<string, unknown>();
  const asScopedToNamespace = jest.fn(() => ({}));
  const settingsClient = {
    get: jest.fn(async (key: string) => settings.get(key) ?? false),
    set: jest.fn(async (key: string, value: unknown) => {
      settings.set(key, value);
    }),
  };
  const core = {
    security: { serviceAccounts },
    elasticsearch: { client: { asScoped: () => ({ asCurrentUser: esClient }) } },
    savedObjects: { getUnsafeInternalClient: () => ({ asScopedToNamespace }) },
    uiSettings: { asScopedToClient: () => settingsClient },
  } as unknown as CoreStart;
  const state = { enabled, runAs };
  const managedWorkflows = {
    install: installError
      ? jest.fn().mockRejectedValue(installError)
      : jest.fn().mockResolvedValue(undefined),
    uninstall: jest.fn().mockResolvedValue(undefined),
    getWorkflowStatus: jest.fn(async () => ({ installed: true, enabled: state.enabled })),
  };
  const workflowsExtensions = {
    getClient: jest.fn().mockResolvedValue({ managedWorkflows }),
  } as unknown as WorkflowsExtensionsServerPluginStart;
  const getWorkflow = jest.fn(async (_id: string) => ({
    enabled: state.enabled,
    valid: true,
    definition: { settings: { run_as: state.runAs } },
  }));
  const updateWorkflow = jest.fn(
    async (_id: string, patch: { enabled?: boolean; yaml?: string }) => {
      if (patch.enabled !== undefined) state.enabled = patch.enabled;
      return {};
    }
  );
  const getWorkflowExecutions = jest.fn().mockResolvedValue({ total: 0, results: [] });
  const workflowsManagement = {
    management: { getWorkflow, updateWorkflow, getWorkflowExecutions },
  } as unknown as WorkflowsServerPluginSetup;
  const getInstalledWorkflowState = jest.fn(async () => ({
    workflowId: ENTRY_POINT_ID,
    spaceId: SPACE_ID,
    definitionId: NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID,
    templateValues: {
      serviceAccountId: AGENT_ACCOUNT,
      automationsServiceAccountId: AUTOMATIONS_ACCOUNT,
    },
    documentVersion: 1,
  }));
  const getSpace = spaceExists
    ? jest.fn().mockResolvedValue({ id: SPACE_ID })
    : jest.fn().mockRejectedValue(Boom.notFound());
  const spaces = {
    spacesService: { createSpacesClient: () => ({ get: getSpace }) },
  } as unknown as SpacesPluginStart;

  const setServiceAccount = jest.fn().mockResolvedValue(undefined);
  const ensureAgent = jest.fn().mockResolvedValue(undefined);
  const getAgent = jest.fn(async (agentId: string) => ({
    id: agentId,
    ...(agentRunAs ? { service_account_id: agentRunAs } : {}),
  }));
  const hasAgent = jest.fn().mockResolvedValue(true);
  const agentBuilder = {
    agents: {
      ensure: ensureAgent,
      getRegistry: jest.fn().mockResolvedValue({ setServiceAccount, get: getAgent, has: hasAgent }),
    },
  } as unknown as NonNullable<
    ReturnType<
      NonNullable<Parameters<typeof createInvestigatorServiceAccountService>[0]['getAgentBuilder']>
    >
  >;
  const listInstalledWorkflowStates = jest.fn().mockResolvedValue([]);
  const scheduleSourceVolumeTask = jest.fn().mockResolvedValue(undefined);
  const removeSourceVolumeTask = jest.fn().mockResolvedValue(undefined);
  const scheduleDetectionSnapshotTask = jest.fn().mockResolvedValue(undefined);
  const removeDetectionSnapshotTask = jest.fn().mockResolvedValue(undefined);
  const lock = { held: false };
  const withLock = jest.fn(async (_lockId: string, callback: () => Promise<unknown>) => {
    lock.held = true;
    try {
      return await callback();
    } finally {
      lock.held = false;
    }
  });
  const lockManager = { withLock } as unknown as LockManagerService;
  const logger = loggingSystemMock.createLogger();
  const service = createInvestigatorServiceAccountService({
    core,
    workflowsExtensions,
    workflowsManagement,
    getInstalledWorkflowState,
    spaces,
    getAgentBuilder: () => agentBuilder,
    getAgentAvailability: () => AVAILABILITY,
    isAssistantEnabled: () => assistantEnabled,
    getAutomationsSoClient: automations ? () => automationsSoClient as never : undefined,
    lockManager,
    listInstalledWorkflowStates,
    scheduleSourceVolumeTask,
    removeSourceVolumeTask,
    scheduleDetectionSnapshotTask,
    removeDetectionSnapshotTask,
    isUniversalAlertingAvailable: () => true,
    isServerless,
    logger,
  });
  return {
    service,
    state,
    settings,
    settingsClient,
    asScopedToNamespace,
    setServiceAccount,
    ensureAgent,
    getAgent,
    hasAgent,
    esClient,
    serviceAccounts,
    managedWorkflows,
    getWorkflow,
    getWorkflowExecutions,
    updateWorkflow,
    listInstalledWorkflowStates,
    scheduleSourceVolumeTask,
    removeSourceVolumeTask,
    scheduleDetectionSnapshotTask,
    removeDetectionSnapshotTask,
    lock,
    withLock,
    logger,
  };
};

describe('createInvestigatorServiceAccountService', () => {
  it('binds the workflows to the accounts it is given, and keeps the automations account on the entry point', async () => {
    const {
      service,
      serviceAccounts,
      managedWorkflows,
      scheduleSourceVolumeTask,
      scheduleDetectionSnapshotTask,
    } = setup();

    const status = await service.enable(request, SPACE_ID, IDS);

    // The caller finds or creates the accounts; setup only binds them.
    expect(serviceAccounts.create).not.toHaveBeenCalled();
    expect(managedWorkflows.install.mock.calls.map(([, id]) => id)).toEqual([
      ...BOUND_WORKFLOW_IDS,
    ]);
    expect(scheduleSourceVolumeTask).toHaveBeenCalledWith(request);
    expect(scheduleDetectionSnapshotTask).toHaveBeenCalledWith(request);
    for (const [, id, options] of managedWorkflows.install.mock.calls) {
      expect(options).toEqual({
        spaceId: SPACE_ID,
        workflowIdSuffix: SPACE_ID,
        values:
          id === NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID
            ? { serviceAccountId: AGENT_ACCOUNT, automationsServiceAccountId: AUTOMATIONS_ACCOUNT }
            : { serviceAccountId: AGENT_ACCOUNT },
      });
    }
    expect(status).toEqual(
      expect.objectContaining({
        serviceAccountId: AGENT_ACCOUNT,
        role: 'nightshift_agent',
        workflowId: ENTRY_POINT_ID,
        installed: true,
        enabled: true,
        bound: true,
      })
    );
    expect(status.serviceAccounts).toEqual([
      { kind: 'agent', name: 'nightshift_agent', id: AGENT_ACCOUNT, role: 'nightshift_agent' },
      {
        kind: 'automations',
        name: 'nightshift_automations',
        id: AUTOMATIONS_ACCOUNT,
        role: 'nightshift_automations',
      },
    ]);
    expect(status.boundWorkflows).toHaveLength(BOUND_WORKFLOW_IDS.length);
    expect(status.boundWorkflows.every(({ bound }) => bound)).toBe(true);
  });

  it('refuses to set up a space other than the default one', async () => {
    const { service, managedWorkflows, setServiceAccount } = setup();

    await expect(service.enable(request, 'marketing', IDS)).rejects.toThrow(
      /only available in the "default" space/
    );
    expect(setServiceAccount).not.toHaveBeenCalled();
    expect(managedWorkflows.install).not.toHaveBeenCalled();
  });

  it('installs the entry point last, so a failed setup leaves the space reading as not set up', () => {
    expect(BOUND_WORKFLOW_IDS[BOUND_WORKFLOW_IDS.length - 1]).toBe(
      NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID
    );
  });

  it('reports the predefined role names on Serverless', async () => {
    const status = await setup({ isServerless: true }).service.getStatus(request, SPACE_ID);

    expect(status.role).toBe('_nightshift_agent');
    expect(status.serviceAccounts.map(({ role }) => role)).toEqual([
      '_nightshift_agent',
      '_nightshift_automations',
    ]);
  });

  it('pins only the investigation agent to the space agent account when the assistant is off', async () => {
    const { service, setServiceAccount } = setup();

    // The reinforcement agent runs as the agent optimize workflow that starts it, so it stays unbound.
    await service.enable(request, SPACE_ID, IDS);

    expect(setServiceAccount.mock.calls).toEqual([['nightshift.investigation', AGENT_ACCOUNT]]);
  });

  // The assistant is the agent users pick in the UI and it runs the investigator's tools,
  // connectors and sandbox, so an unbound one would run that surface as the caller.
  it('pins the assistant agent too when it is enabled', async () => {
    const { service, setServiceAccount } = setup({ assistantEnabled: true });

    await service.enable(request, SPACE_ID, IDS);

    expect(setServiceAccount.mock.calls).toEqual([
      ['nightshift.investigation', AGENT_ACCOUNT],
      ['nightshift.assistant', AGENT_ACCOUNT],
    ]);
  });

  it('installs the investigation agent in the space before pinning it', async () => {
    const { service, ensureAgent, setServiceAccount } = setup();

    await service.enable(request, SPACE_ID, IDS);

    expect(ensureAgent.mock.calls.map(([{ spaceId, agent }]) => [spaceId, agent.id])).toEqual([
      [SPACE_ID, 'nightshift.investigation'],
    ]);
    expect(ensureAgent.mock.invocationCallOrder[0]).toBeLessThan(
      setServiceAccount.mock.invocationCallOrder[0]
    );
  });

  it('installs the assistant agent in the space before pinning it', async () => {
    const { service, ensureAgent, setServiceAccount } = setup({ assistantEnabled: true });

    await service.enable(request, SPACE_ID, IDS);

    expect(ensureAgent.mock.calls.map(([{ spaceId, agent }]) => [spaceId, agent.id])).toEqual([
      [SPACE_ID, 'nightshift.investigation'],
      [SPACE_ID, 'nightshift.assistant'],
    ]);
    expect(ensureAgent.mock.invocationCallOrder[1]).toBeLessThan(
      setServiceAccount.mock.invocationCallOrder[0]
    );
  });

  it('pins the agent before installing any workflow, so a failed pin leaves the space not set up', async () => {
    const { service, setServiceAccount, managedWorkflows } = setup();
    setServiceAccount.mockRejectedValue(Boom.forbidden('no'));

    await expect(service.enable(request, SPACE_ID, IDS)).rejects.toThrow('no');
    expect(managedWorkflows.install).not.toHaveBeenCalled();
  });

  it('waits for a just-installed agent to become visible before pinning it', async () => {
    const { service, setServiceAccount } = setup();
    setServiceAccount.mockRejectedValueOnce(
      createAgentNotFoundError({ agentId: 'nightshift.investigation' })
    );

    await service.enable(request, SPACE_ID, IDS);

    expect(setServiceAccount.mock.calls).toEqual([
      ['nightshift.investigation', AGENT_ACCOUNT],
      ['nightshift.investigation', AGENT_ACCOUNT],
    ]);
  });

  it('fails setup when pinning an agent fails for another reason', async () => {
    const { service, setServiceAccount } = setup();
    setServiceAccount.mockRejectedValue(Boom.forbidden('no'));

    await expect(service.enable(request, SPACE_ID, IDS)).rejects.toThrow('no');
    expect(setServiceAccount).toHaveBeenCalledTimes(1);
  });

  it('turns a disabled entry point back on, and the failure sweep that installs disabled', async () => {
    const { service, updateWorkflow } = setup({ enabled: false });

    await expect(service.enable(request, SPACE_ID, IDS)).resolves.toMatchObject({ enabled: true });
    expect(updateWorkflow).toHaveBeenCalledWith(
      ENTRY_POINT_ID,
      { enabled: true },
      SPACE_ID,
      request
    );
    expect(updateWorkflow).toHaveBeenCalledWith(
      `${NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID}-${SPACE_ID}`,
      { enabled: true },
      SPACE_ID,
      request
    );
  });

  it('removes the legacy per-space failure sweep once the bound workflows are installed', async () => {
    const { service, managedWorkflows } = setup();

    await service.enable(request, SPACE_ID, IDS);
    expect(managedWorkflows.uninstall).toHaveBeenCalledWith(
      NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER,
      NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
      { spaceId: SPACE_ID, workflowIdSuffix: SPACE_ID }
    );
    expect(managedWorkflows.uninstall.mock.invocationCallOrder[0]).toBeGreaterThan(
      Math.max(...managedWorkflows.install.mock.invocationCallOrder)
    );
  });

  it('completes setup when the legacy failure sweep cannot be removed', async () => {
    const { service, managedWorkflows } = setup();
    managedWorkflows.uninstall.mockRejectedValueOnce(new Error('denied'));

    await expect(service.enable(request, SPACE_ID, IDS)).resolves.toMatchObject({ enabled: true });
  });

  it('refuses callers without manage_security before writing anything', async () => {
    const { service, managedWorkflows } = setup({ canManageSecurity: false });

    await expect(service.enable(request, SPACE_ID, IDS)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    expect(managedWorkflows.install).not.toHaveBeenCalled();
  });

  it('refuses a space that does not exist before writing anything', async () => {
    const { service, managedWorkflows } = setup({ spaceExists: false });

    await expect(service.enable(request, SPACE_ID, IDS)).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
    expect(managedWorkflows.install).not.toHaveBeenCalled();
  });

  it('refuses when service accounts are disabled', async () => {
    const { service } = setup({ serviceAccountsEnabled: false });

    await expect(service.enable(request, SPACE_ID, IDS)).rejects.toMatchObject({
      output: { statusCode: 400 },
    });
  });

  it('names the workflow whose install failed', async () => {
    const { service, managedWorkflows } = setup({ installError: new Error('boom') });

    await expect(service.enable(request, SPACE_ID, IDS)).rejects.toThrow(
      `Installing workflow [${BOUND_WORKFLOW_IDS[0]}] failed`
    );
    expect(managedWorkflows.install).toHaveBeenCalledTimes(1);
  });

  it('fails when a workflow did not end up bound to the given agent account', async () => {
    const { service } = setup({ runAs: 'uiam-sa-someone-else' });

    await expect(service.enable(request, SPACE_ID, IDS)).rejects.toThrow(
      /runs as uiam-sa-someone-else/
    );
  });

  it('runs concurrent setups of one space one after another', async () => {
    const { service, managedWorkflows } = setup();
    let active = 0;
    let maxActive = 0;
    managedWorkflows.install.mockImplementation(async () => {
      maxActive = Math.max(maxActive, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
    });

    await Promise.all([
      service.enable(request, SPACE_ID, IDS),
      service.enable(request, SPACE_ID, IDS),
    ]);

    expect(maxActive).toBe(1);
    expect(managedWorkflows.install).toHaveBeenCalledTimes(2 * BOUND_WORKFLOW_IDS.length);
  });

  it('reads the space account from its entry point', async () => {
    await expect(
      setup({ runAs: 'kibana/nightshift_agent' }).service.getStatus(request, SPACE_ID)
    ).resolves.toMatchObject({ serviceAccountId: 'kibana/nightshift_agent', bound: true });
  });

  it('reports whether the caller may modify bound workflows', async () => {
    await expect(setup().service.getStatus(request, SPACE_ID)).resolves.toMatchObject({
      canModifyBoundWorkflows: true,
    });
    await expect(
      setup({ canManageSecurity: false }).service.getStatus(request, SPACE_ID)
    ).resolves.toMatchObject({ canModifyBoundWorkflows: false });
  });

  it('records in the space setting whether it is set up, so pages can tell without a request', async () => {
    const { service, state, settings, settingsClient, asScopedToNamespace } = setup();

    await service.getStatus(request, SPACE_ID);
    expect(settings.get(OBSERVABILITY_NIGHTSHIFT_SET_UP)).toBe(true);
    expect(asScopedToNamespace).toHaveBeenCalledWith(SPACE_ID);

    await service.getStatus(request, SPACE_ID);
    expect(settingsClient.set).toHaveBeenCalledTimes(1);

    state.enabled = false;
    await service.getStatus(request, SPACE_ID);
    expect(settings.get(OBSERVABILITY_NIGHTSHIFT_SET_UP)).toBe(false);
  });

  describe('in a space other than the default one', () => {
    afterEach(() => nightshiftSpaceGate.followMultiSpaceFlag(of(false)));

    it.each([
      // Earlier builds could set other spaces up; Nightshift doesn't run there without the flag.
      ['records it as not set up without multi-space, even with an old setup in it', false, false],
      ['records it as set up with multi-space', true, true],
    ])('%s', async (_label, multiSpaceEnabled, expected) => {
      nightshiftSpaceGate.followMultiSpaceFlag(of(multiSpaceEnabled));
      const { service, settings } = setup();

      await service.getStatus(request, 'team-a');

      expect(settings.get(OBSERVABILITY_NIGHTSHIFT_SET_UP) ?? false).toBe(expected);
    });
  });

  it('keeps the space setting when the entry point cannot be read', async () => {
    const { service, settings, getWorkflow } = setup();
    await service.getStatus(request, SPACE_ID);
    getWorkflow.mockRejectedValue(new Error('Request timed out'));

    await expect(service.getStatus(request, SPACE_ID)).resolves.toMatchObject({ bound: false });

    expect(settings.get(OBSERVABILITY_NIGHTSHIFT_SET_UP)).toBe(true);
  });

  it('still reports the status when the space setting cannot be written', async () => {
    const { service, settingsClient, logger } = setup();
    settingsClient.set.mockRejectedValueOnce(new Error('Forbidden'));

    await expect(service.getStatus(request, SPACE_ID)).resolves.toMatchObject({ bound: true });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Forbidden'));
  });

  it('unbinds the investigation agent on disable, before uninstalling anything', async () => {
    const { service, setServiceAccount, managedWorkflows } = setup();

    await service.disable(request, SPACE_ID);

    expect(setServiceAccount.mock.calls).toEqual([['nightshift.investigation', null]]);
    expect(setServiceAccount.mock.invocationCallOrder[0]).toBeLessThan(
      managedWorkflows.uninstall.mock.invocationCallOrder[0]
    );
  });

  it.each([0, BOUND_WORKFLOW_IDS.length - 1])(
    'rejects disable without changing anything when bound workflow %i has an active execution',
    async (activeIndex) => {
      const { service, getWorkflowExecutions, setServiceAccount, managedWorkflows } = setup();
      for (let index = 0; index < activeIndex; index++) {
        getWorkflowExecutions.mockResolvedValueOnce({ total: 0, results: [] });
      }
      getWorkflowExecutions.mockResolvedValueOnce({ total: 1, results: [{ id: 'execution' }] });

      await expect(service.disable(request, SPACE_ID)).rejects.toMatchObject({
        message: expect.stringContaining('while investigations or related workflows are running'),
        output: { statusCode: 400 },
      });
      expect(getWorkflowExecutions).toHaveBeenCalledWith(
        {
          workflowId: `${BOUND_WORKFLOW_IDS[activeIndex]}-${SPACE_ID}`,
          statuses: [...NonTerminalExecutionStatuses],
          size: 1,
          request,
        },
        SPACE_ID
      );
      expect(setServiceAccount).not.toHaveBeenCalled();
      expect(managedWorkflows.uninstall).not.toHaveBeenCalled();
      await expect(service.getStatus(request, SPACE_ID)).resolves.toMatchObject({ bound: true });
    }
  );

  it('leaves the setup unchanged when checking executions fails', async () => {
    const { service, getWorkflowExecutions, setServiceAccount, managedWorkflows } = setup();
    getWorkflowExecutions.mockRejectedValue(new Error('execution search failed'));

    await expect(service.disable(request, SPACE_ID)).rejects.toThrow('execution search failed');
    expect(setServiceAccount).not.toHaveBeenCalled();
    expect(managedWorkflows.uninstall).not.toHaveBeenCalled();
  });

  it('unbinds the assistant agent too on disable when it is enabled', async () => {
    const { service, setServiceAccount } = setup({ assistantEnabled: true });

    await service.disable(request, SPACE_ID);

    expect(setServiceAccount.mock.calls).toEqual([
      ['nightshift.investigation', null],
      ['nightshift.assistant', null],
    ]);
  });

  it('keeps the workflows when unbinding the agent fails on disable', async () => {
    const { service, setServiceAccount, managedWorkflows } = setup();
    setServiceAccount.mockRejectedValue(Boom.forbidden('no'));

    await expect(service.disable(request, SPACE_ID)).rejects.toThrow('no');
    expect(managedWorkflows.uninstall).not.toHaveBeenCalled();
  });

  it('leaves an agent that is not installed alone on disable', async () => {
    const missing = setup();
    missing.hasAgent.mockResolvedValue(false);

    await missing.service.disable(request, SPACE_ID);

    expect(missing.setServiceAccount).not.toHaveBeenCalled();
    expect(missing.managedWorkflows.uninstall).toHaveBeenCalledTimes(BOUND_WORKFLOW_IDS.length);
  });

  // The agent reports itself unavailable while the space's entry point is disabled, and that is
  // exactly a space an admin removes the setup from.
  it('unbinds the agent on disable without checking that it is runnable', async () => {
    const { service, getAgent, setServiceAccount } = setup();

    await service.disable(request, SPACE_ID);

    expect(getAgent).not.toHaveBeenCalled();
    expect(setServiceAccount.mock.calls).toEqual([['nightshift.investigation', null]]);
  });

  // Uninstalling without unbinding would leave the space reading as removed while the agent stays
  // pinned, and running as that account again the moment service accounts come back.
  it('refuses to disable an installed agent while service accounts are disabled, before uninstalling anything', async () => {
    const { service, setServiceAccount, managedWorkflows } = setup({
      serviceAccountsEnabled: false,
    });

    await expect(service.disable(request, SPACE_ID)).rejects.toMatchObject({
      output: { statusCode: 400 },
    });
    expect(setServiceAccount).not.toHaveBeenCalled();
    expect(managedWorkflows.uninstall).not.toHaveBeenCalled();
  });

  // Nothing can hold a binding there, so the teardown must not depend on service accounts.
  it('tears a space down with service accounts disabled when the agent is not installed', async () => {
    const { service, hasAgent, setServiceAccount, managedWorkflows } = setup({
      serviceAccountsEnabled: false,
    });
    hasAgent.mockResolvedValue(false);

    await service.disable(request, SPACE_ID);

    expect(setServiceAccount).not.toHaveBeenCalled();
    expect(managedWorkflows.uninstall).toHaveBeenCalledTimes(BOUND_WORKFLOW_IDS.length);
  });

  it('uninstalls every bound workflow on disable, entry point first', async () => {
    const { service, managedWorkflows } = setup();

    await service.disable(request, SPACE_ID);

    expect(managedWorkflows.uninstall.mock.calls.map(([, id]) => id)).toEqual(
      [...BOUND_WORKFLOW_IDS].reverse()
    );
  });

  it('removes the telemetry tasks once the last space is disabled', async () => {
    const {
      service,
      managedWorkflows,
      listInstalledWorkflowStates,
      scheduleSourceVolumeTask,
      removeSourceVolumeTask,
      removeDetectionSnapshotTask,
    } = setup();
    listInstalledWorkflowStates.mockResolvedValue([
      { workflowId: 'other-workflow-marketing', spaceId: 'marketing' },
    ]);

    await service.disable(request, SPACE_ID);

    expect(removeSourceVolumeTask).toHaveBeenCalledTimes(1);
    expect(removeDetectionSnapshotTask).toHaveBeenCalledTimes(1);
    expect(scheduleSourceVolumeTask).not.toHaveBeenCalled();
    expect(removeSourceVolumeTask.mock.invocationCallOrder[0]).toBeGreaterThan(
      Math.max(...managedWorkflows.uninstall.mock.invocationCallOrder)
    );
  });

  it('keeps the source volume task while another space is set up', async () => {
    const { service, listInstalledWorkflowStates, removeSourceVolumeTask } = setup();
    listInstalledWorkflowStates.mockResolvedValue([
      { workflowId: getBoundInvestigationWorkflowId('marketing'), spaceId: 'marketing' },
    ]);

    await service.disable(request, SPACE_ID);

    expect(removeSourceVolumeTask).not.toHaveBeenCalled();
  });

  it('holds the lifecycle lock only around the telemetry task steps', async () => {
    const {
      service,
      managedWorkflows,
      lock,
      listInstalledWorkflowStates,
      scheduleSourceVolumeTask,
      removeSourceVolumeTask,
    } = setup();
    const heldAt: Record<string, boolean> = {};
    managedWorkflows.install.mockImplementation(async () => {
      heldAt.install = lock.held;
    });
    managedWorkflows.uninstall.mockImplementation(async () => {
      heldAt.uninstall = lock.held;
    });
    scheduleSourceVolumeTask.mockImplementation(async () => {
      heldAt.schedule = lock.held;
    });
    listInstalledWorkflowStates.mockImplementation(async () => {
      heldAt.check = lock.held;
      return [];
    });
    removeSourceVolumeTask.mockImplementation(async () => {
      heldAt.remove = lock.held;
    });

    await service.enable(request, SPACE_ID, IDS);
    await service.disable(request, SPACE_ID);

    expect(heldAt).toEqual({
      install: false,
      schedule: true,
      uninstall: false,
      check: true,
      remove: true,
    });
  });

  it('holds the lifecycle lock until every telemetry task removal settles', async () => {
    const {
      service,
      lock,
      listInstalledWorkflowStates,
      removeSourceVolumeTask,
      removeDetectionSnapshotTask,
    } = setup();
    listInstalledWorkflowStates.mockResolvedValue([]);
    removeSourceVolumeTask.mockRejectedValue(new Error('task index unavailable'));
    let heldWhenRemovalSettled: boolean | undefined;
    const slowRemoval = new Promise<void>((resolve) => setImmediate(resolve)).then(() => {
      heldWhenRemovalSettled = lock.held;
    });
    removeDetectionSnapshotTask.mockReturnValue(slowRemoval);

    await service.disable(request, SPACE_ID);
    await slowRemoval;

    expect(heldWhenRemovalSettled).toBe(true);
  });

  it('logs every telemetry task change that fails', async () => {
    const { service, logger, scheduleSourceVolumeTask, scheduleDetectionSnapshotTask } = setup();
    scheduleSourceVolumeTask.mockRejectedValue(new Error('source volume failure'));
    scheduleDetectionSnapshotTask.mockRejectedValue(new Error('detection snapshot failure'));

    await service.enable(request, SPACE_ID, IDS);

    expect(logger.error).toHaveBeenCalledWith(
      'Failed to schedule the telemetry tasks: source volume failure; detection snapshot failure'
    );
  });

  it('continues setup and teardown when the telemetry task cannot be changed', async () => {
    const {
      service,
      managedWorkflows,
      withLock,
      scheduleSourceVolumeTask,
      removeSourceVolumeTask,
    } = setup();
    withLock.mockRejectedValue(new Error('lock index unavailable'));

    await service.enable(request, SPACE_ID, IDS);
    await service.disable(request, SPACE_ID);

    expect(managedWorkflows.install).toHaveBeenCalled();
    expect(managedWorkflows.uninstall).toHaveBeenCalled();
    expect(scheduleSourceVolumeTask).not.toHaveBeenCalled();
    expect(removeSourceVolumeTask).not.toHaveBeenCalled();
  });

  it('refuses to disable a space the caller cannot access', async () => {
    const { service, managedWorkflows } = setup({ spaceExists: false });

    await expect(service.disable(request, SPACE_ID)).rejects.toThrow(
      `Space [${SPACE_ID}] does not exist.`
    );
    expect(managedWorkflows.uninstall).not.toHaveBeenCalled();
  });

  it('refuses to disable without manage_security', async () => {
    const { service, managedWorkflows } = setup({ canManageSecurity: false });

    await expect(service.disable(request, SPACE_ID)).rejects.toThrow(/manage_security/);
    expect(managedWorkflows.uninstall).not.toHaveBeenCalled();
  });

  describe('automations', () => {
    const automation = (id: string) => ({
      id,
      attributes: {
        name: id,
        automationType: 'custom',
        isEnabled: true,
        workflowId: `wf-${id}`,
        trigger: { rows: [{ kind: 'alert' }] },
        execution: {},
        completions: [],
        runtime: {},
      },
    });

    it('binds existing automations to the automations account on setup', async () => {
      const { service, getWorkflow, updateWorkflow } = setup({
        automations: [automation('a-1'), automation('a-2')],
      });
      getWorkflow.mockImplementation(async (id: string) =>
        id === 'wf-a-2'
          ? {
              enabled: true,
              valid: true,
              definition: { settings: { run_as: AUTOMATIONS_ACCOUNT } },
            }
          : { enabled: true, valid: true, definition: { settings: { run_as: AGENT_ACCOUNT } } }
      );

      await service.enable(request, SPACE_ID, IDS);

      // a-2 is already bound; only a-1 is rewritten.
      expect(updateWorkflow).toHaveBeenCalledTimes(1);
      expect(updateWorkflow).toHaveBeenCalledWith(
        'wf-a-1',
        { yaml: expect.stringContaining(`run_as: ${AUTOMATIONS_ACCOUNT}`) },
        SPACE_ID,
        request
      );
    });

    it('keeps setting the space up when an automation cannot be bound, and reports it', async () => {
      const { service, updateWorkflow } = setup({
        automations: [automation('a-1'), automation('a-2')],
      });
      updateWorkflow.mockImplementation(async (workflowId: string) => {
        if (workflowId === 'wf-a-1') throw new Error('invalid');
        return {};
      });

      await expect(service.enable(request, SPACE_ID, IDS)).resolves.toMatchObject({
        bound: true,
        unboundAutomations: [{ id: 'a-1', name: 'a-1', error: 'invalid' }],
      });
    });

    it('reports no unbound automations when every one of them binds', async () => {
      const { service } = setup({ automations: [automation('a-1')] });

      await expect(service.enable(request, SPACE_ID, IDS)).resolves.not.toHaveProperty(
        'unboundAutomations'
      );
    });

    it('runs automations as the automations account', async () => {
      const { service } = setup();

      await expect(service.resolveAutomationRunAs(request, SPACE_ID)).resolves.toBe(
        AUTOMATIONS_ACCOUNT
      );
    });

    it('leaves automations unbound while service accounts are off', async () => {
      const { service, esClient } = setup({ serviceAccountsEnabled: false });

      await expect(service.resolveAutomationRunAs(request, SPACE_ID)).resolves.toBeUndefined();
      expect(esClient.security.hasPrivileges).not.toHaveBeenCalled();
    });

    it('refuses automations in a space that is not set up', async () => {
      const { service } = setup({ runAs: '' });

      await expect(service.resolveAutomationRunAs(request, SPACE_ID)).rejects.toMatchObject({
        output: { statusCode: 400 },
      });
    });

    it('refuses callers without manage_security', async () => {
      const { service } = setup({ canManageSecurity: false });

      await expect(service.resolveAutomationRunAs(request, SPACE_ID)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
    });
  });
});
