/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import semverValid from 'semver/functions/valid';

import { type HttpResponseOptions } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { omit, pick } from 'lodash';

import { PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '../../../common';

import { generateTransformSecondaryAuthHeaders } from '../../services/api_keys/transform_api_keys';
import { handleTransformReauthorizeAndStart } from '../../services/epm/elasticsearch/transform/reauthorize';

import type {
  GetInfoResponse,
  InstallPackageResponse,
  GetCategoriesResponse,
  GetPackagesResponse,
  GetLimitedPackagesResponse,
  BulkInstallPackageInfo,
  BulkInstallPackagesResponse,
  IBulkInstallPackageHTTPError,
  GetStatsResponse,
  UpdatePackageResponse,
  ReviewUpgradeResponse,
  GetVerificationKeyIdResponse,
  GetBulkAssetsResponse,
  GetInstalledPackagesResponse,
  GetEpmDataStreamsResponse,
  RollbackPackageResponse,
  AssetSOObject,
  PackageSpecCategory,
  RollbackAvailableCheckResponse,
  BulkRollbackAvailableCheckResponse,
} from '../../../common/types';
import type {
  GetCategoriesRequestSchema,
  GetPackagesRequestSchema,
  GetInstalledPackagesRequestSchema,
  GetDataStreamsRequestSchema,
  GetInfoRequestSchema,
  GetInfoWithoutVersionRequestSchema,
  InstallPackageFromRegistryRequestSchema,
  InstallPackageFromRegistryWithoutVersionRequestSchema,
  InstallPackageByUploadRequestSchema,
  DeletePackageRequestSchema,
  DeletePackageWithoutVersionRequestSchema,
  BulkInstallPackagesFromRegistryRequestSchema,
  GetStatsRequestSchema,
  GetDependenciesRequestSchema,
  FleetRequestHandler,
  UpdatePackageRequestSchema,
  UpdatePackageWithoutVersionRequestSchema,
  GetLimitedPackagesRequestSchema,
  GetBulkAssetsRequestSchema,
  CreateCustomIntegrationRequestSchema,
  GetInputsRequestSchema,
  CustomIntegrationRequestSchema,
  RollbackPackageRequestSchema,
  GetKnowledgeBaseRequestSchema,
  DeletePackageResponseSchema,
  ReviewUpgradeRequestSchema,
  NamespacePreflightCheckRequestSchema,
} from '../../types';
import { KibanaSavedObjectType } from '../../types';
import {
  bulkInstallPackages,
  getCategories,
  getPackages,
  getInstalledPackages,
  getPackageInfo,
  isBulkInstallError,
  installPackage,
  removeInstallation,
  getLimitedPackages,
  getBulkAssets,
  getTemplateInputs,
  updateCustomIntegration,
} from '../../services/epm/packages';
import { filterOutNonFipsPolicyTemplates } from '../../services/epm/packages/filter_fips_packages';
import type { BulkInstallResponse } from '../../services/epm/packages';
import {
  fleetErrorToResponseOptions,
  FleetError,
  FleetTooManyRequestsError,
  FleetUnauthorizedError,
} from '../../errors';
import {
  appContextService,
  checkAllowedPackages,
  licenseService,
  packagePolicyService,
} from '../../services';
import {
  getInstallation,
  getPackageUsageStats,
  getPackageDependencies,
} from '../../services/epm/packages/get';
import {
  getAllowedNamespacePrefixesForSpace,
  isNamespaceAllowedByPrefixes,
} from '../../services/spaces/policy_namespaces';
import { PolicyNamespaceValidationError } from '../../../common/errors';
import {
  bulkRollbackAvailableCheck,
  isIntegrationRollbackTTLExpired,
  rollbackAvailableCheck,
  rollbackInstallation,
} from '../../services/epm/packages/rollback';
import { updatePackage, reviewUpgrade } from '../../services/epm/packages/update';
import {
  runNamespacePreflightCheck,
  runAndLogNamespacePreflightCheck,
} from '../../services/epm/packages/namespace_datastream_templates';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import { assertPrivilegesInAllSpaces } from '../../services/security/assert_privileges_in_spaces';
import { withColumnarLock } from '../../services/epm/packages/columnar_lock';
import { scheduleColumnarRecovery } from '../../tasks/columnar_recovery_task';
import { scheduleSyncNamespaceTemplatesTask } from '../../tasks/sync_namespace_templates_task';
import { scheduleSyncIlmPolicyTask } from '../../tasks/sync_ilm_policy_task';
import { getGpgKeyIdOrUndefined } from '../../services/epm/packages/package_verification';
import type {
  ReauthorizeTransformRequestSchema,
  PackageListItem,
  PackageList,
  PackageInfo,
  InstallationInfo,
} from '../../types';
import { getDataStreams } from '../../services/epm/data_streams';
import { NamingCollisionError } from '../../services/epm/packages/custom_integrations/validation/check_naming_collision';
import { DatasetNamePrefixError } from '../../services/epm/packages/custom_integrations/validation/check_dataset_name_format';
import { UPLOAD_RETRY_AFTER_MS } from '../../services/epm/packages/install';
import { getPackagePoliciesCountByPackageName } from '../../services/package_policies/package_policies_aggregation';
import { getPackageKnowledgeBase } from '../../services/epm/packages';

import { getPackagePolicyIdsForCurrentUser } from './bulk_handler';

const CACHE_CONTROL_10_MINUTES_HEADER: HttpResponseOptions['headers'] = {
  'cache-control': 'max-age=600',
};

export const getCategoriesHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof GetCategoriesRequestSchema.query>
> = async (context, request, response) => {
  const items = await getCategories({
    ...request.query,
  });
  const body: GetCategoriesResponse = {
    items,
  };
  return response.ok({ body, headers: { ...CACHE_CONTROL_10_MINUTES_HEADER } });
};

export const getListHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof GetPackagesRequestSchema.query>
> = async (context, request, response) => {
  const fleetContext = await context.fleet;
  const savedObjectsClient = fleetContext.internalSoClient;
  const res = await getPackages({
    savedObjectsClient,
    ...request.query,
  });
  const filteredByFips = appContextService.getIsFipsEnabled()
    ? filterOutNonFipsPolicyTemplates(res)
    : res;
  const flattenedRes = filteredByFips
    // exclude the security_ai_prompts package from being shown in Kibana UI
    // https://github.com/elastic/kibana/pull/227308
    .filter((pkg) => pkg.id !== 'security_ai_prompts')
    .map((pkg) => soToInstallationInfo(pkg)) as PackageList;

  if (request.query.withPackagePoliciesCount) {
    const countByPackage = await getPackagePoliciesCountByPackageName(
      appContextService.getInternalUserSOClientWithoutSpaceExtension()
    );
    for (const item of flattenedRes) {
      item.packagePoliciesInfo = {
        count: countByPackage[item.name] ?? 0,
      };
    }
  }

  const body: GetPackagesResponse = {
    items: flattenedRes,
  };
  return response.ok({
    body,
    // Only cache responses where the installation status is excluded, otherwise the request
    // needs up-to-date information on whether the package is installed so we can't cache it
    headers: request.query.excludeInstallStatus ? { ...CACHE_CONTROL_10_MINUTES_HEADER } : {},
  });
};

export const getInstalledListHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof GetInstalledPackagesRequestSchema.query>
> = async (context, request, response) => {
  const [fleetContext, coreContext] = await Promise.all([context.fleet, context.core]);
  const savedObjectsClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asCurrentUser;
  const res = await getInstalledPackages({
    savedObjectsClient,
    esClient,
    ...request.query,
  });

  const body: GetInstalledPackagesResponse = { ...res };

  return response.ok({
    body,
  });
};

export const getDataStreamsHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof GetDataStreamsRequestSchema.query>
> = async (context, request, response) => {
  const coreContext = await context.core;
  // Query datastreams as the current user as the Kibana internal user may not have all the required permissions
  const esClient = coreContext.elasticsearch.client.asCurrentUser;
  const res = await getDataStreams({
    esClient,
    ...request.query,
  });

  const body: GetEpmDataStreamsResponse = {
    ...res,
  };

  return response.ok({
    body,
  });
};

export const getLimitedListHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof GetLimitedPackagesRequestSchema.query>,
  undefined
> = async (context, request, response) => {
  const savedObjectsClient = (await context.fleet).internalSoClient;
  const res = await getLimitedPackages({
    savedObjectsClient,
    prerelease: request.query.prerelease,
  });
  const body: GetLimitedPackagesResponse = {
    items: res,
  };
  return response.ok({
    body,
  });
};

export const getInfoHandler: FleetRequestHandler<
  | TypeOf<typeof GetInfoRequestSchema.params>
  | TypeOf<typeof GetInfoWithoutVersionRequestSchema.params>,
  TypeOf<typeof GetInfoRequestSchema.query>
> = async (context, request, response) => {
  const savedObjectsClient = (await context.fleet).internalSoClient;
  const { limitedToPackages } = await context.fleet;
  const { pkgName } = request.params;
  const pkgVersion = 'pkgVersion' in request.params ? request.params.pkgVersion : undefined;

  checkAllowedPackages([pkgName], limitedToPackages);

  const { ignoreUnverified = false, full = false, prerelease } = request.query;
  if (pkgVersion && !semverValid(pkgVersion)) {
    throw new FleetError('Package version is not a valid semver');
  }
  const res = await getPackageInfo({
    savedObjectsClient,
    pkgName,
    pkgVersion: pkgVersion || '',
    skipArchive: !full,
    ignoreUnverified,
    prerelease,
  });
  const flattenedRes = soToInstallationInfo(res) as PackageInfo;
  let metadata: any;
  if (request.query.withMetadata) {
    const allSpaceSoClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();
    const { total } = await packagePolicyService.list(allSpaceSoClient, {
      kuery: `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name:${pkgName}`,
      page: 1,
      perPage: 0,
      spaceId: '*',
    });
    metadata = {
      has_policies: total > 0,
    };
  }

  const body: GetInfoResponse = {
    item: flattenedRes,
    metadata,
  };
  return response.ok({ body });
};

export const getBulkAssetsHandler: FleetRequestHandler<
  undefined,
  undefined,
  TypeOf<typeof GetBulkAssetsRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const { assetIds } = request.body;
  const savedObjectsClient = coreContext.savedObjects.getClient({
    includedHiddenTypes: [
      KibanaSavedObjectType.alertingRuleTemplate,
      KibanaSavedObjectType.alert,
      KibanaSavedObjectType.sloTemplate,
    ],
  });
  const savedObjectsTypeRegistry = coreContext.savedObjects.typeRegistry;
  const assets = await getBulkAssets(
    savedObjectsClient,
    savedObjectsTypeRegistry,
    assetIds as AssetSOObject[]
  );

  const body: GetBulkAssetsResponse = {
    items: assets,
  };
  return response.ok({ body });
};

function getTaskManagerStart() {
  const taskManagerStart = appContextService.getTaskManagerStart();
  if (!taskManagerStart) {
    throw new Error('Task manager not defined');
  }
  return taskManagerStart;
}

export const updatePackageHandler: FleetRequestHandler<
  | TypeOf<typeof UpdatePackageRequestSchema.params>
  | TypeOf<typeof UpdatePackageWithoutVersionRequestSchema.params>,
  unknown,
  TypeOf<typeof UpdatePackageRequestSchema.body>
> = async (context, request, response) => {
  const savedObjectsClient = (await context.fleet).internalSoClient;
  const { pkgName } = request.params;
  const spaceId = savedObjectsClient.getCurrentNamespace() ?? DEFAULT_SPACE_ID;

  // Even an unchanged choice can repair shared templates and roll over writers.
  if (request.body.logsdb_columnar !== undefined) {
    await assertPrivilegesInAllSpaces({
      request,
      objectType: 'columnar index mode',
      apiPrivileges: [
        FLEET_API_PRIVILEGES.INTEGRATIONS.ALL,
        FLEET_API_PRIVILEGES.AGENT_POLICIES.ALL,
      ],
      errorMessage:
        'Changing columnar index mode requires Integrations and Agent Policies write privileges in all spaces.',
    });
  }

  // Gate both added and removed namespaces on the current space's allowed_namespace_prefixes.
  const requestedList = request.body.namespace_customization_enabled_for;
  const requestedSettings = request.body.namespace_customization_settings;
  let installation: Awaited<ReturnType<typeof getInstallation>> | undefined;
  if (requestedList || requestedSettings) {
    installation = await getInstallation({ savedObjectsClient, pkgName });
  }
  if (requestedList && installation !== undefined) {
    const currentList = installation?.namespace_customization_enabled_for ?? [];
    const added = requestedList.filter((ns) => !currentList.includes(ns));
    const removed = currentList.filter((ns) => !requestedList.includes(ns));
    const changed = [...added, ...removed];
    if (changed.length > 0) {
      const prefixes = await getAllowedNamespacePrefixesForSpace(spaceId);
      const blocked = changed.filter((ns) => !isNamespaceAllowedByPrefixes(ns, prefixes));
      if (blocked.length > 0) {
        throw new PolicyNamespaceValidationError(
          `Cannot change namespace customization for: ${blocked.join(
            ', '
          )}. Allowed prefixes in this space: ${(prefixes ?? []).join(', ')}`
        );
      }
    }
  }
  if (requestedSettings) {
    // The effective opted-in list is the incoming one (if also being updated) or the current one.
    const effectiveOptInList =
      requestedList ?? installation?.namespace_customization_enabled_for ?? [];
    const notOptedIn = Object.keys(requestedSettings).filter(
      (ns) => !effectiveOptInList.includes(ns)
    );
    if (notOptedIn.length > 0) {
      throw new PolicyNamespaceValidationError(
        `Cannot set ILM policy for namespace(s) not opted in for namespace customization: ${notOptedIn.join(
          ', '
        )}`
      );
    }

    // Reject ILM policies that don't exist: a component template pointing at a
    // non-existent lifecycle is silently broken (ES accepts it, but rollover never applies).
    const requestedIlmPolicies = [
      ...new Set(
        Object.values(requestedSettings)
          .map((settings) => settings.ilm_policy)
          .filter((ilmPolicy): ilmPolicy is string => !!ilmPolicy)
      ),
    ];
    if (requestedIlmPolicies.length > 0) {
      const esClient = (await context.core).elasticsearch.client.asCurrentUser;
      // Enforce the manage_ilm privilege on the write path. Without this the privilege
      // gate would be UI-only: the route is authorized with integration-install privileges
      // and syncIlmPolicy runs as the Fleet internal user, so a caller lacking manage_ilm
      // could otherwise assign an ILM policy to every backing index by calling the API directly.
      const { has_all_requested: hasManageIlm } = await esClient.security.hasPrivileges({
        cluster: ['manage_ilm'],
      });
      if (!hasManageIlm) {
        throw new FleetUnauthorizedError(
          'The manage_ilm cluster privilege is required to assign an ILM policy.'
        );
      }
      const existingLifecycles = await esClient.ilm.getLifecycle();
      const missing = requestedIlmPolicies.filter((ilmPolicy) => !existingLifecycles[ilmPolicy]);
      if (missing.length > 0) {
        throw new PolicyNamespaceValidationError(
          `The following ILM policies do not exist: ${missing.join(', ')}`
        );
      }
    }
  }

  const applyUpdate = async () =>
    updatePackage({
      savedObjectsClient,
      // Needed to apply a `logsdb_columnar` change to the package's index templates.
      esClient: (await context.core).elasticsearch.client.asInternalUser,
      logger: appContextService.getLogger(),
      pkgName,
      ...request.body,
      ...(request.body.logsdb_columnar !== undefined && {
        // Rebuilding namespace templates can fail before ILM references are reattached,
        // even when the choice and base templates already match.
        beforeColumnarMutation: async (
          { version, install_started_at, namespace_customization_enabled_for },
          { persistsChoice }
        ) => {
          if (!persistsChoice && !namespace_customization_enabled_for?.length) return;
          await scheduleColumnarRecovery(getTaskManagerStart(), {
            spaceId,
            pkgName,
            version,
            startedAt: install_started_at,
          });
        },
      }),
    });

  const { packageInfo, namespaceCustomizationDiff, ilmPolicyChanges } =
    request.body.logsdb_columnar === undefined
      ? await applyUpdate()
      : await withColumnarLock(pkgName, applyUpdate);

  let warnings: UpdatePackageResponse['warnings'];
  if (namespaceCustomizationDiff.addedNamespaces.length > 0) {
    const esClient = (await context.core).elasticsearch.client.asCurrentUser;
    const detected = await runAndLogNamespacePreflightCheck({
      esClient,
      soClient: savedObjectsClient,
      packageName: pkgName,
      namespaces: namespaceCustomizationDiff.addedNamespaces,
      handlerName: 'updatePackageHandler',
    });
    if (detected.length > 0) warnings = detected;
  }

  if (
    namespaceCustomizationDiff.addedNamespaces.length > 0 ||
    namespaceCustomizationDiff.removedNamespaces.length > 0
  ) {
    await scheduleSyncNamespaceTemplatesTask(getTaskManagerStart(), {
      spaceId,
      packageName: pkgName,
      addedNamespaces: namespaceCustomizationDiff.addedNamespaces,
      removedNamespaces: namespaceCustomizationDiff.removedNamespaces,
    });
  }

  for (const { namespace } of ilmPolicyChanges) {
    await scheduleSyncIlmPolicyTask(getTaskManagerStart(), {
      spaceId,
      packageName: pkgName,
      namespace,
    });
  }

  const body: UpdatePackageResponse = {
    item: packageInfo,
    ...(warnings && { warnings }),
  };

  return response.ok({ body });
};

export const namespacePreflightCheckHandler: FleetRequestHandler<
  TypeOf<typeof NamespacePreflightCheckRequestSchema.params>,
  unknown,
  TypeOf<typeof NamespacePreflightCheckRequestSchema.body>
> = async (context, request, response) => {
  const savedObjectsClient = (await context.fleet).internalSoClient;
  const esClient = (await context.core).elasticsearch.client.asCurrentUser;
  const { pkgName } = request.params;
  const { namespaces } = request.body;

  const warnings = await runNamespacePreflightCheck({
    esClient,
    soClient: savedObjectsClient,
    packageName: pkgName,
    namespaces,
  });

  return response.ok({ body: { warnings } });
};

export const reviewUpgradeHandler: FleetRequestHandler<
  TypeOf<typeof ReviewUpgradeRequestSchema.params>,
  unknown,
  TypeOf<typeof ReviewUpgradeRequestSchema.body>
> = async (context, request, response) => {
  const savedObjectsClient = (await context.fleet).internalSoClient;
  const { pkgName } = request.params;
  const { action, target_version: targetVersion } = request.body;

  await reviewUpgrade({ savedObjectsClient, pkgName, action, targetVersion });
  const body: ReviewUpgradeResponse = { success: true };

  return response.ok({ body });
};

export const getStatsHandler: FleetRequestHandler<
  TypeOf<typeof GetStatsRequestSchema.params>
> = async (context, request, response) => {
  const { pkgName } = request.params;
  const savedObjectsClient = (await context.fleet).internalSoClient;
  const body: GetStatsResponse = {
    response: await getPackageUsageStats({ savedObjectsClient, pkgName }),
  };
  return response.ok({ body });
};

export const getDependenciesHandler: FleetRequestHandler<
  TypeOf<typeof GetDependenciesRequestSchema.params>
> = async (context, request, response) => {
  const { pkgName, pkgVersion } = request.params;
  const items = await getPackageDependencies(pkgName, pkgVersion);
  return response.ok({ body: { items } });
};

export const installPackageFromRegistryHandler: FleetRequestHandler<
  | TypeOf<typeof InstallPackageFromRegistryRequestSchema.params>
  | TypeOf<typeof InstallPackageFromRegistryWithoutVersionRequestSchema.params>,
  TypeOf<typeof InstallPackageFromRegistryRequestSchema.query>,
  TypeOf<typeof InstallPackageFromRegistryRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const fleetContext = await context.fleet;
  const savedObjectsClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;

  const { pkgName } = request.params;
  const pkgVersion = 'pkgVersion' in request.params ? request.params.pkgVersion : undefined;

  const spaceId = fleetContext.spaceId;
  const installSource = 'registry';
  const res = await installPackage({
    installSource,
    savedObjectsClient,
    pkgkey: pkgVersion ? `${pkgName}-${pkgVersion}` : pkgName,
    esClient,
    spaceId,
    force: request.body?.force,
    allowOutdatedVersion: request.body?.allow_outdated_version,
    ignoreConstraints: request.body?.ignore_constraints,
    prerelease: request.query?.prerelease,
    request,
    ignoreMappingUpdateErrors: request.query?.ignoreMappingUpdateErrors,
    skipDataStreamRollover: request.query?.skipDataStreamRollover,
    skipDependencyCheck: request.query?.skipDependencyCheck,
    checkBreakingChanges: true,
    acknowledgeBreakingChanges: request.body?.acknowledge_breaking_changes,
    skipAssetVerification: request.body?.skip_asset_verification,
  });

  if (!res.error) {
    const body: InstallPackageResponse = {
      items: res.assets || [],
      _meta: {
        install_source: res.installSource ?? installSource,
        name: pkgName,
      },
    };
    return response.ok({ body });
  } else {
    throw res.error;
  }
};

export const createCustomIntegrationHandler: FleetRequestHandler<
  undefined,
  undefined,
  TypeOf<typeof CreateCustomIntegrationRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const fleetContext = await context.fleet;
  const savedObjectsClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const kibanaVersion = appContextService.getKibanaVersion();
  const spaceId = fleetContext.spaceId;
  const { integrationName, force, datasets } = request.body;
  const installSource = 'custom';
  try {
    const res = await installPackage({
      installSource,
      savedObjectsClient,
      pkgName: integrationName,
      datasets,
      esClient,
      spaceId,
      force,
      request,
      kibanaVersion,
    });

    if (!res.error) {
      const body: InstallPackageResponse = {
        items: res.assets || [],
        _meta: {
          install_source: res.installSource ?? installSource,
          name: integrationName,
        },
      };
      return response.ok({ body });
    } else {
      throw res.error;
    }
  } catch (error) {
    if (error instanceof NamingCollisionError) {
      return response.customError({
        statusCode: 409,
        body: {
          message: error.message,
        },
      });
    } else if (error instanceof DatasetNamePrefixError) {
      return response.customError({
        statusCode: 422,
        body: {
          message: error.message,
        },
      });
    }
    throw error;
  }
};
export const updateCustomIntegrationHandler: FleetRequestHandler<
  TypeOf<typeof CustomIntegrationRequestSchema.body>
> = async (context, request, response) => {
  const [coreContext] = await Promise.all([context.core, context.fleet]);
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const soClient = coreContext.savedObjects.client;

  const { readMeData, categories } = request.body as TypeOf<
    typeof CustomIntegrationRequestSchema.body
  >;
  const { pkgName } = request.params as unknown as TypeOf<
    typeof CustomIntegrationRequestSchema.params
  >;
  const result = await updateCustomIntegration(esClient, soClient, pkgName, {
    readMeData,
    categories: categories?.map((category) => category as PackageSpecCategory),
  });

  return response.ok({
    body: {
      id: pkgName,
      result,
    },
  });
};

const bulkInstallServiceResponseToHttpEntry = (
  result: BulkInstallResponse
): BulkInstallPackageInfo | IBulkInstallPackageHTTPError => {
  if (isBulkInstallError(result)) {
    const { statusCode, body } = fleetErrorToResponseOptions(result.error);
    return {
      name: result.name,
      statusCode,
      error: body.message,
    };
  } else {
    return result;
  }
};

export const bulkInstallPackagesFromRegistryHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof BulkInstallPackagesFromRegistryRequestSchema.query>,
  TypeOf<typeof BulkInstallPackagesFromRegistryRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const fleetContext = await context.fleet;
  const savedObjectsClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const spaceId = fleetContext.spaceId;

  const bulkInstalledResponses = await bulkInstallPackages({
    savedObjectsClient,
    esClient,
    packagesToInstall: request.body.packages,
    spaceId,
    prerelease: request.query.prerelease,
    force: request.body.force,
    allowOutdatedVersion: request.body.allow_outdated_version,
    request,
    checkBreakingChanges: true,
    acknowledgeBreakingChanges: request.body.acknowledge_breaking_changes,
    skipAssetVerification: request.body.skip_asset_verification,
  });
  const payload = bulkInstalledResponses.map(bulkInstallServiceResponseToHttpEntry);
  const body: BulkInstallPackagesResponse = {
    items: payload,
  };
  return response.ok({ body });
};

export const installPackageByUploadHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof InstallPackageByUploadRequestSchema.query>,
  TypeOf<typeof InstallPackageByUploadRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const fleetContext = await context.fleet;
  const savedObjectsClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const contentType = request.headers['content-type'] as string; // from types it could also be string[] or undefined but this is checked later
  const archiveBuffer = Buffer.from(request.body);
  const spaceId = fleetContext.spaceId;
  const installSource = 'upload';
  const res = await installPackage({
    installSource,
    savedObjectsClient,
    esClient,
    archiveBuffer,
    spaceId,
    contentType,
    request,
    ignoreMappingUpdateErrors: request.query?.ignoreMappingUpdateErrors,
    skipDataStreamRollover: request.query?.skipDataStreamRollover,
    skipAssetVerification: request.query?.skipAssetVerification,
  });
  if (!res.error) {
    const body: InstallPackageResponse = {
      items: res.assets || [],
      _meta: {
        install_source: res.installSource ?? installSource,
        name: res.pkgName,
      },
    };
    return response.ok({ body });
  } else {
    if (res.error instanceof FleetTooManyRequestsError) {
      return response.customError({
        statusCode: 429,
        body: {
          message: res.error.message,
        },
        headers: {
          // retry-after expects seconds
          'retry-after': Math.ceil(UPLOAD_RETRY_AFTER_MS / 1000).toString(),
        },
      });
    }
    throw res.error;
  }
};

export const deletePackageHandler: FleetRequestHandler<
  | TypeOf<typeof DeletePackageRequestSchema.params>
  | TypeOf<typeof DeletePackageWithoutVersionRequestSchema.params>,
  TypeOf<typeof DeletePackageRequestSchema.query>
> = async (context, request, response) => {
  const { pkgName } = request.params;
  const pkgVersion = 'pkgVersion' in request.params ? request.params.pkgVersion : undefined;
  const coreContext = await context.core;
  const fleetContext = await context.fleet;
  const savedObjectsClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const res = await removeInstallation({
    savedObjectsClient,
    pkgName,
    pkgVersion,
    esClient,
    force: request.query?.force,
    request,
  });
  const body: TypeOf<typeof DeletePackageResponseSchema> = {
    items: res,
  };
  return response.ok({ body });
};

export const getVerificationKeyIdHandler: FleetRequestHandler = async (
  context,
  request,
  response
) => {
  const packageVerificationKeyId = await getGpgKeyIdOrUndefined();
  const body: GetVerificationKeyIdResponse = {
    id: packageVerificationKeyId || null,
  };
  return response.ok({ body });
};

/**
 * Create transform and optionally start transform
 * Note that we want to add the current user's roles/permissions to the es-secondary-auth with a API Key.
 * If API Key has insufficient permissions, it should still create the transforms but not start it
 * Instead of failing, we need to allow package to continue installing other assets
 * and prompt for users to authorize the transforms with the appropriate permissions after package is done installing
 */
export const reauthorizeTransformsHandler: FleetRequestHandler<
  TypeOf<typeof InstallPackageFromRegistryRequestSchema.params>,
  TypeOf<typeof InstallPackageFromRegistryRequestSchema.query>,
  TypeOf<typeof ReauthorizeTransformRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const savedObjectsClient = (await context.fleet).internalSoClient;

  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const { pkgName, pkgVersion } = request.params;
  const { transforms } = request.body;

  let username;
  try {
    const user = appContextService.getSecurityCore().authc.getCurrentUser(request);
    if (user) {
      username = user.username;
    }
  } catch (e) {
    // User might not have permission to get username, or security is not enabled, and that's okay.
  }

  const logger = appContextService.getLogger();
  const secondaryAuth = await generateTransformSecondaryAuthHeaders({
    request,
    logger,
    username,
    pkgName,
    pkgVersion,
  });

  const resp: Array<{ transformId: string; success: boolean; error: null | any }> =
    await handleTransformReauthorizeAndStart({
      esClient,
      savedObjectsClient,
      logger,
      pkgName,
      pkgVersion,
      transforms,
      secondaryAuth,
      username,
    });

  return response.ok({ body: resp });
};

export const getInputsHandler: FleetRequestHandler<
  TypeOf<typeof GetInputsRequestSchema.params>,
  TypeOf<typeof GetInputsRequestSchema.query>,
  undefined
> = async (context, request, response) => {
  const soClient = (await context.fleet).internalSoClient;

  const { pkgName, pkgVersion } = request.params;
  const { format, prerelease, ignoreUnverified } = request.query;
  let body;
  if (format === 'json') {
    body = await getTemplateInputs(
      soClient,
      pkgName,
      pkgVersion,
      'json',
      undefined,
      prerelease,
      ignoreUnverified
    );
    return response.ok({ body });
  } else if (format === 'yml' || format === 'yaml') {
    body = await getTemplateInputs(
      soClient,
      pkgName,
      pkgVersion,
      'yml',
      undefined,
      prerelease,
      ignoreUnverified
    );

    return response.ok({ body, headers: { 'content-type': 'text/yaml;charset=utf-8' } });
  }
  throw new FleetError(`Fleet error template format not supported ${format}`);
};

export const getKnowledgeBaseHandler: FleetRequestHandler<
  TypeOf<typeof GetKnowledgeBaseRequestSchema.params>
> = async (context, request, response) => {
  const { pkgName } = request.params;
  const esClient = (await context.core).elasticsearch.client.asInternalUser;

  const knowledgeBase = await getPackageKnowledgeBase({ esClient, pkgName });

  if (!knowledgeBase) {
    return response.notFound({ body: `Knowledge base not found for package: ${pkgName}` });
  }

  return response.ok({
    body: knowledgeBase,
  });
};

// Don't expose the whole SO in the API response, only selected fields
const soToInstallationInfo = (pkg: PackageListItem | PackageInfo) => {
  if ('savedObject' in pkg && pkg.savedObject?.attributes) {
    const { attributes } = pkg.savedObject;
    const installationInfo: InstallationInfo = {
      ...pick(pkg.savedObject, ['created_at', 'updated_at', 'namespaces', 'type']),
      installed_kibana: attributes.installed_kibana,
      installed_kibana_space_id: attributes.installed_kibana_space_id,
      additional_spaces_installed_kibana: attributes.additional_spaces_installed_kibana,
      installed_es: attributes.installed_es ?? [],
      install_status: attributes.install_status,
      install_source: attributes.install_source,
      name: attributes.name,
      version: attributes.version,
      verification_status: attributes.verification_status,
      verification_key_id: attributes.verification_key_id,
      experimental_data_stream_features: attributes.experimental_data_stream_features,
      latest_install_failed_attempts: attributes.latest_install_failed_attempts,
      latest_executed_state: attributes.latest_executed_state,
      previous_version: attributes.previous_version,
      rolled_back: attributes.rolled_back,
      is_rollback_ttl_expired: isIntegrationRollbackTTLExpired(attributes.install_started_at),
      pending_upgrade_review: attributes.pending_upgrade_review,
      keep_policies_up_to_date: attributes.keep_policies_up_to_date,
      logsdb_columnar_enabled: attributes.logsdb_columnar_enabled,
      namespace_customization_enabled_for: attributes.namespace_customization_enabled_for,
      namespace_customization_settings: attributes.namespace_customization_settings,
    };

    return {
      ...omit(pkg, 'savedObject'),
      installationInfo,
    };
  }
  return pkg;
};

export const rollbackPackageHandler: FleetRequestHandler<
  TypeOf<typeof RollbackPackageRequestSchema.params>
> = async (context, request, response) => {
  const { pkgName } = request.params;
  const coreContext = await context.core;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const fleetContext = await context.fleet;
  const spaceId = fleetContext.spaceId;

  if (!licenseService.isEnterprise()) {
    throw new FleetUnauthorizedError('Rollback integration requires an enterprise license.');
  }

  const packagePolicyIdsForCurrentUser = await getPackagePolicyIdsForCurrentUser(request, [
    { name: pkgName },
  ]);

  try {
    const body: RollbackPackageResponse = await rollbackInstallation({
      esClient,
      currentUserPolicyIds: packagePolicyIdsForCurrentUser[pkgName],
      pkgName,
      spaceId,
    });
    return response.ok({ body });
  } catch (error) {
    error.message = `Failed to roll back package ${pkgName}: ${error.message}`;
    throw error;
  }
};

export const rollbackAvailableCheckHandler: FleetRequestHandler<
  TypeOf<typeof RollbackPackageRequestSchema.params>
> = async (context, request, response) => {
  const { pkgName } = request.params;

  try {
    const packagePolicyIdsForCurrentUser = await getPackagePolicyIdsForCurrentUser(request, [
      { name: pkgName },
    ]);
    const body: RollbackAvailableCheckResponse = await rollbackAvailableCheck(
      pkgName,
      packagePolicyIdsForCurrentUser[pkgName]
    );
    return response.ok({ body });
  } catch (error) {
    const reason = `Failed to check if rollback is available for ${pkgName} integration`;
    appContextService.getLogger().warn(`${reason}: ${error}`);
    return response.ok({ body: { isAvailable: false, reason } });
  }
};

export const bulkRollbackAvailableCheckHandler: FleetRequestHandler = async (
  context,
  request,
  response
) => {
  try {
    const body: BulkRollbackAvailableCheckResponse = await bulkRollbackAvailableCheck(request);
    return response.ok({ body });
  } catch (error) {
    const reason = `Failed to check if rollback is available for installed integrations`;
    appContextService.getLogger().warn(`${reason}: ${error}`);
    return response.ok({ body: {} });
  }
};
