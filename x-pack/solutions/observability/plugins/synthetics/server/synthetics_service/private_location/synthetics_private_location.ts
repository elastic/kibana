/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { buildPolicyBaseIdWithFallbackKuery } from '@kbn/fleet-plugin/common';
import type { NewPackagePolicy, UpdatePackagePolicyWithId } from '@kbn/fleet-plugin/common';
import type { NewPackagePolicyWithId } from '@kbn/fleet-plugin/server/services/package_policy';
import { cloneDeep } from 'lodash';
import { i18n } from '@kbn/i18n';
import type { SavedObjectError } from '@kbn/core-saved-objects-common';
import type { MaintenanceWindow } from '@kbn/maintenance-windows-plugin/common';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';
import { DEFAULT_NAMESPACE_STRING } from '@kbn/core-saved-objects-utils-server';
import { getAgentPoliciesAsInternalUser } from '../../routes/settings/private_locations/get_agent_policies';
import {
  syntheticsMonitorSOTypes,
  syntheticsMonitorSavedObjectType,
  legacySyntheticsMonitorTypeSingle,
} from '../../../common/types/saved_objects';
import {
  BROWSER_TEST_NOW_RUN,
  LIGHTWEIGHT_TEST_NOW_RUN,
} from '../synthetics_monitor/synthetics_monitor_client';
import { scheduleTestNowCleanUp } from '../../tasks/clean_up_package_policies_task';
import type { SyntheticsServerSetup } from '../../types';
import { formatSyntheticsPolicy } from '../formatters/private_formatters/format_synthetics_policy';
import {
  getSecretConnectionDelivery,
  SecretConnectionError,
  type HeartbeatVaultConfig,
} from '../get_secret_connection';
import type {
  HeartbeatConfig,
  MonitorFields,
  PrivateLocation,
  ServiceLocationErrors,
} from '../../../common/runtime_types';
import {
  ConfigKey,
  MonitorTypeEnum,
  SourceType,
  type SyntheticsPrivateLocations,
} from '../../../common/runtime_types';
import { stringifyString } from '../formatters/private_formatters/formatting_utils';
import type { PrivateLocationAttributes } from '../../runtime_types/private_locations';
import { bumpAgentPolicyRevision, PackagePolicyService } from './package_policy_service';
import { rebalanceByCost } from './assign_shards';
import {
  EMPTY_REBALANCE_RESULT,
  summarizeRebalance,
  type RebalanceShardsResult,
} from './rebalance_stats';
import {
  toConditionUpdates,
  toClearedConditionUpdates,
  toMonitorPlacements,
} from './rebalance_writes';
import { getPrivateLocations } from '../get_private_locations';
import {
  agentIdFromCondition,
  assignAgentById,
  isEqlSafeLiteral,
  UNASSIGNED_CONDITION,
} from './assign_by_condition';
import { isCompleteElasticAgent } from './get_agent_info';
import { getAgentShardingMode, type AgentShardingMode } from './agent_sharding_license';

export interface PrivateConfig {
  config: HeartbeatConfig;
  globalParams: Record<string, string>;
  /** Authoritative spaces for this monitor; used to resolve per-monitor Vault connections. */
  spaces?: readonly string[];
}

const getConcreteVaultSpaces = (
  spaces: readonly string[] | undefined,
  fallbackSpaceId: string
): string[] => {
  const effective = spaces?.length ? spaces : [fallbackSpaceId];
  const unique = [...new Set(effective.filter(Boolean))];
  if (unique.length === 0 || unique.includes(ALL_SPACES_ID)) {
    return [];
  }
  return unique.sort((a, b) => {
    if (a === DEFAULT_SPACE_ID) return -1;
    if (b === DEFAULT_SPACE_ID) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
};

interface EnrolledAgents {
  agentIds: string[];
  /** Enrolled agents on the elastic-agent-complete image. Browser monitors pin only to these. */
  completeAgentIds?: string[];
}

type BulkCreatedPolicies = Awaited<ReturnType<PackagePolicyService['bulkCreate']>>;

export type CreatePackagePoliciesResult = BulkCreatedPolicies & {
  /** Test runs skipped because the location cannot run the monitor. */
  errors?: ServiceLocationErrors;
};

export interface FailedPolicyUpdate {
  /** Absent when the policy could not be generated at all. */
  packagePolicy?: NewPackagePolicyWithId;
  config?: HeartbeatConfig;
  error?: Error | SavedObjectError;
}

export class SyntheticsPrivateLocation {
  private readonly server: SyntheticsServerSetup;
  private readonly packagePolicyService: PackagePolicyService;

  constructor(_server: SyntheticsServerSetup) {
    this.server = _server;
    this.packagePolicyService = new PackagePolicyService(_server);
  }

  async buildNewPolicy(spaceId: string): Promise<NewPackagePolicy> {
    const newPolicy = await this.packagePolicyService.buildPackagePolicyFromPackage({
      spaceId,
      installMissingPackage: true,
    });

    if (!newPolicy) {
      throw new Error(`Unable to create Synthetics package policy template for private location`);
    }

    return newPolicy;
  }

  /**
   * Returns the new (space-agnostic) policy ID format.
   * Format: `${configId}-${locationId}`
   * This removes the spaceId dependency to support multispace monitors.
   */
  getPolicyId(config: { origin?: string; id: string }, locId: string) {
    return `${config.id}-${locId}`;
  }

  getPolicyName(config: { id: string; origin?: string; name: string }, locName: string) {
    if (config.origin === SourceType.PROJECT) {
      return `${config.id}-${locName}`;
    }
    return `${config.name}-${locName}`;
  }

  async getPolicyNamespace(configNamespace: string) {
    if (configNamespace && configNamespace !== DEFAULT_NAMESPACE_STRING) {
      return configNamespace;
    }
    return undefined;
  }

  /**
   * Checks whether new-format or legacy-format policy IDs exist for a given monitor + location.
   *
   * Finds legacy IDs (`{configId}-{locationId}-{spaceId}`) via prefix match + suffix
   * validation against known spaces. Suffix validation uses O(1) Set lookup, keeping
   * performance identical to plain prefix matching regardless of space count.
   *
   * This prevents most false positives — e.g. monitor "monitor-a" / location "loc-b"
   * won't match policies for monitor "monitor-a-loc-b", because the suffix after
   * "monitor-a-loc-b-" won't be a known space. A residual ambiguity remains when space IDs contain dashes (inherent to
   * the dash-separated legacy format), but is unlikely in practice since it
   * requires monitor IDs, location IDs, and space names to overlap in a specific way.
   */
  getPolicyIdFormatInfo(
    config: { id: string },
    locationId: string,
    existingPolicies: Array<{ id: string }> | undefined,
    allSpaces: Set<string>
  ): { hasNewFormatPolicyId: boolean; hasAnyLegacyPolicyId: boolean; legacyPolicyIds: string[] } {
    const newId = this.getPolicyId(config, locationId);
    const hasNewFormatPolicyId = existingPolicies?.some((policy) => policy.id === newId) ?? false;

    const legacyIdPrefix = `${config.id}-${locationId}-`;
    const legacyPolicyIds =
      existingPolicies
        ?.filter((policy) => {
          if (!policy.id.startsWith(legacyIdPrefix)) return false;
          const spaceId = policy.id.slice(legacyIdPrefix.length);
          return allSpaces.has(spaceId);
        })
        .map((policy) => policy.id) ?? [];
    const hasAnyLegacyPolicyId = legacyPolicyIds.length > 0;

    return { hasNewFormatPolicyId, hasAnyLegacyPolicyId, legacyPolicyIds };
  }

  /**
   * Returns the legacy policy ID format that included spaceId.
   * Format: `${configId}-${locationId}-${spaceId}`
   * Used for backward compatibility when looking up existing policies.
   */
  getLegacyPolicyId(configId: string, locId: string, spaceId: string) {
    return `${configId}-${locId}-${spaceId}`;
  }

  getLegacyPolicyIdsForAllSpaces(configId: string, locId: string, allSpaces: Set<string>) {
    return [...allSpaces].map((space) => this.getLegacyPolicyId(configId, locId, space));
  }

  /**
   * Gets all unique spaces that have any synthetics monitors.
   */
  async getAllSpacesWithMonitors(): Promise<string[]> {
    const soClient = this.server.coreStart.savedObjects.createInternalRepository();
    const spaces = new Set<string>();

    try {
      const result = await soClient.find<
        unknown,
        {
          namespaces: {
            buckets: Array<{ key: string; doc_count: number }>;
          };
          legacyNamespaces: {
            buckets: Array<{ key: string; doc_count: number }>;
          };
        }
      >({
        type: syntheticsMonitorSOTypes,
        perPage: 0,
        namespaces: [ALL_SPACES_ID],
        fields: [],
        aggs: {
          namespaces: {
            terms: { field: `${syntheticsMonitorSavedObjectType}.namespaces`, size: 1000 },
          },
          legacyNamespaces: {
            terms: { field: `${legacySyntheticsMonitorTypeSingle}.namespaces`, size: 1000 },
          },
        },
      });

      result.aggregations?.namespaces?.buckets?.forEach((bucket) => {
        spaces.add(bucket.key);
      });
      result.aggregations?.legacyNamespaces?.buckets?.forEach((bucket) => {
        spaces.add(bucket.key);
      });
    } catch (e) {
      this.server.logger.error(
        `Error fetching spaces with monitors. Legacy package policies will not be removed: ${e.message}`
      );
    }

    return [...spaces];
  }

  async generateNewPolicy(
    config: HeartbeatConfig,
    privateLocation: PrivateLocation,
    newPolicyTemplate: NewPackagePolicy,
    spaceId: string,
    globalParams: Record<string, string>,
    maintenanceWindows: MaintenanceWindow[],
    testRunId?: string,
    runOnce?: boolean,
    conditionHosts?: EnrolledAgents,
    existingCondition?: string | null,
    shardingMode: AgentShardingMode = 'inactive',
    secretConnections?: HeartbeatVaultConfig[],
    secretStorageEnabled = true
  ): Promise<NewPackagePolicy | null> {
    const { label: locName } = privateLocation;

    const newPolicy = cloneDeep(newPolicyTemplate);

    try {
      newPolicy.is_managed = true;
      newPolicy.policy_id = privateLocation.agentPolicyId;
      newPolicy.policy_ids = [privateLocation.agentPolicyId];
      if (shardingMode === 'active') {
        const agentIds = conditionHosts?.agentIds ?? [];
        const isBrowser = config.type === MonitorTypeEnum.BROWSER;
        // An omitted condition runs the monitor on every agent. Browser monitors
        // only run on elastic-agent-complete, so they must not use that fallback.
        const eligibleAgentIds = isBrowser ? (conditionHosts?.completeAgentIds ?? []) : agentIds;
        const existingAgentId = agentIdFromCondition(existingCondition);

        if (existingAgentId && eligibleAgentIds.includes(existingAgentId)) {
          // Keep a valid existing pin during edits. Health and balancing moves
          // belong to the rebalance task, not the monitor CRUD path.
          newPolicy.condition = existingCondition;
        } else if (eligibleAgentIds.length > 0) {
          const assigned = assignAgentById(config.id, eligibleAgentIds);
          if (assigned) {
            newPolicy.condition = assigned.condition;
          }
        } else if (isBrowser) {
          newPolicy.condition = UNASSIGNED_CONDITION;
        }
        // Lightweight with no agents: omit condition. Rebalance pins a real agent once someone enrolls.
      } else if (shardingMode === 'unknown') {
        // License unreadable: keep whatever pin exists until it can be read again.
        if (existingCondition) {
          newPolicy.condition = existingCondition;
        }
      } else if (existingCondition) {
        // No Enterprise license, or shard rebalancing paused: drop any leftover pin.
        newPolicy.condition = null;
      }
      if (testRunId) {
        // These names mark a policy as a Test Now run: the leftover scan skips
        // them, and the daily clean up sweeps any whose own clean up never ran.
        newPolicy.name =
          config.type === MonitorTypeEnum.BROWSER || config.type === MonitorTypeEnum.API
            ? BROWSER_TEST_NOW_RUN
            : LIGHTWEIGHT_TEST_NOW_RUN;
      } else {
        newPolicy.name = this.getPolicyName(config, locName);
      }
      const configNamespace = config[ConfigKey.NAMESPACE];

      newPolicy.namespace = await this.getPolicyNamespace(configNamespace);

      // `secretConnections` is fetched ONCE per space by the caller
      // (createPackagePolicies / editMonitors) — E1 — and formatSyntheticsPolicy
      // attaches only the ones THIS monitor references (A2), as a single Fleet
      // secret. It is undefined on the inspect path (A1): Fleet's inspect()
      // compiles vars verbatim (no secret-ization), so attaching them would return
      // plaintext credentials to the caller.
      //
      // When Fleet secret storage is disabled the blob would be stored in plaintext,
      // so formatSyntheticsPolicy refuses to attach it (`secretStorageEnabled`).
      const { formattedPolicy } = formatSyntheticsPolicy(
        newPolicy,
        config.type,
        {
          ...(config as Partial<MonitorFields>),
          space_id: spaceId,
          config_id: config.fields?.config_id,
          location_name: stringifyString(privateLocation.label),
          location_id: privateLocation.id,
          'monitor.project.id':
            config.fields?.['monitor.project.id'] ?? config[ConfigKey.PROJECT_ID],
          'monitor.project.name':
            config.fields?.['monitor.project.name'] ?? config[ConfigKey.PROJECT_ID],
          ...(testRunId
            ? {
                test_run_id: testRunId,
                'monitor.id': config[ConfigKey.MONITOR_QUERY_ID],
                id: testRunId,
              }
            : {}),
          ...(runOnce ? { run_once: runOnce } : {}),
          ...(config.fields?.kibanaUrl ? { kibanaUrl: config.fields.kibanaUrl } : {}),
        },
        globalParams,
        maintenanceWindows,
        undefined,
        secretConnections,
        secretStorageEnabled
      );

      return formattedPolicy;
    } catch (e) {
      this.server.logger.error(e);
      // Preserve actionable package-upgrade guidance; other failures fall through
      // to the caller's generic "unable to create package policy" path.
      if (
        e instanceof Error &&
        (e.message.includes('Synthetics integration version 1.12.0 or later') ||
          e instanceof SecretConnectionError)
      ) {
        throw e;
      }
      return null;
    }
  }

  /**
   * Resolves enrolled Fleet agents for one scalable location policy. This is
   * deliberately paginated: a large policy must not silently ignore agents
   * beyond Fleet's first result page. Pagination stops on a short page
   * (fewer than `perPage` results) rather than trusting `total`, which some
   * callers may not populate.
   */
  private async getEnrolledAgents(agentPolicyId: string): Promise<EnrolledAgents> {
    const agentIds = new Set<string>();
    const completeAgentIds = new Set<string>();
    const perPage = 1000;
    let page = 1;

    while (true) {
      const { agents } = await this.server.fleet.agentService.asInternalUser.listAgents({
        showInactive: false,
        perPage,
        page,
        kuery: buildPolicyBaseIdWithFallbackKuery(agentPolicyId),
      });

      for (const agent of agents) {
        if (agent.id && isEqlSafeLiteral(agent.id)) {
          agentIds.add(agent.id);
          if (isCompleteElasticAgent(agent.local_metadata)) {
            completeAgentIds.add(agent.id);
          }
        }
      }

      if (agents.length < perPage) {
        break;
      }
      page += 1;
    }

    return { agentIds: [...agentIds], completeAgentIds: [...completeAgentIds] };
  }

  /** Resolves each touched location at most once per monitor batch. */
  private async getEnrolledAgentsByLocation(
    locations: Array<{ id: string; agentPolicyId: string }>
  ): Promise<Map<string, EnrolledAgents>> {
    const uniqueLocations = [
      ...new Map(locations.map((location) => [location.id, location])).values(),
    ];
    const entries = await Promise.all(
      uniqueLocations.map(
        async (location) =>
          [location.id, await this.getEnrolledAgents(location.agentPolicyId)] as const
      )
    );

    return new Map(entries);
  }

  private getReferencedPrivateLocations(
    configs: Array<{ config: Pick<HeartbeatConfig, ConfigKey.LOCATIONS> }>,
    privateLocations: SyntheticsPrivateLocations
  ): SyntheticsPrivateLocations {
    const locationIds = new Set(
      configs.flatMap(({ config }) =>
        config.locations.filter((location) => !location.isServiceManaged).map(({ id }) => id)
      )
    );

    return privateLocations.filter((location) => locationIds.has(location.id));
  }

  /**
   * Fetches decrypted Vault connections once per distinct concrete space across
   * the batch (E1) and returns a per-monitor resolver scoped strictly to that
   * monitor's concrete spaces. All-spaces (`*`) monitors get no Vault connections.
   */
  private async getSecretConnectionDeliveriesForBatch(
    configs: PrivateConfig[],
    fallbackSpaceId: string
  ): Promise<
    (cfg: PrivateConfig) => {
      secretConnections: HeartbeatVaultConfig[];
      secretStorageEnabled: boolean;
    }
  > {
    const spacesByConfig = new WeakMap<PrivateConfig, string[]>();
    const allConcreteSpaces = new Set<string>();

    for (const cfg of configs) {
      const concreteSpaces = getConcreteVaultSpaces(cfg.spaces, fallbackSpaceId);
      spacesByConfig.set(cfg, concreteSpaces);
      concreteSpaces.forEach((space) => allConcreteSpaces.add(space));
    }

    if (allConcreteSpaces.size === 0) {
      return () => ({ secretConnections: [], secretStorageEnabled: true });
    }

    const entries = await Promise.all(
      [...allConcreteSpaces].map(
        async (space) => [space, await getSecretConnectionDelivery(this.server, space)] as const
      )
    );
    const deliveryBySpace = new Map(entries);

    return (cfg: PrivateConfig) => {
      const concreteSpaces = spacesByConfig.get(cfg) ?? [];
      if (concreteSpaces.length === 0) {
        return { secretConnections: [], secretStorageEnabled: true };
      }
      if (concreteSpaces.length === 1) {
        return (
          deliveryBySpace.get(concreteSpaces[0]) ?? {
            secretConnections: [],
            secretStorageEnabled: true,
          }
        );
      }
      const connectionsByName = new Map<string, HeartbeatVaultConfig>();
      let secretStorageEnabled = true;
      for (const space of concreteSpaces) {
        const delivery = deliveryBySpace.get(space);
        if (!delivery) continue;
        if (!delivery.secretStorageEnabled) {
          secretStorageEnabled = false;
        }
        for (const conn of delivery.secretConnections) {
          connectionsByName.set(conn.name, conn);
        }
      }
      return {
        secretConnections: [...connectionsByName.values()],
        secretStorageEnabled,
      };
    };
  }

  async createPackagePolicies(
    configs: PrivateConfig[],
    privateLocations: SyntheticsPrivateLocations,
    spaceId: string,
    maintenanceWindows: MaintenanceWindow[],
    testRunId?: string,
    runOnce?: boolean
  ): Promise<CreatePackagePoliciesResult> {
    if (configs.length === 0) {
      return { created: [], failed: [] };
    }
    const newPolicies: NewPackagePolicyWithId[] = [];
    const locationErrors: ServiceLocationErrors = [];
    const newPolicyTemplate = await this.buildNewPolicy(spaceId);
    // E1: fetch each concrete space's vault connections ONCE, not per monitor × location.
    const resolveSecretDelivery = await this.getSecretConnectionDeliveriesForBatch(
      configs,
      spaceId
    );
    const referencedPrivateLocations = this.getReferencedPrivateLocations(
      configs,
      privateLocations
    );
    const shardingMode = await getAgentShardingMode(this.server);
    // Test runs need the browser check in every sharding mode.
    const needsEnrolledAgents =
      shardingMode === 'active' ||
      (Boolean(testRunId) && configs.some(({ config }) => config.type === MonitorTypeEnum.BROWSER));
    const enrolledAgentsByLocation = needsEnrolledAgents
      ? await this.getEnrolledAgentsByLocation(referencedPrivateLocations)
      : new Map<string, EnrolledAgents>();

    for (const privateConfig of configs) {
      const { config, globalParams } = privateConfig;
      const { secretConnections, secretStorageEnabled } = resolveSecretDelivery(privateConfig);
      try {
        const { locations } = config;
        const fleetManagedLocations = locations.filter((loc) => !loc.isServiceManaged);

        for (const privateLocation of fleetManagedLocations) {
          const location = privateLocations?.find((loc) => loc.id === privateLocation.id)!;
          if (!location) {
            throw new Error(
              `Unable to find Synthetics private location for agentId ${privateLocation.id}`
            );
          }

          const enrolledAgents = enrolledAgentsByLocation.get(location.id);
          // No agent here can run the test, so it would wait forever for results.
          if (
            testRunId &&
            config.type === MonitorTypeEnum.BROWSER &&
            !enrolledAgents?.completeAgentIds?.length
          ) {
            locationErrors.push({
              locationId: location.id,
              error: { reason: browserNeedsCompleteAgentReason(location.label), status: 400 },
            });
            continue;
          }

          const newPolicy = await this.generateNewPolicy(
            config,
            location,
            newPolicyTemplate,
            spaceId,
            globalParams,
            maintenanceWindows,
            testRunId,
            runOnce,
            enrolledAgents,
            undefined,
            shardingMode,
            secretConnections,
            secretStorageEnabled
          );

          if (!newPolicy) {
            throw new Error(
              `Unable to create Synthetics package policy for monitor ${
                config[ConfigKey.NAME]
              } with private location ${location.label}`
            );
          }
          if (newPolicy) {
            if (testRunId) {
              newPolicies.push(newPolicy as NewPackagePolicyWithId);
            } else {
              newPolicies.push({
                ...newPolicy,
                id: this.getPolicyId(config, location.id),
              });
            }
          }
        }
      } catch (e) {
        this.server.logger.error(e);
        throw e;
      }
    }

    if (newPolicies.length === 0) {
      if (locationErrors.length > 0) {
        return { created: [], failed: [], errors: locationErrors };
      }
      throw new Error('Failed to build package policies for all monitors');
    }

    try {
      const result = await this.packagePolicyService.bulkCreate({
        newPolicies,
        spaceId,
      });
      if (result?.created && result?.created?.length > 0 && testRunId) {
        // ignore await here, we don't want to wait for this to finish
        void scheduleTestNowCleanUp(this.server, result.created);
      }
      return locationErrors.length > 0 ? { ...result, errors: locationErrors } : result;
    } catch (e) {
      this.server.logger.error(e);
      throw e;
    }
  }

  async inspectPackagePolicy({
    privateConfig,
    spaceId,
    allPrivateLocations,
    maintenanceWindows,
  }: {
    privateConfig?: PrivateConfig;
    allPrivateLocations: PrivateLocationAttributes[];
    spaceId: string;
    maintenanceWindows: MaintenanceWindow[];
  }) {
    if (!privateConfig) {
      return null;
    }
    const { config, globalParams } = privateConfig;
    const privateLocation = config.locations.find((loc) => !loc.isServiceManaged);
    const location = allPrivateLocations.find((loc) => loc.id === privateLocation?.id);
    if (!location) {
      return null;
    }

    const newPolicyTemplate = await this.packagePolicyService.buildPackagePolicyFromPackage({
      spaceId,
      installMissingPackage: false,
    });
    if (!newPolicyTemplate) {
      return null;
    }

    try {
      const shardingMode = await getAgentShardingMode(this.server);
      const conditionHosts =
        shardingMode === 'active'
          ? await this.getEnrolledAgents(location.agentPolicyId)
          : undefined;

      const newPolicy = await this.generateNewPolicy(
        config,
        location,
        newPolicyTemplate,
        spaceId,
        globalParams,
        maintenanceWindows,
        undefined,
        undefined,
        conditionHosts,
        undefined,
        shardingMode
        // secretConnections omitted (A1): never attach vault credentials to inspect
        // output — Fleet's inspect() compiles vars verbatim, with no secret-ization.
      );

      const pkgPolicy = {
        ...newPolicy,
        id: this.getPolicyId(config, location.id),
      } as NewPackagePolicyWithId;

      return await this.packagePolicyService.inspect({
        spaceId,
        packagePolicy: pkgPolicy,
      });
    } catch (e) {
      this.server.logger.error(e);
      return null;
    }
  }

  /**
   * Bumps the agent policies collected via `deferredBumps` passed to
   * {@link editMonitors}; the caller must call this once done, also on failure.
   */
  async scheduleRevisionBumps(deferredBumps: Set<string>) {
    await this.packagePolicyService.scheduleRevisionBumps(deferredBumps);
  }

  /**
   * When `deferredBumps` is passed, scalable-location agent policy revision
   * bumps are collected there instead of awaited per call — so a caller editing
   * many batches in sequence can bump each agent policy once, not once per batch.
   */
  async editMonitors(
    configs: PrivateConfig[],
    allPrivateLocations: SyntheticsPrivateLocations,
    spaceId: string,
    maintenanceWindows: MaintenanceWindow[],
    deferredBumps?: Set<string>
  ) {
    if (configs.length === 0) {
      return {
        failedUpdates: [],
      };
    }

    // E1: fetch each concrete space's vault connections ONCE, not per monitor × location.
    const [newPolicyTemplate, { policies: existingPolicies, allSpaces }, resolveSecretDelivery] =
      await Promise.all([
        this.buildNewPolicy(spaceId),
        this.getExistingPolicies(
          configs.map(({ config }) => config),
          allPrivateLocations,
          spaceId
        ),
        this.getSecretConnectionDeliveriesForBatch(configs, spaceId),
      ]);

    const failedSecretConnectionUpdates: FailedPolicyUpdate[] = [];
    const policiesToUpdate: UpdatePackagePolicyWithId[] = [];
    const policiesToCreate: NewPackagePolicyWithId[] = [];
    const policiesToDelete: string[] = [];
    const referencedPrivateLocations = this.getReferencedPrivateLocations(
      configs,
      allPrivateLocations
    );
    const shardingMode = await getAgentShardingMode(this.server);
    const enrolledAgentsByLocation =
      shardingMode === 'active'
        ? await this.getEnrolledAgentsByLocation(referencedPrivateLocations)
        : new Map<string, EnrolledAgents>();
    const existingPolicyById = new Map(existingPolicies.map((policy) => [policy.id, policy]));

    for (const privateConfig of configs) {
      const { config, globalParams } = privateConfig;
      const { secretConnections, secretStorageEnabled } = resolveSecretDelivery(privateConfig);
      const { locations } = config;

      const monitorPrivateLocations = locations.filter((loc) => !loc.isServiceManaged);

      // Queued per monitor so a monitor that fails on a secret connection applies none of its
      // policy changes — the caller reverts its saved object, and the two must stay in sync.
      const monitorPoliciesToUpdate: UpdatePackagePolicyWithId[] = [];
      const monitorPoliciesToCreate: NewPackagePolicyWithId[] = [];
      const monitorPoliciesToDelete: string[] = [];
      let secretConnectionError: SecretConnectionError | undefined;

      for (const privateLocation of allPrivateLocations) {
        const hasLocation = monitorPrivateLocations?.some((loc) => loc.id === privateLocation.id);
        const newId = this.getPolicyId(config, privateLocation.id);
        const { hasNewFormatPolicyId, hasAnyLegacyPolicyId, legacyPolicyIds } =
          this.getPolicyIdFormatInfo(config, privateLocation.id, existingPolicies, allSpaces);
        const hasPolicy = hasNewFormatPolicyId || hasAnyLegacyPolicyId;

        try {
          if (hasLocation) {
            // Prefer the new-format policy's condition verbatim, including an
            // explicit `null` left by a location that reverted to classic —
            // falling back to `??` here would treat that `null` as absent and
            // resurrect a stale legacy condition. Legacy ids predate condition
            // sharding, so more than one holding a condition is unexpected; if
            // it happens, we arbitrarily keep the first one found.
            const newIdPolicy = existingPolicyById.get(newId);
            const existingCondition = newIdPolicy
              ? newIdPolicy.condition
              : legacyPolicyIds
                  .map((id) => existingPolicyById.get(id)?.condition)
                  .find((condition) => condition != null);
            const newPolicy = await this.generateNewPolicy(
              config,
              privateLocation,
              newPolicyTemplate,
              spaceId,
              globalParams,
              maintenanceWindows,
              undefined,
              undefined,
              enrolledAgentsByLocation.get(privateLocation.id),
              existingCondition,
              shardingMode,
              secretConnections,
              secretStorageEnabled
            );

            if (!newPolicy) {
              throwAddEditError(hasPolicy, privateLocation.label);
            }

            if (hasNewFormatPolicyId) {
              monitorPoliciesToUpdate.push({
                ...newPolicy,
                id: newId,
              } as UpdatePackagePolicyWithId);
              monitorPoliciesToDelete.push(...legacyPolicyIds);
            } else if (hasAnyLegacyPolicyId) {
              monitorPoliciesToDelete.push(...legacyPolicyIds);
              monitorPoliciesToCreate.push({ ...newPolicy, id: newId } as NewPackagePolicyWithId);
            } else {
              monitorPoliciesToCreate.push({ ...newPolicy, id: newId } as NewPackagePolicyWithId);
            }
          } else {
            if (hasNewFormatPolicyId) {
              monitorPoliciesToDelete.push(newId);
            }
            monitorPoliciesToDelete.push(...legacyPolicyIds);
          }
        } catch (e) {
          this.server.logger.error(e);
          // One monitor's bad connection must not block the rest of the batch.
          if (e instanceof SecretConnectionError) {
            secretConnectionError = e;
            break;
          }
          throwAddEditError(hasPolicy, privateLocation.label, config[ConfigKey.NAME]);
        }
      }

      if (secretConnectionError) {
        failedSecretConnectionUpdates.push({ config, error: secretConnectionError });
        continue;
      }
      policiesToUpdate.push(...monitorPoliciesToUpdate);
      policiesToCreate.push(...monitorPoliciesToCreate);
      policiesToDelete.push(...monitorPoliciesToDelete);
    }

    const uniqueToDelete = [...new Set(policiesToDelete)];

    this.server.logger.debug(
      `[editingMonitors] Creating ${policiesToCreate.length} policies (${policiesToCreate
        .map((p) => p.id)
        .join(', ')}), updating ${policiesToUpdate.length} policies, deleting ${
        uniqueToDelete.length
      } policies (${uniqueToDelete.join(', ')})`
    );

    const createResponse = await this.packagePolicyService.bulkCreate({
      newPolicies: policiesToCreate,
      spaceId,
      deferredBumps,
    });

    if (createResponse.failed.length > 0) {
      this.server.logger.error(
        `[editingMonitors] Failed to create ${
          createResponse.failed.length
        } package policies: ${JSON.stringify(
          createResponse.failed.map(({ packagePolicy, error }) => ({
            id: (packagePolicy as NewPackagePolicyWithId).id,
            error: error?.message ?? error,
          }))
        )}`
      );
    }

    const [failedUpdatesRes] = await Promise.all([
      this.packagePolicyService.bulkUpdate({
        policiesToUpdate,
        spaceId,
        deferredBumps,
      }),
      this.packagePolicyService.bulkDelete({
        policyIdsToDelete: uniqueToDelete,
        spaceId,
        deferredBumps,
      }),
    ]);

    const failedUpdates = failedUpdatesRes?.map(({ packagePolicy, error }) => {
      const policyConfig = configs.find(({ config }) => {
        const { locations } = config;

        const monitorPrivateLocations = locations.filter((loc) => !loc.isServiceManaged);
        for (const privateLocation of monitorPrivateLocations) {
          const currId = this.getPolicyId(config, privateLocation.id);
          return currId === packagePolicy.id;
        }
      });
      return {
        error,
        packagePolicy,
        config: policyConfig?.config,
      };
    });

    return {
      failedUpdates: [...(failedUpdates ?? []), ...failedSecretConnectionUpdates],
      failedCreates: createResponse.failed,
    };
  }

  /**
   * Fetches existing package policies for the given configs and locations.
   * Looks for new (space-agnostic) format and legacy format for all spaces
   * that have any synthetics monitors.
   */
  async getExistingPolicies(
    configs: HeartbeatConfig[],
    allPrivateLocations: SyntheticsPrivateLocations,
    spaceId: string
  ) {
    const allSpacesWithMonitors = await this.getAllSpacesWithMonitors();
    const allSpaces = new Set([spaceId, ...allSpacesWithMonitors]);
    const policyIdsToFetch = new Set<string>();

    for (const config of configs) {
      for (const privateLocation of allPrivateLocations) {
        policyIdsToFetch.add(this.getPolicyId(config, privateLocation.id));
        this.getLegacyPolicyIdsForAllSpaces(config.id, privateLocation.id, allSpaces).forEach(
          (id) => policyIdsToFetch.add(id)
        );
      }
    }

    const policies = await this.packagePolicyService.getByIds({
      spaceId,
      packagePolicyIds: Array.from(policyIdsToFetch),
      fields: ['name', 'condition'],
    });

    return { policies, allSpaces };
  }

  async deleteMonitors(configs: HeartbeatConfig[], spaceId: string) {
    const allSpacesWithMonitors = await this.getAllSpacesWithMonitors();
    const allSpaces = new Set([spaceId, ...allSpacesWithMonitors]);

    const policyIdsToFetch = new Set<string>();
    for (const config of configs) {
      const monitorPrivateLocations = config.locations.filter((loc) => !loc.isServiceManaged);
      for (const privateLocation of monitorPrivateLocations) {
        policyIdsToFetch.add(this.getPolicyId(config, privateLocation.id));
        this.getLegacyPolicyIdsForAllSpaces(config.id, privateLocation.id, allSpaces).forEach(
          (id) => policyIdsToFetch.add(id)
        );
      }
    }

    const existingPolicies = await this.packagePolicyService.getByIds({
      spaceId,
      packagePolicyIds: Array.from(policyIdsToFetch),
      fields: ['name'],
    });

    const policyIdsToDelete = new Set<string>();
    for (const config of configs) {
      const monitorPrivateLocations = config.locations.filter((loc) => !loc.isServiceManaged);
      for (const privateLocation of monitorPrivateLocations) {
        const { hasNewFormatPolicyId, legacyPolicyIds } = this.getPolicyIdFormatInfo(
          config,
          privateLocation.id,
          existingPolicies,
          allSpaces
        );
        if (hasNewFormatPolicyId) {
          policyIdsToDelete.add(this.getPolicyId(config, privateLocation.id));
        }
        legacyPolicyIds.forEach((id) => policyIdsToDelete.add(id));
      }
    }

    if (policyIdsToDelete.size > 0) {
      const result = await this.packagePolicyService.bulkDelete({
        policyIdsToDelete: Array.from(policyIdsToDelete),
        spaceId,
      });
      const failedPolicies = result?.filter((policy) => {
        return policy && !policy.success && policy?.statusCode !== 404;
      });
      if (failedPolicies?.length === policyIdsToDelete.size) {
        throw new Error(deletePolicyError(configs[0][ConfigKey.NAME]));
      }
      return result;
    }
  }

  async getAgentPolicies(spaceId: string = ALL_SPACES_ID) {
    return getAgentPoliciesAsInternalUser({ server: this.server, spaceId });
  }

  /**
   * Idempotent, minimal-churn rebalance for a scalable (condition-sharded)
   * private location. Every monitor is pinned to the location's single agent
   * policy; distribution is expressed as a per-monitor `${agent.id}` condition.
   * This reads each monitor's current pin, runs the {@link rebalanceByCost}
   * placement pass (failover of stale monitors + cost load-balancing onto
   * stability-gated recovery agents, moving nothing else), and rewrites only the
   * conditions of monitors whose agent actually changed — reusing the existing
   * package-policy content and flipping only `condition`, never decrypting or
   * regenerating monitor configs like {@link editMonitors}. Steady state
   * performs zero writes.
   *
   * The two agent sets serve opposite goals. `recoveryAgentIds` (a
   * stability-gated subset of `healthyAgentIds`) are the only agents eligible to
   * *receive* load-balancing moves, so a freshly-recovered ("flapping") agent
   * can't pull healthy monitors onto itself only to shed them on its next
   * bounce. Failover is independent of that gate: a dead agent's monitors are
   * placed on any of the full `healthyAgentIds`, so they evacuate immediately
   * even when the only currently-live agents aren't stable yet.
   *
   * Browser monitors are placed only on `browserAgentIds` (elastic-agent-complete).
   * An empty list pins them to a sentinel that matches no agent, so they do not
   * run on the standard image.
   */
  async rebalanceShards({
    location,
    healthyAgentIds,
    recoveryAgentIds,
    browserAgentIds,
    capacities,
    signal,
  }: {
    location: { id: string; label?: string; agentPolicyId: string };
    healthyAgentIds: string[];
    recoveryAgentIds?: string[];
    browserAgentIds: string[];
    capacities?: ReadonlyMap<string, number>;
    signal: AbortSignal;
  }): Promise<RebalanceShardsResult> {
    if (healthyAgentIds.length === 0) {
      return EMPTY_REBALANCE_RESULT;
    }
    signal.throwIfAborted();
    const pkgPolicies = await this.packagePolicyService.listByAgentPolicy({
      agentPolicyId: location.agentPolicyId,
      signal,
    });
    if (pkgPolicies.length === 0) {
      return {
        ...EMPTY_REBALANCE_RESULT,
        monitorsPerAgent: Object.fromEntries(healthyAgentIds.map((agentId) => [agentId, 0])),
      };
    }

    const monitors = toMonitorPlacements(pkgPolicies, location.id);
    const assignment = rebalanceByCost(monitors, healthyAgentIds, {
      capacities,
      recoveryAgentIds,
      browserAgentIds,
    });
    const updatesBySpace = toConditionUpdates(pkgPolicies, assignment, location.id);
    const unpinnedIds = new Set(
      pkgPolicies.filter(({ condition }) => typeof condition !== 'string').map(({ id }) => id)
    );

    let moved = 0;
    let failedMoves = 0;
    let newlyPinned = 0;
    for (const [spaceId, policiesToUpdate] of updatesBySpace) {
      signal.throwIfAborted();
      // Update in the policy's own recorded space (grouped in toConditionUpdates),
      // not via the agent-policy-derived routing — see bulkUpdateInSpace.
      const failed = await this.packagePolicyService.bulkUpdateInSpace({
        policiesToUpdate,
        spaceId,
      });
      // Count only successful moves (a failed bulkUpdate leaves the old pin).
      moved += policiesToUpdate.length - failed.length;
      failedMoves += failed.length;
      const failedIds = new Set(failed.map(({ update }) => update.id));
      newlyPinned += policiesToUpdate.filter(
        ({ update: { id, attributes } }) =>
          unpinnedIds.has(id) &&
          !failedIds.has(id) &&
          agentIdFromCondition(attributes.condition) !== undefined
      ).length;
      if (failed.length > 0) {
        // Not terminal: the rebalance is idempotent and retried every cycle, so
        // the next run re-attempts these same moves. warn (not error) — no
        // operator action is needed unless it persists across cycles.
        this.server.logger.warn(
          `[rebalanceShards] Failed to move ${failed.length} monitors for location ${
            location.label ?? location.id
          }`
        );
      }
    }

    return {
      total: pkgPolicies.length,
      moved,
      failed: failedMoves,
      newlyPinned,
      ...summarizeRebalance({ monitors, assignment, healthyAgentIds }),
    };
  }

  async getAgentPolicyRevision(agentPolicyId: string): Promise<number | undefined> {
    const [agentPolicy] = await this.server.fleet.agentPolicyService.getByIds(
      this.server.coreStart.savedObjects.createInternalRepository(),
      [{ id: agentPolicyId, spaceId: ALL_SPACES_ID }],
      { ignoreMissing: true, fields: ['revision'] }
    );
    return agentPolicy?.revision;
  }

  async bumpAgentPolicyRevision(agentPolicyId: string): Promise<void> {
    await bumpAgentPolicyRevision(this.server, agentPolicyId);
  }

  /**
   * Drops every `${agent.id}` pin on private-location package policies so
   * monitors run unfiltered on every agent. Used when shard rebalancing is
   * turned off or the license no longer covers sharding. Dedupes by agent
   * policy so a shared policy is listed once.
   */
  async clearShardConditions(): Promise<{ cleared: number; failed: number }> {
    const soClient = this.server.coreStart.savedObjects.createInternalRepository();
    const locations = await getPrivateLocations(soClient, ALL_SPACES_ID);
    const agentPolicyIds = [...new Set(locations.map((location) => location.agentPolicyId))];

    let cleared = 0;
    let failed = 0;
    for (const agentPolicyId of agentPolicyIds) {
      const pkgPolicies = await this.packagePolicyService.listByAgentPolicy({ agentPolicyId });
      const updatesBySpace = toClearedConditionUpdates(pkgPolicies);

      for (const [spaceId, policiesToUpdate] of updatesBySpace) {
        const failedBatch = await this.packagePolicyService.bulkUpdateInSpace({
          policiesToUpdate,
          spaceId,
        });
        cleared += policiesToUpdate.length - failedBatch.length;
        failed += failedBatch.length;
        if (failedBatch.length > 0) {
          this.server.logger.warn(
            `[clearShardConditions] Failed to clear ${failedBatch.length} monitor pin(s) on agent policy ${agentPolicyId}`
          );
        }
      }
    }

    return { cleared, failed };
  }
}

const throwAddEditError = (hasPolicy: boolean, location?: string, name?: string) => {
  throw new Error(
    `Unable to ${hasPolicy ? 'update' : 'create'} Synthetics package policy ${
      name ? 'for monitor ' + name : ''
    } for private location: ${location}`
  );
};

const deletePolicyError = (name: string, location?: string) => {
  return `Unable to delete Synthetics package policy for monitor ${name} with private location ${location}`;
};

const browserNeedsCompleteAgentReason = (locationLabel: string) =>
  i18n.translate('xpack.synthetics.privateLocation.browserNeedsCompleteAgent', {
    defaultMessage:
      'Browser monitors run only on the elastic-agent-complete image, and no complete agent is enrolled in {locationLabel}.',
    values: { locationLabel },
  });
