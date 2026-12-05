/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sendCreateAgentlessPolicy } from '../../../../hooks/use_request/agentless_policy';
import { sendGetPackageInfoByKey } from '../../../../hooks/use_request/epm';

import type { AwsServiceMatrixEntry } from '../../aws_service_matrix';
import { getDefaultEnabledDataStreams } from '../../aws_service_matrix';
import type {
  AuthenticateAndDeployStepState,
  ServiceChipState,
} from '../../onboarding_flow_context';
import type { ServiceVars, ServiceInstance } from '../service_settings_step/use_service_settings';
import {
  buildPackageInputs,
  applyInputVars,
  buildPackageVars,
  disableUnselectedStreams,
  getPackageVarNames,
} from './package_inputs';
import {
  getCreateDatasetTemplates,
  reconcileInstances,
  groupByPackage,
  buildGroupPolicyNameStem,
  deriveGroupPolicyName,
  DEFAULT_NAMESPACE,
} from './deploy_group_helpers';
import {
  getPolicySettings,
  getPolicyVarSettings,
  type PolicySettings,
} from '../../common/policy_settings';
export { collectDeployResults } from './deploy_group_helpers';

/**
 * A deploy group is the unit of one `sendCreateAgentlessPolicy` call.
 *
 * - Bundled originals: one group per package, covering all non-duplicate managed-integration instances
 *   of that package. This restores the pre-PR behaviour (one agent policy for all selected
 *   services of the same package) and keeps resource usage equivalent to a non-duplicate deploy.
 * - Duplicates: one group per instance, because duplicate instances of the same service would
 *   collide inside `buildPackageInputs` (stream keys map on dataset name, which is shared).
 */
export interface DeployGroup {
  /**
   * Package name (suffixed with `__<namespace>` when one is set) — used for bundled originals.
   * InstanceId — used for duplicates.
   */
  groupId: string;
  /** All instanceIds whose status, policyId, and error this call resolves. */
  instanceIds: string[];
  members: Array<{ instance: ServiceInstance; service: AwsServiceMatrixEntry }>;
  isDuplicateGroup: boolean;
  /** Namespace shared by every member. Empty means the policy inherits the agent policy's. */
  namespace: string;
  /** Sanitized policy name prefix for bundled originals, unique within one deploy. */
  policyNameStem?: string;
  /**
   * What follows the integration name in the group's policy name (`aws_bedrock`, `prod`, … or
   * empty for the bare-name policy), unique within one deploy even where different packages and
   * namespaces would spell the same suffix.
   */
  policyNameSuffix?: string;
  /**
   * The package whose policy keeps the integration name as entered. The main `aws` package, or
   * the only package of the deploy when there is just one (the name already tells which).
   */
  bareNamePackage?: string;
}

export interface GroupDeployOutcome {
  policyId?: string;
}

/**
 * Build deploy groups from the current instance list.
 *
 * Grouping strategy:
 *   - Originals (isDuplicate: false): one group per package, bundled into a single
 *     sendCreateAgentlessPolicy call.
 *   - Duplicates (isDuplicate: true): one group per instance, because duplicate instances
 *     of the same service share the same stream key inside buildPackageInputs and would
 *     silently overwrite each other if bundled.
 */
export function buildDeployGroups(
  instances: ServiceInstance[],
  selectedServiceIds: string[],
  servicesMap: Map<string, AwsServiceMatrixEntry>,
  storedServiceVars: Record<string, ServiceVars> = {},
  globalNamespace?: string
): DeployGroup[] {
  // Reconcile persisted instances against the current selectedServiceIds — the same logic
  // use_service_settings applies in-memory. Without this, a user who goes back to step 1 and
  // changes their selection would deploy stale instances (deselected services deployed, newly
  // selected services skipped) because setGlobalRegion and Continue don't re-persist instances.
  const resolved: ServiceInstance[] = reconcileInstances(
    instances,
    selectedServiceIds,
    servicesMap
  );

  const originals: Array<{ instance: ServiceInstance; service: AwsServiceMatrixEntry }> = [];
  const duplicates: Array<{ instance: ServiceInstance; service: AwsServiceMatrixEntry }> = [];

  for (const inst of resolved) {
    const service = servicesMap.get(inst.serviceId);
    if (!service) continue;
    // TODO(agent-based): agent-based duplicate deploy support tracked in #9079.
    // ECF duplicates are no longer possible — Duplicate action is hidden for ECF-only services.
    if (
      !service.deploymentMethods.some((dm) => dm.method === 'managed_integration' && dm.preferred)
    ) {
      continue;
    }
    if (inst.isDuplicate) {
      duplicates.push({ instance: inst, service });
    } else {
      originals.push({ instance: inst, service });
    }
  }

  // An instance without a namespace of its own takes the global one, and without that deploys into
  // the default one, so it shares a policy with the instances that name it explicitly.
  return groupByPackage(
    originals,
    duplicates,
    storedServiceVars,
    DEFAULT_NAMESPACE,
    globalNamespace
  );
}

function buildAgentlessPolicyName(group: DeployGroup, integrationName?: string): string {
  const derived = deriveGroupPolicyName(group, integrationName);
  if (derived) return derived;
  // Without an integration name (sessions that predate the field), keep the generated name.
  // Date.now() suffix prevents cross-session collisions: Fleet enforces unique agent-policy
  // names space-wide, so a fresh-session re-run would fail without it.
  // Truncate to stay within Fleet's policy name length limit.
  if (group.isDuplicateGroup) {
    const { instance } = group.members[0];
    const safe = instance.instanceId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const name = instance.name.slice(0, 40).replace(/[^a-zA-Z0-9_-]/g, '_');
    return `${safe}-${name}-${Date.now()}`;
  }
  // Bundled originals — named after the package.
  return `${buildGroupPolicyNameStem(group)}-${Date.now()}`;
}

export async function deployGroup(
  group: DeployGroup,
  {
    namespace,
    globalRegion,
    storedServiceVars,
    authenticateAndDeployStep,
    integrationName,
    description,
    policySettings,
  }: {
    namespace: string;
    globalRegion: string;
    storedServiceVars: Record<string, ServiceVars>;
    authenticateAndDeployStep: AuthenticateAndDeployStepState;
    /** Integration name as entered in step 2; the policy name is derived from it. */
    integrationName?: string;
    description?: string;
    /** Package policy fields from Step 2 that every policy gets, where agentless supports them. */
    policySettings?: PolicySettings;
  }
): Promise<GroupDeployOutcome> {
  // All members share the same packageName — use the first for pkg info.
  const { service: firstService } = group.members[0];
  const pkgInfoResponse = await sendGetPackageInfoByKey(firstService.packageName);
  const pkgInfo = pkgInfoResponse.data?.item;
  const pkgVersion = pkgInfo?.version;
  if (!pkgVersion) {
    throw new Error(`Package ${firstService.packageName} is not installed`);
  }

  const { connectorId, staticKeys } = authenticateAndDeployStep;

  const serviceVarsMap: Record<string, ServiceVars> = {};
  for (const { instance, service } of group.members) {
    serviceVarsMap[service.id] = storedServiceVars[instance.instanceId] ?? {
      enabledDataStreams: getDefaultEnabledDataStreams(service),
      varsByDataStream: {},
    };
  }

  const services = group.members.map(({ service }) => service);
  const inputs = buildPackageInputs(
    services,
    serviceVarsMap,
    globalRegion,
    getPolicyVarSettings(policySettings, 'managed_integration')
  );

  // Explicitly disable all package inputs not in our selection to avoid Fleet defaulting
  // enabled inputs that would cause "not allowed for agentless" errors.
  const pkgTemplates: Array<{
    name?: string;
    type?: string;
    input?: string;
    inputs?: Array<{ type: string }>;
  }> = (pkgInfo as any).policy_templates ?? [];
  for (const template of pkgTemplates) {
    // Input-only templates have `input` (singular, the collector type e.g. 'otelcol') and
    // `type` (signal type e.g. 'metrics'). Use `input` for the key — `type` is wrong here.
    const templateInputs = template.inputs ?? (template.input ? [{ type: template.input }] : []);
    for (const input of templateInputs) {
      const key = template.name ? `${template.name}-${input.type}` : input.type;
      if (!inputs[key]) {
        inputs[key] = { enabled: false, streams: {} };
      }
    }
  }

  disableUnselectedStreams(inputs, pkgInfo);

  const pkgVarNames = getPackageVarNames(pkgInfo);
  // Refs of a sibling policy let a new group reuse credentials the user kept; Fleet tracks them
  // on the new policy too, so deleting the sibling does not delete the shared secret.
  const vars = buildPackageVars(
    globalRegion,
    staticKeys,
    pkgVarNames,
    undefined,
    connectorId ? undefined : authenticateAndDeployStep.existingSecretRefs,
    getPolicyVarSettings(policySettings, 'managed_integration', pkgVarNames)
  );
  applyInputVars(inputs, pkgInfo, (inputVarNames) =>
    buildPackageVars(
      globalRegion,
      staticKeys,
      inputVarNames,
      undefined,
      connectorId ? undefined : authenticateAndDeployStep.existingSecretRefs,
      getPolicyVarSettings(policySettings, 'managed_integration', inputVarNames)
    )
  );

  const createDatasetTemplates = getCreateDatasetTemplates(group, storedServiceVars);

  const response = await sendCreateAgentlessPolicy({
    name: buildAgentlessPolicyName(group, integrationName),
    ...(description?.trim() ? { description: description.trim() } : {}),
    namespace: group.namespace || namespace,
    package: { name: firstService.packageName, version: pkgVersion },
    ...(vars ? { vars } : {}),
    inputs,
    ...(createDatasetTemplates !== undefined
      ? { create_dataset_templates: createDatasetTemplates }
      : {}),
    ...getPolicySettings(policySettings, 'managed_integration'),
    ...(connectorId
      ? {
          cloud_connector: {
            enabled: true,
            cloud_connector_id: connectorId,
            target_csp: 'aws' as const,
          },
        }
      : {}),
  });

  return { policyId: response?.item?.id };
}

export function buildInstanceStatuses(
  targets: string[],
  failedInstances: string[],
  succeededState: ServiceChipState = 'instantiating'
): Record<string, ServiceChipState> {
  const statuses: Record<string, ServiceChipState> = {};
  const failedSet = new Set(failedInstances);

  for (const instanceId of targets) {
    statuses[instanceId] = failedSet.has(instanceId) ? 'error' : succeededState;
  }

  return statuses;
}
