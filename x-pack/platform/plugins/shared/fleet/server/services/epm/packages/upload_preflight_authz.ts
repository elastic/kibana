/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

import type { SecurityPluginStart } from '@kbn/security-plugin/server';

import type { ArchivePackage } from '../../../types';
import {
  ElasticsearchAssetType,
  KibanaAssetType,
  KibanaSavedObjectType,
  type Installation,
} from '../../../types';
import { FleetUnauthorizedError } from '../../../errors';
import { appContextService } from '../../app_context';
import { getPathParts, traverseArchiveEntries } from '../archive';
import { filterAssetPathForParseAndVerifyArchive, parseAndVerifyArchive } from '../archive/parse';
import { parseEsqlViewAsset } from '../elasticsearch/esql_views/parse';
import { KibanaSavedObjectTypeMapping } from '../kibana/assets/saved_object_type_mapping';
import { PACKAGES_TO_INSTALL_WITH_STREAMING } from './streaming_packages';

const ML_CAN_CREATE_JOB_PRIVILEGE = 'ml:canCreateJob';

// Single source of truth: asset type → required Kibana API privileges.
// GATED_ASSET_TYPES is derived from the keys so the two stay in sync structurally.
const GATED_TYPE_REQUIRED_PRIVILEGES: Partial<Record<KibanaAssetType, readonly string[]>> = {
  [KibanaAssetType.securityRule]: ['rules-all'],
  [KibanaAssetType.securityAIPrompt]: ['elasticAssistant'],
};

const GATED_ASSET_TYPES = new Set(Object.keys(GATED_TYPE_REQUIRED_PRIVILEGES) as KibanaAssetType[]);

// Maps SO types stored in installed_kibana refs back to KibanaAssetType for privilege decisions.
const SO_TYPE_TO_ASSET_TYPE = new Map<KibanaSavedObjectType, KibanaAssetType>([
  [KibanaSavedObjectType.securityRule, KibanaAssetType.securityRule],
  [KibanaSavedObjectType.securityAIPrompt, KibanaAssetType.securityAIPrompt],
]);

// Every other Kibana asset is imported, and later deleted, by Fleet as the internal user, so the
// caller must hold write access to its saved-object type. A feature's "all" privilege grants all
// of these operations and "read" grants none of them.
const SAVED_OBJECT_WRITE_OPERATIONS = ['bulk_create', 'bulk_update', 'bulk_delete'] as const;

const KNOWN_SAVED_OBJECT_TYPES = new Set<string>(Object.values(KibanaSavedObjectTypeMapping));

// The ML feature privileges deliberately leave the `ml-module` saved-object type out, so only
// Saved Objects Management would grant write access to it, and holders of ML: All would be refused.
// Whoever may set ML modules up (the `ml:canCreateJob` API privilege, part of ML: All) may upload
// them instead.
const ML_MODULE_REQUIRED_PRIVILEGE = ML_CAN_CREATE_JOB_PRIVILEGE;

// Top-level Elasticsearch assets are written under a name the archive chooses, so the caller must
// hold the Elasticsearch privilege that would let them write the same asset directly.
const ILM_CLUSTER_PRIVILEGE = 'manage_ilm';
const ML_MODEL_CLUSTER_PRIVILEGE = 'manage_ml';
const ESQL_VIEW_INDEX_PRIVILEGES = ['create_view', 'delete_view'];
const ES_CLUSTER_PRIVILEGE_REASON: Record<string, string> = {
  [ILM_CLUSTER_PRIVILEGE]: 'to install ILM policies',
  [ML_MODEL_CLUSTER_PRIVILEGE]: 'to install ML models',
};

const MAX_REPORTED_MISSING_PRIVILEGES = 20;

export interface ArchiveSignals {
  gatedTypesFound: Set<KibanaAssetType>;
  hasMlSecurityRules: boolean;
  // SO ids of every security_rule entry in the archive, used to detect whether the upload would
  // overwrite an existing ML rule whose id collides with an incoming non-ML rule.
  incomingRuleIds?: string[];
  // Saved-object types of the archive's other Kibana assets (those not gated by an API privilege).
  savedObjectTypesFound?: Set<KibanaSavedObjectType>;
  // ML modules are a Kibana asset but not checked like the other saved-object types: see
  // ML_MODULE_REQUIRED_PRIVILEGE.
  hasMlModuleAssets?: boolean;
  // Top-level Elasticsearch assets, which are written under names taken from the archive.
  hasIlmPolicies?: boolean;
  hasMlModels?: boolean;
  esqlViewNames?: string[];
}

interface SignalAccumulator {
  gatedTypesFound: Set<KibanaAssetType>;
  incomingRuleIds: string[];
  hasMlSecurityRules: boolean;
  savedObjectTypesFound: Set<KibanaSavedObjectType>;
  hasMlModuleAssets: boolean;
  hasIlmPolicies: boolean;
  hasMlModels: boolean;
  esqlViewNames: string[];
}

function createSignalAccumulator(): SignalAccumulator {
  return {
    gatedTypesFound: new Set<KibanaAssetType>(),
    incomingRuleIds: [],
    hasMlSecurityRules: false,
    savedObjectTypesFound: new Set<KibanaSavedObjectType>(),
    hasMlModuleAssets: false,
    hasIlmPolicies: false,
    hasMlModels: false,
    esqlViewNames: [],
  };
}

function getSavedObjectTypeForKibanaAsset(assetType: string): KibanaSavedObjectType | undefined {
  // Own-property check: the type comes from an archive path, so it must not resolve through the
  // prototype chain.
  return Object.prototype.hasOwnProperty.call(KibanaSavedObjectTypeMapping, assetType)
    ? KibanaSavedObjectTypeMapping[assetType as KibanaAssetType]
    : undefined;
}

// Entries whose content the signals need: security rules (to detect ML rules and their ids) and
// ES|QL views (the view name comes from the file content).
function needsBufferForSignals(path: string): boolean {
  const parts = getPathParts(path);
  return (
    (parts.service === 'kibana' && parts.type === KibanaAssetType.securityRule) ||
    parts.type === ElasticsearchAssetType.esqlView
  );
}

// Single implementation of per-entry signal collection shared by both archive-scanning functions.
// Mutates `out` in place; callers hold the accumulator object.
function collectSignalFromEntry(
  path: string,
  buffer: Buffer | undefined,
  out: SignalAccumulator
): void {
  if (path.endsWith('/')) return;

  const parts = getPathParts(path);

  // The installers pick these up from the asset type alone, whatever the service folder is, so
  // the checks here mirror that rather than requiring `elasticsearch/`.
  if (parts.type === ElasticsearchAssetType.ilmPolicy) {
    out.hasIlmPolicies = true;
  } else if (parts.type === ElasticsearchAssetType.mlModel) {
    out.hasMlModels = true;
  } else if (parts.type === ElasticsearchAssetType.esqlView && buffer) {
    try {
      out.esqlViewNames.push(parseEsqlViewAsset(path, buffer.toString('utf-8')).name);
    } catch {
      // A view that cannot be parsed, or has no name, fails the install before anything is written.
    }
  }

  if (parts.service !== 'kibana') return;
  const assetType = parts.type as KibanaAssetType;
  if (!GATED_ASSET_TYPES.has(assetType)) {
    if (assetType === KibanaAssetType.mlModule) {
      out.hasMlModuleAssets = true;
      return;
    }
    const soType = getSavedObjectTypeForKibanaAsset(parts.type);
    if (soType) out.savedObjectTypesFound.add(soType);
    return;
  }
  out.gatedTypesFound.add(assetType);
  if (assetType === KibanaAssetType.securityRule && buffer) {
    try {
      const asset = JSON.parse(buffer.toString('utf8'));
      if (typeof asset?.id === 'string') out.incomingRuleIds.push(asset.id);
      if (asset?.attributes?.type === 'machine_learning') out.hasMlSecurityRules = true;
    } catch {
      // Malformed JSON in a security_rule file; install will fail later with a better error.
    }
  }
}

export async function collectArchiveSignals(
  archiveBuffer: Buffer,
  contentType: string
): Promise<ArchiveSignals> {
  const out = createSignalAccumulator();

  await traverseArchiveEntries(
    archiveBuffer,
    contentType,
    async (entry) => collectSignalFromEntry(entry.path, entry.buffer, out),
    needsBufferForSignals
  );

  return out;
}

export async function parsePackageAndCollectSignals(
  archiveBuffer: Buffer,
  contentType: string
): Promise<{ packageInfo: ArchivePackage; archiveSignals: ArchiveSignals }> {
  const assetsMap: Record<string, Buffer> = {};
  const paths: string[] = [];
  const signalOut = createSignalAccumulator();

  await traverseArchiveEntries(
    archiveBuffer,
    contentType,
    async (entry) => {
      paths.push(entry.path);
      if (entry.buffer) assetsMap[entry.path] = entry.buffer;
      collectSignalFromEntry(entry.path, entry.buffer, signalOut);
    },
    (path) => {
      // Buffer manifest/lifecycle/tags for parseAndVerifyArchive, security_rule JSONs for
      // ML-subtype detection and ES|QL views for their names.
      if (filterAssetPathForParseAndVerifyArchive(path)) return true;
      return needsBufferForSignals(path);
    }
  );

  return {
    packageInfo: parseAndVerifyArchive(paths, assetsMap),
    archiveSignals: signalOut,
  };
}

export function buildRequiredActions(
  signals: ArchiveSignals,
  security: SecurityPluginStart
): string[] {
  const privilegeNames = new Set<string>();

  for (const assetType of signals.gatedTypesFound) {
    const privileges = GATED_TYPE_REQUIRED_PRIVILEGES[assetType];
    if (privileges) {
      privileges.forEach((p) => privilegeNames.add(p));
    }
  }

  if (signals.hasMlSecurityRules) {
    privilegeNames.add(ML_CAN_CREATE_JOB_PRIVILEGE);
  }

  return [...privilegeNames].map((name) => security.authz.actions.api.get(name));
}

interface EsRequirements {
  ilm: boolean;
  mlModel: boolean;
  esqlViewNames: Set<string>;
}

// Existing refs count as well as the archive's own assets: an upgrade deletes the refs of the
// previous install through the same internal client.
function collectEsRequirements(
  signals: ArchiveSignals,
  installation: SavedObject<Installation> | undefined
): EsRequirements {
  // Views are only installed behind this flag, so they are only gated behind it too.
  const esqlViewsEnabled =
    appContextService.getExperimentalFeatures().enableEsqlViewInstall === true;
  const requirements: EsRequirements = {
    ilm: Boolean(signals.hasIlmPolicies),
    mlModel: Boolean(signals.hasMlModels),
    esqlViewNames: new Set(esqlViewsEnabled ? (signals.esqlViewNames ?? []) : []),
  };

  for (const ref of installation?.attributes?.installed_es ?? []) {
    if (ref.type === ElasticsearchAssetType.ilmPolicy) {
      requirements.ilm = true;
    } else if (ref.type === ElasticsearchAssetType.mlModel) {
      requirements.mlModel = true;
    } else if (ref.type === ElasticsearchAssetType.esqlView && esqlViewsEnabled) {
      requirements.esqlViewNames.add(ref.id);
    }
  }

  return requirements;
}

function buildEsPrivileges(
  requirements: EsRequirements
): { cluster: string[]; index: Record<string, string[]> } | undefined {
  const cluster: string[] = [];
  if (requirements.ilm) cluster.push(ILM_CLUSTER_PRIVILEGE);
  if (requirements.mlModel) cluster.push(ML_MODEL_CLUSTER_PRIVILEGE);

  const index: Record<string, string[]> = {};
  for (const name of requirements.esqlViewNames) {
    index[name] = ESQL_VIEW_INDEX_PRIVILEGES;
  }

  return cluster.length > 0 || Object.keys(index).length > 0 ? { cluster, index } : undefined;
}

interface MissingScope {
  thisSpace: boolean;
  otherSpaces: boolean;
}

// The message names the caller's own space but never the other spaces the package is installed
// in: those ids come from the installation and the caller may not be allowed to see them.
function buildInsufficientPrivilegesMessage(missing: Map<string, MissingScope>): string {
  const base = 'Insufficient privileges to upload this package';
  if (missing.size === 0) {
    return base;
  }

  const items = [...missing.entries()].map(([label, { thisSpace, otherSpaces }]) => {
    if (thisSpace && otherSpaces) {
      return `${label} in this space and in other spaces this package is installed in`;
    }
    if (otherSpaces) {
      return `${label} in other spaces this package is installed in`;
    }
    return thisSpace ? `${label} in this space` : label;
  });

  const shown = items.slice(0, MAX_REPORTED_MISSING_PRIVILEGES);
  const hidden = items.length - shown.length;
  return `${base}. Missing: ${shown.join('; ')}${hidden > 0 ? `; and ${hidden} more` : ''}.`;
}

// The Kibana installers skip these templates while their feature flag is off (see
// kibana/assets/install.ts and install_with_streaming.ts), so such an upload writes nothing of that
// type. Mirror those guards, so the caller is not asked for write access to objects that will never
// be installed. Only the archive's own assets are filtered: the refs of an earlier install are
// still deleted on upgrade, whatever the flags say.
function filterToInstalledSavedObjectTypes(
  types: Iterable<KibanaSavedObjectType> | undefined
): Set<string> {
  const features = appContextService.getExperimentalFeatures();
  const installed = new Set<string>();
  for (const type of types ?? []) {
    if (
      type === KibanaSavedObjectType.alertingRuleTemplate &&
      !features.enableAgentStatusAlerting
    ) {
      continue;
    }
    if (type === KibanaSavedObjectType.sloTemplate && !features.enableSloTemplates) {
      continue;
    }
    installed.add(type);
  }
  return installed;
}

export interface CheckUploadPackageAssetPrivilegesOptions {
  request: KibanaRequest;
  archiveSignals: ArchiveSignals;
  spaceId: string;
  pkgName: string;
  installation: SavedObject<Installation> | undefined;
  savedObjectsClient: SavedObjectsClientContract;
}

export async function checkUploadPackageAssetPrivileges({
  request,
  archiveSignals: signals,
  spaceId,
  pkgName,
  installation,
  savedObjectsClient,
}: CheckUploadPackageAssetPrivilegesOptions): Promise<string[]> {
  // Compute destination spaces first — needed for both the existing-asset scan
  // and the privilege check, so the two are always consistent.
  const effectivePrimarySpace =
    installation?.attributes?.installed_kibana_space_id ?? DEFAULT_SPACE_ID;
  const isAdditionalSpaceInstall = !!installation && effectivePrimarySpace !== spaceId;

  // Streaming packages persist all Kibana asset refs in installed_kibana regardless of which
  // Space triggered the install (saveKibanaAssetsRefs is called without saveAsAdditionnalSpace).
  // cleanUpUnusedKibanaAssetsStep reads installed_kibana unconditionally for the same reason.
  // Mirror that here so the preflight sees the same ref set as cleanup — otherwise a benign
  // upload in an additional Space would find additional_spaces_installed_kibana[spaceId] empty,
  // skip the privilege check, and let cleanup delete gated assets via the internal client.
  const isStreamingPackage = PACKAGES_TO_INSTALL_WITH_STREAMING.includes(pkgName);

  // Streaming packages write only to the request Space regardless of primary/additional logic.
  // Mirror that here so we only check privileges for the Spaces that will actually be written.
  let destinationSpaces: string[];
  if (isStreamingPackage || isAdditionalSpaceInstall) {
    destinationSpaces = [spaceId];
  } else {
    destinationSpaces = [
      ...new Set([
        spaceId,
        ...Object.keys(installation?.attributes?.additional_spaces_installed_kibana ?? {}),
      ]),
    ];
  }

  // Build per-Space data: gated asset types (archive types union existing ref types) and whether
  // any existing security rule in this Space is ML type (requires ml:canCreateJob).
  // Keeping these per-Space avoids requiring privileges for a type in a Space that never had it.
  // Stored refs carry only the SO type, not the rule subtype, so we read SO attributes to detect
  // ML rules. Primary/streaming spaces use the user-scoped client; additional spaces use an
  // internal client scoped to that namespace. Fail closed: any read error means assume ML present.
  const spaceData = new Map<
    string,
    {
      types: Set<KibanaAssetType>;
      hasMlRules: boolean;
      savedObjectTypes: Set<string>;
      hasMlModules: boolean;
    }
  >();
  const incomingSavedObjectTypes = filterToInstalledSavedObjectTypes(signals.savedObjectTypesFound);
  for (const space of destinationSpaces) {
    const types = new Set(signals.gatedTypesFound);
    const savedObjectTypes = new Set<string>(incomingSavedObjectTypes);
    let hasMlModules = Boolean(signals.hasMlModuleAssets);
    const usePrimaryRefs = isStreamingPackage || space === effectivePrimarySpace;
    const refs = installation
      ? usePrimaryRefs
        ? installation.attributes.installed_kibana
        : installation.attributes.additional_spaces_installed_kibana?.[space]
      : undefined;
    for (const ref of refs ?? []) {
      const assetType = SO_TYPE_TO_ASSET_TYPE.get(ref.type);
      if (assetType) {
        types.add(assetType);
      } else if (ref.type === KibanaSavedObjectType.mlModule) {
        hasMlModules = true;
      } else if (KNOWN_SAVED_OBJECT_TYPES.has(ref.type)) {
        savedObjectTypes.add(ref.type);
      }
    }

    let hasMlRules = signals.hasMlSecurityRules;
    // Only probe existing rule SOs when the archive scan didn't already confirm ML presence.
    // Process in bounded chunks and stop as soon as one ML rule (or any read error) is found —
    // avoids materialising the full ref list for large packages like security_detection_engine.
    //
    // Also include the incoming archive's rule IDs for the request Space: Fleet uses overwrite
    // semantics, so an incoming non-ML rule whose id collides with an existing ML rule would
    // silently replace it. By checking incoming ids here we require ml:canCreateJob whenever
    // the upload would clobber an ML rule, even on a first install.
    if (!hasMlRules) {
      const refRuleIds = (refs ?? [])
        .filter((ref) => ref.type === KibanaSavedObjectType.securityRule)
        .map((ref) => ref.id);
      const archiveRuleIds = signals.incomingRuleIds ?? [];
      const ruleIds = [...new Set([...refRuleIds, ...archiveRuleIds])];
      if (ruleIds.length > 0) {
        const clientForSpace = usePrimaryRefs
          ? savedObjectsClient
          : appContextService.getInternalUserSOClientForSpaceId(space);
        const CHUNK_SIZE = 100;
        outer: try {
          for (let i = 0; i < ruleIds.length; i += CHUNK_SIZE) {
            const chunk = ruleIds.slice(i, i + CHUNK_SIZE);
            const bulkResult = await clientForSpace.bulkGet<{ type?: string }>(
              chunk.map((id) => ({ type: KibanaSavedObjectType.securityRule, id }))
            );
            for (const so of bulkResult.saved_objects) {
              if (isSavedObjectErrorResult(so)) {
                if (so.error.statusCode !== 404) {
                  // Unexpected error — fail closed.
                  hasMlRules = true;
                  break outer;
                }
                // 404: rule doesn't exist yet, not ML — continue.
              } else if (so.attributes?.type === 'machine_learning') {
                hasMlRules = true;
                break outer;
              }
            }
          }
        } catch {
          hasMlRules = true;
        }
      }
    }

    spaceData.set(space, { types, hasMlRules, savedObjectTypes, hasMlModules });
  }

  const esPrivileges = buildEsPrivileges(collectEsRequirements(signals, installation));
  const anyGated = [...spaceData.values()].some((d) => d.types.size > 0 || d.hasMlRules);
  const anyOtherAssets =
    esPrivileges !== undefined ||
    [...spaceData.values()].some((d) => d.savedObjectTypes.size > 0 || d.hasMlModules);
  if (!anyGated && !anyOtherAssets) {
    return [];
  }

  // Preflight authz requires the security plugin. Kibana deployments with security
  // disabled have no authz model to mirror, so uploads affecting gated asset types
  // are blocked in that configuration.
  const security = appContextService.getSecurity();
  if (!security) {
    if (anyGated) {
      throw new FleetUnauthorizedError(
        'Uploading packages with privileged asset types requires the security plugin to be enabled'
      );
    }
    // The remaining asset types have no authorization model to mirror without the security plugin.
    return [];
  }

  // The remaining asset types follow the other Fleet cross-space checks (assertPrivilegesInSpaces):
  // they are enforced whenever RBAC applies to the request.
  const checkOtherAssets = anyOtherAssets && security.authz.mode.useRbacForRequest(request);
  if (!anyGated && !checkOtherAssets) {
    return [];
  }

  // Human-readable name of each privilege that can be reported as missing.
  const labels = new Map<string, string>();
  const apiPrivilegeNames = new Set<string>([
    ML_CAN_CREATE_JOB_PRIVILEGE,
    ML_MODULE_REQUIRED_PRIVILEGE,
    ...Object.values(GATED_TYPE_REQUIRED_PRIVILEGES).flatMap((names) => names ?? []),
  ]);
  for (const name of apiPrivilegeNames) {
    labels.set(security.authz.actions.api.get(name), `Kibana API privilege "${name}"`);
  }

  // Group spaces with identical required action sets to minimise security API calls.
  // Spaces that need no privileged writes are pre-authorised and skipped.
  const actionGroupMap = new Map<string, { spaces: string[]; actions: string[] }>();
  for (const [space, { types, hasMlRules, savedObjectTypes, hasMlModules }] of spaceData) {
    const actions = buildRequiredActions(
      { gatedTypesFound: types, hasMlSecurityRules: hasMlRules },
      security
    );
    if (checkOtherAssets) {
      if (hasMlModules) {
        // The same privilege an ML security rule asks for: keep it once in the list.
        const mlAction = security.authz.actions.api.get(ML_MODULE_REQUIRED_PRIVILEGE);
        if (!actions.includes(mlAction)) {
          actions.push(mlAction);
        }
      }
      for (const savedObjectType of savedObjectTypes) {
        for (const operation of SAVED_OBJECT_WRITE_OPERATIONS) {
          const action = security.authz.actions.savedObject.get(savedObjectType, operation);
          labels.set(action, `write access to "${savedObjectType}" saved objects`);
          actions.push(action);
        }
      }
    }
    if (actions.length === 0) continue;
    const key = [...actions].sort().join('\0');
    const group = actionGroupMap.get(key);
    if (group) {
      group.spaces.push(space);
    } else {
      actionGroupMap.set(key, { spaces: [space], actions });
    }
  }

  // Check everything before failing so the error lists every missing privilege at once.
  const missing = new Map<string, MissingScope>();
  const recordMissing = (label: string, scope?: keyof MissingScope) => {
    const entry = missing.get(label) ?? { thisSpace: false, otherSpaces: false };
    if (scope) entry[scope] = true;
    missing.set(label, entry);
  };
  let failed = false;

  const checker = security.authz.checkPrivilegesWithRequest(request);
  for (const { spaces, actions } of actionGroupMap.values()) {
    const checkResult = await checker.atSpaces(spaces, { kibana: actions });
    if (checkResult.hasAllRequested) continue;

    failed = true;
    for (const privilege of checkResult.privileges?.kibana ?? []) {
      if (!privilege.authorized) {
        recordMissing(
          labels.get(privilege.privilege) ?? privilege.privilege,
          privilege.resource === undefined || privilege.resource === spaceId
            ? 'thisSpace'
            : 'otherSpaces'
        );
      }
    }
  }

  if (checkOtherAssets && esPrivileges) {
    // Elasticsearch privileges are not scoped to a space, but every check also asks for the Kibana
    // login action. Asked globally, that fails for a caller whose Fleet privileges are limited to
    // some spaces, even with every Elasticsearch privilege. Ask for it in the request space instead,
    // where the route has already authorised the caller. Dropping the login action altogether is not
    // an option: Elasticsearch rejects a check with an empty application privilege list.
    const esResult = await checker.atSpaces([spaceId], { elasticsearch: esPrivileges });
    if (!esResult.hasAllRequested) {
      failed = true;
      for (const { privilege, authorized } of esResult.privileges?.elasticsearch?.cluster ?? []) {
        if (!authorized) {
          const reason = ES_CLUSTER_PRIVILEGE_REASON[privilege];
          recordMissing(
            `Elasticsearch cluster privilege "${privilege}"${reason ? ` (${reason})` : ''}`
          );
        }
      }
      for (const [viewName, privileges] of Object.entries(
        esResult.privileges?.elasticsearch?.index ?? {}
      )) {
        for (const { privilege, authorized } of privileges) {
          if (!authorized) {
            recordMissing(
              `Elasticsearch index privilege "${privilege}" on ES|QL view "${viewName}"`
            );
          }
        }
      }
    }
  }

  if (failed) {
    throw new FleetUnauthorizedError(buildInsufficientPrivilegesMessage(missing));
  }

  return destinationSpaces;
}
