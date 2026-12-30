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
  FLEET_APM_PACKAGE,
  FLEET_UNIVERSAL_PROFILING_COLLECTOR_PACKAGE,
  FLEET_UNIVERSAL_PROFILING_SYMBOLIZER_PACKAGE,
} from '../../../common/constants';

import { appContextService } from '../app_context';

import { getNormalizedDataStreams } from '../../../common/services';
import {
  inputNotAllowedInAgentless,
  isAgentlessIntegration,
} from '../../../common/services/agentless_policy_helper';

import type {
  FullAgentPolicyOutputPermissions,
  PackageInfo,
  RegistryDataStreamPrivileges,
} from '../../../common/types';
import { PACKAGE_POLICY_DEFAULT_INDEX_PRIVILEGES } from '../../constants';
import { PackagePolicyRequestError } from '../../errors';

import type { PackagePolicy } from '../../types';
import { pkgToPkgKey } from '../epm/registry';

import { getRoleDescriptorNames } from './role_descriptor_name';
import { getDataStreamAllowedIndexPrivileges } from './data_stream_index_privileges';

export const DEFAULT_CLUSTER_PERMISSIONS = ['monitor'];

export const PACKAGE_POLICY_ALLOWED_CLUSTER_PRIVILEGES = new Set(['monitor']);

// Values the data_stream.type var documents. A type outside this list is only
// accepted when it is the manifest type of the data stream (e.g. `profiles`).
const DATA_STREAM_TYPE_VAR_ALLOWED_VALUES = ['logs', 'metrics', 'traces', 'synthetics'];

const VALID_DATA_STREAM_TYPES = [...DATA_STREAM_TYPE_VAR_ALLOWED_VALUES, 'profiles'];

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

export const AGENTLESS_INDEX_PERMISSIONS = [
  'read',
  'write',
  'monitor',
  'create_index',
  'auto_configure',
  'maintenance',
  'view_index_metadata',
];

type PermissionEntry = [packagePolicyId: string, descriptor: SecurityRoleDescriptor | undefined];

export function storedPackagePoliciesToAgentPermissions(
  packageInfoCache: Map<string, PackageInfo>,
  agentPolicyNamespace: string,
  packagePolicies?: PackagePolicy[]
): FullAgentPolicyOutputPermissions | undefined {
  // I'm not sure what permissions to return for this case, so let's return the defaults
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

    const pkg = packageInfoCache.get(pkgToPkgKey(packagePolicy.package))!;

    // Special handling for Universal Profiling packages, as it does not use data streams _only_,
    // but also indices that do not adhere to the convention.
    if (
      pkg.name === FLEET_UNIVERSAL_PROFILING_SYMBOLIZER_PACKAGE ||
      pkg.name === FLEET_UNIVERSAL_PROFILING_COLLECTOR_PACKAGE
    ) {
      return universalProfilingPermissions(packagePolicy.id);
    }

    if (pkg.name === FLEET_APM_PACKAGE) {
      return apmPermissions(packagePolicy.id);
    }

    const dataStreams = getNormalizedDataStreams(pkg);
    if (!dataStreams || dataStreams.length === 0) {
      return [packagePolicy.name, undefined];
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

            input.streams
              .filter((s) => s.enabled)
              .forEach((stream) => {
                if (!('data_stream' in stream)) {
                  return;
                }

                const rawDataset =
                  stream.compiled_stream?.data_stream?.dataset ?? stream.data_stream.dataset;

                // Look up the registry data stream by dataset. Its type, dynamic flags and
                // index privileges are the source of truth below, so the generated output
                // permissions follow the package manifest rather than the stored stream values.
                const registryDs = dataStreams.find(
                  (rds) => rds.dataset === stream.data_stream.dataset
                );

                // Resolve the stream type from the manifest, and only then the stored type.
                // The manifest type may be any supported data stream type; a stored type is
                // limited to the values the data_stream.type var documents, unless it
                // matches the manifest type. Anything else is skipped with a warning.
                const manifestType = registryDs?.type;
                const resolvedType = manifestType || stream.data_stream.type;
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

                // The agent config writes to the stored type. Flag a type there that differs
                // from the one the output permissions are built for.
                const agentConfigType = stream.data_stream.type;
                if (agentConfigType && agentConfigType !== resolvedType) {
                  appContextService
                    .getLogger()
                    ?.warn(
                      `Stream "${stream.id}" in package policy "${packagePolicy.id}" has data_stream.type "${agentConfigType}", but its agent output permissions are built for "${resolvedType}" from package "${pkg.name}"`
                    );
                }

                const manifestEs = registryDs?.elasticsearch;
                // Dynamic dataset/namespace flags come from the manifest data stream. Policies
                // compiled by Fleet copy these flags from the same manifest data stream, so the
                // result is unchanged for them.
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
                  dataset: rawDataset,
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

                dataStreams_.push(ds);
              });

            return dataStreams_;
          });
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
    // dynamic_namespace, so it must not be a pattern.
    const namespaceIsConcrete = isConcreteNamespace(namespace);
    const dataStreamsWithValidNamespace = dataStreamsForPermissions.filter(
      (ds) => namespaceIsConcrete || ds.elasticsearch?.dynamic_namespace
    );
    if (dataStreamsWithValidNamespace.length < dataStreamsForPermissions.length) {
      appContextService
        .getLogger()
        ?.warn(
          `Skipping data streams with unsupported namespace "${namespace}" in package policy "${packagePolicy.id}" while building agent output permissions`
        );
    }

    return maybeAddAgentlessPermissions(packagePolicy, pkg, {
      indices: dataStreamsWithValidNamespace.map((ds) => getDataStreamPrivileges(ds, namespace)),
      ...clusterRoleDescriptor,
    });
  });

  // Package policies without data streams have no descriptor to send to ES.
  const entriesWithPermissions = permissionEntries.filter(
    (entry): entry is [string, SecurityRoleDescriptor] => entry[1] !== undefined
  );

  // The package policy ID becomes the role descriptor name of the output API key. It can be set
  // by API callers, so make sure one ID that ES rejects cannot block the whole agent policy.
  const roleDescriptorNames = getRoleDescriptorNames(
    entriesWithPermissions.map(([packagePolicyId]) => packagePolicyId)
  );

  return Object.fromEntries(
    entriesWithPermissions.map(([, descriptor], index) => [roleDescriptorNames[index], descriptor])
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

export function getDataStreamPrivileges(
  dataStream: DataStreamMeta,
  namespace: string = '*'
): SecurityIndicesPrivileges {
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

function universalProfilingPermissions(packagePolicyId: string): [string, SecurityRoleDescriptor] {
  const profilingIndexPattern = 'profiling-*';
  return [
    packagePolicyId,
    {
      indices: [
        {
          names: [profilingIndexPattern],
          privileges: UNIVERSAL_PROFILING_PERMISSIONS,
        },
      ],
    },
  ];
}

function maybeAddAgentlessPermissions(
  packagePolicy: PackagePolicy,
  pkg: PackageInfo,
  existing: SecurityRoleDescriptor
): [string, SecurityRoleDescriptor] {
  // Grant agentless index permissions only for a policy that is genuinely an agentless deployment,
  // not when the stored flag alone says so: the package must be agentless-eligible and no enabled
  // input may be one that agentless mode disallows. A valid agentless policy keeps the grant while
  // an ineligible one does not.
  if (!packagePolicy.supports_agentless) {
    return [packagePolicy.id, existing];
  }

  const isPackageEligible = isAgentlessIntegration(pkg);
  const disallowedInputTypes = packagePolicy.inputs
    .filter((input) => input.enabled && inputNotAllowedInAgentless(input.type, true))
    .map((input) => input.type);

  if (!isPackageEligible || disallowedInputTypes.length > 0) {
    // The policy is marked agentless but is not a valid agentless deployment, so it does not get
    // agentless index permissions. Log it so an affected policy can be found and fixed.
    const reason = !isPackageEligible
      ? `package "${pkg.name}" does not support agentless deployment mode`
      : `input(s) not allowed in agentless deployment mode: ${disallowedInputTypes.join(', ')}`;
    appContextService
      .getLogger()
      .warn(
        `Package policy "${packagePolicy.id}" has agentless enabled but is not eligible (${reason}); agentless index permissions are not granted.`
      );
    return [packagePolicy.id, existing];
  }
  existing.indices!.push({
    names: ['agentless-*'],
    privileges: AGENTLESS_INDEX_PERMISSIONS,
  });
  return [packagePolicy.id, existing];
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
