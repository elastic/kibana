/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import type { FakeRawRequest, Headers, KibanaRequest, Logger } from '@kbn/core/server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { brandSpaceId, DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

import { ServiceAccountCredentialRefusedError } from './credential_refused_error';
import type {
  ServiceAccountCredentialRefreshErrorType,
  ServiceAccountCredentialRefreshResult,
  ServiceAccountCredentialRefreshTrigger,
  ServiceAccountMetricsWorkload,
  ServiceAccountsBackendType,
  ServiceAccountsMetrics,
  ServiceAccountTokenExchangeTrigger,
} from './metrics';
import {
  getBindingCheckErrorType,
  getTokenExchangeErrorType,
  serviceAccountsMetrics,
} from './metrics';
import { ServiceAccountTokenExchangeError } from './token_exchange_error';

/**
 * When the ES client reports a 401 for a service-account-bound fake request, a token minted within
 * this window is retried as-is instead of minting again: the failure most likely came from a
 * scoped client still holding the previous token. Also acts as the anti-storm guard — a token
 * that keeps failing right after minting is never re-minted in a tight loop.
 */
export const SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS = 10_000;

/**
 * Before a Kibana self call, a token younger than this share of its lifetime is reused even when it
 * expires before the call's timeout. A timeout as long as a token lives (`kibana.request` and UIAM
 * both use five minutes) would otherwise re-mint once every
 * {@link SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS}. The handler still gets at least the rest of the
 * lifetime, four minutes of a UIAM token.
 */
export const SERVICE_ACCOUNT_TOKEN_SELF_CALL_REUSE_SHARE = 0.2;

/**
 * After a transient mint failure, further mint attempts are suppressed
 * for this long so a hot caller loop cannot hammer UIAM with doomed exchange requests.
 */
export const SERVICE_ACCOUNT_MINT_FAILURE_BACKOFF_MS = 5_000;

/**
 * Wraps a credential mint for a service account bound fake request. The interceptor decides
 * whether minting may proceed and observes the outcome; it must call `mint` at most once and
 * return its result.
 *
 * To refuse, throw a client error (a `Boom` with a 4xx status, e.g. when a workload binding no
 * longer exists): a refusal is terminal for the request, and the interceptor is never consulted
 * again. Any other error is treated as a transient failure of the check itself, and minting is
 * retried after the mint-failure backoff.
 */
export type ServiceAccountMintInterceptor = (mint: () => Promise<string>) => Promise<string>;

/** A credential minted for a service account bound fake request. */
export interface ServiceAccountMintedToken {
  token: string;
  /**
   * How long the token stays valid after it was minted, as reported by the backend that issued it.
   * Omitted when the backend does not say.
   */
  expiresInMs?: number;
}

/** What a backend is told about the request it mints a credential for. */
export interface ServiceAccountMintOptions {
  /** See {@link CreateServiceAccountFakeRequestParams.boundAt}. */
  boundAt?: string;
  /** Why the credential is minted. Backends record it on their token exchange metrics. */
  trigger: ServiceAccountTokenExchangeTrigger;
}

/** Why a bound request's credential is replaced. */
export type ServiceAccountRefreshTrigger = ServiceAccountCredentialRefreshTrigger;

export interface CreateServiceAccountFakeRequestParams {
  /** The ID of the service account the request should be bound to. */
  serviceAccountId: string;
  /** The space the request is scoped to. Defaults to the default space. */
  spaceId?: string;
  /**
   * How long transparent credential replacement stays available for this request. Defaults to the
   * configured `xpack.security.serviceAccounts.requestLifetime`; size it to the expected workload
   * duration, or pass `Number.POSITIVE_INFINITY` when a `mintInterceptor` gates minting on a
   * stricter, revocable condition instead.
   */
  maxLifetimeMs?: number;
  /**
   * Wraps every credential mint for this request — the initial one included. Interceptor
   * failures are propagated to the caller; on refresh, a refusal (4xx) is terminal and any other
   * failure is subject to the mint-failure backoff. See {@link ServiceAccountMintInterceptor}.
   */
  mintInterceptor?: ServiceAccountMintInterceptor;
  /**
   * When the workload this request runs was bound, as an ISO-8601 timestamp. Every mint is refused
   * for an account created after this: on Elasticsearch, an account deleted and created again
   * under the same name keeps its id, and a binding made before the new account existed was not
   * made for it.
   */
  boundAt?: string;
  /**
   * The registered workload type the request runs, for the renewal and exchange metrics only. It
   * is never sent upstream.
   */
  workload?: ServiceAccountMetricsWorkload;
}

/**
 * Decides whether a failed mint permanently disables credential replacement for its request.
 *
 * The exchange reports its own retryability, and anything else it throws is unexpected and fails
 * closed. A failure raised by the mint interceptor instead is read differently: a client error is
 * a deliberate refusal (the workload is unbound, was re-bound, or its binding failed
 * verification), while a server error or a plain exception is a failure of the check itself — a
 * saved objects read against a briefly unavailable cluster, say — that the next refresh may not
 * hit again. Latching those would kill a still-valid execution over one blip.
 *
 * Workload executions audit a mint failure exactly when this says it is terminal, so the two
 * rules cannot drift apart: a change here changes which failures reach the audit log.
 */
export const isTerminalMintFailure = (
  err: unknown,
  { raisedByInterceptor }: { raisedByInterceptor: boolean }
): boolean => {
  if (err instanceof ServiceAccountTokenExchangeError) {
    return !err.retryable;
  }

  if (!raisedByInterceptor) {
    return true;
  }

  if (Boom.isBoom(err)) {
    const { statusCode } = err.output;
    // Too Many Requests is the one client error that describes the moment, not the request.
    return statusCode >= 400 && statusCode < 500 && statusCode !== 429;
  }

  return false;
};

/**
 * Classifies a renewal's final failure: by the exchange when the exchange threw it, else by the
 * binding check the interceptor ran.
 */
const getRefreshErrorType = (
  err: unknown,
  { raisedByInterceptor, terminal }: { raisedByInterceptor: boolean; terminal: boolean }
): ServiceAccountCredentialRefreshErrorType =>
  raisedByInterceptor
    ? getBindingCheckErrorType(err, { terminal })
    : getTokenExchangeErrorType(err);

/** Which metrics the registry records, so tests can give it their own. */
type FakeRequestsMetrics = Pick<
  ServiceAccountsMetrics,
  'recordCredentialRefresh' | 'recordExchangeAttempts'
>;

interface ServiceAccountFakeRequestEntry {
  serviceAccountId: string;
  token: string;
  createdAt: number;
  mintedAt: number;
  /** When {@link token} expires upstream, or `undefined` when its backend did not say. */
  expiresAt?: number;
  /** Single-flight mint: concurrent refreshes await the same exchange instead of stampeding UIAM. */
  inflight?: Promise<string>;
  retryAt?: number;
  nonRetryableError?: Error;
  /**
   * Whether {@link nonRetryableError} is a renewal's refusal, which later callers count as
   * `latched`, rather than the end of the request's lease.
   */
  refused?: boolean;
  maxLifetimeMs: number;
  mintInterceptor?: ServiceAccountMintInterceptor;
  boundAt?: string;
  workload?: ServiceAccountMetricsWorkload;
  /** Token exchanges started for the request so far, the initial mint and its retry included. */
  exchangeAttempts: number;
}

/**
 * Mints fake `KibanaRequest`s bound to a service account credential and keeps track of them so the
 * credential can be transparently replaced when it expires. The registry is the only writer of a
 * bound request's `authorization` header: fake-request headers share the `FakeRawRequest.headers`
 * object and are intentionally mutable, so an in-place update is picked up by every subsequent
 * `asScoped(...)` and self-client call.
 *
 * Two invariants that must hold against neighboring request-bound mechanisms:
 *
 * - Service-account-bound requests are mutually exclusive with fake requests marked via
 *   `markExternalUiamCredential` (external, user-created UIAM credentials): external credentials
 *   are user-owned, must not be vouched for with Kibana's client authentication, and can never be
 *   re-minted. Everything in this registry is Kibana-minted and self-healing — the opposite in
 *   both respects.
 * - Unlike the external-credential marker (and `fake_request_enrichment`), this registry must NOT
 *   guard against `authorization` changing after registration: replacing that header is this
 *   registry's very purpose, and it is the sole intended writer.
 *
 * Real inbound requests that happen to carry a service account token (a credential some other
 * service exchanged for itself) are unrelated to this registry: they are never registered, never
 * refreshed, and their credential lifecycle belongs to whoever minted it.
 */
export class ServiceAccountFakeRequests {
  private readonly registry = new WeakMap<KibanaRequest, ServiceAccountFakeRequestEntry>();

  constructor(
    private readonly logger: Logger,
    private readonly mintToken: (
      serviceAccountId: string,
      options: ServiceAccountMintOptions
    ) => Promise<ServiceAccountMintedToken>,
    private readonly requestLifetimeMs: number,
    private readonly backend: ServiceAccountsBackendType,
    private readonly metrics: FakeRequestsMetrics = serviceAccountsMetrics
  ) {}

  async create({
    serviceAccountId,
    spaceId,
    maxLifetimeMs,
    mintInterceptor,
    boundAt,
    workload,
  }: CreateServiceAccountFakeRequestParams): Promise<KibanaRequest> {
    if (maxLifetimeMs !== undefined && !(maxLifetimeMs > 0)) {
      throw new Error(
        `The lifetime of a service account bound request must be a positive number of milliseconds, but got ${maxLifetimeMs}.`
      );
    }

    // The configured lifetime is the only bound on how long a credential keeps renewing itself.
    // Waiving it is only safe when something stricter takes its place.
    if (maxLifetimeMs !== undefined && !Number.isFinite(maxLifetimeMs) && !mintInterceptor) {
      throw new Error(
        'A service account bound request without a lifetime must have a mint interceptor gating every mint.'
      );
    }

    let exchangeAttempts = 0;
    const { token, expiresAt } = await this.mintWithInterceptor(
      serviceAccountId,
      { boundAt, trigger: 'initial' },
      mintInterceptor,
      {
        onAttempt: () => {
          exchangeAttempts++;
        },
      }
    );

    // The lowercase `authorization` key is load-bearing: the ES client derives a fake request's
    // credential by picking exact lowercased keys off its headers, so any other casing would
    // silently strip authentication entirely.
    const headers: Headers = { authorization: `Bearer ${token}` };
    const fakeRawRequest: FakeRawRequest = {
      headers,
      spaceId: brandSpaceId(spaceId ?? DEFAULT_SPACE_ID),
      // The request carries a credential Kibana itself minted. Without this flag the capabilities
      // switcher treats the request as unauthenticated and disables every capability.
      auth: { isAuthenticated: true },
    };

    const request = kibanaRequestFactory(fakeRawRequest);
    const now = Date.now();
    this.registry.set(request, {
      serviceAccountId,
      token,
      createdAt: now,
      mintedAt: now,
      expiresAt,
      maxLifetimeMs: maxLifetimeMs ?? this.requestLifetimeMs,
      mintInterceptor,
      boundAt,
      workload,
      exchangeAttempts,
    });

    this.logger.debug(`Created a fake request bound to service account ${serviceAccountId}`);
    return request;
  }

  isServiceAccountRequest(request: KibanaRequest): boolean {
    return this.registry.has(request);
  }

  /**
   * Whether the request is registered and its `authorization` header still carries the token this
   * registry issued for it. Only then may its credential be replaced or vouched for.
   */
  carriesIssuedToken(request: KibanaRequest): boolean {
    const entry = this.registry.get(request);
    return entry !== undefined && hasIssuedToken(request, entry);
  }

  /**
   * Returns the id of the service account a fake request minted by this registry is bound to, or
   * `undefined` for any other request, including released ones and ones whose `authorization`
   * header no longer carries the token this registry issued for them.
   */
  getServiceAccountId(request: KibanaRequest): string | undefined {
    const entry = this.registry.get(request);
    if (!entry) {
      return undefined;
    }

    // The headers are mutable in place, so a swapped credential would otherwise still be vouched
    // for as the service account while Elasticsearch authenticates someone else.
    if (!hasIssuedToken(request, entry)) {
      this.logger.error(
        `Authorization header on a fake request bound to service account [${entry.serviceAccountId}] ` +
          `was replaced; refusing to identify the request as that service account.`
      );
      return undefined;
    }

    return entry.serviceAccountId;
  }

  /**
   * Returns a token no older than `maxAgeMs` for the service account bound to this request. When
   * the current token is older, a replacement is minted (single-flight) and the request's
   * `authorization` header is updated in place. Throws when the request is not bound to a service
   * account, when its lease has expired, when minting fails, or while mint failures are being
   * backed off. `trigger` says why the caller needs the token, for the token exchange metrics.
   */
  async ensureFreshToken(
    request: KibanaRequest,
    maxAgeMs: number,
    trigger: ServiceAccountRefreshTrigger
  ): Promise<string> {
    const entry = this.registry.get(request);
    if (!entry) {
      throw new Error('The provided request is not bound to a service account.');
    }
    const record = (
      result: ServiceAccountCredentialRefreshResult,
      errorType?: ServiceAccountCredentialRefreshErrorType
    ) => this.recordRefresh(entry, trigger, result, errorType);

    if (entry.nonRetryableError) {
      // An expired lease is not a renewal's outcome, so a caller that hits it is not counted.
      if (entry.refused) {
        record('latched');
      }
      throw entry.nonRetryableError;
    }

    this.ensureWithinLifetime(entry);

    if (entry.inflight) {
      // Counted once, however the renewal it waits on ends. The caller that started it counts that.
      record('joined');
      return await entry.inflight;
    }

    const now = Date.now();
    if (entry.retryAt !== undefined && now < entry.retryAt) {
      record('backoff');
      throw new Error(
        'A recent attempt to mint a service account token failed; refusing to retry yet.'
      );
    }

    if (now - entry.mintedAt < maxAgeMs) {
      record('reused');
      return entry.token;
    }

    // Remembers the exchange's own failure, if any, so the interceptor's failures can be told
    // apart from it below: the two are retried under different rules.
    let exchangeFailure: { error: unknown } | undefined;
    // A lease that ends while the replacement is minted fails the renewal, but is not its outcome.
    let leaseExpired = false;

    entry.inflight = this.mintWithInterceptor(
      entry.serviceAccountId,
      { boundAt: entry.boundAt, trigger },
      entry.mintInterceptor,
      {
        onExchangeFailure: (error) => {
          exchangeFailure = { error };
        },
        // A workload that ended while the first try was out needs no new credential.
        canRetry: () => this.registry.get(request) === entry,
        onAttempt: () => {
          entry.exchangeAttempts++;
        },
      }
    )
      .then(({ token, expiresAt }) => {
        this.ensureStillRegistered(request, entry);
        try {
          this.ensureWithinLifetime(entry);
        } catch (err) {
          leaseExpired = true;
          throw err;
        }

        // Registry-owned fake requests share mutable raw headers, so subsequent scoped clients
        // observe this replacement despite KibanaRequest exposing the headers as readonly.
        (request.headers as Record<string, string>).authorization = `Bearer ${token}`;
        entry.token = token;
        entry.mintedAt = Date.now();
        entry.expiresAt = expiresAt;
        entry.retryAt = undefined;
        this.logger.debug(
          `Replaced the token of a fake request bound to service account ${entry.serviceAccountId}`
        );
        record('minted');
        return token;
      })
      .catch((err) => {
        // A released entry can never refresh again, so recording a backoff or a terminal error
        // on it would only describe a request nothing will ask about.
        if (this.registry.get(request) !== entry) {
          throw err;
        }

        const raisedByInterceptor =
          entry.mintInterceptor !== undefined &&
          !(exchangeFailure !== undefined && err === exchangeFailure.error);

        const terminal = isTerminalMintFailure(err, { raisedByInterceptor });
        if (terminal) {
          entry.nonRetryableError =
            err instanceof Error
              ? err
              : new Error('Service account token exchange failed.', { cause: err });
        } else {
          const retryAfterMs =
            err instanceof ServiceAccountTokenExchangeError ? err.retryAfterMs : 0;
          entry.retryAt =
            Date.now() + Math.max(SERVICE_ACCOUNT_MINT_FAILURE_BACKOFF_MS, retryAfterMs);
        }
        if (!leaseExpired) {
          entry.refused = terminal;
          record(
            terminal ? 'refused' : 'failed',
            getRefreshErrorType(err, { raisedByInterceptor, terminal })
          );
        }
        this.logger.warn(
          `Failed to replace the token of a fake request bound to service account ${
            entry.serviceAccountId
          } (${entry.nonRetryableError ? 'terminal' : 'retryable'} failure)`
        );
        throw err;
      })
      .finally(() => {
        entry.inflight = undefined;
      });

    return await entry.inflight;
  }

  /**
   * Refreshes a token before it is handed to a caller that cannot renew it, aiming to cover
   * `validForMs` without promising validity beyond the token's own lifetime.
   *
   * A token is reused while it is younger than {@link SERVICE_ACCOUNT_TOKEN_SELF_CALL_REUSE_SHARE}
   * of its lifetime, and never for less than {@link SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS}. An older
   * token is reused only when its reported expiry covers the call. A token of unknown lifetime only
   * gets the shorter window, since there is no lifetime to take a share of.
   *
   * A token that is reused is returned without any other check, even when the request can no
   * longer mint: an issued token keeps its upstream expiry. Otherwise, throws
   * {@link ServiceAccountCredentialRefusedError} when the request will never get a replacement or
   * was released while one was minted, and whatever {@link ensureFreshToken} throws when a
   * replacement failed for now.
   */
  async refreshTokenBeforeUse(request: KibanaRequest, validForMs: number): Promise<string> {
    const entry = this.registry.get(request);
    if (!entry) {
      throw new Error('The provided request is not bound to a service account.');
    }

    const now = Date.now();
    const reuseWindowMs =
      entry.expiresAt === undefined
        ? SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS
        : Math.max(
            SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS,
            (entry.expiresAt - entry.mintedAt) * SERVICE_ACCOUNT_TOKEN_SELF_CALL_REUSE_SHARE
          );
    if (
      now - entry.mintedAt <= reuseWindowMs ||
      (entry.expiresAt !== undefined && entry.expiresAt - now >= validForMs)
    ) {
      this.recordRefresh(entry, 'self_call', 'reused');
      return entry.token;
    }

    let token: string;
    try {
      // The reuse window has elapsed, and the token's lifetime is insufficient or unknown.
      token = await this.ensureFreshToken(request, 0, 'self_call');
    } catch (err) {
      if (this.registry.get(request) !== entry || entry.nonRetryableError) {
        throw new ServiceAccountCredentialRefusedError();
      }
      throw err;
    }

    // A release strips the credential the call was started with. Sending the call anyway would
    // run it with no credential at all, so it fails instead.
    if (this.registry.get(request) !== entry) {
      throw new ServiceAccountCredentialRefusedError();
    }
    return token;
  }

  /**
   * Drops the request from the registry and strips its credential.
   * Idempotent; returns whether the request was registered.
   */
  release(request: KibanaRequest): boolean {
    const entry = this.registry.get(request);
    if (!entry) {
      return false;
    }

    this.registry.delete(request);
    // Same shared raw headers as the refresh path writes to, so every scoped client derived from
    // this request loses the credential at once.
    delete (request.headers as Record<string, string>).authorization;
    this.logger.debug('Released a service account bound fake request');
    // Recorded once the credential is gone, so a failure to record cannot keep it in place.
    this.metrics.recordExchangeAttempts({
      backend: this.backend,
      workload: entry.workload,
      attempts: entry.exchangeAttempts,
    });
    return true;
  }

  private async mintWithInterceptor(
    serviceAccountId: string,
    options: ServiceAccountMintOptions,
    mintInterceptor?: ServiceAccountMintInterceptor,
    {
      onExchangeFailure,
      canRetry = () => true,
      onAttempt,
    }: {
      onExchangeFailure?: (error: unknown) => void;
      canRetry?: () => boolean;
      /** Called as each exchange starts, the immediate retry included. */
      onAttempt?: () => void;
    } = {}
  ): Promise<{ token: string; expiresAt?: number }> {
    // The interceptor contract deals in plain tokens, so the expiry of the one it returns is kept
    // aside rather than threaded through it.
    let minted: { token: string; expiresAt?: number } | undefined;
    const mint = async () => {
      // The lifetime is counted from before the exchange was sent, not from when it answered: the
      // token was issued somewhere in between, and erring early never overstates what is left.
      const requestedAt = Date.now();
      onAttempt?.();
      try {
        const { token, expiresInMs } = await this.mintToken(serviceAccountId, options);
        minted = { token, expiresAt: toExpiresAt(requestedAt, expiresInMs) };
        return token;
      } catch (error) {
        onExchangeFailure?.(error);
        throw error;
      }
    };

    const attempt = () => (mintInterceptor ? mintInterceptor(mint) : mint());
    // A connection that Kibana could not open, for example after a blocked event loop, usually
    // works on a second try. The retry goes through the interceptor again, so a binding that
    // changed in the meantime is still checked.
    const token = await attempt().catch((error) => {
      if (!(error instanceof ServiceAccountTokenExchangeError && error.notSent && canRetry())) {
        throw error;
      }
      this.logger.debug(
        `Retrying the token exchange for service account ${serviceAccountId} that was not sent`
      );
      return attempt();
    });
    return { token, expiresAt: token === minted?.token ? minted.expiresAt : undefined };
  }

  private recordRefresh(
    { workload }: ServiceAccountFakeRequestEntry,
    trigger: ServiceAccountRefreshTrigger,
    result: ServiceAccountCredentialRefreshResult,
    errorType?: ServiceAccountCredentialRefreshErrorType
  ): void {
    this.metrics.recordCredentialRefresh({
      backend: this.backend,
      workload,
      trigger,
      result,
      errorType,
    });
  }

  private ensureStillRegistered(
    request: KibanaRequest,
    entry: ServiceAccountFakeRequestEntry
  ): void {
    if (this.registry.get(request) !== entry) {
      throw new Error(
        'The request bound to this service account was released while its credential was being replaced.'
      );
    }
  }

  private ensureWithinLifetime(entry: ServiceAccountFakeRequestEntry): void {
    // Expiry stops replacement; an already-issued token retains its upstream expiration.
    const ageMs = Date.now() - entry.createdAt;
    if (ageMs >= entry.maxLifetimeMs) {
      // The age is what makes an anomaly visible: a request refreshed long after its lifetime
      // points at a caller holding on to one it should have let go of.
      this.logger.debug(
        `Refresh lifetime expired for a fake request bound to service account ${entry.serviceAccountId}: the request is ${ageMs}ms old, the lifetime is ${entry.maxLifetimeMs}ms`
      );
      entry.nonRetryableError = new Error(
        'The lease on this service account bound request has expired; refusing to mint a replacement credential.'
      );
      throw entry.nonRetryableError;
    }
  }
}

const toExpiresAt = (requestedAt: number, expiresInMs: number | undefined): number | undefined =>
  expiresInMs !== undefined && expiresInMs > 0 ? requestedAt + expiresInMs : undefined;

const hasIssuedToken = (request: KibanaRequest, entry: ServiceAccountFakeRequestEntry): boolean =>
  request.headers.authorization === `Bearer ${entry.token}`;
