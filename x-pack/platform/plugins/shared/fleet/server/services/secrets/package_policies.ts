/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import { escapeQuotes } from '@kbn/es-query';
import { keyBy } from 'lodash';
import { parse } from 'yaml';

import { packageHasNoPolicyTemplates } from '../../../common/services/policy_template';
import type {
  NewPackagePolicy,
  PackagePolicyConfigRecordEntry,
  RegistryStream,
  UpdatePackagePolicy,
} from '../../../common';
import { SO_SEARCH_LIMIT } from '../../../common';
import {
  PACKAGE_POLICY_SECRET_IDS_MAX_SIZE,
  PACKAGE_POLICY_SECRET_YAML_MAX_LENGTH,
} from '../../../common/constants';
import {
  isPlainObject,
  validateStructuredSecretYaml,
} from '../../../common/services/validate_package_policy';
import {
  doesPackageHaveIntegrations,
  getInputEffectiveName,
  getNormalizedDataStreams,
  getNormalizedInputs,
} from '../../../common/services';
import type {
  PackageInfo,
  PackagePolicy,
  RegistryVarsEntry,
  Secret,
  VarSecretReference,
  SecretReference,
  SecretPath,
} from '../../types';
import { PackagePolicyRequestError } from '../../errors';
import { appContextService } from '../app_context';
import { packagePolicyService } from '../package_policy';

import { createSecrets, deleteSecrets, toCompiledSecretRef } from './common';
import { findFleetPoliciesUsingSecrets } from './fleet_policies';

/**
 * Given a new package policy, extracts any secrets, creates them in Elasticsearch,
 * and returns a new package policy with secret references in place of the
 * original secret values, along with an array of secret references for
 * storage on the package policy object itself.
 */
export async function extractAndWriteSecrets(opts: {
  packagePolicy: NewPackagePolicy;
  packageInfo: PackageInfo;
  esClient: ElasticsearchClient;
}): Promise<{ packagePolicy: NewPackagePolicy; secretReferences: SecretReference[] }> {
  const { packagePolicy, packageInfo, esClient } = opts;
  const secretPaths = getPolicySecretPathsWithType(packagePolicy, packageInfo);
  const cloudConnectorsSecretReferences =
    packagePolicy.supports_cloud_connector && packagePolicy.cloud_connector_id
      ? getCloudConnectorSecretReferences(packagePolicy, secretPaths)
      : [];

  if (!secretPaths.length) {
    return { packagePolicy, secretReferences: [] };
  }

  const secretsToCreate = secretPaths.filter(
    (secretPath) => !!secretPath.value.value && secretPath.value.value.isSecretRef !== true
  );
  // Vars that already carry a secret ref (e.g. reusing the credentials of a sibling policy) are
  // left in place; they must still be tracked so deleting the sibling does not delete the secret.
  const providedSecretRefs = secretPaths.filter(
    (secretPath) => secretPath.value.value?.isSecretRef === true
  );

  const hasCloudConnectorSecretReferences =
    packagePolicy.supports_cloud_connector &&
    packagePolicy.cloud_connector_id &&
    cloudConnectorsSecretReferences.length;

  // The refs of a cloud connector belong to the connector, which may have just been created and
  // is not referenced by any package policy yet: they are accepted as they are.
  if (hasCloudConnectorSecretReferences) {
    return { packagePolicy, secretReferences: cloudConnectorsSecretReferences };
  }

  assertValidProvidedStructuredSecretRefs(providedSecretRefs);

  const extractionPlans = prepareSecretExtractions(secretsToCreate);
  const secrets = await createSecrets({
    esClient,
    values: extractionPlans.map((plan) =>
      plan.kind === 'yaml-structured' ? plan.values : plan.value
    ),
  });

  const policyWithSecretRefs = getPolicyWithSecretReferences(
    extractionPlans,
    secrets,
    packagePolicy
  );

  return {
    packagePolicy: policyWithSecretRefs,
    secretReferences: [
      ...secrets.reduce((acc: SecretReference[], secret) => {
        if (Array.isArray(secret)) {
          return [...acc, ...secret.map(({ id }) => ({ id }))];
        }
        return [...acc, { id: secret.id }];
      }, []),
      ...providedSecretRefs.flatMap((secretPath) =>
        secretPath.value.value.ids
          ? secretPath.value.value.ids.map((id: string) => ({ id }))
          : [{ id: secretPath.value.value.id }]
      ),
    ],
  };
}

/**
 * A request may carry refs to existing secrets (to reuse the credentials of a sibling policy).
 * Secret ids are not credentials of their own, so a ref is only accepted when a package policy the
 * caller can see already references that secret: this stops a request from pointing a policy at
 * an arbitrary secret id.
 */
export async function assertSecretIdsReusable(soClient: SavedObjectsClientContract, ids: string[]) {
  if (ids.length === 0) return;

  const referenced = new Set(
    (await findPackagePoliciesUsingSecrets({ soClient, ids })).map(({ id }) => id)
  );
  const unusable = ids.filter((id) => !referenced.has(id));
  if (unusable.length > 0) {
    throw new PackagePolicyRequestError(
      `Cannot reuse secret reference(s) [${unusable.join(
        ', '
      )}]: they are not referenced by a package policy you can access`
    );
  }
}

/**
 * Given a package policy update, extracts any secrets, creates them in Elasticsearch,
 * and returns a package policy update with secret references in place of the
 * original secret values, along with an array of secret references for
 * storage on the package policy object itself.
 */
export async function extractAndUpdateSecrets(opts: {
  oldPackagePolicy: PackagePolicy;
  packagePolicyUpdate: UpdatePackagePolicy;
  packageInfo: PackageInfo;
  esClient: ElasticsearchClient;
}): Promise<{
  packagePolicyUpdate: UpdatePackagePolicy;
  secretReferences: SecretReference[];
  secretsToDelete: SecretReference[];
}> {
  const { oldPackagePolicy, packagePolicyUpdate, packageInfo, esClient } = opts;
  const oldSecretPaths = getPolicySecretPathsWithType(oldPackagePolicy, packageInfo);
  const updatedSecretPaths = getPolicySecretPathsWithType(packagePolicyUpdate, packageInfo);

  if (!oldSecretPaths.length && !updatedSecretPaths.length) {
    return { packagePolicyUpdate, secretReferences: [], secretsToDelete: [] };
  }

  const { toCreate, toDelete, noChange } = diffSecretPaths(oldSecretPaths, updatedSecretPaths);

  // Handle the case of a secret being migrated from a different input type:
  // the old input no longer exists in the new package, so `oldSecretPaths` is empty and `diffSecretPaths` puts
  // the path in `toCreate`. We shouldn't create a new secret from an object value,
  // instead, preserve the existing reference exactly as-is.
  const secretsToCreate = toCreate.filter(
    (secretPath) => !!secretPath.value.value && secretPath.value.value?.isSecretRef !== true
  );
  const existingSecretRefs = toCreate.filter(
    (secretPath) => secretPath.value.value?.isSecretRef === true
  );

  assertValidProvidedStructuredSecretRefs([...existingSecretRefs, ...noChange]);

  const extractionPlans = prepareSecretExtractions(secretsToCreate);
  const createdSecrets = await createSecrets({
    esClient,
    values: extractionPlans.map((plan) =>
      plan.kind === 'yaml-structured' ? plan.values : plan.value
    ),
  });

  const policyWithSecretRefs = getPolicyWithSecretReferences(
    extractionPlans,
    createdSecrets,
    packagePolicyUpdate
  );

  const secretReferences = [
    ...noChange.reduce((acc: SecretReference[], secretPath) => {
      if (secretPath.value.value.ids) {
        return [...acc, ...secretPath.value.value.ids.map((id: string) => ({ id }))];
      }
      return [...acc, { id: secretPath.value.value.id }];
    }, []),
    ...createdSecrets.reduce((acc: SecretReference[], secret) => {
      if (Array.isArray(secret)) {
        return [...acc, ...secret.map(({ id }) => ({ id }))];
      }
      return [...acc, { id: secret.id }];
    }, []),
    // Migrated secret references (isSecretRef already set): carry them forward
    // as tracked references without re-creating the underlying Elasticsearch secret.
    ...existingSecretRefs.reduce((acc: SecretReference[], secretPath) => {
      if (secretPath.value.value.ids) {
        return [...acc, ...secretPath.value.value.ids.map((id: string) => ({ id }))];
      }
      return [...acc, { id: secretPath.value.value.id }];
    }, []),
  ];

  const secretsToDelete: SecretReference[] = [];

  toDelete.forEach((secretPath) => {
    // check if the previous secret is actually a secret refrerence
    // it may be that secrets were not enabled at the time of creation
    // in which case they are just stored as plain text
    if (secretPath.value.value?.isSecretRef === true) {
      if (secretPath.value.value.ids) {
        secretPath.value.value.ids.forEach((id: string) => {
          secretsToDelete.push({ id });
        });
      } else {
        secretsToDelete.push({ id: secretPath.value.value.id });
      }
    }
  });

  return {
    packagePolicyUpdate: policyWithSecretRefs,
    secretReferences,
    secretsToDelete,
  };
}

/**
 * Given a list of secret ids, checks whether they are still referenced by any
 * package policy saved object OR by any compiled .fleet-policies document, and
 * deletes only those that are provably unreferenced by either source.
 *
 * Fails closed: if we cannot determine whether a compiled policy references a
 * secret (e.g. agentPolicyIds is not provided, ES is unreachable, or deployment
 * was async), the secret is kept rather than deleted. A leaked secret is
 * recoverable; deleting a referenced one crashes fleet-server for the entire
 * deployment (elastic/fleet-server#7536).
 *
 * agentPolicyIds should be the union of all agent policy ids associated with the
 * package policies whose secrets are being cleaned up. Omitting it causes the
 * .fleet-policies check to be skipped and all candidates to be kept.
 */
export async function deleteSecretsIfNotReferenced(opts: {
  esClient: ElasticsearchClient;
  soClient: SavedObjectsClientContract;
  ids: string[];
  agentPolicyIds?: string[];
  // When true, skip the compiled .fleet-policies check (the caller guarantees those docs are
  // already removed). The package-policy SO check still runs to guard against shared secrets.
  skipCompiledPolicyCheck?: boolean;
  // When true, look for package policies referencing the secrets in every Space. Secrets are
  // global, so a policy in another Space can reference one; `soClient` must then be unscoped.
  checkAllSpaces?: boolean;
}): Promise<void> {
  const { esClient, soClient, ids, agentPolicyIds, skipCompiledPolicyCheck, checkAllSpaces } = opts;
  const logger = appContextService.getLogger();

  const packagePoliciesUsingSecrets = await findPackagePoliciesUsingSecrets({
    soClient,
    ids,
    ...(checkAllSpaces ? { spaceId: '*' } : {}),
  });

  if (packagePoliciesUsingSecrets.length) {
    packagePoliciesUsingSecrets.forEach(({ id, policyIds }) => {
      logger.debug(
        `Not deleting secret with id ${id} — still referenced by package policies: ${policyIds.join(
          ', '
        )}`
      );
    });
  }

  let compiledPolicyReferencedIds = new Set<string>();

  if (!skipCompiledPolicyCheck) {
    // Check compiled .fleet-policies documents. These are what fleet-server actually reads;
    // a compiled doc can reference a secret that no live package policy SO does (e.g. an
    // older revision_idx still in the index). Fails closed: if the check cannot complete,
    // we keep all candidates rather than risk deleting a referenced secret.
    const { referencedIds, checkFailed } = await findFleetPoliciesUsingSecrets({
      esClient,
      ids,
      agentPolicyIds: agentPolicyIds ?? [],
    });

    if (checkFailed) {
      logger.warn(
        `[deleteSecretsIfNotReferenced] Could not verify .fleet-policies references for secrets [${ids.join(
          ', '
        )}] — skipping deletion to avoid removing a referenced secret.`
      );
      return;
    }

    compiledPolicyReferencedIds = referencedIds;
  }

  const skippedByCompiledPolicy = ids.filter((id) => compiledPolicyReferencedIds.has(id));
  for (const id of skippedByCompiledPolicy) {
    logger.debug(
      `Not deleting secret with id ${id} — still referenced by a compiled .fleet-policies document.`
    );
  }

  const secretsToDelete = ids.filter((id) => {
    const referencedBySO = packagePoliciesUsingSecrets.some(
      (packagePolicy) => packagePolicy.id === id
    );
    const referencedByCompiledPolicy = compiledPolicyReferencedIds.has(id);
    return !referencedBySO && !referencedByCompiledPolicy;
  });

  if (!secretsToDelete.length) {
    return;
  }
  try {
    await deleteSecrets({
      esClient,
      ids: secretsToDelete,
    });
  } catch (e) {
    logger.warn(`Error cleaning up secrets ${ids.join(', ')}: ${e}`);
  }
}

// Utility functions, exported for testing

export async function findPackagePoliciesUsingSecrets(opts: {
  soClient: SavedObjectsClientContract;
  ids: string[];
  /** Pass '*' with an unscoped client to look across all Spaces; defaults to the client's Space. */
  spaceId?: string;
}): Promise<Array<{ id: string; policyIds: string[] }>> {
  const { soClient, ids, spaceId } = opts;
  const packagePolicies = await packagePolicyService.list(soClient, {
    kuery: `ingest-package-policies.secret_references.id: (${ids
      .map((id) => `"${escapeQuotes(id)}"`)
      .join(' or ')})`,
    perPage: SO_SEARCH_LIMIT,
    page: 1,
    ...(spaceId ? { spaceId } : {}),
  });

  if (!packagePolicies.total) {
    return [];
  }

  // create a map of secret_references.id to package policy id
  const packagePoliciesBySecretId = packagePolicies.items.reduce(
    (acc, packagePolicy) => {
      packagePolicy?.secret_references?.forEach((secretReference) => {
        if (Array.isArray(secretReference)) {
          secretReference.forEach(({ id }) => {
            if (!acc[id]) {
              acc[id] = [];
            }
            acc[id].push(packagePolicy.id);
          });
        } else {
          if (!acc[secretReference.id]) {
            acc[secretReference.id] = [];
          }
          acc[secretReference.id].push(packagePolicy.id);
        }
      });
      return acc;
    },
    {} as Record<string, string[]>
  );

  const res = [];

  for (const id of ids) {
    if (packagePoliciesBySecretId[id]) {
      res.push({
        id,
        policyIds: packagePoliciesBySecretId[id],
      });
    }
  }

  return res;
}

const secretIds = (ref: { id?: string; ids?: string[] } | undefined): string[] =>
  ref?.ids ?? (ref?.id ? [ref.id] : []);

function sameSecretIds(a: unknown, b: unknown): boolean {
  const aIds = secretIds(a as { id?: string; ids?: string[] });
  const bIds = secretIds(b as { id?: string; ids?: string[] });
  return aIds.length === bIds.length && aIds.every((id) => bIds.includes(id));
}

interface SecretPathWithType extends SecretPath {
  varType?: string;
}

export function diffSecretPaths<
  TOld extends SecretPath = SecretPath,
  TNew extends SecretPath = SecretPath,
>(oldPaths: TOld[], newPaths: TNew[]): { toCreate: TNew[]; toDelete: TOld[]; noChange: TNew[] } {
  const toCreate: TNew[] = [];
  const toDelete: TOld[] = [];
  const noChange: TNew[] = [];
  const newPathsByPath = keyBy(newPaths, (x) => x.path.join('.'));

  for (const oldPath of oldPaths) {
    if (!newPathsByPath[oldPath.path.join('.')]) {
      toDelete.push(oldPath);
    }

    const newPath = newPathsByPath[oldPath.path.join('.')];
    if (newPath) {
      delete newPathsByPath[oldPath.path.join('.')];
      if (newPath.value.value) {
        if (newPath.value.value.isSecretRef !== true) {
          toCreate.push(newPath);
          toDelete.push(oldPath);
        } else {
          noChange.push(newPath);
          // The var now points at a different secret (e.g. several policies were switched to one
          // shared secret): the old one is no longer used by this policy and may be unreferenced.
          // It is only a candidate; deletion still checks that no other policy references it.
          if (!sameSecretIds(oldPath.value.value, newPath.value.value)) {
            toDelete.push(oldPath);
          }
        }
      } else {
        // value explicitly cleared (null/undefined) — old secret must be deleted
        toDelete.push(oldPath);
      }
    }
  }

  const remainingNewPaths = Object.values(newPathsByPath);

  return { toCreate: [...toCreate, ...remainingNewPaths], toDelete, noChange };
}

/**
 * Given a package policy and a package,
 * returns an array of lodash style paths to all secrets and their current values.
 */
export function getPolicySecretPaths(
  packagePolicy: PackagePolicy | NewPackagePolicy | UpdatePackagePolicy,
  packageInfo: PackageInfo
): SecretPath[] {
  return getPolicySecretPathsWithType(packagePolicy, packageInfo).map(({ path, value }) => ({
    path,
    value,
  }));
}

function getPolicySecretPathsWithType(
  packagePolicy: PackagePolicy | NewPackagePolicy | UpdatePackagePolicy,
  packageInfo: PackageInfo
): SecretPathWithType[] {
  const packageLevelVarPaths = _getPackageLevelSecretPaths(packagePolicy, packageInfo);

  if (!packageInfo?.policy_templates?.length || packageHasNoPolicyTemplates(packageInfo)) {
    return packageLevelVarPaths;
  }

  const inputSecretPaths = _getInputSecretPaths(packagePolicy, packageInfo);

  return [...packageLevelVarPaths, ...inputSecretPaths];
}

// Other utility functions

function isSecretVar(varDef: RegistryVarsEntry) {
  return varDef.secret === true;
}

// A var's value can already be a secret reference even if the current package spec
// no longer marks it `secret: true` (e.g. the var was dropped from a newer package version).
// Such values must still be treated as secret paths so their underlying secrets get cleaned up.
function isSecretRefValue(configEntry: PackagePolicyConfigRecordEntry) {
  return configEntry?.value?.isSecretRef === true;
}

function containsSecretVar(vars?: RegistryVarsEntry[]) {
  return vars?.some(isSecretVar);
}

function _getPackageLevelSecretPaths(
  packagePolicy: NewPackagePolicy,
  packageInfo: PackageInfo
): SecretPathWithType[] {
  const packageSecretVars = packageInfo.vars?.filter(isSecretVar) || [];
  const packageSecretVarsByName = keyBy(packageSecretVars, 'name');
  const packageVars = Object.entries(packagePolicy.vars || {});

  return packageVars.reduce((vars, [name, configEntry]) => {
    const varDef = packageSecretVarsByName[name];
    if (varDef || isSecretRefValue(configEntry)) {
      vars.push({
        value: configEntry,
        path: ['vars', name],
        varType: varDef?.type ?? configEntry?.type,
      });
    }
    return vars;
  }, [] as SecretPathWithType[]);
}

function _getInputSecretPaths(
  packagePolicy: NewPackagePolicy,
  packageInfo: PackageInfo
): SecretPathWithType[] {
  if (!packageInfo?.policy_templates?.length) return [];

  const inputSecretVarDefsByPolicyTemplateAndType =
    _getInputSecretVarDefsByPolicyTemplateAndType(packageInfo);

  const streamSecretVarDefsByDatasetAndInput =
    _getStreamSecretVarDefsByDatasetAndInput(packageInfo);

  return packagePolicy.inputs.flatMap((input, inputIndex) => {
    if (!input.vars && !input.streams) {
      return [];
    }
    const currentInputVarPaths: SecretPathWithType[] = [];
    const inputKey = doesPackageHaveIntegrations(packageInfo)
      ? `${input.policy_template}-${input.type}`
      : input.type;
    const inputVars = Object.entries(input.vars || {});
    if (inputVars.length) {
      inputVars.forEach(([name, configEntry]) => {
        const varDef = inputSecretVarDefsByPolicyTemplateAndType[inputKey]?.[name];
        if (varDef || isSecretRefValue(configEntry)) {
          currentInputVarPaths.push({
            path: ['inputs', inputIndex.toString(), 'vars', name],
            value: configEntry,
            varType: varDef?.type ?? configEntry?.type,
          });
        }
      });
    }

    if (input.streams.length) {
      input.streams.forEach((stream, streamIndex) => {
        const streamVarDefs =
          streamSecretVarDefsByDatasetAndInput[
            `${stream.data_stream.dataset}-${getInputEffectiveName(input)}`
          ] || {};
        Object.entries(stream.vars || {}).forEach(([name, configEntry]) => {
          const varDef = streamVarDefs[name];
          if (varDef || isSecretRefValue(configEntry)) {
            currentInputVarPaths.push({
              path: [
                'inputs',
                inputIndex.toString(),
                'streams',
                streamIndex.toString(),
                'vars',
                name,
              ],
              value: configEntry,
              varType: varDef?.type ?? configEntry?.type,
            });
          }
        });
      });
    }

    return currentInputVarPaths;
  });
}

// a map of all secret vars for each policyTemplate and input type combo
function _getInputSecretVarDefsByPolicyTemplateAndType(packageInfo: PackageInfo) {
  if (!packageInfo?.policy_templates?.length) return {};

  const hasIntegrations = doesPackageHaveIntegrations(packageInfo);
  return packageInfo.policy_templates.reduce<Record<string, Record<string, RegistryVarsEntry>>>(
    (varDefs, policyTemplate) => {
      const inputs = getNormalizedInputs(policyTemplate);
      inputs.forEach((input) => {
        const varDefKey = hasIntegrations ? `${policyTemplate.name}-${input.type}` : input.type;
        const secretVars = input?.vars?.filter(isSecretVar);
        if (secretVars?.length) {
          varDefs[varDefKey] = keyBy(secretVars, 'name');
        }
      });
      return varDefs;
    },
    {}
  );
}

// a map of all secret vars for each dataset and input combo
function _getStreamSecretVarDefsByDatasetAndInput(packageInfo: PackageInfo) {
  const dataStreams = getNormalizedDataStreams(packageInfo);
  const streamsByDatasetAndInput = dataStreams.reduce<Record<string, RegistryStream>>(
    (streams, dataStream) => {
      dataStream.streams?.forEach((stream) => {
        streams[`${dataStream.dataset}-${stream.input}`] = stream;
      });
      return streams;
    },
    {}
  );

  return Object.entries(streamsByDatasetAndInput).reduce<
    Record<string, Record<string, RegistryVarsEntry>>
  >((varDefs, [path, stream]) => {
    if (stream.vars && containsSecretVar(stream.vars)) {
      const secretVars = stream.vars.filter(isSecretVar);
      varDefs[path] = keyBy(secretVars, 'name');
    }
    return varDefs;
  }, {});
}

type SecretExtractionPlan =
  | {
      secretPath: SecretPathWithType;
      kind: 'plain';
      value: string | string[];
    }
  | {
      secretPath: SecretPathWithType;
      kind: 'yaml-scalar';
      value: string;
    }
  | {
      secretPath: SecretPathWithType;
      kind: 'yaml-structured';
      parsed: unknown;
      values: string[];
    };

function assertValidProvidedStructuredSecretRefs(secretPaths: SecretPathWithType[]) {
  for (const secretPath of secretPaths) {
    const refValue = secretPath.value.value;
    if (!refValue || typeof refValue !== 'object' || refValue.yaml === undefined) {
      continue;
    }
    if (
      typeof refValue.yaml !== 'string' ||
      refValue.yaml.length > PACKAGE_POLICY_SECRET_YAML_MAX_LENGTH
    ) {
      throw new PackagePolicyRequestError(
        `Invalid structured YAML secret reference at "${secretPath.path.join('.')}"`
      );
    }
    let parsed: unknown;
    try {
      parsed = parse(refValue.yaml);
    } catch {
      throw new PackagePolicyRequestError(
        `Invalid structured YAML secret reference at "${secretPath.path.join('.')}"`
      );
    }
    const allowedIds = new Set<string>(
      Array.isArray(refValue.ids) ? refValue.ids : refValue.id ? [refValue.id] : []
    );
    const yamlError = validateStructuredSecretYaml(parsed, allowedIds);
    if (yamlError) {
      throw new PackagePolicyRequestError(
        `Invalid structured YAML secret reference at "${secretPath.path.join('.')}": ${yamlError}`
      );
    }
  }
}

function collectYamlStringLeaves(
  node: unknown,
  values: string[],
  limit: number,
  ancestors = new Set<object>()
): void {
  if (typeof node === 'string') {
    if (node.length > 0) {
      values.push(node);
    }
    return;
  }
  if (!node || typeof node !== 'object') {
    return;
  }
  if (!Array.isArray(node) && !isPlainObject(node)) {
    throw new PackagePolicyRequestError('Unsupported YAML value type in secret variable');
  }
  if (ancestors.has(node)) {
    throw new PackagePolicyRequestError(
      'Circular YAML references are not supported in secret variables'
    );
  }
  ancestors.add(node);
  try {
    const children = Array.isArray(node) ? node : Object.values(node);
    for (const child of children) {
      collectYamlStringLeaves(child, values, limit, ancestors);
      if (values.length > limit) {
        return;
      }
    }
  } finally {
    ancestors.delete(node);
  }
}

function replaceYamlStringLeaves(
  node: unknown,
  secrets: Secret[],
  cursor: { index: number }
): unknown {
  if (typeof node === 'string') {
    if (node.length > 0) {
      return toCompiledSecretRef(secrets[cursor.index++].id);
    }
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => replaceYamlStringLeaves(item, secrets, cursor));
  }
  if (node && typeof node === 'object') {
    if (!isPlainObject(node)) {
      throw new PackagePolicyRequestError('Unsupported YAML value type in secret variable');
    }
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(node)) {
      Object.defineProperty(result, key, {
        value: replaceYamlStringLeaves(val, secrets, cursor),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return result;
  }
  return node;
}

// For `type: yaml` secret vars, extract non-empty string scalars and leaf string values rather
// than storing the whole YAML blob as a single string secret: Fleet Server substitutes
// `$co.elastic.secret{id}` as strings inline inside maps and slices, so preserving the YAML
// structure keeps map/array types intact. Because substitution always produces strings,
// non-string YAML scalars (numbers, booleans) are left typed and unextracted at both top-level
// and nested positions — callers with sensitive numeric values must quote them in YAML.
function prepareSecretExtractions(secretPaths: SecretPathWithType[]): SecretExtractionPlan[] {
  const plans: SecretExtractionPlan[] = [];

  for (const secretPath of secretPaths) {
    const isYaml = (secretPath.varType ?? secretPath.value.type) === 'yaml';
    if (!isYaml) {
      plans.push({
        secretPath,
        kind: 'plain',
        value: secretPath.value.value,
      });
      continue;
    }

    if (typeof secretPath.value.value !== 'string') {
      throw new PackagePolicyRequestError(
        `Invalid YAML in secret variable "${secretPath.path.join('.')}"`
      );
    }

    let parsed: unknown;
    try {
      parsed = parse(secretPath.value.value);
    } catch {
      // Fail closed: disabled streams skip YAML validation, so swallowing parse errors would
      // leave malformed secret values in plaintext. Omit the parser message so malformed secret
      // source lines are never echoed into logs or responses.
      throw new PackagePolicyRequestError(
        `Invalid YAML in secret variable "${secretPath.path.join('.')}"`
      );
    }

    if (typeof parsed === 'string') {
      if (parsed.length > 0) {
        plans.push({
          secretPath,
          kind: 'yaml-scalar',
          value: parsed,
        });
      }
      continue;
    }

    if (parsed && typeof parsed === 'object') {
      const values: string[] = [];
      collectYamlStringLeaves(parsed, values, PACKAGE_POLICY_SECRET_IDS_MAX_SIZE);
      if (values.length > PACKAGE_POLICY_SECRET_IDS_MAX_SIZE) {
        throw new PackagePolicyRequestError(
          `Secret YAML variable "${secretPath.path.join(
            '.'
          )}" exceeds maximum of ${PACKAGE_POLICY_SECRET_IDS_MAX_SIZE} secret values`
        );
      }
      if (values.length > 0) {
        // Check serialized size with 36-char UUID placeholders before writing secrets so
        // oversized structured YAML fails without leaving orphaned secrets in Elasticsearch.
        const placeholderSecrets = values.map(() => ({
          id: '00000000-0000-0000-0000-000000000000',
        }));
        const previewYaml = JSON.stringify(
          replaceYamlStringLeaves(parsed, placeholderSecrets, { index: 0 })
        );
        if (previewYaml.length > PACKAGE_POLICY_SECRET_YAML_MAX_LENGTH) {
          throw new PackagePolicyRequestError(
            `Secret YAML variable "${secretPath.path.join(
              '.'
            )}" exceeds maximum serialized length of ${PACKAGE_POLICY_SECRET_YAML_MAX_LENGTH} characters`
          );
        }
        plans.push({
          secretPath,
          kind: 'yaml-structured',
          parsed,
          values,
        });
      }
    }
  }

  return plans;
}

/**
 * Given an array of extraction plans, created secrets, and a package policy, generates a
 * new package policy object that includes resolved secret reference values at each
 * provided path.
 */
function getPolicyWithSecretReferences(
  extractionPlans: SecretExtractionPlan[],
  secrets: Array<Secret | Secret[]>,
  packagePolicy: NewPackagePolicy
) {
  const result = JSON.parse(JSON.stringify(packagePolicy));

  extractionPlans.forEach((plan, planIndex) => {
    const { secretPath } = plan;
    secretPath.path.reduce((acc, val, secretPathComponentIndex) => {
      if (!acc[val]) {
        acc[val] = {};
      }

      const isLast = secretPathComponentIndex === secretPath.path.length - 1;

      if (isLast) {
        const secret = secrets[planIndex];
        if (plan.kind === 'yaml-structured') {
          const secretList = secret as Secret[];
          const redacted = replaceYamlStringLeaves(plan.parsed, secretList, { index: 0 });
          acc[val].type = 'yaml';
          acc[val].value = {
            ids: secretList.map(({ id }) => id),
            yaml: JSON.stringify(redacted),
            isSecretRef: true,
          };
        } else {
          if (plan.kind === 'yaml-scalar') {
            acc[val].type = 'yaml';
          }
          acc[val].value = toVarSecretRef(secret);
        }
      }

      return acc[val];
    }, result);
  });

  return result;
}

// this is how secrets are stored on the package policy
function toVarSecretRef(secret: Secret | Secret[]): VarSecretReference {
  if (Array.isArray(secret)) {
    return { ids: secret.map(({ id }) => id), isSecretRef: true };
  }
  return { id: secret.id, isSecretRef: true };
}

function getCloudConnectorSecretReferences(
  packagePolicy: NewPackagePolicy,
  secretPaths: SecretPath[]
): SecretReference[] {
  // For cloud connectors, we need to find secret paths that are already secret references
  if (!packagePolicy?.supports_cloud_connector || !packagePolicy.cloud_connector_id) {
    return [];
  }
  return secretPaths
    .filter(
      (secretPath) =>
        !!secretPath.value?.value &&
        typeof secretPath.value.value === 'object' &&
        secretPath.value.value?.id
    )
    .map((secretPath) => ({
      id: secretPath.value.value?.id,
    }));
}
