/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import http from 'http';
import https from 'https';
import type { ConnectionOptions as TlsConnectionOptions } from 'tls';
import { getConfigPath, isPlainRecord } from './config_path';

const DEFAULT_ES_HOST = 'http://localhost:9200';
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const RESERVED_HEADERS: ReadonlySet<string> = new Set(['x-elastic-product-origin', 'user-agent']);

export interface ParsedElasticsearchConfig {
  readonly hosts: readonly URL[];
  readonly authHeader?: string;
  readonly customHeaders: Readonly<Record<string, string>>;
  readonly requestTimeoutMs: number;
}

export type ParseElasticsearchConfigResult =
  | { readonly ok: true; readonly config: ParsedElasticsearchConfig }
  | { readonly ok: false; readonly reason: string; readonly detail: string };

export interface EsTransportRequestParams {
  readonly method: string;
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly agent?: http.Agent | https.Agent;
  readonly tls?: TlsConnectionOptions;
}

export interface EsHttpResponse {
  readonly statusCode: number;
  readonly body: unknown;
}

export interface EsReadOnlyClient {
  readonly getJson: (path: string) => Promise<unknown>;
  readonly close: () => void;
}

const DURATION_PATTERN = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/i;

const parseDurationMs = (value: unknown): number => {
  if (value === undefined) {
    return DEFAULT_REQUEST_TIMEOUT_MS;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value !== 'string') {
    throw new Error('Invalid elasticsearch.requestTimeout');
  }
  const match = DURATION_PATTERN.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid elasticsearch.requestTimeout duration: ${value}`);
  }
  const amount = Number(match[1]);
  switch ((match[2] ?? 'ms').toLowerCase()) {
    case 'ms':
      return amount;
    case 's':
      return amount * 1_000;
    case 'm':
      return amount * 60_000;
    case 'h':
      return amount * 3_600_000;
    default:
      return DEFAULT_REQUEST_TIMEOUT_MS;
  }
};

const parseHostUrls = (rawHosts: unknown): readonly URL[] => {
  const hostList =
    rawHosts === undefined
      ? [DEFAULT_ES_HOST]
      : typeof rawHosts === 'string'
      ? [rawHosts]
      : Array.isArray(rawHosts) &&
        rawHosts.length > 0 &&
        rawHosts.every((h) => typeof h === 'string')
      ? rawHosts
      : undefined;

  if (!hostList) {
    throw new Error('Invalid elasticsearch.hosts configuration');
  }

  return hostList.map((host) => {
    const parsed = new URL(host);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported Elasticsearch URL scheme: ${parsed.protocol}`);
    }
    if (parsed.username !== '' || parsed.password !== '') {
      const decodedUser = decodeURIComponent(parsed.username);
      decodeURIComponent(parsed.password);
      if (decodedUser === 'elastic') {
        throw new Error('elasticsearch.username "elastic" is forbidden');
      }
    }
    return parsed;
  });
};

const parseAuthHeader = (rawEs: Record<string, unknown>): string | undefined => {
  const { username, password, serviceAccountToken } = rawEs;
  if (username === 'elastic') {
    throw new Error('elasticsearch.username "elastic" is forbidden');
  }
  if (username !== undefined && serviceAccountToken !== undefined) {
    throw new Error('serviceAccountToken cannot be specified when "username" is also set');
  }

  if (username !== undefined && password !== undefined) {
    if (
      typeof username !== 'string' ||
      (typeof password !== 'string' && typeof password !== 'number')
    ) {
      throw new Error('Invalid elasticsearch basic auth credentials');
    }
    return `Basic ${Buffer.from(`${username}:${String(password)}`).toString('base64')}`;
  }

  if (serviceAccountToken !== undefined) {
    if (typeof serviceAccountToken !== 'string') {
      throw new Error('Invalid elasticsearch.serviceAccountToken');
    }
    return `Bearer ${serviceAccountToken}`;
  }

  return undefined;
};

const parseCustomHeaders = (rawHeaders: unknown): Readonly<Record<string, string>> => {
  if (rawHeaders === undefined) {
    return {};
  }
  if (!isPlainRecord(rawHeaders)) {
    throw new Error('Invalid elasticsearch.customHeaders');
  }

  const entries = Object.entries(rawHeaders).map(([key, value]) => {
    if (RESERVED_HEADERS.has(key.toLowerCase())) {
      throw new Error(`Cannot use reserved header in elasticsearch.customHeaders: ${key}`);
    }
    if (typeof value !== 'string') {
      throw new Error(`Invalid header value for elasticsearch.customHeaders.${key}`);
    }
    return [key, value] as const;
  });

  return Object.fromEntries(entries);
};

/** Parses and validates Elasticsearch host, auth, header, and timeout settings from merged config. */
export const parseElasticsearchConfig = (
  config: Record<string, unknown>
): ParseElasticsearchConfigResult => {
  const rawEs = getConfigPath(config, 'elasticsearch');
  if (rawEs !== undefined && !isPlainRecord(rawEs)) {
    return {
      ok: false,
      reason: 'invalid_elasticsearch_config',
      detail: 'elasticsearch config section must be an object',
    };
  }

  const esSection = rawEs ?? {};
  try {
    return {
      ok: true,
      config: {
        hosts: parseHostUrls(esSection.hosts),
        authHeader: parseAuthHeader(esSection),
        customHeaders: parseCustomHeaders(esSection.customHeaders),
        requestTimeoutMs: parseDurationMs(esSection.requestTimeout),
      },
    };
  } catch (error) {
    return {
      ok: false,
      reason: 'invalid_elasticsearch_config',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};

/** Enforces at the transport boundary that only HTTP GET requests may be issued. */
export const assertGetOnlyMethod: (method: string) => asserts method is 'GET' = (method) => {
  if (method !== 'GET') {
    throw new Error(`Preflight Elasticsearch transport only permits GET requests (got ${method})`);
  }
};

/** Executes a single GET-only JSON HTTP/HTTPS request, rejecting any non-GET method before opening a socket. */
export const sendReadOnlyHttpRequest = async (
  params: EsTransportRequestParams
): Promise<EsHttpResponse> => {
  assertGetOnlyMethod(params.method);

  return new Promise<EsHttpResponse>((resolve, reject) => {
    const isHttps = params.url.protocol === 'https:';
    const requestOptions: https.RequestOptions = {
      protocol: params.url.protocol,
      hostname: params.url.hostname,
      port: params.url.port || (isHttps ? 443 : 80),
      path: `${params.url.pathname}${params.url.search}`,
      method: 'GET',
      headers: params.headers,
      timeout: params.timeoutMs,
      agent: params.agent,
      ...(isHttps && !params.agent ? params.tls : {}),
    };

    const req = (isHttps ? https : http).request(requestOptions, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const statusCode = res.statusCode ?? 0;
        const rawBody = Buffer.concat(chunks).toString('utf8');
        if (statusCode < 200 || statusCode >= 300) {
          reject(new EsHttpStatusError(statusCode, rawBody));
          return;
        }
        try {
          resolve({ statusCode, body: JSON.parse(rawBody) });
        } catch (error) {
          reject(
            new Error(
              `Invalid JSON response from Elasticsearch: ${
                error instanceof Error ? error.message : String(error)
              }`
            )
          );
        }
      });
      res.on('error', reject);
    });

    req.on('timeout', () => {
      req.destroy(new Error(`Elasticsearch request timed out after ${params.timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
};

class EsHttpStatusError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, bodySnippet: string) {
    super(`Elasticsearch responded with HTTP ${statusCode}: ${bodySnippet.slice(0, 200)}`);
    this.statusCode = statusCode;
  }
}

const buildTargetUrl = (baseHost: URL, requestPath: string): URL => {
  const trimmedBase = baseHost.pathname.replace(/\/+$/, '');
  const normalizedPath = requestPath.startsWith('/') ? requestPath : `/${requestPath}`;
  return new URL(`${trimmedBase}${normalizedPath}`, baseHost.origin);
};

const buildHostAuthHeader = (host: URL, configuredAuthHeader?: string): string | undefined => {
  if (configuredAuthHeader) {
    return configuredAuthHeader;
  }
  if (host.username === '' && host.password === '') {
    return undefined;
  }
  const user = decodeURIComponent(host.username);
  const pass = decodeURIComponent(host.password);
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
};

export interface CreateEsReadOnlyClientOptions {
  readonly config: ParsedElasticsearchConfig;
  readonly kibanaVersion: string;
  readonly tls: TlsConnectionOptions;
}

/** Creates a read-only GET-only Elasticsearch client making a single pass across configured hosts. */
export const createEsReadOnlyClient = ({
  config,
  kibanaVersion,
  tls,
}: CreateEsReadOnlyClientOptions): EsReadOnlyClient => {
  const baseHeaders: Readonly<Record<string, string>> = {
    ...config.customHeaders,
    'x-elastic-product-origin': 'kibana',
    'user-agent': `Kibana/${kibanaVersion}`,
    accept: 'application/json',
  };

  const httpAgent = new http.Agent({ keepAlive: true });
  const httpsAgent = new https.Agent({ keepAlive: true, ...tls });

  const requestAcrossHosts = async (requestPath: string, hostIndex: number): Promise<unknown> => {
    const host = config.hosts[hostIndex];
    const url = buildTargetUrl(host, requestPath);
    const agent = url.protocol === 'https:' ? httpsAgent : httpAgent;
    const hostAuthHeader = buildHostAuthHeader(host, config.authHeader);
    const headers: Readonly<Record<string, string>> = hostAuthHeader
      ? { ...baseHeaders, authorization: hostAuthHeader }
      : baseHeaders;

    try {
      const response = await sendReadOnlyHttpRequest({
        method: 'GET',
        url,
        headers,
        timeoutMs: config.requestTimeoutMs,
        agent,
        tls,
      });
      return response.body;
    } catch (error) {
      const isHttpStatusError = error instanceof EsHttpStatusError;
      if (!isHttpStatusError && hostIndex + 1 < config.hosts.length) {
        return requestAcrossHosts(requestPath, hostIndex + 1);
      }
      throw error;
    }
  };

  return {
    getJson: (requestPath: string) => requestAcrossHosts(requestPath, 0),
    close: () => {
      httpAgent.destroy();
      httpsAgent.destroy();
    },
  };
};
