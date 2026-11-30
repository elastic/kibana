/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { ApmSourceMapArtifactBody, ListSourceMapArtifactsResponse } from '@kbn/apm-api-shared';
import type { CoreStart, ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import type { Artifact } from '@kbn/fleet-plugin/server';
import { promisify } from 'util';
import { unzip } from 'zlib';
import type { APMPluginStartDependencies } from '../../types';
import { getApmPackagePolicies } from './get_apm_package_policies';
import { getPackagePolicyWithSourceMap } from './get_package_policy_decorators';

const doUnzip = promisify(unzip);

// Source maps are compressed by Kibana from the parsed upload, so the decoded size is bounded by
// `server.maxPayload`. That setting is operator-tunable, so cap the inflated size on read as well
// to avoid exhausting the heap when many artifacts are decompressed at once.
export const MAX_UNZIPPED_ARTIFACT_SIZE_BYTES = 20 * 1024 * 1024;

export type ArtifactSourceMap = Omit<Artifact, 'body'> & {
  body: ApmSourceMapArtifactBody;
};

export type FleetPluginStart = NonNullable<APMPluginStartDependencies['fleet']>;

export async function getUnzippedArtifactBody(artifactBody: string) {
  const unzippedBody = await doUnzip(Buffer.from(artifactBody, 'base64'), {
    maxOutputLength: MAX_UNZIPPED_ARTIFACT_SIZE_BYTES,
  });
  return JSON.parse(unzippedBody.toString()) as ApmSourceMapArtifactBody;
}

export function getApmArtifactClient(fleetPluginStart: FleetPluginStart) {
  return fleetPluginStart.createArtifactsClient('apm');
}

export async function listSourceMapArtifacts({
  fleetPluginStart,
  perPage = 20,
  page = 1,
}: {
  fleetPluginStart: FleetPluginStart;
  perPage?: number;
  page?: number;
}): Promise<ListSourceMapArtifactsResponse> {
  const apmArtifactClient = getApmArtifactClient(fleetPluginStart);
  const artifactsResponse = await apmArtifactClient.listArtifacts({
    kuery: 'type: sourcemap',
    perPage,
    page,
    sortOrder: 'desc',
    sortField: 'created',
  });

  const artifacts = await Promise.all(
    artifactsResponse.items.map(async (item) => {
      const body = await getUnzippedArtifactBody(item.body);
      return { ...item, body };
    })
  );

  return { artifacts, total: artifactsResponse.total };
}

export async function createFleetSourceMapArtifact({
  apmArtifactBody,
  fleetPluginStart,
}: {
  apmArtifactBody: ApmSourceMapArtifactBody;
  fleetPluginStart: FleetPluginStart;
}) {
  const apmArtifactClient = getApmArtifactClient(fleetPluginStart);
  const identifier = `${apmArtifactBody.serviceName}-${apmArtifactBody.serviceVersion}`;

  return apmArtifactClient.createArtifact({
    type: 'sourcemap',
    identifier,
    content: JSON.stringify(apmArtifactBody),
  });
}

export async function deleteFleetSourcemapArtifact({
  id,
  fleetPluginStart,
}: {
  id: string;
  fleetPluginStart: FleetPluginStart;
}) {
  const apmArtifactClient = getApmArtifactClient(fleetPluginStart);
  return apmArtifactClient.deleteArtifact(id);
}

export async function updateSourceMapsOnFleetPolicies({
  coreStart,
  fleetPluginStart,
  savedObjectsClient,
  internalESClient,
}: {
  coreStart: CoreStart;
  fleetPluginStart: FleetPluginStart;
  savedObjectsClient: SavedObjectsClientContract;
  internalESClient: ElasticsearchClient;
}) {
  const { artifacts } = await listSourceMapArtifacts({ fleetPluginStart });
  const apmFleetPolicies = await getApmPackagePolicies({
    coreStart,
    fleetPluginStart,
  });

  return Promise.all(
    apmFleetPolicies.items.map(async (item) => {
      const { id, revision, updated_at: updatedAt, updated_by: updatedBy, ...packagePolicy } = item;

      const updatedPackagePolicy = getPackagePolicyWithSourceMap({
        packagePolicy,
        artifacts,
      });

      await fleetPluginStart.packagePolicyService.update(
        savedObjectsClient,
        internalESClient,
        id,
        updatedPackagePolicy
      );
    })
  );
}

export function getCleanedBundleFilePath(bundleFilepath: string) {
  try {
    const cleanedBundleFilepath = new URL(bundleFilepath);
    return cleanedBundleFilepath.href;
  } catch (e) {
    return bundleFilepath;
  }
}
