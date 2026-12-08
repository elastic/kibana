/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { Logger } from '@kbn/logging';
import type { ElasticDocsConfig } from '../../config';

const REQUEST_TIMEOUT_MS = 10_000;
/** Pages longer than this are cut, so one page cannot flood the model's context. */
export const MAX_PAGE_CHARS = 50_000;

export type ElasticDocsResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'disabled' }
  | { kind: 'not_found' }
  | { kind: 'invalid_input'; reason: string }
  | { kind: 'unavailable'; reason: string };

const markTagsPattern = /<\/?mark>/g;
/** Search highlights matches with <mark> tags, which are noise to a model. */
const stripMarks = (text: string) => text.replace(markTagsPattern, '');

const searchResponseSchema = lazySchema(() =>
  z.object({
    totalResults: z.number(),
    results: z.array(
      z.object({
        type: z.string().optional(),
        url: z.string(),
        title: z.string(),
        description: z.string().nullish(),
        aiShortSummary: z.string().nullish(),
        aiRagOptimizedSummary: z.string().nullish(),
        parents: z.array(z.object({ title: z.string(), url: z.string() })).nullish(),
        product: z.object({ id: z.string(), displayName: z.string() }).nullish(),
        lastUpdated: z.string().nullish(),
      })
    ),
  })
);

const operationSchema = lazySchema(() =>
  z.object({
    api: z.string(),
    title: z.string(),
    url: z.string(),
    description: z.string().nullish(),
    method: z.string().nullish(),
    path: z.string().nullish(),
    operationId: z.string(),
    group: z.string().nullish(),
    deprecated: z.boolean().nullish(),
    endpoints: z.array(z.string()).nullish(),
  })
);

const operationSearchResponseSchema = lazySchema(() =>
  z.object({
    totalHits: z.number(),
    results: z.array(z.object({ operation: operationSchema, score: z.number().nullish() })),
  })
);

const operationDetailResponseSchema = lazySchema(() =>
  z.object({
    operation: operationSchema,
    versions: z.array(z.string()).nullish(),
    fields: z.array(z.unknown()).nullish(),
    bodyLength: z.number().nullish(),
    body: z.string().nullish(),
  })
);

export interface ElasticDocsSearchHit {
  url: string;
  title: string;
  summary: string;
  breadcrumbs: string[];
  product?: string;
  lastUpdated?: string;
}

export interface ElasticDocsSearchResponse {
  totalResults: number;
  hits: ElasticDocsSearchHit[];
}

export type ElasticDocsOperation = z.infer<typeof operationSchema>;

export interface ElasticDocsPage {
  url: string;
  title?: string;
  description?: string;
  products: string[];
  content: string;
  truncated: boolean;
}

export type ElasticDocsOperationSearchResponse = z.infer<typeof operationSearchResponseSchema>;
export type ElasticDocsOperationDetail = z.infer<typeof operationDetailResponseSchema>;

/**
 * Turns what a model passes (a full URL, a `/docs/...` path, possibly with an anchor, a query
 * string, a trailing slash or `.md`) into the URL of the page's Markdown version.
 * Returns undefined for anything that is not a page under the configured docs URL, so a model
 * cannot make Kibana fetch from another host.
 */
export const toMarkdownPageUrl = (input: string, docsUrl: string): string | undefined => {
  const base = new URL(docsUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(input.trim(), base.origin);
  } catch {
    return undefined;
  }
  if (parsed.origin !== base.origin) {
    return undefined;
  }
  const path = parsed.pathname.replace(/\/+$/, '').replace(/\.md$/, '');
  if (path !== basePath && !path.startsWith(`${basePath}/`)) {
    return undefined;
  }
  return `${base.origin}${path}.md`;
};

const frontMatterPattern = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/**
 * Reads the few front matter keys the tools return. A page without a front matter block
 * is returned whole, so a change to the page format cannot break the tool.
 */
export const parseMarkdownPage = (markdown: string, url: string): ElasticDocsPage => {
  const match = frontMatterPattern.exec(markdown);
  const body = (match ? markdown.slice(match[0].length) : markdown).trim();
  const frontMatter = match?.[1] ?? '';

  const scalar = (key: string) => {
    const line = new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(frontMatter);
    return line?.[1].trim().replace(/^(["'])(.*)\1$/, '$2');
  };
  const products = (() => {
    const block = /^products:[ \t]*\r?\n((?:[ \t]+-[ \t]*.+\r?\n?)+)/m.exec(frontMatter);
    return (block?.[1] ?? '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^[ \t]+-[ \t]*/, '').trim())
      .filter(Boolean);
  })();

  const truncated = body.length > MAX_PAGE_CHARS;
  return {
    url: scalar('url') ?? url.replace(/\.md$/, ''),
    title: scalar('title'),
    description: scalar('description'),
    products,
    content: truncated ? body.slice(0, MAX_PAGE_CHARS) : body,
    truncated,
  };
};

export interface ElasticDocsClient {
  isEnabled(): boolean;
  search(params: {
    query: string;
    product?: string;
    size: number;
  }): Promise<ElasticDocsResult<ElasticDocsSearchResponse>>;
  getPage(urlOrPath: string): Promise<ElasticDocsResult<ElasticDocsPage>>;
  searchOperations(params: {
    api: string;
    query?: string;
    endpoint?: string;
    version?: string;
    size: number;
  }): Promise<ElasticDocsResult<ElasticDocsOperationSearchResponse>>;
  getOperation(params: {
    api: string;
    operationId: string;
    version?: string;
    includeBody: boolean;
  }): Promise<ElasticDocsResult<ElasticDocsOperationDetail>>;
}

export const createElasticDocsClient = ({
  config,
  logger,
  kibanaVersion,
  fetchFn = fetch,
}: {
  config: ElasticDocsConfig;
  logger: Logger;
  kibanaVersion: string;
  fetchFn?: typeof fetch;
}): ElasticDocsClient => {
  const docsUrl = config.url.replace(/\/+$/, '');
  const apiUrl = `${docsUrl}/_api/v1`;

  const get = async (url: string, accept: string): Promise<ElasticDocsResult<Response>> => {
    if (!config.enabled) {
      return { kind: 'disabled' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchFn(url, {
        headers: { Accept: accept, 'User-Agent': `Kibana/${kibanaVersion}` },
        signal: controller.signal,
      });
      if (response.status === 404) {
        return { kind: 'not_found' };
      }
      if (!response.ok) {
        return { kind: 'unavailable', reason: `HTTP ${response.status}` };
      }
      return { kind: 'ok', value: response };
    } catch (error) {
      logger.debug(`Elastic docs request to ${url} failed: ${error.message}`);
      return { kind: 'unavailable', reason: error.message };
    } finally {
      clearTimeout(timer);
    }
  };

  const getJson = async <S extends z.ZodType>(
    path: string,
    params: Record<string, string | number | boolean | undefined>,
    schema: S
  ): Promise<ElasticDocsResult<z.infer<S>>> => {
    const url = new URL(`${apiUrl}${path}`);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
    const result = await get(url.toString(), 'application/json');
    if (result.kind !== 'ok') {
      return result;
    }
    try {
      const parsed = schema.safeParse(await result.value.json());
      if (!parsed.success) {
        return { kind: 'unavailable', reason: 'Unexpected response from the docs service' };
      }
      return { kind: 'ok', value: parsed.data };
    } catch (error) {
      return { kind: 'unavailable', reason: error.message };
    }
  };

  return {
    isEnabled: () => config.enabled,

    search: async ({ query, product, size }) => {
      const result = await getJson(
        '/search',
        { q: query, product, size, sort: 'relevance' },
        searchResponseSchema
      );
      if (result.kind === 'not_found') {
        return { kind: 'unavailable', reason: 'Search endpoint not found' };
      }
      if (result.kind !== 'ok') {
        return result;
      }
      return {
        kind: 'ok',
        value: {
          totalResults: result.value.totalResults,
          hits: result.value.results.map((hit) => ({
            url: new URL(hit.url, docsUrl).toString(),
            title: stripMarks(hit.title),
            summary: stripMarks(
              hit.aiRagOptimizedSummary || hit.aiShortSummary || hit.description || ''
            ),
            breadcrumbs: (hit.parents ?? []).map((parent) => parent.title),
            product: hit.product?.displayName,
            lastUpdated: hit.lastUpdated ?? undefined,
          })),
        },
      };
    },

    getPage: async (urlOrPath) => {
      const markdownUrl = toMarkdownPageUrl(urlOrPath, docsUrl);
      if (!markdownUrl) {
        return {
          kind: 'invalid_input',
          reason: `"${urlOrPath}" is not a page under ${docsUrl}. Pass a URL or path returned by a documentation search.`,
        };
      }
      const result = await get(markdownUrl, 'text/markdown');
      if (result.kind !== 'ok') {
        return result;
      }
      try {
        return { kind: 'ok', value: parseMarkdownPage(await result.value.text(), markdownUrl) };
      } catch (error) {
        return { kind: 'unavailable', reason: error.message };
      }
    },

    searchOperations: ({ api, query, endpoint, version, size }) =>
      getJson(
        `/apis/${encodeURIComponent(api)}/operations`,
        { q: query, endpoint, version, size },
        operationSearchResponseSchema
      ),

    getOperation: ({ api, operationId, version, includeBody }) =>
      getJson(
        `/apis/${encodeURIComponent(api)}/operations/${encodeURIComponent(operationId)}`,
        { version, include_body: includeBody ? true : undefined },
        operationDetailResponseSchema
      ),
  };
};
