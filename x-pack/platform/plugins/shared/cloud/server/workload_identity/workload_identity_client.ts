/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Agent, fetch as undiciFetch } from 'undici';
import { SslConfig, sslSchema } from '@kbn/server-http-tools';
import type { Logger } from '@kbn/logging';
import type { WorkloadIdentityConfig } from '../config';
import { WorkloadIdentityRequestError } from './workload_identity_request_error';

export { WorkloadIdentityRequestError } from './workload_identity_request_error';

const TOKEN_PATH = '/token';
const CONNECT_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const RETRY_MAX_ATTEMPTS = 3;
const RETRY_INITIAL_DELAY_MS = 200;
const RETRY_MAX_DELAY_MS = 5_000;
/** A cached token is reused until this close to its expiry. */
const REFRESH_BEFORE_EXPIRY_MS = 60_000;
const MAX_CACHED_AUDIENCES = 1024;

/** A token minted by the Workload Identity Issuer for one audience. */
export interface WorkloadIdentityToken {
  /** Compact JWT (RS256) whose subject is this Elastic project or deployment. */
  token: string;
  /** Expiry as epoch milliseconds. */
  expiresAt: number;
}

/** Returns Workload Identity Issuer tokens for the Elastic project or deployment Kibana runs in. */
export interface WorkloadIdentityService {
  /** Mint, or reuse from cache, a token for the given audience (for example `sts.amazonaws.com`). */
  getToken(audience: string): Promise<WorkloadIdentityToken>;
}

interface IssuerErrorBody {
  error?: string;
  error_description?: string;
}

interface IssuerTokenBody {
  token?: unknown;
  expires_at?: unknown;
}

const isRetryableStatus = (status: number): boolean => status === 429 || status >= 500;

const jitteredDelay = (attempt: number): number => {
  const base = Math.min(RETRY_INITIAL_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS);
  return Math.floor(base / 2 + Math.random() * (base / 2));
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Validates the issuer URL the same way the Elasticsearch client does and returns the token endpoint. */
export const resolveTokenEndpoint = (issuerUrl: string): string => {
  let parsed: URL;
  try {
    parsed = new URL(issuerUrl);
  } catch (error) {
    throw new Error(`xpack.cloud.workload_identity.issuer_url is not a valid URL: ${issuerUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('xpack.cloud.workload_identity.issuer_url must use https');
  }
  if (!parsed.hostname) {
    throw new Error('xpack.cloud.workload_identity.issuer_url must include a host');
  }
  if (parsed.search || parsed.hash) {
    throw new Error(
      'xpack.cloud.workload_identity.issuer_url must not include a query or fragment'
    );
  }
  const path = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${path}${TOKEN_PATH}`;
};

/**
 * Client for the Elastic Workload Identity Issuer token endpoint. It mirrors the
 * Elasticsearch `workload-identity` module: mTLS with the client certificate the platform
 * mounts, one cached token per audience shared between concurrent callers, refresh a minute
 * before expiry, and retries only on 429, 5xx and network errors.
 */
export class WorkloadIdentityClient implements WorkloadIdentityService {
  private readonly tokenEndpoint: string;
  private readonly dispatcher: Agent;
  private readonly cache = new Map<string, WorkloadIdentityToken>();
  private readonly inFlight = new Map<string, Promise<WorkloadIdentityToken>>();

  constructor(
    config: WorkloadIdentityConfig,
    private readonly logger: Logger
  ) {
    this.tokenEndpoint = resolveTokenEndpoint(config.issuer_url);
    const tlsConfig = new SslConfig(
      sslSchema.validate({
        enabled: true,
        certificate: config.ssl.certificate,
        key: config.ssl.key,
        certificateAuthorities: config.ssl.certificate_authorities,
      })
    );
    this.dispatcher = new Agent({
      connectTimeout: CONNECT_TIMEOUT_MS,
      connect: {
        cert: tlsConfig.certificate,
        key: tlsConfig.key,
        ca: tlsConfig.certificateAuthorities,
        // Outbound client connection: always verify the issuer's server certificate.
        rejectUnauthorized: true,
        allowPartialTrustChain: true,
      },
    });
  }

  public async getToken(audience: string): Promise<WorkloadIdentityToken> {
    if (!audience) {
      throw new Error('An audience is required to request a workload identity token.');
    }
    const cached = this.cache.get(audience);
    if (cached && cached.expiresAt - REFRESH_BEFORE_EXPIRY_MS > Date.now()) {
      return cached;
    }
    const pending = this.inFlight.get(audience);
    if (pending) {
      return pending;
    }
    const request = this.fetchWithRetry(audience)
      .then((token) => {
        if (this.cache.size >= MAX_CACHED_AUDIENCES && !this.cache.has(audience)) {
          this.cache.clear();
        }
        this.cache.set(audience, token);
        return token;
      })
      .finally(() => {
        this.inFlight.delete(audience);
      });
    this.inFlight.set(audience, request);
    return request;
  }

  private async fetchWithRetry(audience: string): Promise<WorkloadIdentityToken> {
    let lastError: Error | undefined;
    for (let attempt = 0; attempt < RETRY_MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        await sleep(jitteredDelay(attempt - 1));
      }
      try {
        return await this.fetchToken(audience);
      } catch (error) {
        lastError = error as Error;
        if (!(error instanceof WorkloadIdentityRequestError) || !error.retryable) {
          throw error;
        }
        this.logger.debug(
          `[Workload Identity] token request for audience "${audience}" failed (attempt ${
            attempt + 1
          } of ${RETRY_MAX_ATTEMPTS}): ${lastError.message}`
        );
      }
    }
    throw lastError ?? new Error('workload identity token request failed');
  }

  private async fetchToken(audience: string): Promise<WorkloadIdentityToken> {
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), REQUEST_TIMEOUT_MS);
    const startedAt = Date.now();
    try {
      const response = await undiciFetch(this.tokenEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ aud: audience }),
        signal: abortController.signal,
        dispatcher: this.dispatcher,
      });
      const contentLength = Number(response.headers.get('content-length') ?? 0);
      if (contentLength > MAX_RESPONSE_BYTES) {
        throw new WorkloadIdentityRequestError(
          'issuer response exceeds 1 MiB',
          false,
          response.status
        );
      }
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) {
        throw new WorkloadIdentityRequestError(
          'issuer response exceeds 1 MiB',
          false,
          response.status
        );
      }
      if (!response.ok) {
        const body = this.parseJson<IssuerErrorBody>(text);
        const detail = body?.error_description ?? body?.error ?? text.slice(0, 200);
        throw new WorkloadIdentityRequestError(
          `issuer answered ${response.status}${detail ? `: ${detail}` : ''}`,
          isRetryableStatus(response.status),
          response.status,
          body?.error
        );
      }
      const body = this.parseJson<IssuerTokenBody>(text);
      if (!body || typeof body.token !== 'string' || typeof body.expires_at !== 'number') {
        throw new WorkloadIdentityRequestError(
          'issuer returned an unexpected token response',
          false,
          response.status
        );
      }
      const expiresAt = body.expires_at * 1000;
      if (expiresAt <= Date.now()) {
        throw new WorkloadIdentityRequestError(
          'issuer returned an already expired token',
          false,
          response.status
        );
      }
      this.logger.debug(
        `[Workload Identity] minted token for audience "${audience}" in ${Date.now() - startedAt}ms`
      );
      return { token: body.token, expiresAt };
    } catch (error) {
      if (error instanceof WorkloadIdentityRequestError) {
        throw error;
      }
      const cause = (error as { cause?: Error }).cause;
      const message = (error as Error).message ?? String(error);
      const detail = cause instanceof Error ? `${message}: ${cause.message}` : message;
      // Network failures and timeouts carry no status and are retried like a 5xx.
      throw new WorkloadIdentityRequestError(`no response from issuer (${detail})`, true);
    } finally {
      clearTimeout(timeout);
    }
  }

  private parseJson<T>(text: string): T | undefined {
    try {
      return JSON.parse(text) as T;
    } catch {
      return undefined;
    }
  }
}
