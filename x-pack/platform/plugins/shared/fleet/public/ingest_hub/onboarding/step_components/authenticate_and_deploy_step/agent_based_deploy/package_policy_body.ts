/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegistryVarGroup } from '../../../../../../common/types/models/package_spec';
import type { AwsServiceMatrixEntry } from '../../../aws_service_matrix';
import { getDefaultEnabledDataStreams } from '../../../aws_service_matrix';
import type { AuthenticateAndDeployStepState } from '../../../onboarding_flow_context';
import type { ServiceVars } from '../../service_settings_step/use_service_settings';
import {
  applyInputVars,
  buildPackageInputs,
  buildPackageVars,
  disableUnselectedStreams,
  getPackageVarNames,
} from '../package_inputs';
import type { PackageInputEntry, AgentCredentialVars } from '../package_inputs';
import { REGION_FIELD_NAMES } from '../../service_settings_step/field_config';
import type { DeployGroup } from '../deploy_groups';
import type { SecretRefValue } from '../secret_refs';
import {
  buildGroupPolicyNameStem,
  deriveGroupPolicyName,
  getCreateDatasetTemplates,
} from '../deploy_group_helpers';
import {
  getPolicySettings,
  getPolicyVarSettings,
  type PolicySettings,
} from '../../../common/policy_settings';

export interface BuildPackagePolicyOpts {
  namespace: string;
  globalRegion: string;
  storedServiceVars: Record<string, ServiceVars>;
  authenticateAndDeployStep: AuthenticateAndDeployStepState;
  pkgVersion: string;
  agentCredentials?: AgentCredentialVars;
  /** Integration name as entered in step 2; the policy name is derived from it. */
  integrationName?: string;
  description?: string;
  /** Package policy fields from Step 2 that every policy gets, such as the output. */
  policySettings?: PolicySettings;
}

export interface PkgInfo {
  vars?: Array<{ name: string }>;
  version?: string;
  /** All policy templates from the package manifest — used to disable unrelated inputs. */
  policy_templates?: Array<{
    name: string;
    data_streams?: string[];
    inputs?: Array<{ type: string; id?: string; vars?: Array<{ name: string }> }>;
  }>;
  data_streams?: Array<{ path: string; dataset?: string; streams?: Array<{ input: string }> }>;
}

/**
 * Build a human-readable package policy name for a group.
 *
 * - Bundled originals (isDuplicateGroup: false): named after the package (e.g. "aws-logs").
 *   Date.now() suffix prevents cross-session name collisions (Fleet enforces unique names).
 * - Duplicates (isDuplicateGroup: true): named after the instance name the user typed.
 *
 * With an integration name, `deriveGroupPolicyName` decides instead and the Date.now() suffix is
 * dropped.
 */
export function buildPackagePolicyName(group: DeployGroup, integrationName?: string): string {
  const derived = deriveGroupPolicyName(group, integrationName);
  if (derived) return derived;
  // Without an integration name (sessions that predate the field), keep the generated name.
  if (group.isDuplicateGroup) {
    const { instance } = group.members[0];
    const safe = instance.name.slice(0, 60).replace(/[^a-zA-Z0-9_\-. ]/g, '_');
    return `${safe}-${Date.now()}`;
  }
  // Bundled originals — named after the package.
  return `${buildGroupPolicyNameStem(group)}-${Date.now()}`;
}

/**
 * Build the set of input keys belonging to policy templates OTHER than this service's PT.
 *
 * Fleet's simplified-to-legacy expansion calls packageToPackagePolicy(pkgInfo, ...) which expands
 * ALL policy templates' inputs and enables them according to their manifest defaults. Unrelated
 * inputs that default to enabled will then be validated — and fail if their required vars are
 * absent. Explicitly marking them disabled prevents validation (Fleet skips disabled inputs/streams).
 *
 * Input key format: `<ptName>-<inputType>` — the same format buildPackageInputs uses.
 */
function buildDisabledInputsForOtherTemplates(
  pkgInfo: PkgInfo,
  servicePolicyTemplates: string[]
): Record<string, { enabled: false }> {
  const ptSet = new Set(servicePolicyTemplates);
  const disabled: Record<string, { enabled: false }> = {};
  for (const pt of pkgInfo.policy_templates ?? []) {
    if (ptSet.has(pt.name)) continue;
    for (const input of pt.inputs ?? []) {
      const inputType = input.id ?? input.type;
      disabled[`${pt.name}-${inputType}`] = { enabled: false };
    }
  }
  return disabled;
}

/**
 * Build the set of input keys of this service's OWN policy templates that are not in `enabledKeys`.
 *
 * Fleet only overrides the inputs present in the request; an omitted input keeps its manifest
 * default, which is enabled for most. So an input the user switched off (GuardDuty's API input
 * when only S3 is collected), or that pruneUnsatisfiedInputs dropped, would still be validated and
 * fail on its required vars. Sending it as disabled makes Fleet skip it, as the agentless path
 * does for every input outside the selection.
 */
function buildDisabledInputsForOwnTemplates(
  pkgInfo: PkgInfo,
  servicePolicyTemplates: string[],
  enabledKeys: Set<string>
): Record<string, { enabled: false }> {
  const ptSet = new Set(servicePolicyTemplates);
  const disabled: Record<string, { enabled: false }> = {};
  for (const pt of pkgInfo.policy_templates ?? []) {
    if (!ptSet.has(pt.name)) continue;
    for (const input of pt.inputs ?? []) {
      const inputKey = `${pt.name}-${input.id ?? input.type}`;
      if (!enabledKeys.has(inputKey)) disabled[inputKey] = { enabled: false };
    }
  }
  return disabled;
}

/** Recover the input type from buildPackageInputs' `<ptName>-<inputType>` key. */
function getInputType(inputKey: string, service: AwsServiceMatrixEntry): string {
  const ptName = service.policyTemplate ?? service.id;
  return inputKey.startsWith(`${ptName}-`) ? inputKey.slice(ptName.length + 1) : inputKey;
}

/** Required user-facing var names for one input — the same narrowing step 2 applies. */
function getRequiredVarNamesForInput(service: AwsServiceMatrixEntry, inputType: string): string[] {
  return Object.entries(service.varDefsByInput?.[inputType] ?? {})
    .filter(([name, rawDef]) => {
      const def = rawDef as { required?: boolean; show_user?: boolean; type?: string };
      if (def?.required !== true) return false;
      if (def.show_user !== true) return false;
      if (def.type === 'bool') return false;
      if (REGION_FIELD_NAMES.has(name)) return false;
      return true;
    })
    .map(([name]) => name);
}

/**
 * The stream-level var_groups that apply to one stream of `inputType`. buildPackageInputs keys
 * streams as `<packageName>.<dsId>`, so the stream's own data stream decides: another data stream
 * on the same input may declare different groups, or none. Falls back to the service-wide union
 * only when the key does not name a known data stream.
 */
function getVarGroupsForStream(
  service: AwsServiceMatrixEntry,
  inputType: string,
  streamKey: string
): RegistryVarGroup[] {
  const prefix = `${service.packageName}.`;
  const dsId = streamKey.startsWith(prefix) ? streamKey.slice(prefix.length) : undefined;
  const dsInfo = dsId ? service.varDefsByDataStream?.[dsId] : undefined;
  if (dsInfo) return dsInfo.varGroupsByInput?.[inputType] ?? [];
  return service.varGroupsByInput?.[inputType] ?? [];
}

/**
 * Required var names for one stream: the input's required vars plus the vars of the option
 * selected for each required stream-level var_group (region vars are backfilled by
 * buildStreamVars, so they never block). Streams are per data stream, and Fleet validates each
 * one independently.
 */
function getRequiredVarNamesForStream(
  service: AwsServiceMatrixEntry,
  inputType: string,
  streamKey: string,
  stream: PackageInputEntry['streams'][string]
): string[] {
  const selectedOptionVars = getVarGroupsForStream(service, inputType, streamKey)
    .filter((group) => group.required)
    .flatMap((group) => {
      const selected = stream.var_group_selections?.[group.name];
      const option = group.options.find((o) => o.name === selected) ?? group.options[0];
      return (option?.vars ?? []).filter((name) => !REGION_FIELD_NAMES.has(name));
    });
  return [...getRequiredVarNamesForInput(service, inputType), ...selectedOptionVars];
}

function isVarSatisfied(value: string | boolean | string[] | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true; // booleans and numbers are satisfied by being present
}

function pruneUnsatisfiedInputs(
  inputs: Record<string, PackageInputEntry>,
  service: AwsServiceMatrixEntry
): Record<string, PackageInputEntry> {
  const kept: Record<string, PackageInputEntry> = {};

  for (const [inputKey, entry] of Object.entries(inputs)) {
    const inputType = getInputType(inputKey, service);

    // Every stream of the input must satisfy every required var (none required → kept).
    const allStreamsSatisfied = Object.entries(entry.streams).every(([streamKey, stream]) =>
      getRequiredVarNamesForStream(service, inputType, streamKey, stream).every((name) =>
        isVarSatisfied(stream.vars?.[name])
      )
    );

    if (allStreamsSatisfied) {
      kept[inputKey] = entry;
    }
  }

  return kept;
}

/**
 * Human-readable list of the required vars that blocked every input, for the error message.
 * Reported as `input: var, var` per input so a multi-input service says which one is closest.
 */
function describeMissingRequiredVars(
  inputs: Record<string, PackageInputEntry>,
  service: AwsServiceMatrixEntry
): string {
  const parts: string[] = [];

  for (const [inputKey, entry] of Object.entries(inputs)) {
    const inputType = getInputType(inputKey, service);
    const missing = new Set<string>();

    for (const [streamKey, stream] of Object.entries(entry.streams)) {
      for (const name of getRequiredVarNamesForStream(service, inputType, streamKey, stream)) {
        if (!isVarSatisfied(stream.vars?.[name])) missing.add(name);
      }
    }

    if (missing.size > 0) parts.push(`${inputType}: ${[...missing].join(', ')}`);
  }

  return parts.join('; ');
}

/** Map package policy ids back by name. Index alignment is an undocumented property of the
 *  server-side loop — names are ours and unique so keying by name is safe. */
export function mapPolicyIdsByName(
  responsePolicies: Array<{ id: string; name: string }> | undefined
): Map<string, string> {
  return new Map((responsePolicies ?? []).map((pp) => [pp.name, pp.id]));
}

/**
 * Build the package-policy body for a deploy group (one or more services sharing a package).
 *
 * For bundled originals, all members' inputs are merged into one document via buildPackageInputs.
 * For duplicate groups, there is exactly one member and the build is equivalent to the old
 * per-instance approach.
 *
 * NOTE: cloud_connector is NOT included — it is an agentless-only auth mechanism.
 * Any connectorId on authenticateAndDeployStep is intentionally ignored here.
 *
 * NOTE: namespace is only set when the group has one. Fleet schema documents "When not specified,
 * it inherits the agent policy namespace", so an unset namespace lets each agent policy's apply.
 */
export async function buildGroupPackagePolicy(
  group: DeployGroup,
  pkgInfo: PkgInfo,
  opts: BuildPackagePolicyOpts
): Promise<{
  name: string;
  description?: string;
  package: { name: string; version: string };
  namespace?: string;
  output_id?: string;
  condition?: string;
  additional_datastreams_permissions?: string[];
  vars?: Record<string, string | SecretRefValue | null>;
  create_dataset_templates?: boolean;
  inputs: Record<string, unknown>;
}> {
  const { members } = group;
  const firstService = members[0].service;
  const {
    globalRegion,
    storedServiceVars,
    authenticateAndDeployStep,
    pkgVersion,
    agentCredentials,
    integrationName,
    description,
    policySettings,
  } = opts;
  const descriptionField = description?.trim() ? { description: description.trim() } : {};
  const policySettingsFields = getPolicySettings(policySettings, 'agent_based');
  const createDatasetTemplates = getCreateDatasetTemplates(group, storedServiceVars);
  const createDatasetTemplatesField =
    createDatasetTemplates !== undefined
      ? { create_dataset_templates: createDatasetTemplates }
      : {};

  // Build serviceVarsMap for all members. Key by service.id for buildPackageInputs.
  // Look up vars by instanceId first; fall back to serviceId for sessions predating instance keying.
  // Guard enabledDataStreams against stale session state: package updates can remove data streams,
  // so only keep dsIds the current service matrix actually recognises.
  const serviceVarsMap: Record<string, ServiceVars> = {};
  for (const { instance, service } of members) {
    const rawVars = storedServiceVars[instance.instanceId] ?? storedServiceVars[instance.serviceId];
    if (!rawVars) {
      serviceVarsMap[service.id] = {
        enabledDataStreams: getDefaultEnabledDataStreams(service),
        varsByDataStream: {},
      };
    } else {
      const filtered = rawVars.enabledDataStreams.filter((dsId) =>
        service.dataStreams.includes(dsId)
      );
      serviceVarsMap[service.id] =
        filtered.length === rawVars.enabledDataStreams.length
          ? rawVars
          : { ...rawVars, enabledDataStreams: filtered };
    }
  }

  const services = members.map(({ service }) => service);
  const allInputs = buildPackageInputs(
    services,
    serviceVarsMap,
    globalRegion,
    getPolicyVarSettings(policySettings, 'agent_based')
  );

  // For a bundled group (multiple services), we apply per-service pruning independently.
  // For a duplicate group (one member), this is equivalent to the old single-target pruning.
  // We prune inputs per-service and merge results.
  const prunedInputs: Record<string, PackageInputEntry> = {};
  if (group.isDuplicateGroup || members.length === 1) {
    // Single-member group — prune against that service's varDefs.
    const pruned = pruneUnsatisfiedInputs(allInputs, firstService);
    Object.assign(prunedInputs, pruned);
  } else {
    // Bundled originals — each service contributes its own inputs. Prune per service.
    for (const { service } of members) {
      // Extract only the inputs belonging to this service's policy template.
      const ptName = service.policyTemplate ?? service.id;
      const serviceInputs = Object.fromEntries(
        Object.entries(allInputs).filter(([key]) => key.startsWith(`${ptName}-`))
      );
      const pruned = pruneUnsatisfiedInputs(serviceInputs, service);
      Object.assign(prunedInputs, pruned);
    }
  }

  const pkgVarNames = getPackageVarNames(pkgInfo);
  const vars = buildPackageVars(
    globalRegion,
    authenticateAndDeployStep.staticKeys,
    pkgVarNames,
    agentCredentials,
    authenticateAndDeployStep.existingSecretRefs,
    getPolicyVarSettings(policySettings, 'agent_based', pkgVarNames)
  );

  // Services of a shared template (aws_otel) must switch off their unselected sibling streams.
  disableUnselectedStreams(prunedInputs, pkgInfo);

  // Packages that declare region and credentials on the input (e.g. aws_otel) get them there.
  applyInputVars(prunedInputs, pkgInfo, (inputVarNames) =>
    buildPackageVars(
      globalRegion,
      authenticateAndDeployStep.staticKeys,
      inputVarNames,
      agentCredentials,
      authenticateAndDeployStep.existingSecretRefs,
      getPolicyVarSettings(policySettings, 'agent_based', inputVarNames)
    )
  );

  if (Object.keys(prunedInputs).length === 0) {
    if (Object.keys(allInputs).length === 0) {
      // No inputs were built at all — the service has no configured data streams (e.g. aws_logs
      // which has no dataStreams in the matrix). Send all inputs explicitly disabled so Fleet
      // installs the package with everything off, matching the Fleet UI's default toggle state.
      const servicePts = members.map(({ service }) => service.policyTemplate ?? service.id);
      const disabledOtherInputs = buildDisabledInputsForOtherTemplates(pkgInfo, servicePts);
      const selfDisabled = buildDisabledInputsForOwnTemplates(pkgInfo, servicePts, new Set());
      return {
        name: buildPackagePolicyName(group, integrationName),
        ...descriptionField,
        package: { name: firstService.packageName, version: pkgVersion },
        ...(group.namespace ? { namespace: group.namespace } : {}),
        ...policySettingsFields,
        ...createDatasetTemplatesField,
        ...(vars ? { vars } : {}),
        inputs: { ...disabledOtherInputs, ...selfDisabled },
      };
    }
    // For a single-member group, report the specific missing fields.
    if (members.length === 1) {
      const missing = describeMissingRequiredVars(allInputs, firstService);
      throw new Error(
        `No fully configured input for ${firstService.name}` +
          (missing ? ` — missing ${missing}.` : '.')
      );
    }
    // For a bundled group, every service stripped its inputs — report the first one.
    throw new Error(`No fully configured input for ${firstService.name} (and possibly others).`);
  }

  // Disable all inputs from other policy templates in the package, and the inputs of this
  // service's own templates that were not selected: both would otherwise keep their enabled
  // manifest default and be validated.
  const servicePts = members.map(({ service }) => service.policyTemplate ?? service.id);
  const disabledOtherInputs = buildDisabledInputsForOtherTemplates(pkgInfo, servicePts);
  const disabledOwnInputs = buildDisabledInputsForOwnTemplates(
    pkgInfo,
    servicePts,
    new Set(Object.keys(prunedInputs))
  );

  return {
    name: buildPackagePolicyName(group, integrationName),
    ...descriptionField,
    package: { name: firstService.packageName, version: pkgVersion },
    ...(group.namespace ? { namespace: group.namespace } : {}),
    ...policySettingsFields,
    ...createDatasetTemplatesField,
    ...(vars ? { vars } : {}),
    // disabled entries first so our enabled inputs win if there's any key overlap
    inputs: { ...disabledOtherInputs, ...disabledOwnInputs, ...prunedInputs },
  };
}
