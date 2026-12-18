/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { orgPath, segment, toSearchPage, vendorRequest } from './client';
import { VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AssetIdInput,
  FindingIdInput,
  SearchApiEndpointsInput,
  SearchAsmFindingsInput,
  SearchAssetsInput,
  SearchConfigurationFindingsInput,
  SearchVulnerabilityFindingsInput,
  UpdateAssetInput,
} from './types';
import {
  AssetIdInputSchema,
  FindingIdInputSchema,
  SearchApiEndpointsInputSchema,
  SearchAsmFindingsInputSchema,
  SearchAssetsInputSchema,
  SearchConfigurationFindingsInputSchema,
  SearchVulnerabilityFindingsInputSchema,
  UpdateAssetInputSchema,
} from './types';

interface SearchInput {
  conditions?: unknown[];
  limit?: number;
  cursor?: string;
  sort?: string;
}

/** One page of a v2 search route: conditions in the body ([] matches everything), paging in the query. */
export const searchPage = async (ctx: ActionContext, route: string, input: SearchInput) => {
  const { data } = await vendorRequest(ctx, {
    method: 'POST',
    path: orgPath(ctx, 'v2', route),
    params: { limit: input.limit, cursor: input.cursor, sort: input.sort },
    data: { conditions: input.conditions ?? [] },
  });
  return toSearchPage(data, input.cursor);
};

/** A get-by-ID read of a v1 or v2 route; a 404 names the resource and the ID. */
const getById = async (
  ctx: ActionContext,
  version: 'v1' | 'v2',
  route: string,
  resource: string,
  id: string
) => {
  try {
    const { data } = await vendorRequest(ctx, {
      method: 'GET',
      path: orgPath(ctx, version, `${route}/${segment(id)}`),
    });
    return data;
  } catch (error) {
    if ((error as AxiosError)?.response?.status === 404) {
      throw new Error(`${VENDOR} found no ${resource} with ID ${id}`);
    }
    throw error;
  }
};

export const inventoryActions: ConnectorSpec['actions'] = {
  getAsset: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getAsset,
    input: AssetIdInputSchema,
    handler: async (ctx, input: AssetIdInput) =>
      getById(ctx, 'v2', '/inventory/catalog/assets', 'asset', input.assetId),
  },

  searchAssets: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchAssets,
    input: SearchAssetsInputSchema,
    handler: async (ctx, input: SearchAssetsInput) =>
      searchPage(ctx, '/inventory/catalog/assets/search', input),
  },

  updateAsset: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateAsset,
    input: UpdateAssetInputSchema,
    handler: async (ctx, input: UpdateAssetInput) => {
      const { assetId, customTags } = input;
      try {
        const { data } = await vendorRequest<{ items: Array<{ id?: string }> }>(ctx, {
          method: 'PATCH',
          path: orgPath(ctx, 'v2', `/inventory/assets/${segment(assetId)}`),
          data: { custom_tags: customTags },
        });
        // The answer lists the changed asset: report updated only when it is there.
        if (!data.items.some(({ id }) => id === assetId)) {
          throw new Error(`${VENDOR} did not confirm the custom tags of asset ${assetId}`);
        }
        return { requested: [assetId], notFound: [], outcome: 'updated', items: data.items };
      } catch (error) {
        if ((error as AxiosError)?.response?.status === 404) {
          throw new Error(`${VENDOR} found none of the requested assets: ${assetId}`);
        }
        throw error;
      }
    },
  },

  searchConfigurationFindings: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchConfigurationFindings,
    input: SearchConfigurationFindingsInputSchema,
    handler: async (ctx, input: SearchConfigurationFindingsInput) =>
      searchPage(ctx, '/configurations/findings/search', input),
  },

  getConfigurationFinding: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getConfigurationFinding,
    input: FindingIdInputSchema,
    handler: async (ctx, input: FindingIdInput) =>
      getById(ctx, 'v2', '/configurations/findings', 'configuration finding', input.findingId),
  },

  listVulnerabilityFindings: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listVulnerabilityFindings,
    input: SearchVulnerabilityFindingsInputSchema,
    handler: async (ctx, input: SearchVulnerabilityFindingsInput) =>
      searchPage(ctx, '/vulnerabilities/findings/search', input),
  },

  getVulnerabilityFinding: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getVulnerabilityFinding,
    input: FindingIdInputSchema,
    // v2 has no get-by-ID route for vulnerability findings.
    handler: async (ctx, input: FindingIdInput) =>
      getById(ctx, 'v1', '/vulnerability-findings', 'vulnerability finding', input.findingId),
  },

  searchApiEndpoints: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchApiEndpoints,
    input: SearchApiEndpointsInputSchema,
    handler: async (ctx, input: SearchApiEndpointsInput) =>
      searchPage(ctx, '/api-security/endpoints/search', input),
  },

  searchAsmFindings: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchAsmFindings,
    input: SearchAsmFindingsInputSchema,
    handler: async (ctx, input: SearchAsmFindingsInput) =>
      searchPage(ctx, '/asm/findings/search', input),
  },
};
