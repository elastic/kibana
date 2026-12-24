/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosResponse } from 'axios';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import {
  apiUrl,
  communityOf,
  hasNoRecords,
  hashType,
  listOf,
  pageOf,
  resultOf,
  responseLimitError,
  send,
  statusOf,
  withoutUploadUrl,
} from './client';
import { DEFAULT_PAGE_SIZE, PLAN_MESSAGE, VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { HashLookupInput, SearchIocInput, SearchMetadataInput, SearchUrlInput } from './types';
import {
  EmptyInputSchema,
  HashLookupInputSchema,
  SearchIocInputSchema,
  SearchMetadataInputSchema,
  SearchUrlInputSchema,
} from './types';

/**
 * A verdict lookup: a 404, an empty answer and an answer whose result list is empty or
 * absent are found false, not an error; an answer that carries errors is thrown. The
 * records lose the pre-signed upload link PolySwarm adds to them.
 */
const lookup = async (ctx: ActionContext, action: string, url: string, params: object) => {
  try {
    const { data } = await send(ctx, action, { method: 'GET', url, params });
    const records = hasNoRecords(data) ? [] : listOf(data, action);
    const artifacts = records.map(withoutUploadUrl);
    return { found: artifacts.length > 0, artifacts };
  } catch (error) {
    if (statusOf(error) === 404) return { found: false, artifacts: [] };
    throw error;
  }
};

/** The downloaded bytes, or undefined when the client did not hand over binary data. */
const bytesOf = (data: unknown): Buffer | undefined => {
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Object.prototype.toString.call(data) === '[object ArrayBuffer]'
    ? Buffer.from(data as ArrayBuffer)
    : undefined;
};

/** A PolySwarm JSON envelope (status, errors or result) sent in place of the file. */
const isJsonMessage = (response: AxiosResponse, content: Buffer): boolean => {
  if (!/json/i.test(String(response.headers?.['content-type'] ?? ''))) return false;
  try {
    const body = JSON.parse(content.toString('utf8'));
    return isRecord(body) && ['status', 'errors', 'result'].some((key) => key in body);
  } catch {
    return false;
  }
};

export const lookupActions: ConnectorSpec['actions'] = {
  getAccountFeatures: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getAccountFeatures,
    input: EmptyInputSchema,
    handler: async (ctx) => {
      const { data } = await send(ctx, 'getAccountFeatures', {
        method: 'GET',
        url: apiUrl('/public/accounts'),
      });
      return { features: resultOf(data) ?? null };
    },
  },

  searchHash: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchHash,
    input: HashLookupInputSchema,
    handler: async (ctx, input: HashLookupInput) => {
      try {
        return await lookup(ctx, 'searchHash', apiUrl(`/search/hash/${hashType(input.hash)}`), {
          hash: input.hash,
          community: communityOf(ctx, input.community),
        });
      } catch (error) {
        // PolySwarm documents this refusal by its code and asks callers to match on the code.
        const body = (error as AxiosError | undefined)?.response?.data;
        const code = isRecord(body) && isRecord(body.errors) ? body.errors.code : undefined;
        if (statusOf(error) !== 400 || code !== 'AMBIGUOUS_HASH') throw error;
        throw new Error(
          `searchHash: ${VENDOR} refused the hash (400). A sha1 or md5 that matches several samples is refused as ambiguous: search with the sha256`
        );
      }
    },
  },

  searchUrl: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchUrl,
    input: SearchUrlInputSchema,
    handler: async (ctx, input: SearchUrlInput) =>
      lookup(ctx, 'searchUrl', apiUrl('/search/url'), {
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
      const { data } = await send(ctx, 'searchIoc', {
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
      return { results: listOf(data, 'searchIoc'), ...pageOf(data) };
    },
  },

  searchMetadata: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchMetadata,
    input: SearchMetadataInputSchema,
    handler: async (ctx, input: SearchMetadataInput) => {
      const { data } = await send(ctx, 'searchMetadata', {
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
      return { results: listOf(data, 'searchMetadata'), ...pageOf(data) };
    },
  },

  getIocsByHash: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getIocsByHash,
    input: HashLookupInputSchema,
    handler: async (ctx, input: HashLookupInput) => {
      try {
        const { data } = await send(ctx, 'getIocsByHash', {
          method: 'GET',
          url: apiUrl(`/ioc/${hashType(input.hash)}/${encodeURIComponent(input.hash)}`),
          params: { community: communityOf(ctx, input.community) },
        });
        return { iocs: resultOf(data) ?? null };
      } catch (error) {
        // PolySwarm documents this refusal by its code and asks callers to match on the code.
        const body = (error as AxiosError | undefined)?.response?.data;
        const code = isRecord(body) && isRecord(body.errors) ? body.errors.code : undefined;
        if (statusOf(error) !== 400 || code !== 'AMBIGUOUS_HASH') throw error;
        throw new Error(
          `getIocsByHash: ${VENDOR} refused the hash (400). A sha1 or md5 that matches several samples is refused as ambiguous: search with the sha256`
        );
      }
    },
  },

  downloadArtifact: {
    isTool: false,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.downloadArtifact,
    input: HashLookupInputSchema,
    handler: async (ctx, input: HashLookupInput) => {
      let response: AxiosResponse;
      try {
        // Not through send(): the download may be redirected to a signed storage link, which the
        // error of the shared client holds, so no error of this request is passed on as is.
        response = await ctx.client.request({
          method: 'GET',
          url: apiUrl(
            `/consumer/download/${hashType(input.hash)}/${encodeURIComponent(input.hash)}`
          ),
          params: { community: communityOf(ctx, input.community) },
          responseType: 'arraybuffer',
        });
      } catch (error) {
        const tooLarge = responseLimitError('downloadArtifact', error);
        if (tooLarge) throw tooLarge;
        const status = statusOf(error);
        if (status === 404) {
          throw new Error(
            `downloadArtifact: ${VENDOR} has no downloadable sample for this hash (404): it is not in the corpus, or it is withheld because it is known-good`
          );
        }
        throw new Error(
          status === 401 || status === 403
            ? `downloadArtifact: ${PLAN_MESSAGE}`
            : `downloadArtifact: the download failed (status ${status ?? 'none'})`
        );
      }
      const content = bytesOf(response.data);
      if (!content || isJsonMessage(response, content)) {
        // The answer is not passed on: it may hold a signed storage link.
        throw new Error(`downloadArtifact: ${VENDOR} answered with a message instead of the file`);
      }
      return { contentBase64: content.toString('base64'), size: content.length };
    },
  },
};
