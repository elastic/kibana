/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { parse } from 'yaml';
import deepMerge from 'deepmerge';
import { castArray, isEmpty, omit, pick } from 'lodash';
import { set } from '@kbn/safer-lodash-set';
import { PrivilegeType } from '@kbn/apm-types';

import {
  getDefaultPresetForEsOutput,
  isBeatsOutput,
  isOtlpOutput,
  outputTypeSupportPresets,
} from '../../../common/services/output_helpers';
import { isManagedOtlpEndpoint } from '../utils/managed_otlp';

import type {
  FullAgentPolicy,
  PackagePolicy,
  Output,
  ShipperOutput,
  FullAgentPolicyOutput,
  FleetProxy,
  FleetServerHost,
  AgentPolicy,
} from '../../types';
import type {
  DownloadSource,
  FullAgentPolicyDownload,
  FullAgentPolicyInput,
  FullAgentPolicyMonitoring,
  FullAgentPolicyOutputPermissions,
  KafkaOutput,
  PackageInfo,
} from '../../../common/types';
import { agentPolicyService } from '../agent_policy';

import {
  dataTypes,
  kafkaAuthType,
  kafkaCompressionType,
  OTEL_COLLECTOR_INPUT_TYPE,
  outputType,
  PACKAGE_POLICY_DEFAULT_INDEX_PRIVILEGES,
} from '../../../common/constants';
import { createManagedBulkOutputMatcher } from '../preconfiguration/outputs';
import { buildKafkaAuthData, buildKafkaSecrets } from '../outputs/kafka_auth';
import { getSettingsValuesForAgentPolicy } from '../form_settings';
import { getPackageInfo } from '../epm/packages';
import { pkgToPkgKey, splitPkgKey } from '../epm/registry';
import { appContextService } from '../app_context';

import {
  collectCompiledSecretRefIds,
  getFleetServerHostsSecretReferences,
  getOutputSecretReferences,
  getDownloadSourceSecretReferences,
} from '../secrets';
import { FleetError } from '../../errors';

import { getOutputIdForAgentPolicy } from '../../../common/services/output_helpers';
import { sanitizeAgentPolicyOverrides } from '../../../common/services/agent_policy_overrides';

import { getMonitoringPermissions } from './monitoring_permissions';
import { storedPackagePoliciesToAgentInputs } from '.';
import {
  storedPackagePoliciesToAgentPermissions,
  DEFAULT_CLUSTER_PERMISSIONS,
} from './package_policies_to_agent_permissions';
import { fetchRelatedSavedObjects } from './related_saved_objects';
import { generateOtelcolConfig } from './otel_collector';

async function fetchAgentPolicy(
  soClient: SavedObjectsClientContract,
  id: string,
  options?: { spaceId?: string }
) {
  try {
    return await agentPolicyService.get(soClient, id, true, { spaceId: options?.spaceId });
  } catch (err) {
    if (!err.isBoom || err.output.statusCode !== 404) {
      throw err;
    }
  }
  return null;
}

export async function getFullAgentPolicy(
  soClient: SavedObjectsClientContract,
  id: string,
  options?: {
    standalone?: boolean;
    agentPolicy?: AgentPolicy;
    agentVersion?: string;
    /**
     * When true, redact secrets from the response: proxy_headers and ssl.key from all proxy
     * references, and the Fleet Server host's agent key (`fleet.ssl.key`)
     */
    redactSecrets?: boolean;
    spaceId?: string;
  }
): Promise<FullAgentPolicy | null> {
  const logger = appContextService.getLogger().get('getFullAgentPolicy');

  const experimentalFeature = appContextService.getExperimentalFeatures();

  logger.debug(
    `Getting full policy for agent policy [${id}] using so scoped to [${soClient.getCurrentNamespace()}]`
  );

  const standalone = options?.standalone ?? false;
  const redactSecrets = options?.redactSecrets ?? false;

  let agentPolicy: AgentPolicy | null;
  if (options?.agentPolicy?.package_policies) {
    logger.debug(`agent policy [${id}] was provided via options.agentPolicy - no need to fetch it`);
    agentPolicy = options.agentPolicy;
  } else {
    logger.debug(`Fetching agent policy doc for [${id}]`);
    agentPolicy = await fetchAgentPolicy(
      soClient,
      id,
      options?.spaceId ? { spaceId: options.spaceId } : {}
    );
  }

  if (!agentPolicy) {
    logger.debug(`Agent policy [${id}] was not found. Exiting.`);
    return null;
  }

  // `has_agent_version_conditions` is derived from the policy's package policies, so it cannot be
  // set on a policy without any. If it is, the package policies were not loaded (e.g. read from the
  // wrong space): fail instead of building a policy without inputs.
  // https://github.com/elastic/kibana/issues/307864
  if (agentPolicy.has_agent_version_conditions && !agentPolicy.package_policies?.length) {
    throw new FleetError(
      `Agent policy [${id}] has agent version conditions but no package policies were found${
        options?.spaceId ? ` in space [${options.spaceId}]` : ''
      }`
    );
  }

  logger.debug(`fetching related saved objects for agent policy [${id}]`);

  const {
    outputs,
    proxies,
    dataOutput,
    fleetServerHost,
    monitoringOutput,
    downloadSources,
    downloadSourceProxy,
  } = await fetchRelatedSavedObjects(soClient, agentPolicy);

  // Build up an in-memory object for looking up Package Info, so we don't have
  // call `getPackageInfo` for every single policy, which incurs performance costs
  const packageInfoCache = new Map<string, PackageInfo>();
  for (const policy of agentPolicy.package_policies as PackagePolicy[]) {
    if (!policy.package || packageInfoCache.has(pkgToPkgKey(policy.package))) {
      continue;
    }

    // Prime the cache w/ just the package key - we'll fetch all the package
    // info concurrently below
    packageInfoCache.set(pkgToPkgKey(policy.package), {} as PackageInfo);
  }

  logger.debug(
    () => `fetching info for packages:${JSON.stringify(Array.from(packageInfoCache.keys()))}`
  );

  // Fetch all package info concurrently
  await Promise.all(
    Array.from(packageInfoCache.keys()).map(async (pkgKey) => {
      const { pkgName, pkgVersion } = splitPkgKey(pkgKey);

      const packageInfo = await getPackageInfo({
        savedObjectsClient: soClient,
        pkgName,
        pkgVersion,
      });

      packageInfoCache.set(pkgKey, packageInfo);
    })
  );

  logger.debug(() => `Fetching agent inputs for policy [${id}]`);

  // For cross-space callers (spaceId '*'), derive the actual SO namespace from the policy's
  // own space_ids so that package-policy and uninstall token reads/writes are scoped to the right namespace.
  // When space_ids[0] is '*' (policy shared to all spaces), pass undefined: shared-policy
  // package policies are accessible from any namespace and soClient.get rejects '*' as a namespace.
  const agentPolicyNamespace =
    options?.spaceId === '*'
      ? agentPolicy.space_ids?.[0] === '*'
        ? undefined
        : agentPolicy.space_ids?.[0]
      : options?.spaceId;

  const agentInputs = await storedPackagePoliciesToAgentInputs(
    agentPolicy.package_policies as PackagePolicy[],
    packageInfoCache,
    getOutputIdForAgentPolicy(dataOutput),
    agentPolicy.namespace,
    agentPolicy.global_data_tags,
    options?.agentVersion,
    soClient,
    agentPolicy.has_agent_version_conditions,
    agentPolicyNamespace
  );

  let otelcolConfig;
  if (experimentalFeature.enableOtelIntegrations) {
    const dataOutputProxy =
      dataOutput && isBeatsOutput(dataOutput) && dataOutput.proxy_id
        ? proxies.find((p) => p.id === dataOutput.proxy_id)
        : undefined;

    const packageOutputs = new Map<string, Output>();
    for (const pkgPolicy of (agentPolicy.package_policies ?? []) as PackagePolicy[]) {
      if (!pkgPolicy.output_id) continue;
      const override = outputs.find((o) => o.id === pkgPolicy.output_id);
      if (override) {
        packageOutputs.set(pkgPolicy.id, override);
      } else {
        logger.warn(
          `Output override [${pkgPolicy.output_id}] for package policy [${pkgPolicy.id}] not found, falling back to data output`
        );
      }
    }

    otelcolConfig = generateOtelcolConfig({
      inputs: agentInputs,
      dataOutput,
      packageOutputs,
      packageInfoCache,
      proxy: dataOutputProxy,
      logger,
    });
  }

  const getOutputProxy = (output: Output) =>
    isBeatsOutput(output) && output.proxy_id
      ? proxies.find((proxy) => output.proxy_id === proxy.id)
      : undefined;

  const fullPolicyOutputs = outputs.reduce<FullAgentPolicy['outputs']>((acc, output) => {
    acc[getOutputIdForAgentPolicy(output)] = transformOutputToFullPolicyOutput(
      output,
      getOutputProxy(output),
      standalone,
      redactSecrets
    );
    return acc;
  }, {});

  // outputs generated for the fleet-server input from the ES SSL settings of the fleet server host
  const bootstrapOutputs: FullAgentPolicy['outputs'] = {};

  const inputs = agentInputs
    // filter out the otelcol inputs, they will be added at the root of the policy
    .filter((input) => input.type !== OTEL_COLLECTOR_INPUT_TYPE)
    .map((input) => {
      // fix output id for default output
      const output = outputs.find(({ id: outputId }) => input.use_output === outputId);
      if (output) {
        input.use_output = getOutputIdForAgentPolicy(output);
      }
      if (input.type === 'fleet-server' && fleetServerHost) {
        const inputOutput = outputs.find(
          (policyOutput) => getOutputIdForAgentPolicy(policyOutput) === input.use_output
        );
        const bootstrapOutput = generateFleetServerOutputSSLConfig(
          fleetServerHost,
          input.use_output ? fullPolicyOutputs[input.use_output] : undefined,
          inputOutput ? getOutputProxy(inputOutput) : undefined
        );
        input = {
          ...input,
          ...generateSSLConfigForFleetServerInput(fleetServerHost),
          ...(bootstrapOutput ? { use_output: Object.keys(bootstrapOutput)[0] } : {}),
        };
        Object.assign(bootstrapOutputs, bootstrapOutput);
      }
      return input;
    });

  const features = (agentPolicy.agent_features || []).reduce(
    (acc, { name, ...featureConfig }) => {
      acc[name] = featureConfig;
      return acc;
    },
    {} as NonNullable<FullAgentPolicy['agent']>['features']
  );

  const outputSecretReferences = outputs.flatMap((output) => getOutputSecretReferences(output));
  const fleetserverHostSecretReferences = fleetServerHost
    ? getFleetServerHostsSecretReferences(fleetServerHost)
    : [];
  const downloadSourceSecretReferences = downloadSources[0]
    ? getDownloadSourceSecretReferences(downloadSources[0])
    : [];
  // Only include package policy secret refs that appear inline as `$co.elastic.secret{<id>}`
  // placeholders in the compiled policy. Disabled inputs/policies, never-rendered secret vars,
  // and stale SO entries would otherwise make Fleet Server fetch ids nothing references.
  //
  // Scan `agentInputs` (pre-OTel-filter) PLUS `otelcolConfig`: OTel inputs are removed from
  // `inputs` below and re-emitted at the policy root, so their placeholders only appear there.
  //
  // Fail open: if the scan cannot serialize, keep every reference rather than dropping valid ones.
  const rawPackagePolicySecretReferences = (agentPolicy?.package_policies || []).flatMap(
    (policy) => policy.secret_references || []
  );
  const compiledSecretIds =
    rawPackagePolicySecretReferences.length > 0
      ? collectCompiledSecretRefIds([agentInputs, otelcolConfig])
      : new Set<string>();
  let packagePolicySecretReferences = compiledSecretIds
    ? rawPackagePolicySecretReferences.filter(({ id: refId }) => compiledSecretIds.has(refId))
    : rawPackagePolicySecretReferences;

  if (
    compiledSecretIds &&
    packagePolicySecretReferences.length < rawPackagePolicySecretReferences.length
  ) {
    const droppedIds = rawPackagePolicySecretReferences
      .filter(({ id: refId }) => !compiledSecretIds.has(refId))
      .map(({ id: refId }) => refId);
    appContextService
      .getLogger()
      .info(
        `Pruned ${
          droppedIds.length
        } package policy secret reference(s) not present in the compiled agent policy (agent policy: ${
          agentPolicy.id
        }): ${droppedIds.join(', ')}`
      );
  }

  // Deduplicate: two package policies on one agent policy can legitimately share a secret id.
  const seenSecretIds = new Set<string>();
  packagePolicySecretReferences = packagePolicySecretReferences.filter(({ id: refId }) => {
    if (seenSecretIds.has(refId)) return false;
    seenSecretIds.add(refId);
    return true;
  });

  const fullAgentPolicy: FullAgentPolicy = {
    id: agentPolicy.id,
    outputs: {
      ...bootstrapOutputs,
      ...fullPolicyOutputs,
    },
    inputs,
    ...(otelcolConfig ? otelcolConfig : {}),
    secret_references: [
      ...outputSecretReferences,
      ...fleetserverHostSecretReferences,
      ...downloadSourceSecretReferences,
      ...packagePolicySecretReferences,
    ],
    revision: agentPolicy.revision,
    agent: {
      download: getBinarySourceSettings(downloadSources, downloadSourceProxy, redactSecrets),
      monitoring: getFullMonitoringSettings(agentPolicy, monitoringOutput),
      features,
      protection: {
        enabled: agentPolicy.is_protected,
        uninstall_token_hash: '',
        signing_key: '',
      },
    },
    signed: {
      data: '',
      signature: '',
    },
  };

  if (agentPolicy.space_ids) {
    fullAgentPolicy.namespaces = agentPolicy.space_ids;
  }

  const packagePoliciesByOutputId = Object.keys(fullAgentPolicy.outputs).reduce(
    (acc: Record<string, PackagePolicy[]>, outputId) => {
      acc[outputId] = [];
      return acc;
    },
    {}
  );
  (agentPolicy.package_policies || []).forEach((packagePolicy) => {
    const packagePolicyDataOutput = packagePolicy.output_id
      ? outputs.find((output) => output.id === packagePolicy.output_id)
      : undefined;
    if (packagePolicyDataOutput) {
      packagePoliciesByOutputId[getOutputIdForAgentPolicy(packagePolicyDataOutput)].push(
        packagePolicy
      );
    } else {
      if (packagePolicy.output_id) {
        logger.warn(
          `Output override [${packagePolicy.output_id}] for package policy [${packagePolicy.id}] not found, falling back to data output`
        );
      }
      packagePoliciesByOutputId[getOutputIdForAgentPolicy(dataOutput)].push(packagePolicy);
    }
  });

  const dataPermissionsByOutputId = Object.keys(fullAgentPolicy.outputs).reduce(
    (acc: Record<string, FullAgentPolicyOutputPermissions>, outputId) => {
      acc[outputId] = {};
      return acc;
    },
    {}
  );
  for (const [outputId, packagePolicies] of Object.entries(packagePoliciesByOutputId)) {
    const dataPermissions = storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      agentPolicy.namespace,
      packagePolicies,
      agentInputs
    );
    dataPermissionsByOutputId[outputId] = {
      _elastic_agent_checks: {
        cluster: DEFAULT_CLUSTER_PERMISSIONS,
      },
      ...(dataPermissions || {}),
    };
  }

  const monitoringPermissions = await getMonitoringPermissions(
    soClient,
    {
      logs: agentPolicy.monitoring_enabled?.includes(dataTypes.Logs) ?? false,
      metrics: agentPolicy.monitoring_enabled?.includes(dataTypes.Metrics) ?? false,
      traces: agentPolicy.monitoring_enabled?.includes(dataTypes.Traces) ?? false,
    },
    agentPolicy.namespace
  );
  monitoringPermissions._elastic_agent_checks = {
    cluster: DEFAULT_CLUSTER_PERMISSIONS,
  };

  const isManagedBulkOutput = createManagedBulkOutputMatcher(appContextService.getConfig());

  // Only add permissions if output.type is "elasticsearch"
  fullAgentPolicy.output_permissions = Object.keys(fullAgentPolicy.outputs).reduce<
    NonNullable<FullAgentPolicy['output_permissions']>
  >((outputPermissions, outputId) => {
    const output = fullAgentPolicy.outputs[outputId];
    const originalOutput = outputs.find((o) => getOutputIdForAgentPolicy(o) === outputId);

    if (
      output &&
      (output.type === outputType.Elasticsearch || output.type === outputType.RemoteElasticsearch)
    ) {
      if (agentPolicy.supports_agentless && originalOutput && isManagedBulkOutput(originalOutput)) {
        outputPermissions[outputId] = {
          _managed_bulk_apm: {
            applications: [
              { application: 'apm', privileges: [PrivilegeType.EVENT], resources: ['*'] },
            ],
          },
        };
        return outputPermissions;
      }

      const permissions: FullAgentPolicyOutputPermissions = {};
      if (outputId === getOutputIdForAgentPolicy(monitoringOutput)) {
        Object.assign(permissions, monitoringPermissions);
      }

      if (
        outputId === getOutputIdForAgentPolicy(dataOutput) ||
        packagePoliciesByOutputId[outputId].length > 0
      ) {
        Object.assign(permissions, dataPermissionsByOutputId[outputId]);
      }

      // Add logs-* permissions for outputs with write_to_streams enabled
      if (originalOutput && isBeatsOutput(originalOutput) && originalOutput.write_to_logs_streams) {
        const streamsPermissions = {
          _write_to_logs_streams: {
            indices: [
              {
                names: ['logs', 'logs.*'],
                privileges: PACKAGE_POLICY_DEFAULT_INDEX_PRIVILEGES,
              },
            ],
          },
        };
        Object.assign(permissions, streamsPermissions);
      }

      outputPermissions[outputId] = permissions;
    } else if (
      agentPolicy.supports_agentless &&
      originalOutput &&
      isOtlpOutput(originalOutput) &&
      isManagedOtlpEndpoint(originalOutput.otlp_exporter.endpoint)
    ) {
      outputPermissions[outputId] = {
        _managed_otlp_apm: {
          applications: [
            { application: 'apm', privileges: [PrivilegeType.EVENT], resources: ['*'] },
          ],
        },
      };
    }

    return outputPermissions;
  }, {});

  // only add fleet server hosts if not in standalone
  if (!standalone && fleetServerHost) {
    fullAgentPolicy.fleet = generateFleetConfig(fleetServerHost, proxies, redactSecrets);
  }

  const settingsValues = getSettingsValuesForAgentPolicy(
    'AGENT_POLICY_ADVANCED_SETTINGS',
    agentPolicy
  );
  Object.entries(settingsValues).forEach(([settingsKey, settingValue]) => {
    set(fullAgentPolicy, settingsKey, settingValue);
  });

  // populate protection and signed properties
  const messageSigningService = appContextService.getMessageSigningService();
  if (options?.standalone !== true && messageSigningService && fullAgentPolicy.agent) {
    logger.debug(`Retrieving message signing service and signing policy data`);

    const publicKey = await messageSigningService.getPublicKey();
    // Read the token from the agent policy's own space: for a cross-space caller (spaceId '*'),
    // the client's namespace is the default space. https://github.com/elastic/kibana/issues/307864
    const tokenHash =
      (await appContextService
        .getUninstallTokenService()
        ?.scoped(agentPolicyNamespace ?? soClient.getCurrentNamespace())
        ?.getHashedTokenForPolicyId(fullAgentPolicy.id)) ?? '';

    fullAgentPolicy.agent.protection = {
      enabled: agentPolicy.is_protected,
      uninstall_token_hash: tokenHash,
      signing_key: publicKey,
    };

    const dataToSign = {
      id: fullAgentPolicy.id,
      agent: {
        features,
        protection: fullAgentPolicy.agent.protection,
      },
      inputs: inputs.map(({ id: inputId, name, revision, type }) => ({
        id: inputId,
        name,
        revision,
        type,
      })),
    };

    const { data: signedData, signature } = await messageSigningService.sign(dataToSign);
    fullAgentPolicy.signed = {
      data: signedData.toString('base64'),
      signature,
    };

    logger.debug(`Policy [${fullAgentPolicy.id}] was signed`);
  }

  if (agentPolicy.overrides) {
    // Overrides stored before the API validation was extended may still contain denied keys
    const { overrides, removedKeys } = sanitizeAgentPolicyOverrides(agentPolicy.overrides);
    if (removedKeys.length > 0) {
      logger.warn(
        `Ignoring disallowed overrides [${removedKeys.join(', ')}] on agent policy [${
          fullAgentPolicy.id
        }]`
      );
    }
    return deepMerge<FullAgentPolicy>(fullAgentPolicy, overrides);
  }
  if (options?.standalone) {
    delete fullAgentPolicy.agent?.protection;
    delete fullAgentPolicy.signed;
  }

  logger.debug(`Building of full agent policy for [${id}] done.`);

  return fullAgentPolicy;
}

export function generateFleetConfig(
  fleetServerHost: FleetServerHost,
  proxies: FleetProxy[],
  redactSecrets = false
): FullAgentPolicy['fleet'] {
  const config: FullAgentPolicy['fleet'] = {
    hosts: fleetServerHost.host_urls,
  };

  // generating the ssl configs for checking into Fleet
  // These correspond to --certificate-authorities, --elastic-agent-cert and --elastic-agent-cert-key cli options
  if (
    fleetServerHost.ssl?.agent_certificate_authorities ||
    fleetServerHost.ssl?.agent_certificate ||
    fleetServerHost.ssl?.agent_key
  ) {
    config.ssl = {
      ...(fleetServerHost.ssl.agent_certificate_authorities && {
        certificate_authorities: fleetServerHost.ssl.agent_certificate_authorities,
      }),
      ...(fleetServerHost.ssl?.agent_certificate && {
        certificate: fleetServerHost.ssl.agent_certificate,
      }),
      ...(!redactSecrets &&
        fleetServerHost.ssl?.agent_key &&
        !fleetServerHost.secrets?.ssl?.agent_key && {
          key: fleetServerHost.ssl.agent_key,
        }),
    };
  }
  // if both ssl.agent_key and secrets.ssl.agent_key are present, prefer the secrets'
  if (fleetServerHost.secrets?.ssl?.agent_key) {
    config.secrets = {
      ssl: { key: fleetServerHost.secrets?.ssl?.agent_key },
    };
  }

  const fleetServerHostproxy = fleetServerHost.proxy_id
    ? proxies.find((proxy) => proxy.id === fleetServerHost.proxy_id)
    : null;
  if (fleetServerHostproxy) {
    config.proxy_url = fleetServerHostproxy.url;
    if (!redactSecrets && fleetServerHostproxy.proxy_headers) {
      config.proxy_headers = fleetServerHostproxy.proxy_headers;
    }
    if (
      fleetServerHostproxy.certificate_authorities ||
      fleetServerHostproxy.certificate ||
      fleetServerHostproxy.certificate_key
    ) {
      config.ssl = {
        renegotiation: 'never',
        verification_mode: '',
        ...(fleetServerHostproxy.certificate_authorities && {
          certificate_authorities: [fleetServerHostproxy.certificate_authorities],
        }),
        ...(fleetServerHostproxy.certificate && { certificate: fleetServerHostproxy.certificate }),
        ...(!redactSecrets &&
          fleetServerHostproxy.certificate_key && { key: fleetServerHostproxy.certificate_key }),
      };
    }
  }

  return config;
}

// Generate the SSL configs for fleet-server type input
// Corresponding to --fleet-server-cert, --fleet-server-cert-key, --certificate-authorites cli options
function generateSSLConfigForFleetServerInput(fleetServerHost: FleetServerHost) {
  const inputConfig: Partial<FullAgentPolicyInput> = {};

  if (fleetServerHost?.ssl) {
    inputConfig.ssl = {
      ...(fleetServerHost.ssl.certificate_authorities && {
        certificate_authorities: fleetServerHost.ssl.certificate_authorities,
      }),
      ...(fleetServerHost.ssl.certificate && {
        certificate: fleetServerHost.ssl.certificate,
      }),
      ...(fleetServerHost.ssl.key &&
        !fleetServerHost?.secrets?.ssl?.key && {
          key: fleetServerHost.ssl.key,
        }),
      ...(fleetServerHost.ssl.client_auth && {
        client_authentication: fleetServerHost.ssl.client_auth,
      }),
    };
  }
  // if both ssl.key and secrets.ssl.key are present, prefer the secrets'
  if (fleetServerHost?.secrets) {
    inputConfig.secrets = {
      ...(fleetServerHost?.secrets?.ssl?.key && {
        ssl: { key: fleetServerHost.secrets?.ssl?.key },
      }),
    };
  }
  return inputConfig;
}

export function transformOutputToFullPolicyOutput(
  output: Output,
  proxy?: FleetProxy,
  standalone = false,
  redactSecrets = false
): FullAgentPolicyOutput {
  if (isOtlpOutput(output)) {
    // otlp_exporter config and secrets are compiled into the OTel collector block by generateOtelcolExporter.
    return { type: output.type };
  }

  const {
    config_yaml,
    type,
    hosts,
    ca_sha256,
    ca_trusted_fingerprint,
    ssl,
    shipper,
    secrets,
    preset,
  } = output;

  const configJs = config_yaml ? parse(config_yaml) : {};

  const outputSecrets =
    type === outputType.Kafka
      ? buildKafkaSecrets({
          auth_type: (output as KafkaOutput).auth_type,
          secrets: (output as KafkaOutput).secrets,
        })
      : secrets;

  // build logic to read config_yaml and transform it with the new shipper data
  const isShipperDisabled = !configJs?.shipper || configJs?.shipper?.enabled === false;
  let shipperDiskQueueData = {};
  let generalShipperData;
  let kafkaData = {};

  if (type === outputType.Kafka) {
    const {
      client_id,
      version,
      key,
      compression,
      compression_level,
      auth_type,
      username,
      password,
      sasl,
      oauth2,
      kerberos,
      partition,
      random,
      round_robin,
      hash,
      topic,
      headers,
      timeout,
      broker_timeout,
      required_acks,
    } = output;

    const transformPartition = () => {
      if (!partition) return {};
      switch (partition) {
        case 'random':
          return {
            random: {
              ...(random?.group_events
                ? { group_events: random.group_events }
                : { group_events: 1 }),
            },
          };
        case 'round_robin':
          return {
            round_robin: {
              ...(round_robin?.group_events
                ? { group_events: round_robin.group_events }
                : { group_events: 1 }),
            },
          };
        case 'hash':
        default:
          return { hash: { ...(hash?.hash ? { hash: hash.hash } : { hash: '' }) } };
      }
    };

    kafkaData = {
      client_id,
      version,
      key,
      compression,
      ...(compression === kafkaCompressionType.Gzip ? { compression_level } : {}),
      ...buildKafkaAuthData({ auth_type, username, password, sasl, oauth2, kerberos }),
      partition: transformPartition(),
      topic,
      headers: (headers ?? []).filter((item) => item.key !== '' || item.value !== ''),
      // the agent runs a Kafka output with OAuth2 in the OTel collector, which does not support
      // this setting: it would fall back to the Beats runtime, that cannot do OAuth2
      ...(auth_type === kafkaAuthType.OAuth2 ? {} : { timeout }),
      broker_timeout,
      required_acks,
    };
  }

  if (shipper) {
    if (!isShipperDisabled) {
      shipperDiskQueueData = buildShipperQueueData(shipper);
    }
    const {
      loadbalance,
      compression_level,
      queue_flush_timeout,
      max_batch_bytes,
      mem_queue_events,
    } = shipper;

    generalShipperData = {
      loadbalance,
      compression_level,
      queue_flush_timeout,
      max_batch_bytes,
      mem_queue_events,
    };
  }

  const newOutput: FullAgentPolicyOutput = {
    ...configJs,
    ...shipperDiskQueueData,
    type,
    hosts,
    ...kafkaData,
    ...(!isShipperDisabled ? generalShipperData : {}),
    ...(ca_sha256 ? { ca_sha256 } : {}),
    ...(ca_trusted_fingerprint ? { 'ssl.ca_trusted_fingerprint': ca_trusted_fingerprint } : {}),
    ...(outputSecrets ? { secrets: outputSecrets } : {}),
  };
  if (ssl) {
    newOutput.ssl = {
      ...ssl, // ssl coming from preconfig
      ...newOutput.ssl, // ssl coming from config_yaml
    };
  }

  if (proxy && type !== outputType.Kafka) {
    newOutput.proxy_url = proxy.url;
    if (!redactSecrets && proxy.proxy_headers) {
      newOutput.proxy_headers = proxy.proxy_headers;
    }

    if (proxy.certificate_authorities) {
      if (!newOutput.ssl) {
        newOutput.ssl = {};
      }
      if (!newOutput.ssl.certificate_authorities) {
        newOutput.ssl.certificate_authorities = [];
      }
      newOutput.ssl.certificate_authorities.push(proxy.certificate_authorities);
    }
    if (proxy.certificate) {
      if (!newOutput.ssl) {
        newOutput.ssl = {};
      }
      newOutput.ssl.certificate = proxy.certificate;
    }
    if (!redactSecrets && proxy.certificate_key) {
      if (!newOutput.ssl) {
        newOutput.ssl = {};
      }
      newOutput.ssl.key = proxy.certificate_key;
    }
  }

  if (output.type === outputType.Elasticsearch && standalone) {
    // adding a place_holder as API_KEY
    newOutput.api_key = '${API_KEY}';
  }

  if (output.type === outputType.RemoteElasticsearch) {
    newOutput.service_token = output.service_token;
    newOutput.sync_integrations = output.sync_integrations;
    newOutput.sync_uninstalled_integrations = output.sync_uninstalled_integrations;
  }

  if (outputTypeSupportPresets(output)) {
    newOutput.preset = preset ?? getDefaultPresetForEsOutput(config_yaml ?? '', parse);
  }

  return newOutput;
}

type OutputSsl = NonNullable<FullAgentPolicyOutput['ssl']>;

// ssl settings of the client certificate that Fleet Server presents to Elasticsearch
const CLIENT_CERTIFICATE_SSL_KEYS = ['certificate', 'key', 'key_passphrase', 'key_passphrase_path'];

// Generate the SSL configs for fleet server connection to ES
// Corresponding to --fleet-server-es-ca, --fleet-server-es-cert, --fleet-server-es-cert-key cli options
// This function generates a `bootstrap output` to be sent directly to elastic-agent
//
// The output is only generated when at least one ES SSL setting is set on the fleet server host.
// When the output used by the fleet-server input is an elasticsearch output (`baseOutput`), the bootstrap
// output is a copy of it, so that the hosts configured on the policy's output are not lost, and the ES SSL
// settings of the fleet server host only fill the settings that the output does not set. The precedence is
// output > fleet server host > install time `--fleet-server-es*` flags (filled in by fleet-server).
// The CA of the proxy of the output is not an ES setting of the output: it is added to the CA list on top of the
// ones of the output or of the fleet server host.
// Otherwise it only contains the ES SSL settings and elastic-agent/fleet-server fill the remaining attributes
// from the bootstrap configuration.
export function generateFleetServerOutputSSLConfig(
  fleetServerHost: FleetServerHost | undefined,
  baseOutput?: FullAgentPolicyOutput,
  baseOutputProxy?: FleetProxy
):
  | {
      [key: string]: FullAgentPolicyOutput;
    }
  | undefined {
  if (!fleetServerHost) return undefined;

  const esSecretKey = fleetServerHost.secrets?.ssl?.es_key;
  const esSsl = {
    ...(fleetServerHost.ssl?.es_certificate_authorities && {
      certificate_authorities: fleetServerHost.ssl.es_certificate_authorities,
    }),
    ...(fleetServerHost.ssl?.es_certificate && {
      certificate: fleetServerHost.ssl.es_certificate,
    }),
    // if both ssl.es_key and secrets.ssl.es_key are present, prefer the secrets'
    ...(fleetServerHost.ssl?.es_key &&
      !esSecretKey && {
        key: fleetServerHost.ssl.es_key,
      }),
  };

  if (Object.keys(esSsl).length === 0 && !esSecretKey) return undefined;

  // only an elasticsearch output can be copied, with its proxy; for any other one only the ES ssl settings are used
  const esBaseOutput = baseOutput?.type === 'elasticsearch' ? baseOutput : undefined;
  const {
    secrets: baseSecrets,
    ssl: baseNestedSsl,
    ...baseWithDottedSsl
  } = esBaseOutput ?? ({} as Partial<FullAgentPolicyOutput>);

  // The Advanced YAML of an output (config_yaml) is copied as is into the compiled output, so its dotted
  // keys (e.g. `ssl.certificate`) are flat keys next to the nested `ssl`. Move them into `ssl`, otherwise the
  // output would have two definitions of the same setting once the ES ssl settings are layered on top.
  const baseRest: Partial<FullAgentPolicyOutput> = {};
  const baseDottedSsl: OutputSsl = {};
  for (const [key, value] of Object.entries(baseWithDottedSsl)) {
    if (key.startsWith('ssl.')) {
      set(baseDottedSsl, key.slice('ssl.'.length), value);
    } else {
      baseRest[key] = value;
    }
  }
  // The nested ssl wins over the dotted keys, except for the CA list where both are combined: when the output CA is
  // only set with a dotted key, the nested list only has the CA of the proxy of the output (see
  // transformOutputToFullPolicyOutput). The nested list goes last to keep the proxy CA at the end of the list.
  const certificateAuthorities = [
    ...castArray(baseDottedSsl.certificate_authorities ?? []),
    ...castArray(baseNestedSsl?.certificate_authorities ?? []),
  ];
  const baseSsl: OutputSsl = {
    ...baseDottedSsl,
    ...baseNestedSsl,
    ...(certificateAuthorities.length > 0
      ? { certificate_authorities: certificateAuthorities }
      : {}),
  };

  const outputConfig: FullAgentPolicyOutput = { ...baseRest, type: 'elasticsearch' };

  // The client certificate, its key and its passphrase only work together, so they always come from the same
  // source: if the output sets any of them, the whole group comes from the output and the one of the fleet
  // server host is ignored.
  const baseSetsClientCertificate =
    !isEmpty(pick(baseSsl, CLIENT_CERTIFICATE_SSL_KEYS)) || Boolean(baseSecrets?.ssl?.key);

  // transformOutputToFullPolicyOutput appends the CA of the proxy of the output to the CA list, so it is not
  // a CA set by the output itself: take it out here and add it back once the CA list is merged.
  const proxyCertificateAuthority = esBaseOutput
    ? baseOutputProxy?.certificate_authorities
    : undefined;
  const baseCertificateAuthorities = baseSsl.certificate_authorities;
  const outputCertificateAuthorities =
    proxyCertificateAuthority &&
    baseCertificateAuthorities?.[baseCertificateAuthorities.length - 1] ===
      proxyCertificateAuthority
      ? baseCertificateAuthorities.slice(0, -1)
      : baseCertificateAuthorities;

  // the ssl settings of the output win over the ones of the fleet server host, which only fill the gaps
  const hostSsl = baseSetsClientCertificate ? omit(esSsl, CLIENT_CERTIFICATE_SSL_KEYS) : esSsl;
  const ssl: OutputSsl = {
    ...hostSsl,
    ...omit(baseSsl, 'certificate_authorities'),
    ...(outputCertificateAuthorities?.length
      ? { certificate_authorities: outputCertificateAuthorities }
      : {}),
  };
  if (proxyCertificateAuthority) {
    ssl.certificate_authorities = [
      ...(ssl.certificate_authorities ?? []),
      proxyCertificateAuthority,
    ];
  }
  if (Object.keys(ssl).length > 0) {
    outputConfig.ssl = ssl;
  }

  const secrets: { ssl?: { key?: NonNullable<typeof esSecretKey> } } = { ...baseSecrets };
  if (esSecretKey && !baseSetsClientCertificate) {
    secrets.ssl = { ...secrets.ssl, key: esSecretKey };
  }
  if (Object.keys(secrets).length > 0) {
    outputConfig.secrets = secrets;
  }

  return {
    [`fleetserver-output-${fleetServerHost.id}`]: outputConfig,
  };
}

export function getFullMonitoringSettings(
  agentPolicy: Pick<
    AgentPolicy,
    | 'namespace'
    | 'monitoring_enabled'
    | 'keep_monitoring_alive'
    | 'monitoring_pprof_enabled'
    | 'monitoring_http'
    | 'monitoring_diagnostics'
  >,
  monitoringOutput: Pick<Output, 'id' | 'is_default' | 'type'>
): FullAgentPolicyMonitoring {
  // Set base beats monitoring settings
  const monitoring: FullAgentPolicyMonitoring = {
    enabled: Boolean(
      (agentPolicy.monitoring_enabled && agentPolicy.monitoring_enabled.length > 0) ||
      agentPolicy.monitoring_http?.enabled ||
      agentPolicy.keep_monitoring_alive
    ),
    logs: false,
    metrics: false,
    traces: false,
  };

  // If the agent policy has monitoring enabled for at least one of "logs", "metrics", or "traces"
  // generate a monitoring config for the resulting compiled agent policy
  if (agentPolicy.monitoring_enabled && agentPolicy.monitoring_enabled.length > 0) {
    monitoring.namespace = agentPolicy.namespace;
    monitoring.use_output = getOutputIdForAgentPolicy(monitoringOutput);
    monitoring.logs = agentPolicy.monitoring_enabled.includes(dataTypes.Logs);
    monitoring.metrics = agentPolicy.monitoring_enabled.includes(dataTypes.Metrics);
    monitoring.traces = agentPolicy.monitoring_enabled.includes(dataTypes.Traces);
  }

  if (agentPolicy.monitoring_pprof_enabled !== undefined) {
    monitoring.pprof = {
      enabled: agentPolicy.monitoring_pprof_enabled,
    };
  }

  // Conditionally set http monitoring settings
  if (agentPolicy.monitoring_http?.enabled) {
    monitoring.http = {
      enabled: agentPolicy.monitoring_http.enabled,
      ...(agentPolicy.monitoring_http.host && { host: agentPolicy.monitoring_http.host }),
      ...(agentPolicy.monitoring_http.port && { port: agentPolicy.monitoring_http.port }),
    };
  }

  // Conditionally set diagnostics monitoring settings
  if (agentPolicy.monitoring_diagnostics?.limit || agentPolicy.monitoring_diagnostics?.uploader) {
    monitoring.diagnostics = {};

    if (
      agentPolicy.monitoring_diagnostics.limit &&
      (agentPolicy.monitoring_diagnostics.limit.interval ||
        typeof agentPolicy.monitoring_diagnostics.limit.burst === 'number')
    ) {
      monitoring.diagnostics.limit = {
        ...(agentPolicy.monitoring_diagnostics.limit.interval && {
          interval: agentPolicy.monitoring_diagnostics.limit.interval,
        }),
        ...(typeof agentPolicy.monitoring_diagnostics.limit.burst === 'number' && {
          burst: agentPolicy.monitoring_diagnostics.limit.burst,
        }),
      };
    }

    if (
      agentPolicy.monitoring_diagnostics.uploader &&
      (typeof agentPolicy.monitoring_diagnostics.uploader.max_retries === 'number' ||
        agentPolicy.monitoring_diagnostics.uploader.init_dur ||
        agentPolicy.monitoring_diagnostics.uploader.max_dur)
    ) {
      monitoring.diagnostics.uploader = {
        ...(typeof agentPolicy.monitoring_diagnostics.uploader.max_retries === 'number' && {
          max_retries: agentPolicy.monitoring_diagnostics.uploader.max_retries,
        }),
        ...(agentPolicy.monitoring_diagnostics.uploader.init_dur && {
          init_dur: agentPolicy.monitoring_diagnostics.uploader.init_dur,
        }),
        ...(agentPolicy.monitoring_diagnostics.uploader.max_dur && {
          max_dur: agentPolicy.monitoring_diagnostics.uploader.max_dur,
        }),
      };
    }
  }

  return monitoring;
}

function buildShipperQueueData(shipper: ShipperOutput) {
  const {
    disk_queue_enabled,
    disk_queue_path,
    disk_queue_max_size,
    disk_queue_compression_enabled,
  } = shipper;
  if (!disk_queue_enabled) return {};

  return {
    shipper: {
      queue: {
        disk: {
          path: disk_queue_path,
          max_size: disk_queue_max_size,
          use_compression: disk_queue_compression_enabled,
        },
      },
    },
  };
}

export function getBinarySourceSettings(
  downloadSources: DownloadSource[],
  downloadSourceProxy: FleetProxy | undefined,
  redactSecrets = false
) {
  const primarySource = downloadSources[0];

  // sourceURI kept for backwards compat with agents older than 9.6.0 that do not read `sources`
  const config: FullAgentPolicyDownload = {
    sourceURI: primarySource.host,
    sources: downloadSources.map((ds) => ds.host),
  };

  if (typeof primarySource?.reserve_diskspace === 'boolean') {
    config.reserve_diskspace = { enabled: primarySource.reserve_diskspace };
  }

  if (primarySource?.ssl) {
    config.ssl = {
      ...(primarySource.ssl?.certificate_authorities && {
        certificate_authorities: primarySource.ssl.certificate_authorities,
      }),
      ...(primarySource.ssl?.certificate && {
        certificate: primarySource.ssl.certificate,
      }),
      ...(primarySource.ssl?.key &&
        !primarySource?.secrets?.ssl?.key && {
          key: primarySource.ssl.key,
        }),
    };
  }

  if (primarySource?.auth) {
    const authConfig: FullAgentPolicyDownload['auth'] = {};
    if (primarySource.auth.username) {
      authConfig.username = primarySource.auth.username;
    }
    if (primarySource.auth.password && typeof primarySource?.secrets?.auth?.password !== 'object') {
      authConfig.password = primarySource.auth.password;
    }
    if (primarySource.auth.api_key && typeof primarySource?.secrets?.auth?.api_key !== 'object') {
      authConfig.api_key = primarySource.auth.api_key;
    }
    // Filter out empty headers (both key and value are empty)
    if (primarySource.auth.headers && primarySource.auth.headers.length > 0) {
      const filteredHeaders = primarySource.auth.headers.filter(
        (header) => header.key !== '' || header.value !== ''
      );
      if (filteredHeaders.length > 0) {
        authConfig.headers = filteredHeaders;
      }
    }
    if (Object.keys(authConfig).length > 0) {
      config.auth = authConfig;
    }
  }

  if (primarySource?.secrets) {
    const secretsConfig: FullAgentPolicyDownload['secrets'] = {};

    if (primarySource.secrets?.ssl?.key) {
      secretsConfig.ssl = {
        key: primarySource.secrets.ssl.key,
      };
    }

    if (primarySource.secrets?.auth) {
      const authSecretsConfig: NonNullable<FullAgentPolicyDownload['secrets']>['auth'] = {};
      if (typeof primarySource.secrets.auth.password === 'object') {
        authSecretsConfig.password = primarySource.secrets.auth.password;
      }
      if (typeof primarySource.secrets.auth.api_key === 'object') {
        authSecretsConfig.api_key = primarySource.secrets.auth.api_key;
      }
      if (Object.keys(authSecretsConfig).length > 0) {
        secretsConfig.auth = authSecretsConfig;
      }
    }

    if (Object.keys(secretsConfig).length > 0) {
      config.secrets = secretsConfig;
    }
  }

  if (downloadSourceProxy) {
    if (downloadSourceProxy.url) {
      config.proxy_url = downloadSourceProxy.url;
    }
    if (!redactSecrets && downloadSourceProxy.proxy_headers) {
      config.proxy_headers = downloadSourceProxy.proxy_headers;
    }
    // if the proxy is configured, get the ssl settings from it
    config.ssl = {
      ...(downloadSourceProxy?.certificate_authorities && {
        certificate_authorities: [downloadSourceProxy.certificate_authorities],
      }),
      ...(downloadSourceProxy?.certificate && {
        certificate: downloadSourceProxy.certificate,
      }),
      ...(!redactSecrets &&
        downloadSourceProxy?.certificate_key && {
          key: downloadSourceProxy?.certificate_key,
        }),
    };
  }

  return config;
}

/**
 * Strip proxy_headers and secret ssl keys from a FullAgentPolicy that was already
 * composed (e.g. retrieved verbatim from the .fleet-policies index via ?revision=N).
 * Mutates in place and returns the policy for convenience.
 *
 * fleet.ssl.key is always redacted: it is either a proxy's certificate_key or the Fleet
 * Server host's agent key.
 *
 * proxyUrlsWithCertKey: URLs of proxies that have a certificate_key. When provided,
 * ssl.key is redacted on the agent.download section only if its proxy_url is in this
 * set — distinguishing proxy-derived keys from the download source's own TLS key. Without
 * this set, ssl.key on agent.download is left untouched (conservative: avoids
 * over-redaction but may miss proxy keys).
 */
export function redactProxySecretsFromPolicy(
  policy: FullAgentPolicy,
  proxyUrlsWithCertKey?: Set<string>
): FullAgentPolicy {
  if (policy.outputs) {
    for (const output of Object.values(policy.outputs)) {
      delete output.proxy_headers;
      // Output ssl.key is always proxy-derived; safe to redact whenever proxy_url is present
      if (output.proxy_url && output.ssl) {
        delete output.ssl.key;
      }
    }
  }
  if (policy.fleet && 'hosts' in policy.fleet) {
    delete policy.fleet.proxy_headers;
    // fleet.ssl.key is either the proxy's certificate_key or the Fleet Server host's agent key,
    // and both are secrets, so always redact it. The certificate and CAs are kept.
    if (policy.fleet.ssl) {
      delete policy.fleet.ssl.key;
    }
  }
  if (policy.agent?.download) {
    delete policy.agent.download.proxy_headers;
    // Only redact ssl.key if we can confirm it came from a proxy with a certificate_key
    if (
      policy.agent.download.proxy_url &&
      proxyUrlsWithCertKey?.has(policy.agent.download.proxy_url) &&
      policy.agent.download.ssl
    ) {
      delete (policy.agent.download.ssl as Record<string, unknown>).key;
    }
  }
  return policy;
}
