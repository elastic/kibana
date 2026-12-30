/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import FormData from 'form-data';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { apiTest, COMMON_HEADERS } from '../../fixtures';

const OTHER_SPACE_ID = 'apm-source-maps-other-space';
const OTHER_SPACE_PATH = `s/${OTHER_SPACE_ID}/`;
const SOURCE_MAPS_API = 'api/apm/sourcemaps';

const getSourceMapForm = ({
  serviceName = 'source-maps-spaces',
  serviceVersion = '1.0.0',
}: { serviceName?: string; serviceVersion?: string } = {}): {
  buffer: Buffer;
  headers: Record<string, string>;
} => {
  const formData = new FormData();
  formData.append('service_name', serviceName);
  formData.append('service_version', serviceVersion);
  formData.append('bundle_filepath', 'bar');
  formData.append(
    'sourcemap',
    JSON.stringify({ version: 3, sources: ['foo.js'], sourcesContent: ['foo'], mappings: 'AAAA' })
  );
  return { buffer: formData.getBuffer(), headers: formData.getHeaders() };
};

apiTest.describe('APM source maps in spaces', { tag: tags.stateful.classic }, () => {
  let defaultSpaceHeaders: Record<string, string>;
  let otherSpaceHeaders: Record<string, string>;
  let bothSpacesHeaders: Record<string, string>;
  let sourceMapId: string;
  // the source map uploaded over it from the other space, if that test got that far
  let replacementSourceMapId: string | undefined;

  apiTest.beforeAll(async ({ apiClient, apiServices, requestAuth }) => {
    await apiServices.spaces.create({ id: OTHER_SPACE_ID });

    const [defaultSpaceHeader, otherSpaceHeader, bothSpacesHeader] = await Promise.all(
      [['default'], [OTHER_SPACE_ID], ['default', OTHER_SPACE_ID]].map(async (spaces) => {
        const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole({
          elasticsearch: { cluster: [], indices: [] },
          kibana: [{ base: [], feature: { apm: ['all'] }, spaces }],
        });
        return { ...COMMON_HEADERS, 'elastic-api-version': '2023-10-31', ...apiKeyHeader };
      })
    );
    defaultSpaceHeaders = defaultSpaceHeader;
    otherSpaceHeaders = otherSpaceHeader;
    bothSpacesHeaders = bothSpacesHeader;

    const { buffer, headers } = getSourceMapForm();
    const response = await apiClient.post(SOURCE_MAPS_API, {
      headers: { ...defaultSpaceHeaders, ...headers },
      body: buffer,
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    sourceMapId = response.body.id;
  });

  apiTest.afterAll(async ({ apiClient, apiServices }) => {
    await apiClient.delete(`${SOURCE_MAPS_API}/${encodeURIComponent(sourceMapId)}`, {
      headers: defaultSpaceHeaders,
    });
    if (replacementSourceMapId) {
      await apiClient.delete(
        `${OTHER_SPACE_PATH}${SOURCE_MAPS_API}/${encodeURIComponent(replacementSourceMapId)}`,
        { headers: bothSpacesHeaders }
      );
    }
    await apiServices.spaces.delete(OTHER_SPACE_ID);
  });

  apiTest('lists a source map only in the space it was uploaded in', async ({ apiClient }) => {
    const defaultSpaceResponse = await apiClient.get(SOURCE_MAPS_API, {
      headers: defaultSpaceHeaders,
      responseType: 'json',
    });
    const otherSpaceResponse = await apiClient.get(`${OTHER_SPACE_PATH}${SOURCE_MAPS_API}`, {
      headers: otherSpaceHeaders,
      responseType: 'json',
    });

    expect(defaultSpaceResponse.body.artifacts.map(({ id }: { id: string }) => id)).toContain(
      sourceMapId
    );
    expect(otherSpaceResponse).toHaveStatusCode(200);
    expect(otherSpaceResponse.body).toStrictEqual({ artifacts: [], total: 0 });
  });

  apiTest('does not delete a source map from another space', async ({ apiClient }) => {
    const deleteResponse = await apiClient.delete(
      `${OTHER_SPACE_PATH}${SOURCE_MAPS_API}/${encodeURIComponent(sourceMapId)}`,
      { headers: otherSpaceHeaders }
    );
    const listResponse = await apiClient.get(SOURCE_MAPS_API, {
      headers: defaultSpaceHeaders,
      responseType: 'json',
    });

    expect(deleteResponse).toHaveStatusCode(404);
    expect(listResponse.body.artifacts.map(({ id }: { id: string }) => id)).toContain(sourceMapId);
  });

  apiTest('does not replace a source map from another space', async ({ apiClient }) => {
    const { buffer, headers } = getSourceMapForm();
    const response = await apiClient.post(`${OTHER_SPACE_PATH}${SOURCE_MAPS_API}`, {
      headers: { ...otherSpaceHeaders, ...headers },
      body: buffer,
    });

    expect(response).toHaveStatusCode(409);
  });

  apiTest('does not store a source map under the id of another one', async ({ apiClient }) => {
    // the id joins service name, version and bundle filepath with a hyphen, so this tuple has the id of the uploaded one
    const { buffer, headers } = getSourceMapForm({
      serviceName: 'source-maps',
      serviceVersion: 'spaces-1.0.0',
    });
    const response = await apiClient.post(SOURCE_MAPS_API, {
      headers: { ...defaultSpaceHeaders, ...headers },
      body: buffer,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(409);
    expect(response.body.message).toContain('stored under the same id');
  });

  apiTest(
    'replaces a source map from another space with privileges in that space',
    async ({ apiClient }) => {
      const { buffer, headers } = getSourceMapForm();
      const response = await apiClient.post(`${OTHER_SPACE_PATH}${SOURCE_MAPS_API}`, {
        headers: { ...bothSpacesHeaders, ...headers },
        body: buffer,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      replacementSourceMapId = response.body.id;

      const listResponse = await apiClient.get(SOURCE_MAPS_API, {
        headers: defaultSpaceHeaders,
        responseType: 'json',
      });
      expect(listResponse.body.artifacts.map(({ id }: { id: string }) => id)).not.toContain(
        sourceMapId
      );

      const deleteResponse = await apiClient.delete(
        `${OTHER_SPACE_PATH}${SOURCE_MAPS_API}/${encodeURIComponent(response.body.id)}`,
        { headers: bothSpacesHeaders }
      );
      expect(deleteResponse).toHaveStatusCode(200);
    }
  );
});
