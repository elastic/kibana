/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export * from './models';
export * from './rest_spec';

import type { CloudProvider } from './models/cloud_connector';
import type {
  PreconfiguredAgentPolicy,
  PreconfiguredPackage,
  PreconfiguredOutput,
  PreconfiguredDownloadSource,
} from './models/preconfiguration';

/**
 * How the post-install ES asset verification behaves:
 * - enforce: fail the install when assets go missing during it
 * - warn: only log missing assets
 * - off: skip the verification
 */
export type AssetVerificationMode = 'enforce' | 'warn' | 'off';

export interface FleetConfigType {
  enabled: boolean;
  isAirGapped?: boolean;
  productVersionsApiTimeoutMs?: number;
  registryUrl?: string;
  registryProxyUrl?: string;
  agents: {
    enabled: boolean;
    elasticsearch: {
      hosts?: string[];
      ca_sha256?: string;
      ca_trusted_fingerprint?: string;
    };
    fleet_server?: {
      hosts?: string[];
    };
  };
  agentless?: {
    enabled: boolean;
    isDefault?: boolean;
    api?: {
      url?: string;
      rumUrl?: string;
      tls?: {
        certificate?: string;
        key?: string;
        ca?: string;
      };
    };
    deploymentSecrets?: {
      fleetAppToken?: string;
      elasticsearchAppToken?: string;
    };
    customIntegrations?: {
      enabled?: boolean;
    };
    managedBulk?: {
      enabled: boolean;
    };
  };
  iacProvisioner?: {
    api?: {
      url?: string;
      tls?: {
        certificate?: string;
        key?: string;
        ca?: string;
      };
    };
  };
  spaceSettings?: Array<{
    space_id: string;
    allowed_namespace_prefixes: string[] | null;
  }>;
  agentPolicies?: PreconfiguredAgentPolicy[];
  packages?: PreconfiguredPackage[];
  outputs?: PreconfiguredOutput[];
  binaryDownloadSource?: PreconfiguredDownloadSource[];
  agentIdVerificationEnabled?: boolean;
  eventIngestedEnabled?: boolean;
  enableExperimental?: string[];
  experimentalFeatures?: { [k: string]: boolean };
  enableManagedLogsAndMetricsDataviews?: boolean;
  packageVerification?: {
    gpgKeyPath?: string;
    mode?: 'enforce' | 'warn' | 'off';
  };
  setup?: {
    agentPolicySchemaUpgradeBatchSize?: number;
    uninstallTokenVerificationBatchSize?: number;
  };
  startupOptimization?: {
    deferPackageBumpInstallVersion?: boolean;
    maxConcurrentPackageOperations?: number;
    packageUpgradeBatchSize?: number;
  };
  packageInstallation?: {
    maxConcurrentDatastreamOperations?: number;
  };
  developer?: {
    disableRegistryVersionCheck?: boolean;
    bundledPackageLocation?: string;
    testSecretsIndex?: string;
    disableBundledPackagesCache?: boolean;
    provisioningCallbackVerifierUrls?: Partial<Record<CloudProvider, string>>;
  };
  internal?: {
    useMeteringApi?: boolean;
    disableILMPolicies: boolean;
    fleetServerStandalone: boolean;
    onlyAllowAgentUpgradeToKnownVersions: boolean;
    activeAgentsSoftLimit?: number;
    retrySetupOnBoot: boolean;
    allowOtlpManagedEndpoint?: boolean;
    skipUploadPackageValidation?: boolean;
    assetVerification?: AssetVerificationMode;
    registry: {
      kibanaVersionCheckEnabled: boolean;
      capabilities: string[];
      spec?: {
        min?: string;
        max?: string;
      };
      excludePackages: string[];
      searchAiLakePackageAllowlistEnabled?: boolean;
    };
    excludeDataStreamTypes?: string[];
  };
  createArtifactsBulkBatchSize?: number;
  autoUpgrades?: {
    taskInterval?: string;
    retryDelays?: string[];
  };
  syncIntegrations?: {
    taskInterval?: string;
  };
  autoInstallContentPackages?: {
    taskInterval?: string;
  };
  agentStatusChange?: {
    taskInterval?: string;
  };
  integrationsHomeOverride?: string;
  prereleaseEnabledByDefault?: boolean;
  hideDashboards?: boolean;
  integrationRollbackTTL?: string;
  installIntegrationsKnowledge?: boolean;
  fleetPolicyRevisionsCleanup?: {
    maxRevisions: number;
    interval: string;
    maxPoliciesPerRun: number;
  };
  versionSpecificPolicyAssignment?: {
    taskInterval?: string;
    orphanSweepIntervalMs?: number;
  };
  unenrollInactiveAgents?: {
    taskInterval?: string;
    gracePeriodMs?: number;
  };
}

// Calling Object.entries(PackagesGroupedByStatus) gave `status: string`
// which causes a "string is not assignable to type InstallationStatus` error
// see https://github.com/Microsoft/TypeScript/issues/20322
// and https://github.com/Microsoft/TypeScript/pull/12253#issuecomment-263132208
// and https://github.com/Microsoft/TypeScript/issues/21826#issuecomment-479851685
export const entries = Object.entries as <T>(o: T) => Array<[keyof T, T[keyof T]]>;

/**
 * Creates a Union Type for all the values of an object
 */
export type ValueOf<T> = T[keyof T];
