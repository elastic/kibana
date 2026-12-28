/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { apiUrl, communityOf, hashType, pageOf, send, statusOf, withoutUploadUrl } from './client';
import { DEFAULT_PAGE_SIZE } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { HashLookupInput, SearchIocInput, SearchMetadataInput, SearchUrlInput } from './types';
import {
  EmptyInputSchema,
  HashLookupInputSchema,
  SearchIocInputSchema,
  SearchMetadataInputSchema,
  SearchUrlInputSchema,
} from './types';

/** A verdict lookup: PolySwarm answers 404 when it has no record, which is found false. */
const lookup = async (ctx: ActionContext, url: string, params: object) => {
  try {
    const { result } = await send(ctx, { method: 'GET', url, params });
    const artifacts = (Array.isArray(result) ? result : []).map(withoutUploadUrl);
    return { found: artifacts.length > 0, artifacts };
  } catch (error) {
    if (statusOf(error) === 404) return { found: false, artifacts: [] };
    throw error;
  }
};

export const lookupActions: ConnectorSpec['actions'] = {
  getAccountFeatures: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getAccountFeatures,
    input: EmptyInputSchema,
    handler: async (ctx) => {
      const { result } = await send(ctx, {
        method: 'GET',
        url: apiUrl('/public/accounts'),
      });
      return { features: result };
    },
  },

  searchHash: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchHash,
    input: HashLookupInputSchema,
    handler: async (ctx, input: HashLookupInput) =>
      lookup(ctx, apiUrl(`/search/hash/${hashType(input.hash)}`), {
        hash: input.hash,
        community: communityOf(ctx, input.community),
      }),
  },

  searchUrl: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchUrl,
    input: SearchUrlInputSchema,
    handler: async (ctx, input: SearchUrlInput) =>
      lookup(ctx, apiUrl('/search/url'), {
        url: input.url,
        community: communityOf(ctx, input.community),
      }),
  },

  searchIoc: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchIoc,
    input: SearchIocInputSchema,
    handler: async (ctx, input: SearchIocInput) => {
      const answer = await send(ctx, {
        method: 'GET',
        url: apiUrl('/ioc/search'),
        params: {
          ip: input.ip,
          domain: input.domain,
          imphash: input.imphash,
          ttp: input.ttp,
          with_artifacts:
            input.withArtifacts === undefined ? undefined : Number(input.withArtifacts),
          limit: input.limit ?? DEFAULT_PAGE_SIZE,
          offset: input.offset,
          community: communityOf(ctx, input.community),
        },
      });
      return { results: answer.result ?? [], ...pageOf(answer) };
    },
  },

  searchMetadata: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchMetadata,
    input: SearchMetadataInputSchema,
    handler: async (ctx, input: SearchMetadataInput) => {
      const answer = await send(ctx, {
        method: 'GET',
        url: apiUrl('/search/metadata/query'),
        params: {
          query: input.query,
          include: input.include,
          exclude: input.exclude,
          limit: input.limit ?? DEFAULT_PAGE_SIZE,
          offset: input.offset,
        },
      });
      return { results: answer.result ?? [], ...pageOf(answer) };
    },
  },

  getIocsByHash: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getIocsByHash,
    input: HashLookupInputSchema,
    handler: async (ctx, input: HashLookupInput) => {
      const { result } = await send(ctx, {
        method: 'GET',
        url: apiUrl(`/ioc/${hashType(input.hash)}/${encodeURIComponent(input.hash)}`),
        params: { community: communityOf(ctx, input.community) },
      });
      return { iocs: result };
    },
  },

  downloadArtifact: {
    isTool: false,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.downloadArtifact,
    input: HashLookupInputSchema,
    handler: async (ctx, input: HashLookupInput) => {
      try {
        const { data } = await ctx.client.request<Buffer>({
          method: 'GET',
          url: apiUrl(
            `/consumer/download/${hashType(input.hash)}/${encodeURIComponent(input.hash)}`
          ),
          params: { community: communityOf(ctx, input.community) },
          responseType: 'arraybuffer',
        });
        return { contentBase64: data.toString('base64'), size: data.length };
      } catch (error) {
        // The download can be redirected to a signed storage link, which the error of the
        // shared client holds: report only the status.
        throw new Error(
          `downloadArtifact: the download failed (status ${statusOf(error) ?? 'none'})`
        );
      }
    },
  },
};
