/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import FormData from 'form-data';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { apiTest, COMMON_HEADERS } from '../../fixtures';

const OTHER_SPACE_ID = 'apm-old-source-maps-other-space';
const SOURCE_MAPS_API = 'api/apm/sourcemaps';
const ALL_SPACES_ID = '*';
const SERVICE_NAME_PREFIX = 'source-maps-without-space';
const FLEET_ARTIFACTS_INDEX = '.fleet-artifacts';
// Writes to the restricted Fleet artifacts index need a user whose own role allows restricted indices.
// An API key cannot do it: its privileges are capped by those of the admin user that creates it.
const ARTIFACT_WRITER_ROLE = 'apm_source_map_artifact_writer';
const ARTIFACT_WRITER_USER = 'apm_source_map_artifact_writer';
const ARTIFACT_WRITER_PASSWORD = 'apm_source_map_artifact_writer_password';

interface UserCase {
  name: string;
  spaces: string[];
  privilege: 'all' | 'read';
  // the space the user makes the requests in
  requestSpaceId: string;
  isListed: boolean;
  deleteStatus: number;
  replaceStatus: number;
}

// A source map uploaded before source maps were scoped to a space has no space: it belongs to all spaces.
const USER_CASES: UserCase[] = [
  {
    name: 'all in the default space only',
    spaces: ['default'],
    privilege: 'all',
    requestSpaceId: 'default',
    isListed: false,
    deleteStatus: 404,
    replaceStatus: 409,
  },
  {
    name: 'all in another space only',
    spaces: [OTHER_SPACE_ID],
    privilege: 'all',
    requestSpaceId: OTHER_SPACE_ID,
    isListed: false,
    deleteStatus: 404,
    replaceStatus: 409,
  },
  {
    name: 'all in both spaces, not in all spaces',
    spaces: ['default', OTHER_SPACE_ID],
    privilege: 'all',
    requestSpaceId: OTHER_SPACE_ID,
    isListed: false,
    deleteStatus: 404,
    replaceStatus: 409,
  },
  {
    name: 'read in all spaces',
    spaces: [ALL_SPACES_ID],
    privilege: 'read',
    requestSpaceId: OTHER_SPACE_ID,
    isListed: true,
    deleteStatus: 403,
    replaceStatus: 403,
  },
  {
    name: 'all in all spaces',
    spaces: [ALL_SPACES_ID],
    privilege: 'all',
    requestSpaceId: OTHER_SPACE_ID,
    isListed: true,
    deleteStatus: 200,
    replaceStatus: 200,
  },
];

const getSpacePath = (spaceId: string): string => (spaceId === 'default' ? '' : `s/${spaceId}/`);

const getSourceMapForm = (
  serviceName: string
): { buffer: Buffer; headers: Record<string, string> } => {
  const formData = new FormData();
  formData.append('service_name', serviceName);
  formData.append('service_version', '1.0.0');
  formData.append('bundle_filepath', 'bar');
  formData.append(
    'sourcemap',
    JSON.stringify({ version: 3, sources: ['foo.js'], sourcesContent: ['foo'], mappings: 'AAAA' })
  );
  return { buffer: formData.getBuffer(), headers: formData.getHeaders() };
};

apiTest.describe(
  'APM source maps uploaded before they were scoped to a space',
  { tag: tags.stateful.classic },
  () => {
    let allSpacesHeaders: Record<string, string>;
    let artifactWriterClient: Client;
    let createSourceMapWithoutSpace: (serviceName: string) => Promise<string>;
    // every source map this run created, with the space to delete it from; replaced uploads have no id
    const createdSourceMaps: Array<{ id: string | undefined; spaceId: string }> = [];

    apiTest.beforeAll(async ({ apiClient, apiServices, esClient, requestAuth }) => {
      await apiServices.spaces.create({ id: OTHER_SPACE_ID });

      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole({
        elasticsearch: { cluster: [], indices: [] },
        kibana: [{ base: [], feature: { apm: ['all'] }, spaces: [ALL_SPACES_ID] }],
      });
      allSpacesHeaders = {
        ...COMMON_HEADERS,
        'elastic-api-version': '2023-10-31',
        ...apiKeyHeader,
      };

      await esClient.security.putRole({
        name: ARTIFACT_WRITER_ROLE,
        cluster: [],
        indices: [
          {
            names: [`${FLEET_ARTIFACTS_INDEX}*`],
            privileges: ['read', 'write'],
            allow_restricted_indices: true,
          },
        ],
      });
      await esClient.security.putUser({
        username: ARTIFACT_WRITER_USER,
        password: ARTIFACT_WRITER_PASSWORD,
        roles: [ARTIFACT_WRITER_ROLE],
      });
      // `child({ auth })` keeps the parent's Authorization header, so the header is set directly
      const basicAuth = Buffer.from(`${ARTIFACT_WRITER_USER}:${ARTIFACT_WRITER_PASSWORD}`).toString(
        'base64'
      );
      artifactWriterClient = esClient.child({ headers: { authorization: `Basic ${basicAuth}` } });

      // The API cannot create a source map without a space: one is uploaded and its stored `type`
      // is reset to what uploads had before source maps were scoped to a space.
      createSourceMapWithoutSpace = async (serviceName) => {
        const { buffer, headers } = getSourceMapForm(serviceName);
        const uploadResponse = await apiClient.post(SOURCE_MAPS_API, {
          headers: { ...allSpacesHeaders, ...headers },
          body: buffer,
          responseType: 'json',
        });
        expect(uploadResponse).toHaveStatusCode(200);
        const { id } = uploadResponse.body;
        // a source map without a space is deleted from any space
        createdSourceMaps.push({ id, spaceId: 'default' });

        const { result } = await artifactWriterClient.update({
          index: FLEET_ARTIFACTS_INDEX,
          id,
          doc: { type: 'sourcemap' },
          refresh: true,
        });
        expect(result).toBe('updated');
        return id;
      };
    });

    apiTest.afterAll(async ({ apiClient, apiServices, esClient }) => {
      // source maps the tests deleted or replaced are gone already: those deletes return 404
      await Promise.all(
        createdSourceMaps
          .filter((sourceMap): sourceMap is { id: string; spaceId: string } => !!sourceMap.id)
          .map(({ id, spaceId }) =>
            apiClient.delete(
              `${getSpacePath(spaceId)}${SOURCE_MAPS_API}/${encodeURIComponent(id)}`,
              { headers: allSpacesHeaders }
            )
          )
      );
      await esClient.security.deleteUser({ username: ARTIFACT_WRITER_USER });
      await esClient.security.deleteRole({ name: ARTIFACT_WRITER_ROLE });
      await apiServices.spaces.delete(OTHER_SPACE_ID);
    });

    USER_CASES.forEach(
      (
        { name, spaces, privilege, requestSpaceId, isListed, deleteStatus, replaceStatus },
        index
      ) => {
        apiTest(`user with APM ${name}`, async ({ apiClient, requestAuth }) => {
          const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole({
            elasticsearch: { cluster: [], indices: [] },
            kibana: [{ base: [], feature: { apm: [privilege] }, spaces }],
          });
          const headers = {
            ...COMMON_HEADERS,
            'elastic-api-version': '2023-10-31',
            ...apiKeyHeader,
          };
          const spacePath = getSpacePath(requestSpaceId);
          const serviceName = `${SERVICE_NAME_PREFIX}-${index}`;

          const listedId = await createSourceMapWithoutSpace(`${serviceName}-list`);
          const listResponse = await apiClient.get(`${spacePath}${SOURCE_MAPS_API}?perPage=100`, {
            headers,
            responseType: 'json',
          });
          expect(listResponse).toHaveStatusCode(200);
          expect(
            listResponse.body.artifacts.map(({ id }: { id: string }) => id).includes(listedId)
          ).toBe(isListed);

          const deletedId = await createSourceMapWithoutSpace(`${serviceName}-delete`);
          const deleteResponse = await apiClient.delete(
            `${spacePath}${SOURCE_MAPS_API}/${encodeURIComponent(deletedId)}`,
            { headers }
          );
          expect(deleteResponse).toHaveStatusCode(deleteStatus);

          await createSourceMapWithoutSpace(`${serviceName}-replace`);
          const { buffer, headers: formHeaders } = getSourceMapForm(`${serviceName}-replace`);
          const replaceResponse = await apiClient.post(`${spacePath}${SOURCE_MAPS_API}`, {
            headers: { ...headers, ...formHeaders },
            body: buffer,
            responseType: 'json',
          });
          expect(replaceResponse).toHaveStatusCode(replaceStatus);
          // a replacing source map belongs to the space of the request; a refused upload has no id
          createdSourceMaps.push({ id: replaceResponse.body.id, spaceId: requestSpaceId });
        });
      }
    );
  }
);
