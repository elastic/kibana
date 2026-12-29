/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import Boom from '@hapi/boom';
import pRetry, { AbortError } from 'p-retry';
import { parse as parseYaml } from 'yaml';
import type {
  CoreStart,
  KibanaRequest,
  Logger,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { isAgentNotFoundError } from '@kbn/agent-builder-common';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import { isLockAcquisitionError, type LockManagerService } from '@kbn/lock-manager';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { NonTerminalExecutionStatuses } from '@kbn/workflows';
import {
  NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID,
  NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import {
  getNightshiftRoleName,
  getNightshiftServiceAccountName,
  NIGHTSHIFT_SERVICE_ACCOUNT_KINDS,
  type NightshiftServiceAccountIds,
} from '@kbn/nightshift-shared';
import type {
  InvestigatorServiceAccountStatus,
  NightshiftBoundWorkflowStatus,
  NightshiftServiceAccountInfo,
  NightshiftUnboundAutomation,
} from '../../../common';
import type { NightshiftInvestigationsStartDeps } from '../../types';
import {
  isNightshiftSetUp,
  NIGHTSHIFT_ASSISTANT_AGENT_ID,
  NIGHTSHIFT_INVESTIGATION_AGENT_ID,
} from '../../../common';
import { installAssistantAgent } from '../install_assistant_agent';
import { installInvestigationAgent } from '../install_investigation_agent';
import { assertNightshiftSpace, nightshiftSpaceGate } from '../assert_nightshift_space';
import { NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER } from '../managed_workflows/constants';
import { BOUND_WORKFLOW_IDS, type BoundWorkflowId } from './bound_workflows';
import { recordNightshiftSetUp } from './nightshift_set_up_setting';
import {
  AUTOMATIONS_SERVICE_ACCOUNT_ID_VALUE,
  getBoundInvestigationWorkflowId,
  isEntryPointReady,
} from './constants';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import { generateWorkflowYaml } from '../automations/generate_workflow_yaml';
import type { NightshiftAutomationAttributes } from '../automations/types';
import { getWorkflowsManagementUnavailableMessage } from '../../routes/error_messages';

type PluginScopedManagedWorkflows = Awaited<
  ReturnType<WorkflowsExtensionsServerPluginStart['initManagedWorkflowsClient']>
>;

interface Deps {
  core: CoreStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart;
  workflowsManagement?: WorkflowsServerPluginSetup;
  /** Reads the template values a bound workflow was installed with. */
  getInstalledWorkflowState?: PluginScopedManagedWorkflows['getInstalledWorkflowState'];
  spaces?: SpacesPluginStart;
  /** Binds the investigation agent to the space's agent account; Agent Builder starts after us. */
  getAgentBuilder?: () => NightshiftInvestigationsStartDeps['agentBuilder'] | undefined;
  /** Where the investigation agent is available when setup has to install it. */
  getAgentAvailability: () => AgentAvailabilityConfig;
  /** Whether the assistant agent exists in this deployment, so setup binds it too. */
  isAssistantEnabled: () => boolean;
  /** Automations are hidden saved objects; this client can read and write them. */
  getAutomationsSoClient?: (request: KibanaRequest, spaceId: string) => SavedObjectsClientContract;
  lockManager: LockManagerService;
  listInstalledWorkflowStates: PluginScopedManagedWorkflows['listInstalledWorkflowStates'];
  scheduleSourceVolumeTask: (request: KibanaRequest) => Promise<void>;
  removeSourceVolumeTask: () => Promise<void>;
  scheduleDetectionSnapshotTask: (request: KibanaRequest) => Promise<void>;
  removeDetectionSnapshotTask: () => Promise<void>;
  isUniversalAlertingAvailable: () => boolean;
  /** Serverless accounts hold the `_`-prefixed predefined roles. */
  isServerless: boolean;
  logger: Logger;
}

/** Matches the wait `nightshift.ensureInvestigationAgent` uses for a just-installed agent. */
const AGENT_VISIBILITY_RETRY_OPTIONS = { retries: 9, factor: 1, minTimeout: 300 } as const;
// Guards every telemetry task; renaming it would break exclusion with nodes still on the old id.
const TASK_LIFECYCLE_LOCK_ID = 'nightshift-source-volume-task-lifecycle';
const TASK_LIFECYCLE_LOCK_RETRY_OPTIONS = {
  retries: 120,
  factor: 1,
  minTimeout: 500,
  maxTimeout: 500,
} as const;

const getStatusCode = (error: unknown): number | undefined => {
  if (Boom.isBoom(error)) return error.output.statusCode;
  const { statusCode, meta } = (error ?? {}) as {
    statusCode?: number;
    meta?: { statusCode?: number };
  };
  return statusCode ?? meta?.statusCode;
};

/** `settings.run_as` of a workflow's YAML, for a workflow whose definition failed validation. */
const readRunAs = (yaml: string | undefined): string | undefined => {
  if (!yaml) return undefined;
  try {
    const runAs = parseYaml(yaml)?.settings?.run_as;
    return typeof runAs === 'string' ? runAs : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Sets Nightshift up in a space: installs the space's workflows bound to the deployment's
 * Nightshift service accounts. The caller finds or creates the accounts first
 * (`ensureNightshiftServiceAccounts`) and passes their ids, which only the service accounts backend
 * assigns. Investigations do not depend on it yet.
 */
export const createInvestigatorServiceAccountService = ({
  core,
  workflowsExtensions,
  workflowsManagement,
  getInstalledWorkflowState,
  spaces,
  getAgentBuilder,
  getAgentAvailability,
  isAssistantEnabled,
  getAutomationsSoClient,
  lockManager,
  listInstalledWorkflowStates,
  scheduleSourceVolumeTask,
  removeSourceVolumeTask,
  scheduleDetectionSnapshotTask,
  removeDetectionSnapshotTask,
  isUniversalAlertingAvailable,
  isServerless,
  logger,
}: Deps) => {
  const withTaskLifecycleLock = <T>(callback: () => Promise<T>): Promise<T> =>
    pRetry(
      () =>
        lockManager.withLock(TASK_LIFECYCLE_LOCK_ID, callback).catch((error) => {
          throw isLockAcquisitionError(error) ? error : new AbortError(error);
        }),
      TASK_LIFECYCLE_LOCK_RETRY_OPTIONS
    );

  const getServiceAccounts = (
    ids: Partial<NightshiftServiceAccountIds>
  ): NightshiftServiceAccountInfo[] =>
    NIGHTSHIFT_SERVICE_ACCOUNT_KINDS.map((kind) => ({
      kind,
      name: getNightshiftServiceAccountName(kind),
      id: ids[kind] ?? null,
      role: getNightshiftRoleName(kind, { isServerless }),
    }));

  /** The automations account the space was set up with, from its entry point's template values. */
  const readAutomationsServiceAccountId = async (spaceId: string): Promise<string | undefined> => {
    if (!getInstalledWorkflowState) return undefined;
    try {
      const state = await getInstalledWorkflowState(
        getBoundInvestigationWorkflowId(spaceId),
        spaceId
      );
      const id = state?.templateValues?.[AUTOMATIONS_SERVICE_ACCOUNT_ID_VALUE];
      return typeof id === 'string' && id.length > 0 ? id : undefined;
    } catch (error) {
      logger.debug(`Could not read the nightshift setup of space [${spaceId}]: ${error}`);
      return undefined;
    }
  };

  const canManageSecurity = async (request: KibanaRequest): Promise<boolean> => {
    const { has_all_requested: allowed } = await core.elasticsearch.client
      .asScoped(request)
      .asCurrentUser.security.hasPrivileges({ cluster: ['manage_security'] });
    return allowed;
  };

  // Setups of one space run one after another, so two clicks cannot interleave their installs.
  const queues = new Map<string, Promise<unknown>>();

  /** `readFailed`: the workflow is installed but could not be read, so its `runAs` is unknown. */
  const getBoundWorkflowStatus = async (
    request: KibanaRequest,
    spaceId: string,
    id: BoundWorkflowId
  ): Promise<Omit<NightshiftBoundWorkflowStatus, 'bound'> & { readFailed: boolean }> => {
    const client = await workflowsExtensions.getClient(request);
    const status = await client.managedWorkflows.getWorkflowStatus(
      NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER,
      id,
      { spaceId, workflowIdSuffix: spaceId }
    );
    const workflowId = `${id}-${spaceId}`;
    let readFailed = false;
    const workflow =
      status.installed && workflowsManagement
        ? await workflowsManagement.management
            .getWorkflow(workflowId, spaceId, request)
            .catch((error: unknown) => {
              logger.debug(`Could not read [${workflowId}] in space [${spaceId}]: ${error}`);
              readFailed = true;
              return null;
            })
        : null;
    const runAs = workflow?.definition?.settings?.run_as ?? readRunAs(workflow?.yaml) ?? null;
    return {
      workflowId,
      installed: status.installed,
      enabled: status.enabled,
      runAs,
      valid: workflow?.valid ?? null,
      readFailed,
    };
  };

  const getStatus = async (
    request: KibanaRequest,
    spaceId: string
  ): Promise<InvestigatorServiceAccountStatus> => {
    const workflows = await Promise.all(
      BOUND_WORKFLOW_IDS.map((id) => getBoundWorkflowStatus(request, spaceId, id))
    );
    const entryPoint =
      workflows[BOUND_WORKFLOW_IDS.indexOf(NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID)];
    // The space runs as the account its entry point is bound to; every other bound workflow has
    // to run as that account too.
    const agentServiceAccountId = entryPoint.installed ? entryPoint.runAs : null;
    const boundWorkflows = workflows.map(({ readFailed: _readFailed, ...workflow }) => ({
      ...workflow,
      bound: agentServiceAccountId !== null && workflow.runAs === agentServiceAccountId,
    }));
    const [canModifyBoundWorkflows, automationsServiceAccountId] = await Promise.all([
      canManageSecurity(request).catch(() => false),
      agentServiceAccountId ? readAutomationsServiceAccountId(spaceId) : undefined,
    ]);
    const status: InvestigatorServiceAccountStatus = {
      canModifyBoundWorkflows,
      serviceAccountsEnabled: core.security.serviceAccounts.isEnabled(),
      serviceAccountId: agentServiceAccountId,
      role: getNightshiftRoleName('agent', { isServerless }),
      workflowId: getBoundInvestigationWorkflowId(spaceId),
      installed: entryPoint.installed,
      enabled: entryPoint.enabled,
      bound: agentServiceAccountId !== null,
      serviceAccounts: getServiceAccounts({
        ...(agentServiceAccountId ? { agent: agentServiceAccountId } : {}),
        ...(automationsServiceAccountId ? { automations: automationsServiceAccountId } : {}),
      }),
      boundWorkflows,
    };
    // Enable, disable and every Nightshift page end in a status read, so recording it here keeps
    // the space's setting current, spaces set up before it existed included. Changes made around
    // Nightshift (a failed disable, workflows edited by hand) show up at the next status read.
    // Not recorded when the entry point could not be read, which says nothing about the space.
    // Only spaces Nightshift runs in count (the default space, or every space with
    // `nightshift.multiSpace.enabled`): earlier builds could set others up.
    if (!entryPoint.readFailed) {
      await recordNightshiftSetUp({
        core,
        spaceId,
        isSetUp: (await nightshiftSpaceGate.isSupportedSpace(spaceId)) && isNightshiftSetUp(status),
        logger,
      });
    }
    return status;
  };

  /** Changing or deleting an automation whose workflow is bound to an account needs this. */
  const assertCanModifyBoundAutomations = async (request: KibanaRequest): Promise<void> => {
    if (!(await canManageSecurity(request))) {
      throw Boom.forbidden(
        i18n.translate(
          'xpack.nightshiftInvestigations.serviceAccount.automationsRequireManageSecurity',
          {
            defaultMessage:
              'Automations run as the nightshift automations service account, so changing them requires the {privilege} cluster privilege.',
            values: { privilege: 'manage_security' },
          }
        )
      );
    }
  };

  /**
   * The account an automation's workflow runs as: the automations account the space was set up
   * with, kept on its entry point. Automations then keep running whoever created them. Writing a workflow bound to a service account requires
   * `manage_security` (the workflows plugin enforces it on every create, update and delete), so
   * this refuses callers without it. Returns undefined when service accounts are off: the workflow
   * then runs as its author, as before.
   */
  const resolveAutomationRunAs = async (
    request: KibanaRequest,
    spaceId: string
  ): Promise<string | undefined> => {
    if (!core.security.serviceAccounts.isEnabled()) return undefined;
    const entryPoint = await workflowsManagement?.management
      .getWorkflow(getBoundInvestigationWorkflowId(spaceId), spaceId, request)
      .catch(() => null);
    const automationsServiceAccountId = isEntryPointReady(entryPoint)
      ? await readAutomationsServiceAccountId(spaceId)
      : undefined;
    if (!automationsServiceAccountId) {
      throw Boom.badRequest(
        i18n.translate('xpack.nightshiftInvestigations.serviceAccount.notSetUp', {
          defaultMessage:
            'Nightshift is not set up in this space. An admin must enable its service accounts before automations can run.',
        })
      );
    }
    await assertCanModifyBoundAutomations(request);
    return automationsServiceAccountId;
  };

  /**
   * Binds every automation's workflow in the space to the automations account, as the admin
   * setting the space up, so automations created before setup stop running as their authors. A
   * failure is not fatal: it is logged and returned, so setup can report the automations that
   * still run as their author instead of leaving them unbound silently.
   */
  const bindAutomations = async (
    request: KibanaRequest,
    spaceId: string,
    automationsServiceAccountId: string
  ): Promise<NightshiftUnboundAutomation[]> => {
    const unbound: NightshiftUnboundAutomation[] = [];
    if (!getAutomationsSoClient || !workflowsManagement) return unbound;
    const soClient = getAutomationsSoClient(request, spaceId);
    const finder = soClient.createPointInTimeFinder<NightshiftAutomationAttributes>({
      type: NIGHTSHIFT_AUTOMATION_SO_TYPE,
      perPage: 100,
    });
    try {
      for await (const { saved_objects: automations } of finder.find()) {
        for (const { id, attributes } of automations) {
          if (!attributes.workflowId) continue;
          try {
            const workflow = await workflowsManagement.management.getWorkflow(
              attributes.workflowId,
              spaceId,
              request
            );
            if (workflow?.definition?.settings?.run_as === automationsServiceAccountId) continue;
            await workflowsManagement.management.updateWorkflow(
              attributes.workflowId,
              {
                yaml: generateWorkflowYaml({
                  automationId: id,
                  automation: attributes,
                  serviceAccountId: automationsServiceAccountId,
                  universalAlerts: isUniversalAlertingAvailable(),
                }),
              },
              spaceId,
              request
            );
          } catch (error) {
            logger.warn(
              `Nightshift setup in space [${spaceId}] could not bind automation [${id}] to [${automationsServiceAccountId}]: ${error}`
            );
            unbound.push({
              id,
              ...(attributes.name ? { name: attributes.name } : {}),
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    } finally {
      await finder.close();
    }
    return unbound;
  };

  const assertSpaceExists = async (request: KibanaRequest, spaceId: string): Promise<void> => {
    if (!spaces) return;
    try {
      await spaces.spacesService.createSpacesClient(request).get(spaceId);
    } catch (error) {
      if (getStatusCode(error) === 404) {
        throw Boom.notFound(
          i18n.translate('xpack.nightshiftInvestigations.serviceAccount.spaceNotFound', {
            defaultMessage: 'Space [{spaceId}] does not exist.',
            values: { spaceId },
          })
        );
      }
      throw error;
    }
  };

  const installBoundWorkflows = async (
    request: KibanaRequest,
    spaceId: string,
    serviceAccountIds: NightshiftServiceAccountIds
  ): Promise<void> => {
    // Installing again with a different account (an earlier setup's) rebinds the workflow.
    const client = await workflowsExtensions.getClient(request);
    for (const id of BOUND_WORKFLOW_IDS) {
      try {
        await client.managedWorkflows.install(
          NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER,
          id,
          {
            spaceId,
            workflowIdSuffix: spaceId,
            values: {
              serviceAccountId: serviceAccountIds.agent,
              // Only the entry point keeps the automations account, for automations to run as.
              ...(id === NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID
                ? { [AUTOMATIONS_SERVICE_ACCOUNT_ID_VALUE]: serviceAccountIds.automations }
                : {}),
            },
          }
        );
      } catch (error) {
        logger.error(`Nightshift setup in space [${spaceId}] failed to install [${id}]: ${error}`);
        throw Boom.boomify(error instanceof Error ? error : new Error(String(error)), {
          statusCode: getStatusCode(error) ?? 500,
          message: i18n.translate(
            'xpack.nightshiftInvestigations.serviceAccount.installWorkflowFailed',
            {
              defaultMessage: 'Installing workflow [{id}] failed',
              values: { id },
            }
          ),
        });
      }
    }
  };

  /**
   * Turns bound workflows an admin disabled back on. Installing keeps the enabled state of an
   * installed workflow, so a disabled entry point would otherwise leave the space not set up.
   */
  const enableDisabledWorkflows = async (
    request: KibanaRequest,
    spaceId: string,
    status: InvestigatorServiceAccountStatus
  ): Promise<boolean> => {
    const disabled = status.boundWorkflows.filter(
      ({ installed, enabled }) => installed && enabled === false
    );
    if (!workflowsManagement || disabled.length === 0) return false;
    for (const { workflowId } of disabled) {
      await workflowsManagement.management.updateWorkflow(
        workflowId,
        { enabled: true },
        spaceId,
        request
      );
    }
    return true;
  };

  const assertAllBound = (
    status: InvestigatorServiceAccountStatus,
    spaceId: string,
    agentServiceAccountId: string
  ): void => {
    // A workflow that fails validation here (the Slack thread workflow without the Slack trigger)
    // is reported, not fatal: it starts working once its trigger is registered.
    const invalid = status.boundWorkflows.filter(({ valid }) => valid === false);
    if (invalid.length > 0) {
      logger.warn(
        `Nightshift setup in space [${spaceId}] installed invalid workflows: ${invalid
          .map(({ workflowId }) => workflowId)
          .join(', ')}`
      );
    }
    const unbound = status.boundWorkflows.filter(
      ({ installed, runAs, valid }) =>
        !installed || (runAs !== agentServiceAccountId && valid !== false)
    );
    if (unbound.length > 0) {
      throw Boom.internal(
        `Nightshift setup in space [${spaceId}] did not bind ${unbound
          .map(({ workflowId, runAs }) => `[${workflowId}] (runs as ${runAs ?? 'the caller'})`)
          .join(', ')} to [${agentServiceAccountId}]`
      );
    }
    if (status.enabled !== true) {
      throw Boom.internal(
        `Nightshift setup in space [${spaceId}] left its entry point [${status.workflowId}] disabled`
      );
    }
  };

  /**
   * Pins the Nightshift agents to the space's agent account, so every run of them - a workflow's,
   * a hook's or a user's chat - executes as that account. Core only binds for an authenticated
   * caller with `manage_security`, which `runEnable` has already checked.
   *
   * Both the investigator and the assistant are bound: they share the investigator's tools,
   * connectors and sandbox, and the assistant is the one users pick in the Agent Builder UI, so
   * leaving it unbound would run that same surface as the caller.
   *
   * The decision-tree reinforcement agent stays unbound: only `nightshift.decisionTreeReinforce`
   * runs it, through `agents.runAgent`, which runs it as that step's workflow and never consults a
   * binding. The bound agent optimize workflow already runs as the account, and a direct chat with
   * the reinforcement agent keeps running as its caller.
   */
  const bindAgent = async (
    request: KibanaRequest,
    spaceId: string,
    agentServiceAccountId: string
  ): Promise<void> => {
    const agentBuilder = getAgentBuilder?.();
    if (!agentBuilder) {
      throw Boom.serverUnavailable(
        i18n.translate(
          'xpack.nightshiftInvestigations.serviceAccount.agentBuilderUnavailableBind',
          {
            defaultMessage: 'Agent Builder is not available; cannot bind the agent.',
          }
        )
      );
    }
    const registry = await agentBuilder.agents.getRegistry({ request });
    const availability = getAgentAvailability();
    // The agents are installed lazily, by the onboarding and by the workflows that need them, so a
    // space being set up for the first time may not have them yet.
    await installInvestigationAgent({ agentBuilder, spaceId, availability });
    if (isAssistantEnabled()) {
      await installAssistantAgent({ agentBuilder, spaceId, availability });
    }
    for (const agentId of getBoundAgentIds()) {
      // A just-installed agent is found by a search that may not see it until the next refresh.
      await pRetry(async () => {
        try {
          await registry.setServiceAccount(agentId, agentServiceAccountId);
        } catch (error) {
          throw isAgentNotFoundError(error) ? error : new AbortError(error);
        }
      }, AGENT_VISIBILITY_RETRY_OPTIONS);
      logger.info(
        `Nightshift agent [${agentId}] in space [${spaceId}] runs as service account [${agentServiceAccountId}]`
      );
    }
  };

  /** The agents a space binds, in install order; the assistant only exists when it is enabled. */
  const getBoundAgentIds = (): string[] =>
    isAssistantEnabled()
      ? [NIGHTSHIFT_INVESTIGATION_AGENT_ID, NIGHTSHIFT_ASSISTANT_AGENT_ID]
      : [NIGHTSHIFT_INVESTIGATION_AGENT_ID];

  /**
   * Lets the Nightshift agents run as their callers again; an agent that is not installed is done.
   *
   * `has` and `setServiceAccount` resolve the agent without checking that it is runnable, unlike
   * `get`: the agent reports itself unavailable while the space's entry point is disabled, and a
   * space in that state is exactly one an admin removes the setup from. Unbinding an agent that is
   * bound to nothing writes the agent again, which is harmless and keeps this off the read path of
   * an availability check.
   *
   * Agent Builder refuses every binding change while service accounts are off, so an installed
   * agent - the only one that can still hold a binding - stops the removal there: uninstalling the
   * workflows anyway would leave the space reading as removed while the agent stays pinned, and
   * running as that account again the moment they are turned back on.
   */
  const unbindAgent = async (request: KibanaRequest, spaceId: string): Promise<void> => {
    const agentBuilder = getAgentBuilder?.();
    if (!agentBuilder) {
      throw Boom.serverUnavailable(
        i18n.translate(
          'xpack.nightshiftInvestigations.serviceAccount.agentBuilderUnavailableUnbind',
          {
            defaultMessage: 'Agent Builder is not available; cannot unbind the agent.',
          }
        )
      );
    }
    const registry = await agentBuilder.agents.getRegistry({ request });
    const installed: string[] = [];
    for (const agentId of getBoundAgentIds()) {
      if (await registry.has(agentId)) installed.push(agentId);
    }
    if (installed.length === 0) return;
    if (!core.security.serviceAccounts.isEnabled()) {
      throw Boom.badRequest(
        i18n.translate('xpack.nightshiftInvestigations.serviceAccount.disabledCannotUnbind', {
          defaultMessage:
            'Service accounts are disabled, so the nightshift agents cannot be unbound. Set {setting}: true, then remove the setup.',
          values: { setting: 'xpack.security.serviceAccounts.enabled' },
        })
      );
    }
    for (const agentId of installed) {
      await registry.setServiceAccount(agentId, null);
      logger.info(`Nightshift agent [${agentId}] in space [${spaceId}] runs as its callers again`);
    }
  };

  // The shared task retains the last enabling admin's credentials.
  const hasInstalledNightshiftSpace = async (): Promise<boolean> => {
    const states = await listInstalledWorkflowStates();
    return states.some(
      (state) => state.workflowId === getBoundInvestigationWorkflowId(state.spaceId)
    );
  };

  // Waits for every change before failing, so none outlives the lifecycle lock.
  const settleAll = async (changes: Array<Promise<void>>): Promise<void> => {
    const results = await Promise.allSettled(changes);
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : []
    );
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(failures, failures.map(({ message }) => message).join('; '));
    }
  };

  const scheduleTelemetryTasks = (request: KibanaRequest): Promise<void> =>
    settleAll([scheduleSourceVolumeTask(request), scheduleDetectionSnapshotTask(request)]);

  const removeTelemetryTasksIfUnused = async (): Promise<void> => {
    if (await hasInstalledNightshiftSpace()) {
      return;
    }
    await settleAll([removeSourceVolumeTask(), removeDetectionSnapshotTask()]);
    logger.info('No space has nightshift set up; removed the telemetry tasks');
  };

  /** Removes the per-space sweep of an earlier setup, so it and the bound sweep don't both report. */
  const uninstallLegacyFailureSweep = async (
    request: KibanaRequest,
    spaceId: string
  ): Promise<void> => {
    try {
      const client = await workflowsExtensions.getClient(request);
      await client.managedWorkflows.uninstall(
        NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER,
        NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
        { spaceId, workflowIdSuffix: spaceId }
      );
    } catch (error) {
      logger.warn(
        `Nightshift setup in space [${spaceId}] could not remove the legacy failure sweep: ${error}`
      );
    }
  };

  const runEnable = async (
    request: KibanaRequest,
    spaceId: string,
    serviceAccountIds: NightshiftServiceAccountIds
  ): Promise<InvestigatorServiceAccountStatus> => {
    if (!core.security.serviceAccounts.isEnabled()) {
      throw Boom.badRequest(
        i18n.translate('xpack.nightshiftInvestigations.serviceAccount.disabled', {
          defaultMessage: 'Service accounts are disabled. Set {setting}: true.',
          values: { setting: 'xpack.security.serviceAccounts.enabled' },
        })
      );
    }
    // Without the multi-space flag Nightshift runs in the default space only.
    await assertNightshiftSpace(spaceId);
    if (!(await canManageSecurity(request))) {
      throw Boom.forbidden(
        i18n.translate(
          'xpack.nightshiftInvestigations.serviceAccount.setupRequiresManageSecurity',
          {
            defaultMessage:
              'Setting up the nightshift service accounts requires the {privilege} cluster privilege.',
            values: { privilege: 'manage_security' },
          }
        )
      );
    }
    await assertSpaceExists(request, spaceId);

    // The agent is bound before the entry point is installed, since installing the entry point is
    // what makes the space read as set up: a failed binding cannot leave a setup that looks done.
    await bindAgent(request, spaceId, serviceAccountIds.agent);
    await installBoundWorkflows(request, spaceId, serviceAccountIds);
    const unboundAutomations = await bindAutomations(
      request,
      spaceId,
      serviceAccountIds.automations
    );

    let status = await getStatus(request, spaceId);
    if (await enableDisabledWorkflows(request, spaceId, status)) {
      status = await getStatus(request, spaceId);
    }
    assertAllBound(status, spaceId, serviceAccountIds.agent);
    await uninstallLegacyFailureSweep(request, spaceId);
    await withTaskLifecycleLock(() => scheduleTelemetryTasks(request)).catch((error) => {
      logger.error(`Failed to schedule the telemetry tasks: ${error.message}`);
    });
    logger.info(
      `Nightshift in space [${spaceId}] is set up with service accounts [${serviceAccountIds.agent}] and [${serviceAccountIds.automations}]`
    );
    if (unboundAutomations.length > 0) {
      logger.warn(
        `Nightshift setup in space [${spaceId}] left ${
          unboundAutomations.length
        } automation(s) running as their author: ${unboundAutomations
          .map(({ id }) => id)
          .join(', ')}`
      );
    }
    return unboundAutomations.length > 0 ? { ...status, unboundAutomations } : status;
  };

  /**
   * Sets up a space with the caller's privileges, bound to the given accounts. Binding a workflow
   * requires the caller to hold `manage_security`; the workflows plugin enforces that too.
   * Idempotent: running it again repairs a space whose workflows were removed, disabled or bound to
   * another account.
   */
  const enable = (
    request: KibanaRequest,
    spaceId: string,
    serviceAccountIds: NightshiftServiceAccountIds
  ): Promise<InvestigatorServiceAccountStatus> => {
    const previous = queues.get(spaceId) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(() => runEnable(request, spaceId, serviceAccountIds));
    queues.set(spaceId, run);
    run
      .catch(() => undefined)
      .finally(() => {
        if (queues.get(spaceId) === run) queues.delete(spaceId);
      });
    return run;
  };

  /**
   * Unbinds the investigation agent and uninstalls the space's bound workflows. The accounts are
   * shared by every space and are kept, so `_enable` restores the space with the same identities.
   */
  const disable = async (
    request: KibanaRequest,
    spaceId: string
  ): Promise<InvestigatorServiceAccountStatus> => {
    // The route opts out of Kibana authorization, and the delegated deletion only checks the
    // caller's cluster privileges, so the caller's access to this space is checked here.
    await assertSpaceExists(request, spaceId);
    if (!(await canManageSecurity(request))) {
      throw Boom.forbidden(
        i18n.translate(
          'xpack.nightshiftInvestigations.serviceAccount.removeRequiresManageSecurity',
          {
            defaultMessage:
              'Removing the nightshift service account setup requires the {privilege} cluster privilege.',
            values: { privilege: 'manage_security' },
          }
        )
      );
    }
    if (!workflowsManagement) {
      throw Boom.serverUnavailable(getWorkflowsManagementUnavailableMessage());
    }
    for (const id of BOUND_WORKFLOW_IDS) {
      const { total } = await workflowsManagement.management.getWorkflowExecutions(
        {
          workflowId: `${id}-${spaceId}`,
          statuses: [...NonTerminalExecutionStatuses],
          size: 1,
          request,
        },
        spaceId
      );
      if (total > 0) {
        throw Boom.badRequest(
          i18n.translate(
            'xpack.nightshiftInvestigations.serviceAccount.runningInvestigationsErrorMessage',
            {
              defaultMessage:
                'Cannot remove the Nightshift service account setup while investigations or related workflows are running. Wait for them to finish and try again.',
            }
          )
        );
      }
    }
    // Keep the workflows when unbinding fails.
    await unbindAgent(request, spaceId);
    const client = await workflowsExtensions.getClient(request);
    // The entry point goes first, so the space stops reading as set up before anything else goes.
    for (const id of [...BOUND_WORKFLOW_IDS].reverse()) {
      await client.managedWorkflows.uninstall(
        NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER,
        id,
        {
          spaceId,
          workflowIdSuffix: spaceId,
        }
      );
    }
    await withTaskLifecycleLock(removeTelemetryTasksIfUnused).catch((error) => {
      logger.error(`Failed to reconcile the telemetry tasks: ${error.message}`);
    });
    return getStatus(request, spaceId);
  };

  return {
    enable,
    disable,
    getStatus,
    canManageSecurity,
    resolveAutomationRunAs,
    assertCanModifyBoundAutomations,
  };
};

export type InvestigatorServiceAccountService = ReturnType<
  typeof createInvestigatorServiceAccountService
>;
