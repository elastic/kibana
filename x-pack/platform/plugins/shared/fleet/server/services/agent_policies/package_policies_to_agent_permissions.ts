/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SecurityIndicesPrivileges,
  SecurityRoleDescriptor,
} from '@elastic/elasticsearch/lib/api/types';

import {
  DATA_STREAM_TYPE_VAR_NAME,
  FLEET_APM_PACKAGE,
  FLEET_CONNECTORS_PACKAGE,
  FLEET_UNIVERSAL_PROFILING_COLLECTOR_PACKAGE,
  FLEET_UNIVERSAL_PROFILING_SYMBOLIZER_PACKAGE,
  FLEET_UNMANAGED_DATA_STREAM_INDEX_PATTERNS,
  OTEL_COLLECTOR_INPUT_TYPE,
  OTEL_TEMPLATE_SUFFIX,
  UNIVERSAL_PROFILING_INDEX_PATTERNS,
  UNIVERSAL_PROFILING_QUEUE_INDEX_PATTERNS,
  USE_APM_VAR_NAME,
} from '../../../common/constants';

import { appContextService } from '../app_context';

import { getNormalizedDataStreams } from '../../../common/services';
import {
  isAgentlessIntegration,
  isInputAllowedForDeploymentMode,
} from '../../../common/services/agentless_policy_helper';

import type {
  FullAgentPolicyOutputPermissions,
  PackageInfo,
  RegistryDataStreamPrivileges,
} from '../../../common/types';
import { PACKAGE_POLICY_DEFAULT_INDEX_PRIVILEGES } from '../../constants';
import { PackagePolicyRequestError, PackagePolicyValidationError } from '../../errors';

import type { FullAgentPolicyInput, PackagePolicy, TemplateAgentPolicyInput } from '../../types';
import { pkgToPkgKey } from '../epm/registry';
import {
  dataStreamDeclaresTypeVar,
  packagePolicyInputAllowsUndefinedDataStreamType,
  VALID_DATA_STREAM_TYPES,
} from '../../../common/services';

import { extractSignalTypesFromPipelines } from './otel_collector';
import { getEffectiveOtelStreamDataset } from './get_effective_otel_stream_dataset';
import { getRoleDescriptorNames } from './role_descriptor_name';
import { getDataStreamAllowedIndexPrivileges } from './data_stream_index_privileges';

export const DEFAULT_CLUSTER_PERMISSIONS = ['monitor'];

export const PACKAGE_POLICY_ALLOWED_CLUSTER_PRIVILEGES = new Set(['monitor']);

// Values the data_stream.type var documents. A type outside this list is only
// accepted when it is the manifest type of the data stream (e.g. `profiles`).
const DATA_STREAM_TYPE_VAR_ALLOWED_VALUES = ['logs', 'metrics', 'traces', 'synthetics'];

// Index privileges from the package manifest, filtered through the data stream
// allow list.
function filterDataStreamIndexPrivileges(indices?: string[]): string[] | undefined {
  if (!indices?.length) {
    return undefined;
  }
  const allowed = getDataStreamAllowedIndexPrivileges();
  const valid = indices.filter((privilege) => allowed.has(privilege));
  return valid.length ? valid : undefined;
}

const INDEX_PATTERN_CHARACTERS = /[*?]/;

// A dataset used verbatim in an index name must not be a pattern: no `*` or `?`, and
// no leading `.` or `/`. Compiled stream datasets come from parsed YAML, so non-string
// scalars (e.g. numbers) are checked in their string form.
function isConcreteDataset(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  const dataset = String(value);
  return (
    dataset.length > 0 &&
    !INDEX_PATTERN_CHARACTERS.test(dataset) &&
    !dataset.startsWith('.') &&
    !dataset.startsWith('/')
  );
}

// A namespace used verbatim in an index name must not contain `*` or `?`. It is the last
// part of the index name, so a leading `.` (valid in a namespace) is literal.
function isConcreteNamespace(value: string | undefined): boolean {
  return !!value && !INDEX_PATTERN_CHARACTERS.test(value);
}

export const UNIVERSAL_PROFILING_PERMISSIONS = [
  'auto_configure',
  'read',
  'create_doc',
  'create',
  'write',
  'index',
  'view_index_metadata',
];

export const UNIVERSAL_PROFILING_QUEUE_PERMISSIONS = ['read', 'write', 'maintenance'];

export const ELASTIC_CONNECTORS_INDEX_PERMISSIONS = [
  'read',
  'write',
  'monitor',
  'create_index',
  'auto_configure',
  'maintenance',
  'view_index_metadata',
];

export const AGENTLESS_INDEX_PERMISSIONS = [
  'read',
  'write',
  'monitor',
  'create_index',
  'auto_configure',
  'maintenance',
  'view_index_metadata',
];

/**
 * Appends the `.otel` suffix to a dataset string for OTel input streams when building agent
 * index privileges, mirroring the EPM side (`getRegistryDataStreamAssetBaseName` with
 * `isOtelInputType`). Only applies when:
 *   - the source input is `otelcol`
 *   - `enableOtelIntegrations` is on (same gate as EPM)
 *   - the stream is not dynamic_dataset (wildcard already covers .otel)
 *   - the stream is not dataset_is_prefix (wildcard `<dataset>.*` already covers .otel)
 *   - the dataset doesn't already end in `.otel` (defensive against double-append)
 */
function applyOtelDatasetSuffixIfNeeded(
  dataset: string,
  opts: {
    isOtelInput: boolean;
    dynamicDataset?: boolean;
    datasetIsPrefix?: boolean;
  }
): string {
  if (!opts.isOtelInput) return dataset;
  if (!appContextService.getExperimentalFeatures().enableOtelIntegrations) return dataset;
  if (opts.dynamicDataset) return dataset;
  if (opts.datasetIsPrefix) return dataset;
  if (dataset.endsWith(`.${OTEL_TEMPLATE_SUFFIX}`)) return dataset;
  return `${dataset}.${OTEL_TEMPLATE_SUFFIX}`;
}

type PermissionEntry = [packagePolicyId: string, descriptor: SecurityRoleDescriptor];

export function storedPackagePoliciesToAgentPermissions(
  packageInfoCache: Map<string, PackageInfo>,
  agentPolicyNamespace: string,
  packagePolicies?: PackagePolicy[],
  agentInputs?: FullAgentPolicyInput[] | TemplateAgentPolicyInput[]
): FullAgentPolicyOutputPermissions | undefined {
  if (!packagePolicies) {
    throw new PackagePolicyRequestError(
      'storedPackagePoliciesToAgentPermissions should be called with a PackagePolicy'
    );
  }

  if (packagePolicies.length === 0) {
    return;
  }

  const permissionEntries = packagePolicies.map((packagePolicy): PermissionEntry => {
    if (!packagePolicy.package) {
      throw new PackagePolicyRequestError(
        `No package for package policy ${packagePolicy.name ?? packagePolicy.id}`
      );
    }

    const pkg = packageInfoCache.get(pkgToPkgKey(packagePolicy.package));

    if (!pkg) {
      throw new PackagePolicyRequestError(
        `Package ${packagePolicy.package.name}:${packagePolicy.package.version} not found in cache for package policy ${packagePolicy.id}`
      );
    }

    // Special handling for Universal Profiling packages: they are `integration` packages with no
    // data streams, so the generic `profiles` -> UNIVERSAL_PROFILING_INDEX_PATTERNS path in
    // getDataStreamPrivileges never runs (the empty-data-streams gate below short-circuits first).
    // Migrating them to `input` packages with a `profiles` template would remove this special case.
    if (
      pkg.name === FLEET_UNIVERSAL_PROFILING_SYMBOLIZER_PACKAGE ||
      pkg.name === FLEET_UNIVERSAL_PROFILING_COLLECTOR_PACKAGE
    ) {
      return universalProfilingPermissions(
        packagePolicy.id,
        pkg.name === FLEET_UNIVERSAL_PROFILING_SYMBOLIZER_PACKAGE
      );
    }

    if (pkg.name === FLEET_APM_PACKAGE) {
      return apmPermissions(packagePolicy.id);
    }

    if (pkg.name === FLEET_CONNECTORS_PACKAGE) {
      return connectorServicePermissions(packagePolicy.id);
    }

    // If any enabled input in this package policy has dynamic_signal_types, permissions are
    // determined dynamically from OTel pipelines rather than from static data stream definitions.
    // We check per-input (not package-level) so that a non-dynamic input in a package that also
    // has a dynamic input template gets normal data-stream-based permissions.
    const isDynamicInput = packagePolicy.inputs.some(
      (input) => input.enabled && packagePolicyInputAllowsUndefinedDataStreamType(pkg, input)
    );

    const dataStreams = getNormalizedDataStreams(pkg);
    if (!isDynamicInput && (!dataStreams || dataStreams.length === 0)) {
      // Return empty object (not undefined) if no additional permissions
      return [packagePolicy.id, maybeAddAdditionalPackagePoliciesPermissions(packagePolicy)];
    }

    let dataStreamsForPermissions: DataStreamMeta[];

    switch (pkg.name) {
      case 'endpoint':
        // - Endpoint doesn't store the `data_stream` metadata in
        // `packagePolicy.inputs`, so we will use _all_ data_streams from the
        // package.
        dataStreamsForPermissions = dataStreams;
        break;

      case 'apm':
        // - APM doesn't store the `data_stream` metadata in
        //   `packagePolicy.inputs`, so we will use _all_ data_streams from
        //   the package.
        dataStreamsForPermissions = dataStreams;
        break;

      case 'osquery_manager':
        // - Osquery manager doesn't store the `data_stream` metadata in
        //   `packagePolicy.inputs`, so we will use _all_ data_streams from
        //   the package.
        dataStreamsForPermissions = dataStreams;
        break;

      default:
        // - Packages with dynamic_signal_types (input-only or composable integration) produce data
        //   for signal types defined in OTel pipelines; grant index permissions per signal type
        //   pattern (e.g., logs-*-*, metrics-*-*) derived from agentInputs pipelines.
        if (isDynamicInput) {
          const otelcolPipelines = agentInputs?.find((i) => i.type === OTEL_COLLECTOR_INPUT_TYPE)
            ?.streams?.[0]?.service?.pipelines;

          const signalTypes = otelcolPipelines
            ? extractSignalTypesFromPipelines(otelcolPipelines)
            : [];

          const baseMeta: DataStreamMeta = {
            type: 'logs',
            dataset: '',
            elasticsearch: { dynamic_dataset: true, dynamic_namespace: true },
          };
          dataStreamsForPermissions = signalTypes.map((type) => ({
            ...baseMeta,
            type,
          }));
        } else {
          // - Normal packages store some of the `data_stream` metadata in
          //   `packagePolicy.inputs[].streams[].data_stream`
          // - The rest of the metadata needs to be fetched from the
          //   `data_stream` object in the package. The link is
          //   `packagePolicy.inputs[].type == dataStreams.streams[].input`
          // - Some packages (custom logs) have a compiled dataset, stored in
          //   `input.streams.compiled_stream.data_stream.dataset`
          dataStreamsForPermissions = packagePolicy.inputs
            .filter((i) => i.enabled)
            .flatMap((input) => {
              if (!input.streams) {
                return [];
              }

              const dataStreams_: DataStreamMeta[] = [];
              const isOtelInput = input.type === OTEL_COLLECTOR_INPUT_TYPE;
              const inputAllowsDynamic = packagePolicyInputAllowsUndefinedDataStreamType(
                pkg,
                input
              );
              input.streams
                .filter((s) => s.enabled)
                .forEach((stream) => {
                  if (!('data_stream' in stream)) {
                    return;
                  }

                  const effectiveStreamType =
                    (stream.vars?.[DATA_STREAM_TYPE_VAR_NAME]?.value as string | undefined) ||
                    stream.data_stream.type;

                  if (!effectiveStreamType) {
                    if (inputAllowsDynamic) {
                      // Dynamic signal types input — type is resolved at runtime, skip
                      return;
                    }
                    // Should never happen for non-dynamic inputs if preflightCheckPackagePolicy ran
                    throw new PackagePolicyValidationError(
                      `[data_stream.type]: unexpected undefined stream type for non-dynamic package "${pkg.name}"`
                    );
                  }

                  const rawDataset = isOtelInput
                    ? getEffectiveOtelStreamDataset(stream)
                    : (stream.compiled_stream?.data_stream?.dataset ?? stream.data_stream.dataset);

                  // Look up the registry data stream by dataset. Its type, dynamic
                  // flags and index privileges (not dataset_is_prefix alone) are the
                  // source of truth below, so the generated output permissions follow
                  // the package manifest rather than the stored stream values.
                  const registryDs = dataStreams.find(
                    (rds) => rds.dataset === stream.data_stream.dataset
                  );
                  const datasetIsPrefix = registryDs?.dataset_is_prefix;

                  // Resolve the stream type from the data_stream.type var, then the
                  // manifest, and only then the stored type. The var is only honoured
                  // when the manifest data stream declares it (input packages). The
                  // manifest type may be any supported data stream type; a type coming
                  // from the var or the stored stream is limited to the values the var
                  // documents, unless it matches the manifest type. Anything else is
                  // skipped with a warning.
                  const typeVar =
                    registryDs && dataStreamDeclaresTypeVar(registryDs)
                      ? (stream.vars?.[DATA_STREAM_TYPE_VAR_NAME]?.value as string | undefined)
                      : undefined;
                  const manifestType = registryDs?.type;
                  const resolvedType = typeVar || manifestType || stream.data_stream.type;
                  const allowedTypes: readonly string[] =
                    manifestType && resolvedType === manifestType
                      ? VALID_DATA_STREAM_TYPES
                      : DATA_STREAM_TYPE_VAR_ALLOWED_VALUES;
                  if (!resolvedType || !allowedTypes.includes(resolvedType)) {
                    appContextService
                      .getLogger()
                      ?.warn(
                        `Skipping data stream with unsupported type "${resolvedType}" in package "${pkg.name}" while building agent output permissions`
                      );
                    return;
                  }

                  // The agent config writes to the declared type var, or else the stored type.
                  // Flag a type there that differs from the one the output permissions are
                  // built for.
                  const agentConfigType = typeVar || stream.data_stream.type;
                  if (agentConfigType && agentConfigType !== resolvedType) {
                    appContextService
                      .getLogger()
                      ?.warn(
                        `Stream "${stream.id}" in package policy "${packagePolicy.id}" has data_stream.type "${agentConfigType}", but its agent output permissions are built for "${resolvedType}" from package "${pkg.name}"`
                      );
                  }

                  const manifestEs = registryDs?.elasticsearch;
                  // Dynamic dataset/namespace flags come from the manifest data stream on
                  // every path, OTel included. Policies compiled by Fleet copy these flags
                  // from the same manifest data stream, so the result is unchanged for them.
                  const dynamicDataset = manifestEs?.dynamic_dataset;
                  const dynamicNamespace = manifestEs?.dynamic_namespace;

                  // The dataset is used verbatim in the index name unless the manifest
                  // marks it dynamic, so it must not be a pattern.
                  if (!dynamicDataset && !isConcreteDataset(rawDataset)) {
                    appContextService
                      .getLogger()
                      ?.warn(
                        `Skipping data stream with unsupported dataset "${rawDataset}" in package "${pkg.name}" while building agent output permissions`
                      );
                    return;
                  }

                  const ds: DataStreamMeta = {
                    type: resolvedType,
                    dataset: applyOtelDatasetSuffixIfNeeded(rawDataset, {
                      isOtelInput,
                      dynamicDataset,
                      datasetIsPrefix,
                    }),
                  };

                  // Index privileges come from the manifest, filtered through the
                  // data-stream allow list.
                  const indexPrivileges = filterDataStreamIndexPrivileges(
                    manifestEs?.privileges?.indices
                  );
                  if (dynamicDataset || dynamicNamespace || indexPrivileges?.length) {
                    ds.elasticsearch = {
                      ...(dynamicDataset ? { dynamic_dataset: dynamicDataset } : {}),
                      ...(dynamicNamespace ? { dynamic_namespace: dynamicNamespace } : {}),
                      ...(indexPrivileges?.length
                        ? { privileges: { indices: indexPrivileges } }
                        : {}),
                    };
                  }

                  if (datasetIsPrefix) {
                    ds.dataset_is_prefix = true;
                  }

                  dataStreams_.push(ds);

                  if (isOtelInput && resolvedType === 'traces') {
                    // Span events use the same effective dataset as OTTL (getFullInputStreams merge +
                    // data_stream.dataset var, then generateOtelTypeTransforms). Propagate
                    // dynamic_dataset from the manifest traces data stream so wildcard indices match
                    // traces-*-* when the registry marks traces as dynamic (input-type OTel packages).
                    const spanEventElasticsearch =
                      getOtelSpanEventElasticsearchFromTracesDataStream(manifestEs);
                    dataStreams_.push({
                      type: 'logs',
                      dataset: applyOtelDatasetSuffixIfNeeded(rawDataset, {
                        isOtelInput: true,
                        dynamicDataset: spanEventElasticsearch?.dynamic_dataset,
                        datasetIsPrefix,
                      }),
                      ...(spanEventElasticsearch ? { elasticsearch: spanEventElasticsearch } : {}),
                    });

                    if (stream.vars?.[USE_APM_VAR_NAME]?.value === true) {
                      dataStreams_.push({
                        type: 'metrics',
                        dataset: 'generic',
                        elasticsearch: {
                          dynamic_dataset: true,
                          dynamic_namespace: true,
                        },
                      });
                    }
                  }
                });

              return dataStreams_;
            });
        }
    }

    let clusterRoleDescriptor = {};
    const cluster = packagePolicy?.elasticsearch?.privileges?.cluster ?? [];
    const validCluster = cluster.filter((p) => PACKAGE_POLICY_ALLOWED_CLUSTER_PRIVILEGES.has(p));
    const invalidCluster = cluster.filter((p) => !PACKAGE_POLICY_ALLOWED_CLUSTER_PRIVILEGES.has(p));
    if (invalidCluster.length) {
      appContextService
        .getLogger()
        .warn(
          `Ignoring invalid or forbidden cluster privilege(s) in package policy "${packagePolicy.id}": ${invalidCluster}`
        );
    }
    if (validCluster.length > 0) {
      clusterRoleDescriptor = {
        cluster: validCluster,
      };
    }
    // namespace is either the package policy's or the agent policy one
    const namespace = packagePolicy?.namespace || agentPolicyNamespace;

    // The namespace is used verbatim in the index name unless the data stream is
    // dynamic_namespace or Fleet-unmanaged, so it must not be a pattern.
    const namespaceIsConcrete = isConcreteNamespace(namespace);
    const dataStreamsWithValidNamespace = dataStreamsForPermissions.filter(
      (ds) =>
        namespaceIsConcrete ||
        ds.elasticsearch?.dynamic_namespace ||
        FLEET_UNMANAGED_DATA_STREAM_INDEX_PATTERNS[ds.type]
    );
    if (dataStreamsWithValidNamespace.length < dataStreamsForPermissions.length) {
      appContextService
        .getLogger()
        ?.warn(
          `Skipping data streams with unsupported namespace "${namespace}" in package policy "${packagePolicy.id}" while building agent output permissions`
        );
    }

    return [
      packagePolicy.id,
      maybeAddAdditionalPackagePoliciesPermissions(
        packagePolicy,
        maybeAddAgentlessPermissions(packagePolicy, pkg, {
          indices: dataStreamsWithValidNamespace.map((ds) =>
            getDataStreamPrivileges(ds, namespace)
          ),
          ...clusterRoleDescriptor,
        })
      ),
    ];
  });

  // The package policy ID becomes the role descriptor name of the output API key. It can be set
  // by API callers, so make sure one ID that ES rejects cannot block the whole agent policy.
  const roleDescriptorNames = getRoleDescriptorNames(
    permissionEntries.map(([packagePolicyId]) => packagePolicyId)
  );

  return Object.fromEntries(
    permissionEntries.map(([, descriptor], index) => [roleDescriptorNames[index], descriptor])
  );
}

export interface DataStreamMeta {
  type: string;
  dataset: string;
  dataset_is_prefix?: boolean;
  hidden?: boolean;
  elasticsearch?: {
    privileges?: RegistryDataStreamPrivileges;
    dynamic_namespace?: boolean;
    dynamic_dataset?: boolean;
  };
}

/** Span-event logs inherit only dynamic_dataset/dynamic_namespace from the manifest traces data stream; omit when unset. */
function getOtelSpanEventElasticsearchFromTracesDataStream(
  tracesDataStreamElasticsearch: DataStreamMeta['elasticsearch'] | undefined
):
  | Pick<NonNullable<DataStreamMeta['elasticsearch']>, 'dynamic_dataset' | 'dynamic_namespace'>
  | undefined {
  if (!tracesDataStreamElasticsearch) {
    return undefined;
  }
  const { dynamic_dataset, dynamic_namespace } = tracesDataStreamElasticsearch;
  if (dynamic_dataset === undefined && dynamic_namespace === undefined) {
    return undefined;
  }
  return {
    ...(dynamic_dataset !== undefined ? { dynamic_dataset } : {}),
    ...(dynamic_namespace !== undefined ? { dynamic_namespace } : {}),
  };
}

export function getDataStreamPrivileges(
  dataStream: DataStreamMeta,
  namespace: string = '*'
): SecurityIndicesPrivileges {
  // Fleet-unmanaged signals (e.g. profiles) are routed by their producer/exporter; grant write
  // permissions to the known destination patterns instead of `<type>-<dataset>-<namespace>`.
  const unmanagedIndexPatterns = FLEET_UNMANAGED_DATA_STREAM_INDEX_PATTERNS[dataStream.type];
  if (unmanagedIndexPatterns) {
    return {
      names: [...unmanagedIndexPatterns],
      privileges: dataStream?.elasticsearch?.privileges?.indices?.length
        ? dataStream.elasticsearch.privileges.indices
        : UNIVERSAL_PROFILING_PERMISSIONS,
    };
  }

  let index = dataStream.hidden ? `.${dataStream.type}-` : `${dataStream.type}-`;

  // Determine dataset
  if (dataStream.elasticsearch?.dynamic_dataset) {
    index += `*`;
  } else if (dataStream.dataset_is_prefix) {
    index += `${dataStream.dataset}.*`;
  } else {
    index += dataStream.dataset;
  }

  // Determine namespace
  if (dataStream.elasticsearch?.dynamic_namespace) {
    index += `-*`;
  } else {
    index += `-${namespace}`;
  }

  const privileges = dataStream?.elasticsearch?.privileges?.indices?.length
    ? dataStream.elasticsearch.privileges.indices
    : PACKAGE_POLICY_DEFAULT_INDEX_PRIVILEGES;

  return {
    names: [index],
    privileges,
  };
}

function universalProfilingPermissions(
  packagePolicyId: string,
  includeSymbolizationQueues: boolean
): [string, SecurityRoleDescriptor] {
  const indices: SecurityIndicesPrivileges[] = [
    {
      names: [...UNIVERSAL_PROFILING_INDEX_PATTERNS],
      privileges: UNIVERSAL_PROFILING_PERMISSIONS,
    },
  ];
  if (includeSymbolizationQueues) {
    indices.push({
      names: [...UNIVERSAL_PROFILING_QUEUE_INDEX_PATTERNS],
      privileges: UNIVERSAL_PROFILING_QUEUE_PERMISSIONS,
    });
  }

  return [
    packagePolicyId,
    {
      indices,
    },
  ];
}

function maybeAddAgentlessPermissions(
  packagePolicy: PackagePolicy,
  pkg: PackageInfo,
  existing: SecurityRoleDescriptor
): SecurityRoleDescriptor {
  // Grant agentless index permissions only for a policy that is genuinely an agentless deployment,
  // not when the stored flag alone says so. The flag can be set through a write path that skips the
  // package-policy service validation, so re-apply the same eligibility checks that validation runs:
  // the package must be agentless-eligible and every enabled input must be allowed in agentless mode
  // (the per-input, per-template deployment-mode check). This mirrors `validateAgentlessForPackagePolicy`
  // so a legitimately saved policy keeps the grant while an invalid stored one does not.
  if (!packagePolicy.supports_agentless) {
    return existing;
  }

  const isPackageEligible = isAgentlessIntegration(pkg);
  const disallowedInputTypes = packagePolicy.inputs
    .filter((input) => input.enabled && !isInputAllowedForDeploymentMode(input, 'agentless', pkg))
    .map((input) => input.type);

  if (!isPackageEligible || disallowedInputTypes.length > 0) {
    // The policy is marked agentless but is not a valid agentless deployment, so it does not get
    // agentless index permissions. Log it so an affected policy can be found and fixed: saving it
    // through Fleet reports which input is not allowed, and disabling that input restores the grant.
    const reason = !isPackageEligible
      ? `package "${pkg.name}" does not support agentless deployment mode`
      : `input(s) not allowed in agentless deployment mode: ${disallowedInputTypes.join(', ')}`;
    appContextService
      .getLogger()
      .warn(
        `Package policy "${packagePolicy.id}" has agentless enabled but is not eligible (${reason}); agentless index permissions are not granted.`
      );
    return existing;
  }
  existing.indices!.push({
    names: ['agentless-*'],
    privileges: AGENTLESS_INDEX_PERMISSIONS,
  });
  return existing;
}

function maybeAddAdditionalPackagePoliciesPermissions(
  packagePolicy: PackagePolicy,
  existing: SecurityRoleDescriptor = {}
): SecurityRoleDescriptor {
  if (
    !packagePolicy.additional_datastreams_permissions ||
    !packagePolicy.additional_datastreams_permissions.length
  ) {
    return existing;
  }

  if (!existing.indices) {
    existing.indices = [];
  }

  existing.indices!.push({
    names: packagePolicy.additional_datastreams_permissions,
    privileges: PACKAGE_POLICY_DEFAULT_INDEX_PRIVILEGES,
  });
  return existing;
}

function apmPermissions(packagePolicyId: string): [string, SecurityRoleDescriptor] {
  return [
    packagePolicyId,
    {
      cluster: ['cluster:monitor/main'],
      indices: [
        {
          names: ['traces-*', 'logs-*', 'metrics-*'],
          privileges: ['auto_configure', 'create_doc'],
        },
        {
          names: ['traces-apm.sampled-*'],
          privileges: ['auto_configure', 'create_doc', 'maintenance', 'monitor', 'read'],
        },
      ],
    },
  ];
}

function connectorServicePermissions(packagePolicyId: string): [string, SecurityRoleDescriptor] {
  return [
    packagePolicyId,
    {
      cluster: ['manage_connector'],
      indices: [
        {
          names: ['.elastic-connectors*'],
          privileges: ELASTIC_CONNECTORS_INDEX_PERMISSIONS,
        },
        {
          names: ['content-*', '.search-acl-filter-*'],
          privileges: ELASTIC_CONNECTORS_INDEX_PERMISSIONS,
        },
        {
          names: ['logs-elastic_agent*'],
          privileges: ['auto_configure', 'create_doc'],
        },
      ],
    },
  ];
}
