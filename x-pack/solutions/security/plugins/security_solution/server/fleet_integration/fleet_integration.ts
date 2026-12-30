/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { AlertingServerStart } from '@kbn/alerting-plugin/server';
import type {
  PostPackagePolicyCreateCallback,
  PostPackagePolicyPostDeleteCallback,
  PutPackagePolicyUpdateCallback,
  PostPackagePolicyPostCreateCallback,
} from '@kbn/fleet-plugin/server';

import type {
  AgentPolicy,
  NewAgentPolicy,
  NewPackagePolicy,
  PackagePolicy,
  UpdatePackagePolicy,
} from '@kbn/fleet-plugin/common';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { InfoResponse } from '@elastic/elasticsearch/lib/api/types';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import type {
  PostAgentPolicyCreateCallback,
  PostAgentPolicyPostUpdateCallback,
  PostAgentPolicyUpdateCallback,
  PutPackagePolicyPostUpdateCallback,
} from '@kbn/fleet-plugin/server/types';
import type { ExperimentalFeatures } from '../../common';
import { updateDeletedPolicyResponseActions } from './handlers/update_deleted_policy_response_actions';
import type { TelemetryConfigProvider } from '../../common/telemetry_config/telemetry_config_provider';
import type { EndpointInternalFleetServicesInterface } from '../endpoint/services/fleet';
import type { EndpointAppContextService } from '../endpoint/endpoint_app_context_services';
import { createPolicyDataStreamsIfNeeded } from './handlers/create_policy_datastreams';
import { updateAntivirusRegistrationEnabled } from '../../common/endpoint/utils/update_antivirus_registration_enabled';
import { validatePolicyAgainstProductFeatures } from './handlers/validate_policy_against_product_features';
import { validateEndpointPackagePolicy } from './handlers/validate_endpoint_package_policy';
import {
  removeExportProviderSettings,
  validateExportProviderSettings,
} from './handlers/validate_export_providers';
import {
  filterExportProviderKeyReferences,
  rejectExportProviderCredentialsOnCreate,
  rejectResponseActionsInOverrides,
  validateExportProviderCredentials,
} from './handlers/export_provider_credentials';
import {
  isPolicySetToEventCollectionOnly,
  ensureOnlyEventCollectionIsAllowed,
  isBillablePolicy,
  removeAiDataCollection,
  removeCustomYaraSignatures,
  removeDeviceControl,
  removeLinuxRansomware,
  removeRegistryCredentialHardening,
} from '../../common/endpoint/models/policy_config_helpers';
import {
  ProtectionModes,
  type NewPolicyData,
  type PolicyConfig,
  type PolicyData,
} from '../../common/endpoint/types';
import type { LicenseService } from '../../common/license';
import type { ManifestManager } from '../endpoint/services';
import type { IRequestContextFactory } from '../request_context_factory';
import { installEndpointSecurityPrebuiltRule } from '../lib/detection_engine/prebuilt_rules/logic/integrations/install_endpoint_security_prebuilt_rule';
import { createPolicyArtifactManifest } from './handlers/create_policy_artifact_manifest';
import { createDefaultPolicy } from './handlers/create_default_policy';
import {
  validateExportProvidersAgainstLicense,
  validatePolicyAgainstLicense,
} from './handlers/validate_policy_against_license';
import { validateIntegrationConfig } from './handlers/validate_integration_config';
import { removePolicyFromArtifacts } from './handlers/remove_policy_from_artifacts';
import { notifyProtectionFeatureUsage } from './notify_protection_feature_usage';
import type { AnyPolicyCreateConfig } from './types';
import { ENDPOINT_INTEGRATION_CONFIG_KEY } from './constants';
import { createEventFilters } from './handlers/create_event_filters';
import type { ProductFeaturesService } from '../lib/product_features_service/product_features_service';
import { removeProtectionUpdatesNote } from './handlers/remove_protection_updates_note';
import { catchAndWrapError } from '../endpoint/utils';
import { EndpointIntegrationFleetError, isApiPassThroughError } from './handlers/errors';

const isEndpointPackagePolicy = <T extends { package?: { name: string } }>(
  packagePolicy: T
): boolean => {
  return packagePolicy.package?.name === 'endpoint';
};

/**
 * Invalidates the cached CCS state and requests a metadata transforms check, so that endpoint
 * reads and the united transform source follow the current remote output usage of Defend policies.
 */
const refreshRemoteSearchState = (endpointServices: EndpointAppContextService): void => {
  endpointServices.resetCcsCache();
  endpointServices.requestMetadataTransformsCheck();
};

/** Identifies where an integration sends its data: its output override and its agent policies */
const getDataDestination = ({
  output_id: outputId,
  policy_ids: policyIds,
}: Pick<NewPackagePolicy, 'output_id' | 'policy_ids'>): string =>
  JSON.stringify([outputId ?? null, [...new Set(policyIds)].sort()]);

/** Where the integration sends its data once the update is saved; omitted fields are unchanged */
const getUpdatedDataDestination = (
  currentPolicy: PackagePolicy,
  update: NewPackagePolicy
): string => {
  const {
    output_id: outputId = currentPolicy.output_id,
    policy_ids: policyIds = currentPolicy.policy_ids,
  } = update;

  return getDataDestination({ output_id: outputId, policy_ids: policyIds });
};

const getEndpointPolicyForAgentPolicy = async (
  fleetServices: EndpointInternalFleetServicesInterface,
  agentPolicy: AgentPolicy
): Promise<PackagePolicy | undefined> => {
  let agentPolicyIntegrations: PackagePolicy[] | undefined = agentPolicy.package_policies;

  if (!agentPolicyIntegrations) {
    const fullAgentPolicy = await fleetServices.agentPolicy.get(
      fleetServices.savedObjects.createInternalUnscopedSoClient(),
      agentPolicy.id,
      true
    );
    agentPolicyIntegrations = fullAgentPolicy?.package_policies ?? [];
  }

  if (Array.isArray(agentPolicyIntegrations)) {
    for (const integrationPolicy of agentPolicyIntegrations) {
      if (isEndpointPackagePolicy(integrationPolicy)) {
        return integrationPolicy;
      }
    }
  }

  return undefined;
};

const shouldUpdateMetaValues = (
  endpointPackagePolicy: PolicyConfig,
  currentLicenseType: string,
  currentCloudInfo: boolean,
  currentClusterName: string,
  currentClusterUUID: string,
  currentLicenseUUID: string,
  currentIsServerlessEnabled: boolean
) => {
  return (
    endpointPackagePolicy.meta.license !== currentLicenseType ||
    endpointPackagePolicy.meta.cloud !== currentCloudInfo ||
    endpointPackagePolicy.meta.cluster_name !== currentClusterName ||
    endpointPackagePolicy.meta.cluster_uuid !== currentClusterUUID ||
    endpointPackagePolicy.meta.license_uuid !== currentLicenseUUID ||
    endpointPackagePolicy.meta.serverless !== currentIsServerlessEnabled
  );
};

const isExportProvidersEnabled = (
  productFeatures: ProductFeaturesService,
  experimentalFeatures: ExperimentalFeatures
): boolean =>
  productFeatures.isEnabled(ProductFeatureSecurityKey.endpointResponseActions) &&
  experimentalFeatures.responseActionsEndpointFileExport;

/**
 * Fleet merges `overrides` into the agent policy after every callback check, so `response_actions`
 * there would bypass them. Like the rest of the feature, checked only with export providers enabled.
 */
const rejectResponseActionsInOverridesIfEnabled = (
  packagePolicy: NewPackagePolicy,
  productFeatures: ProductFeaturesService,
  experimentalFeatures: ExperimentalFeatures
): void => {
  if (
    isEndpointPackagePolicy(packagePolicy) &&
    isExportProvidersEnabled(productFeatures, experimentalFeatures)
  ) {
    rejectResponseActionsInOverrides(packagePolicy);
  }
};

/**
 * Callback to handle creation of PackagePolicies in Fleet
 */
export const getPackagePolicyCreateCallback = (
  logger: Logger,
  manifestManager: ManifestManager,
  securitySolutionRequestContextFactory: IRequestContextFactory,
  alerts: AlertingServerStart,
  licenseService: LicenseService,
  cloud: CloudSetup,
  productFeatures: ProductFeaturesService,
  telemetryConfigProvider: TelemetryConfigProvider,
  experimentalFeatures: ExperimentalFeatures
): PostPackagePolicyCreateCallback => {
  return async (
    newPackagePolicy,
    soClient,
    esClient,
    context,
    request
  ): Promise<NewPackagePolicy> => {
    // Both paths below keep `overrides` (with a request only `inputs` is replaced)
    rejectResponseActionsInOverridesIfEnabled(
      newPackagePolicy,
      productFeatures,
      experimentalFeatures
    );

    // callback is called outside request context
    if (!context || !request) {
      logger.debug('PackagePolicyCreateCallback called outside request context. Skipping...');

      const endpointPolicyData = newPackagePolicy as NewPolicyData;
      const incomingPolicyValue = endpointPolicyData.inputs?.[0]?.config?.policy?.value;

      // The incoming policy is kept here (with a request it's replaced by the defaults below),
      // so it gets the export provider checks and gating of an update
      if (isEndpointPackagePolicy(newPackagePolicy) && incomingPolicyValue) {
        if (isExportProvidersEnabled(productFeatures, experimentalFeatures)) {
          rejectExportProviderCredentialsOnCreate(incomingPolicyValue);
          validateExportProviderSettings(endpointPolicyData.inputs[0].config);
          validateExportProvidersAgainstLicense(incomingPolicyValue, licenseService, logger);
        } else {
          endpointPolicyData.inputs[0].config = removeExportProviderSettings(
            endpointPolicyData.inputs[0].config
          );
        }
      }

      return newPackagePolicy;
    }

    // We only care about Endpoint package policies
    if (!isEndpointPackagePolicy(newPackagePolicy)) {
      return newPackagePolicy;
    }

    logger.debug(
      () =>
        `Checking create of endpoint policy [${newPackagePolicy.id}][${newPackagePolicy.name}] for compliance.`
    );

    if (newPackagePolicy?.inputs) {
      validatePolicyAgainstProductFeatures(newPackagePolicy.inputs, productFeatures);
      validateEndpointPackagePolicy(newPackagePolicy.inputs);
    }
    // Optional endpoint integration configuration
    let endpointIntegrationConfig;

    // Check if has endpoint integration configuration input
    const integrationConfigInput = newPackagePolicy?.inputs?.find(
      (input) => input.type === ENDPOINT_INTEGRATION_CONFIG_KEY
    )?.config?._config;

    if (integrationConfigInput?.value) {
      // The cast below is needed in order to ensure proper typing for the
      // Elastic Defend integration configuration
      endpointIntegrationConfig = integrationConfigInput.value as AnyPolicyCreateConfig;

      // Validate that the Elastic Defend integration config is valid
      validateIntegrationConfig(endpointIntegrationConfig, logger);
    }

    const conditionallyInstallEndpointSecurityPrebuiltRule = async () => {
      // In this callback we are handling an HTTP request to the fleet plugin. Since we use
      // code from the security_solution plugin to handle it (installPrepackagedRules),
      // we need to build the context that is native to security_solution and pass it there.
      const securitySolutionContext = await securitySolutionRequestContextFactory.create(
        context,
        request
      );

      if (
        !securitySolutionContext
          .getEndpointService()
          .getServerConfigValue('disableEndpointRuleAutoInstall')
      ) {
        logger.debug(`Checking if Endpoint Security prebuilt rule is installed/enabled...`);

        return installEndpointSecurityPrebuiltRule({
          logger,
          context: securitySolutionContext,
          request,
          alerts,
          soClient,
        });
      } else {
        logger.debug(
          `Server setting 'disableEndpointRuleAutoInstall' is 'true' - skipping the install of Endpoint Security prebuilt rule`
        );
      }
    };

    // perform these operations in parallel in order to help in not delaying the API response too much
    const [, manifestValue] = await Promise.all([
      conditionallyInstallEndpointSecurityPrebuiltRule(),

      // create the Artifact Manifest for this policy
      createPolicyArtifactManifest(logger, manifestManager),
    ]);

    const esClientInfo: InfoResponse = await esClient.info();

    // Add the default endpoint security policy
    const defaultPolicyValue = createDefaultPolicy(
      licenseService,
      endpointIntegrationConfig,
      cloud,
      esClientInfo,
      productFeatures,
      telemetryConfigProvider,
      experimentalFeatures
    );

    return {
      // We cast the type here so that any changes to the Endpoint
      // specific data follow the types/schema expected
      ...(newPackagePolicy as NewPolicyData),
      inputs: [
        {
          type: 'endpoint',
          enabled: true,
          streams: [],
          config: {
            integration_config: endpointIntegrationConfig
              ? { value: endpointIntegrationConfig }
              : {},
            artifact_manifest: {
              value: manifestValue,
            },
            policy: {
              value: defaultPolicyValue,
            },
          },
        },
      ],
    };
  };
};

export const getPackagePolicyUpdateCallback = (
  endpointServices: EndpointAppContextService,
  cloud: CloudSetup,
  productFeatures: ProductFeaturesService,
  experimentalFeatures: ExperimentalFeatures
): PutPackagePolicyUpdateCallback => {
  const logger = endpointServices.createLogger('endpointPackagePolicyUpdateCallback');
  const licenseService = endpointServices.getLicenseService();
  const featureUsageService = endpointServices.getFeatureUsageService();

  return async (
    newPackagePolicy: NewPackagePolicy,
    soClient,
    esClient,
    context
  ): Promise<UpdatePackagePolicy> => {
    if (!isEndpointPackagePolicy(newPackagePolicy)) {
      return newPackagePolicy;
    }

    logger.debug(
      () =>
        `Checking update of endpoint policy [${newPackagePolicy.id}][${newPackagePolicy.name}] for compliance.`
    );

    const endpointIntegrationData = newPackagePolicy as NewPolicyData;

    // Read at most once, and only once a check needs it; each caller handles errors its own way
    let storedPolicyRead: Promise<PackagePolicy | null> | undefined;
    const getStoredPackagePolicy = (): Promise<PackagePolicy | null> => {
      storedPolicyRead ??= endpointServices
        .getInternalFleetServices()
        .packagePolicy.get(soClient, endpointIntegrationData.id as string);

      return storedPolicyRead;
    };

    try {
      rejectResponseActionsInOverridesIfEnabled(
        newPackagePolicy,
        productFeatures,
        experimentalFeatures
      );

      // The advanced settings UI may delete mac.ransomware.mode when cleared;
      // restore the default before validation so the typed field is never missing.
      const policyValue = endpointIntegrationData.inputs?.[0]?.config?.policy?.value as
        | PolicyConfig
        | undefined;
      if (policyValue?.mac?.ransomware && !policyValue.mac.ransomware.mode) {
        policyValue.mac.ransomware.mode = ProtectionModes.off;
      }

      // Stripped before product-feature and license validation so deployments with the feature
      // gated off never get an error about a field they cannot set.
      if (
        !experimentalFeatures.linuxRansomwareProtection &&
        endpointIntegrationData.inputs?.[0]?.config?.policy?.value
      ) {
        endpointIntegrationData.inputs[0].config.policy.value = removeLinuxRansomware(
          endpointIntegrationData.inputs[0].config.policy.value as PolicyConfig
        );
      }

      // The AI Data Collection card only exists behind its flag, so deployments with it off
      // (e.g. Serverless before Endpoint 9.6 is GA) never persist the setting via the API.
      if (
        !experimentalFeatures.endpointAiDataCollection &&
        endpointIntegrationData.inputs?.[0]?.config?.policy?.value
      ) {
        endpointIntegrationData.inputs[0].config.policy.value = removeAiDataCollection(
          endpointIntegrationData.inputs[0].config.policy.value as PolicyConfig
        );
      }

      // Validate that Endpoint Security policy uses only enabled App Features
      validatePolicyAgainstProductFeatures(endpointIntegrationData.inputs, productFeatures);

      // Stripped before license validation so deployments with the feature gated off never get a
      // license error about a field they cannot set.
      if (
        (!productFeatures.isEnabled(ProductFeatureSecurityKey.endpointCustomYaraSignatures) ||
          !experimentalFeatures.customYaraSignaturesEnabled) &&
        endpointIntegrationData.inputs?.[0]?.config?.policy?.value
      ) {
        endpointIntegrationData.inputs[0].config.policy.value = removeCustomYaraSignatures(
          endpointIntegrationData.inputs[0].config.policy.value as PolicyConfig
        );
      }

      // Stripped before license validation for the same reason as custom YARA signatures above.
      if (
        (!productFeatures.isEnabled(
          ProductFeatureSecurityKey.endpointRegistryCredentialHardening
        ) ||
          !experimentalFeatures.registryCredentialHardening) &&
        endpointIntegrationData.inputs?.[0]?.config?.policy?.value
      ) {
        endpointIntegrationData.inputs[0].config.policy.value = removeRegistryCredentialHardening(
          endpointIntegrationData.inputs[0].config.policy.value as PolicyConfig
        );
      }

      // Stripped before license validation for the same reason as custom YARA signatures above.
      if (
        !isExportProvidersEnabled(productFeatures, experimentalFeatures) &&
        endpointIntegrationData.inputs?.[0]?.config?.policy?.value
      ) {
        endpointIntegrationData.inputs[0].config = removeExportProviderSettings(
          endpointIntegrationData.inputs[0].config
        );
      }

      // Validate that Endpoint Security policy is valid against current license
      if (endpointIntegrationData.inputs?.[0]?.config?.policy?.value) {
        validatePolicyAgainstLicense(
          // The cast below is needed in order to ensure proper typing for
          // the policy configuration specific for endpoint
          endpointIntegrationData.inputs[0].config?.policy?.value as PolicyConfig,
          licenseService,
          logger
        );
      }

      // Make sure policy includes general expected data
      validateEndpointPackagePolicy(endpointIntegrationData.inputs, 'update');

      if (endpointIntegrationData.inputs?.[0]?.config?.policy?.value) {
        const policyConfig = endpointIntegrationData.inputs[0].config.policy;
        const packagePolicyId = endpointIntegrationData.id as string;
        const exportProvidersPolicyValue = policyConfig.value as PolicyConfig;

        // Reject a plaintext key or a malformed reference before deciding which references to keep
        validateExportProviderCredentials(exportProvidersPolicyValue);
        // Reject invalid providers (incl. too many of them) before any key or stored policy is read
        validateExportProviderSettings(endpointIntegrationData.inputs[0].config);

        const keyClient = endpointServices.getExportProviderKeyClient();

        // Drop references this package policy may not keep (foreign, missing or retired keys)
        const filteredPolicyValue = await filterExportProviderKeyReferences({
          policy: exportProvidersPolicyValue,
          packagePolicyId,
          getStoredPolicy: () =>
            getStoredPackagePolicy()
              .then((storedPolicy) => storedPolicy ?? undefined)
              .catch((error) => {
                if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
                  return undefined;
                }
                throw error;
              }),
          keyClient,
          logger,
          // Only the key route marks keys, on its own request's context
          isNewKey: (keyId) => context !== undefined && keyClient.isKeyBeingSaved(context, keyId),
        });

        policyConfig.value = filteredPolicyValue;
      }
    } catch (error) {
      // Fleet swallows callback errors lacking `apiPassThrough` and persists the payload unvalidated,
      // so any unexpected failure while checking it must be converted into a rejection.
      if (isApiPassThroughError(error)) {
        throw error;
      }

      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(
        `Endpoint integration policy [${endpointIntegrationData.id}][${endpointIntegrationData.name}] update rejected: unexpected error while validating payload: ${errorMessage}`,
        { error }
      );

      throw new EndpointIntegrationFleetError(
        `Invalid Elastic Defend policy configuration: ${errorMessage}`
      );
    }

    if (endpointIntegrationData.id) {
      const currentPolicy = (await getStoredPackagePolicy().catch(catchAndWrapError)) as PolicyData;

      await notifyProtectionFeatureUsage(
        endpointIntegrationData,
        currentPolicy,
        featureUsageService
      );

      if (currentPolicy) {
        const dataDestination = getUpdatedDataDestination(currentPolicy, newPackagePolicy);
        // Fleet saves the update after this callback, so the post-update callback requests the
        // check once a policy with this data destination is saved
        if (dataDestination !== getDataDestination(currentPolicy)) {
          endpointServices.addPendingMetadataTransformsCheck(
            endpointIntegrationData.id,
            dataDestination
          );
        }
      }
    }

    const newEndpointPackagePolicy = endpointIntegrationData.inputs[0].config?.policy
      ?.value as PolicyConfig;

    const esClientInfo: InfoResponse = await esClient.info();

    if (
      endpointIntegrationData.inputs[0].config?.policy?.value &&
      shouldUpdateMetaValues(
        newEndpointPackagePolicy,
        licenseService.getLicenseType(),
        cloud?.isCloudEnabled,
        esClientInfo.cluster_name,
        esClientInfo.cluster_uuid,
        licenseService.getLicenseUID(),
        cloud?.isServerlessEnabled
      )
    ) {
      newEndpointPackagePolicy.meta.license = licenseService.getLicenseType();
      newEndpointPackagePolicy.meta.cloud = cloud?.isCloudEnabled;
      newEndpointPackagePolicy.meta.cluster_name = esClientInfo.cluster_name;
      newEndpointPackagePolicy.meta.cluster_uuid = esClientInfo.cluster_uuid;
      newEndpointPackagePolicy.meta.license_uuid = licenseService.getLicenseUID();
      newEndpointPackagePolicy.meta.serverless = cloud?.isServerlessEnabled;

      endpointIntegrationData.inputs[0].config.policy.value = newEndpointPackagePolicy;
    }

    // If no Policy Protection allowed (ex. serverless)
    const eventsOnlyPolicy = isPolicySetToEventCollectionOnly(newEndpointPackagePolicy);
    if (
      !productFeatures.isEnabled(ProductFeatureSecurityKey.endpointPolicyProtections) &&
      !eventsOnlyPolicy.isOnlyCollectingEvents
    ) {
      logger.warn(
        `Endpoint integration policy [${endpointIntegrationData.id}][${endpointIntegrationData.name}] adjusted due to [endpointPolicyProtections] productFeature not being enabled. Trigger [${eventsOnlyPolicy.message}]`
      );

      endpointIntegrationData.inputs[0].config.policy.value =
        ensureOnlyEventCollectionIsAllowed(newEndpointPackagePolicy);
    }
    if (
      !productFeatures.isEnabled(ProductFeatureSecurityKey.endpointTrustedDevices) ||
      !experimentalFeatures.trustedDevices
    ) {
      endpointIntegrationData.inputs[0].config.policy.value =
        removeDeviceControl(newEndpointPackagePolicy);
    }

    updateAntivirusRegistrationEnabled(newEndpointPackagePolicy);

    newEndpointPackagePolicy.meta.billable = isBillablePolicy(newEndpointPackagePolicy);

    return endpointIntegrationData;
  };
};

export const getPackagePolicyPostUpdateCallback = (
  endpointServices: EndpointAppContextService
): PutPackagePolicyPostUpdateCallback => {
  const logger = endpointServices.createLogger('endpointPackagePolicyPostUpdate');

  return async (packagePolicy) => {
    if (!isEndpointPackagePolicy(packagePolicy)) {
      return packagePolicy;
    }

    logger.debug(`Processing endpoint integration policy (post update): ${packagePolicy.id}`);

    endpointServices.resetCcsCache();
    // Only when the update callback recorded a change to the output or agent policies this saved
    // policy has, so a concurrent unrelated update of the policy cannot consume it
    endpointServices.requestPendingMetadataTransformsCheck(
      packagePolicy.id,
      getDataDestination(packagePolicy)
    );

    // The check below will run in the background - we don't need to wait for it
    createPolicyDataStreamsIfNeeded({
      endpointServices,
      endpointPolicyIds: [packagePolicy.id],
    }).catch((e) => {
      logger.error(
        `Attempt to check and create DOT datastreams indexes for endpoint integration policy [${packagePolicy.id}] failed`,
        { error: e }
      );
    });

    return packagePolicy;
  };
};

export const getPackagePolicyPostCreateCallback = (
  endpointServices: EndpointAppContextService
): PostPackagePolicyPostCreateCallback => {
  const logger = endpointServices.createLogger('endpointPolicyPostCreate');
  const exceptionsClient = endpointServices.getExceptionListsClient();

  return async (packagePolicy: PackagePolicy): Promise<PackagePolicy> => {
    // We only care about Endpoint package policies
    if (!isEndpointPackagePolicy(packagePolicy)) {
      return packagePolicy;
    }

    refreshRemoteSearchState(endpointServices);

    if (!exceptionsClient) {
      return packagePolicy;
    }

    // Check and create internal datastreams for this policy if needed.
    // NOTE: we don't need for it to complete here, thus no `await`.
    createPolicyDataStreamsIfNeeded({
      endpointServices,
      endpointPolicyIds: [packagePolicy.id],
    }).catch((e) => {
      logger.error(
        `Attempt to check and create DOT datastreams indexes for agent policy [${packagePolicy.id}] failed`,
        { error: e }
      );
    });

    const integrationConfig = packagePolicy?.inputs[0]?.config?.integration_config;

    if (integrationConfig && integrationConfig?.value?.eventFilters !== undefined) {
      createEventFilters(
        logger,
        exceptionsClient,
        integrationConfig.value.eventFilters,
        packagePolicy
      ).catch((error) => {
        logger.error(`Failed to create event filters: ${error}`);
      });
    }
    return packagePolicy;
  };
};

const throwAgentTamperProtectionUnavailableError = (
  logger: Logger,
  policyName?: string,
  policyId?: string
): void => {
  const agentTamperProtectionUnavailableError: Error & {
    statusCode?: number;
    apiPassThrough?: boolean;
  } = new Error('Agent Tamper Protection is not allowed in current environment');
  // Agent Policy Service will check for apiPassThrough and rethrow. Route handler will check for statusCode and overwrite.
  agentTamperProtectionUnavailableError.statusCode = 403;
  agentTamperProtectionUnavailableError.apiPassThrough = true;
  logger.error(
    `Policy [${policyName}:${policyId}] error: Agent Tamper Protection requires Complete Endpoint Security tier`
  );
  throw agentTamperProtectionUnavailableError;
};

export const getAgentPolicyCreateCallback = (
  logger: Logger,
  productFeatures: ProductFeaturesService
): PostAgentPolicyCreateCallback => {
  return async (agentPolicy: NewAgentPolicy): Promise<NewAgentPolicy> => {
    if (
      agentPolicy.is_protected &&
      !productFeatures.isEnabled(ProductFeatureSecurityKey.endpointAgentTamperProtection)
    ) {
      throwAgentTamperProtectionUnavailableError(logger, agentPolicy.name, agentPolicy.id);
    }
    return agentPolicy;
  };
};

export const getAgentPolicyUpdateCallback = (
  logger: Logger,
  productFeatures: ProductFeaturesService
): PostAgentPolicyUpdateCallback => {
  return async (agentPolicy: Partial<AgentPolicy>): Promise<Partial<AgentPolicy>> => {
    if (
      agentPolicy.is_protected &&
      !productFeatures.isEnabled(ProductFeatureSecurityKey.endpointAgentTamperProtection)
    ) {
      throwAgentTamperProtectionUnavailableError(logger, agentPolicy.name, agentPolicy.id);
    }
    return agentPolicy;
  };
};

export const getAgentPolicyPostUpdateCallback = (
  endpointServices: EndpointAppContextService
): PostAgentPolicyPostUpdateCallback => {
  const logger = endpointServices.createLogger('endpointPolicyPostUpdate');

  return async (agentPolicy) => {
    const fleetServices = endpointServices.getInternalFleetServices();
    const endpointPolicy = await getEndpointPolicyForAgentPolicy(fleetServices, agentPolicy);

    if (!endpointPolicy) {
      return agentPolicy;
    }

    logger.debug(`Processing post-update to Fleet agent policy: [${agentPolicy.id}]`);

    refreshRemoteSearchState(endpointServices);

    // We don't need to `await` for this function to execute. It can be done in the background
    createPolicyDataStreamsIfNeeded({
      endpointServices,
      endpointPolicyIds: [endpointPolicy.id],
    }).catch((e) => {
      logger.error(
        `Attempt to check and create DOT datastreams indexes for agent policy [${endpointPolicy.id}] failed`,
        { error: e }
      );
    });

    return agentPolicy;
  };
};

export const getPackagePolicyDeleteCallback = (
  endpointServices: EndpointAppContextService
): PostPackagePolicyPostDeleteCallback => {
  const exceptionsClient = endpointServices.getExceptionListsClient();
  const logger = endpointServices.createLogger('endpointPolicyDeleteCallback');

  return async (deletePackagePolicy, _soClient, _esClient, _context, request): Promise<void> => {
    const policiesToRemove: Array<Promise<void>> = [];
    let hasDeletedEndpointPolicy = false;
    const deletedEndpointPolicyIds: string[] = [];

    for (const policy of deletePackagePolicy) {
      if (isEndpointPackagePolicy(policy)) {
        logger.debug(`Processing deleted endpoint policy [${policy.id}]`);
        hasDeletedEndpointPolicy = true;

        policiesToRemove.push(removePolicyFromArtifacts(exceptionsClient, policy, logger));
        policiesToRemove.push(removeProtectionUpdatesNote(endpointServices, policy));

        if (policy.success === true) {
          deletedEndpointPolicyIds.push(policy.id);
        }
      }
    }

    if (hasDeletedEndpointPolicy) {
      refreshRemoteSearchState(endpointServices);
    }

    // Add processing of setting response actions to orphan for integrations (ex. Crowdstrike,
    // SentinelOne, etc) that support response actions
    policiesToRemove.push(
      updateDeletedPolicyResponseActions(endpointServices, deletePackagePolicy)
    );

    // The owner is gone, so every key of these policies can go too; cleanup would get to them
    // eventually, but there is no reason to wait. The deletes are audited for the user who deleted
    // the policies, when Fleet passes the request.
    if (deletedEndpointPolicyIds.length > 0) {
      policiesToRemove.push(
        endpointServices
          .getExportProviderKeyClient()
          .deleteKeysForPackagePolicies(deletedEndpointPolicyIds, {
            auditLogger: request ? endpointServices.security?.audit.asScoped(request) : undefined,
          })
          .catch((error) => {
            logger.warn(
              `Failed to delete export provider keys of deleted policies [${deletedEndpointPolicyIds.join(
                ', '
              )}]: ${error instanceof Error ? error.message : String(error)}`
            );
          })
      );
    }

    await Promise.all(policiesToRemove);

    logger.debug(`Done processing deleted policies`);
  };
};
