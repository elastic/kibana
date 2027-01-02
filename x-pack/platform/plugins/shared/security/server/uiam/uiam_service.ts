/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { chunk, partition } from 'lodash';
import { LRUCache } from 'lru-cache';
import { Agent } from 'undici';

import { schema } from '@kbn/config-schema';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  deriveInternalCallerAttestation,
  HTTPAuthorizationHeader,
  isExternalUiamCredential,
  isUiamBearerCredential,
  isUiamCredential,
  resolveUiamClientAuthentication,
  UIAM_ERROR_CODES,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import type {
  CreateUiamOAuthClientParams,
  UiamOAuthClientLogo,
  UiamOAuthClientResponse,
  UiamOAuthClientType,
  UiamOAuthConnectionResponse,
  UiamProjectType,
  UiamResolvedUsersResponse,
  UpdateUiamOAuthClientParams,
  UpdateUiamOAuthConnectionParams,
} from '@kbn/core-security-server';
import type {
  ClientAuthentication,
  GrantUiamAPIKeyParams,
} from '@kbn/security-plugin-types-server';
import { timeoutSignal } from '@kbn/std';
import { lazySchema, z } from '@kbn/zod';

import type { UiamAuthorizationCheck, UiamAuthorizationResult } from './authorization_types';
import {
  getUiamClientAuthentication,
  type UiamClientAuthentication,
} from './get_client_authentication';
import {
  getUiamAuthorizationHeaderFromRequest,
  getUiamCredentialsFromRequest,
} from './get_uiam_credentials';
import { getProtectedResource } from './oauth_protected_resource';
import type {
  ServiceAccountAssumableBy,
  UiamListServiceAccountsResponse,
  UiamRoleAssignments,
  UiamServiceAccount,
  UiamServiceAccountDetails,
} from './service_account_types';
import { ES_CLIENT_AUTHENTICATION_HEADER } from '../../common/constants';
import type { UiamConfigType } from '../config';
import { getDetailedErrorMessage, InvalidGrantError } from '../errors';
import { securityTelemetry } from '../otel/instrumentation';

/**
 * Represents the request body for creating a service account via UIAM.
 */
interface CreateServiceAccountRequestBody {
  /** Organization that owns the service account. */
  organization_id: string;
  /** A descriptive name for the service account. */
  name: string;
  /** Free text of 1 to 1,000 characters. UIAM refuses an empty string. */
  description?: string;
  /** Type of the project the account belongs to. */
  project_type: UiamProjectType;
  /** ID of the project the account belongs to. */
  project_id: string;
  /** The roles asked for; see {@link UiamRoleAssignments}. */
  role_assignments: UiamRoleAssignments;
  /** Principals allowed to exchange the service account's credentials for a token. */
  assumable_by: ServiceAccountAssumableBy[];
}

/**
 * Represents the request body for granting an API key via UIAM.
 */
export interface GrantUiamApiKeyRequestBody {
  /** A descriptive name for the API key. */
  description: string;
  /** Indicates whether this is an internal API key. */
  internal: boolean;
  /** Optional expiration time for the API key as an ISO-8601 duration (e.g., 'PT4H', 'P7D'). */
  expiration?: string;
  /**
   * Role assignments that define access and resource limits for the API key. Left out for a
   * referential key, which can't be limited.
   */
  role_assignments?: {
    /** Limits defining the scope of the API key. */
    limit: {
      /** Access types granted to the API key (e.g., 'application'). */
      access: string[];
      /** Resource types the API key can access (e.g., 'project'). */
      resource: string[];
    };
  };
}

/**
 * Asks for a referential API key. UIAM issues one when the caller is a service account, or when
 * the key to clone is itself referential. A referential key refers to the service account instead of
 * holding role assignments of its own, so it follows the account's privileges and lifecycle and
 * can't be limited. A request for one therefore carries no `role_assignments`.
 */
export interface ReferentialApiKeyOption {
  /** Whether the key is referential. Defaults to `false`, a key that holds its own role assignments. */
  referential?: boolean;
}

/**
 * Limits an API key to the applications of projects, so it carries none of the Cloud privileges of
 * the user or the external key it is made from. UIAM requires it to grant a key, and to clone an
 * external one, except when the key is referential.
 */
const APPLICATION_ONLY_ROLE_ASSIGNMENTS: GrantUiamApiKeyRequestBody['role_assignments'] = {
  limit: {
    // limit access to applications within projects (i.e. application_roles, not cloud roles)
    access: ['application'],
    // limit access to projects (i.e. not deployments, organizations, etc.)
    resource: ['project'],
  },
};

/**
 * Represents the response from granting an API key via UIAM.
 */
export interface GrantUiamApiKeyResponse {
  /** The unique identifier for the API key. */
  id: string;
  /** The API key value (encoded). */
  key: string;
  /** A descriptive name/description for the API key. */
  description: string;
}

const cloneApiKeyResponseSchema = lazySchema(() =>
  z.object({ id: z.string().min(1), key: z.string().min(1), description: z.string() })
);

/** A cloned key is returned in the same shape as a granted one. */
export type CloneUiamApiKeyResponse = z.infer<typeof cloneApiKeyResponseSchema>;

/**
 * Represents a single key entry in the convert API keys request body.
 */
export interface ConvertUiamApiKeyRequestEntry {
  type: 'elasticsearch';
  key: string;
  endpoint: string;
}

/**
 * Represents the request body for converting API keys via UIAM.
 */
export interface ConvertUiamApiKeysRequestBody {
  keys: ConvertUiamApiKeyRequestEntry[];
}

/**
 * Represents the response from converting API keys via UIAM, containing per-key results.
 */
export interface ConvertUiamApiKeysResponse {
  results: Array<
    | {
        status: 'success';
        id: string;
        key: string;
        description: string;
        organization_id: string;
        internal: boolean;
        role_assignments: Record<string, unknown>;
        creation_date: string;
        expiration_date: string | null;
      }
    | { status: 'failed'; code: string; message: string; resource: string | null; type: string }
  >;
}

export type OAuthClientLogo = UiamOAuthClientLogo;
export type OAuthClientType = UiamOAuthClientType;
export type OAuthClientResponse = UiamOAuthClientResponse;
export type OAuthConnectionResponse = UiamOAuthConnectionResponse;
export type CreateOAuthClientRequestBody = CreateUiamOAuthClientParams;
export type PatchOAuthClientRequestBody = UpdateUiamOAuthClientParams;
export type PatchOAuthConnectionRequestBody = UpdateUiamOAuthConnectionParams;
export type ResolvedUsersResponse = UiamResolvedUsersResponse;

/**
 * Maximum number of user IDs in a single request (aligned with UIAM limit).
 */
const RESOLVE_USERS_BATCH_SIZE = 100;

/**
 * The codes UIAM answers a read of an unknown service account with: a 403 when the account is
 * gone before authorization, and a 404 when it disappears between authorization and the read.
 */
const SERVICE_ACCOUNT_NOT_FOUND_CODES = new Set<string>([
  UIAM_ERROR_CODES.ORGANIZATION_SERVICE_ACCOUNT_NOT_FOUND,
  UIAM_ERROR_CODES.SA_NOT_FOUND,
]);

/**
 * The codes UIAM answers a session refresh with when only a new login can help: the refresh token
 * expired or was invalidated, or the session is older than its maximum duration.
 */
const SESSION_REFRESH_NEEDS_LOGIN_CODES = new Set<string>([
  UIAM_ERROR_CODES.TOKEN_EXPIRED,
  UIAM_ERROR_CODES.TOKEN_INVALIDATED,
  UIAM_ERROR_CODES.TOKEN_SESSION_MAX_DURATION_EXCEEDED,
]);

type UiamAuthorizationDecision = 'permit' | 'deny';

/**
 * Represents the request body for an authorization check via UIAM.
 */
interface UiamCheckAuthorizationRequestBody {
  checks: UiamAuthorizationCheck[];
}

/**
 * Represents the response from an authorization check via UIAM, in the order of the request's checks.
 */
interface UiamCheckAuthorizationResponse {
  decision: UiamAuthorizationDecision;
  checks: Array<{ check: UiamAuthorizationCheck; decision: UiamAuthorizationDecision }>;
}

/**
 * Shape of the `error` object inside a UIAM non-2xx response payload, mirroring
 * UIAM's `ErrorDetails` schema. All fields are optional per the UIAM contract.
 * @see https://github.com/elastic/uiam/blob/main/api/openapi.yaml
 */
interface UiamErrorDetails {
  code?: string;
  message?: string;
  resource?: string;
  type?: string;
}

/**
 * Telemetry `oauthErrorType` for an OAuth token exchange that Kibana itself rejected
 * as opposed to a failure reported by UIAM.
 */
const OAUTH_AUDIENCE_MISMATCH_ERROR_TYPE = 'KIBANA.AUDIENCE_MISMATCH';

/**
 * Telemetry `oauthErrorType` for an OAuth token exchange failure that carries no
 * recognizable classification.
 */
const OAUTH_UNKNOWN_ERROR_TYPE = 'UNKNOWN';

/**
 * The principal UIAM records as the creator of an API key: the user for a key granted from a
 * session, the source key for a key granted from another API key, or the organization service
 * account that granted it.
 */
const apiKeyCreatorSchema = lazySchema(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('user'), user_id: z.number() }),
    z.object({ type: z.literal('api-key'), api_key_id: z.string() }),
    z.object({
      type: z.literal('organization-service-account'),
      organization_service_account_id: z.string(),
    }),
  ])
);

/** The part of UIAM's `_authenticate` payload for an API key that carries its creator. */
const apiKeyAuthenticateResponseSchema = lazySchema(() =>
  z.object({
    credentials: z.object({ creator: apiKeyCreatorSchema }),
  })
);

/** The part of UIAM's `_authenticate` payload that tells what the credential authenticated as. */
const authenticatedPrincipalTypeSchema = lazySchema(() => z.object({ type: z.string() }));

/**
 * UIAM answers with this type for a service account's access token, and for a referential API key,
 * which authenticates as the service account it refers to. Any other UIAM API key answers with
 * `api-key`, and a person's token with `user`.
 */
const SERVICE_ACCOUNT_PRINCIPAL_TYPE = 'organization-service-account';

/** What UIAM's `_authenticate` reports about the UIAM credential a request carries. */
interface UiamCredentialDetails {
  /**
   * The principal UIAM records as the creator of an API key, or `undefined` when it reports none we
   * support, as it does for an access token.
   */
  creator: UiamApiKeyCreator | undefined;
  /** Whether UIAM authenticates the credential as a service account. */
  serviceAccount: boolean;
}

export type UiamApiKeyCreator = z.infer<typeof apiKeyCreatorSchema>;

/**
 * The part of UIAM's answer for one service account that decides whether the account is there.
 * Callers remove bindings when an account is gone, so an answer without these fields must not be
 * read as one.
 */
const serviceAccountResponseSchema = lazySchema(() =>
  z.object({ id: z.string(), revoked: z.boolean() })
);

/**
 * Background tasks use the same credential over and over. A credential's creator and what it
 * authenticates as never change, so `max` is what bounds the cache, and the TTL only keeps idle
 * entries from lingering. The cache says who created a key and what the credential authenticates
 * as, not that the credential is still valid, so callers must authenticate it before they trust
 * either.
 */
const API_KEY_CREATOR_CACHE_MAX_SIZE = 1000;
const API_KEY_CREATOR_CACHE_TTL_MS = 5 * 60 * 1000;

/** The lookup is optional enrichment, so it is cut off instead of holding up the request. */
const API_KEY_CREATOR_REQUEST_TIMEOUT_MS = 5 * 1000;

/**
 * Requests that arrive together just after a session's access token expired all present the same
 * refresh token, and share one refresh. Its tokens are kept for a short while after it completes,
 * because the session is only updated once the user profile is activated: until then, later
 * requests still read the old refresh token. The TTL stays well under the grace period in which
 * UIAM accepts a used refresh token again (30 seconds, `uiam.tokens.refresh.grace_period`), so a
 * request never gets tokens here that UIAM would refuse. `max` only bounds memory, and a refresh that is evicted costs one more call to UIAM.
 */
const SESSION_TOKEN_REFRESH_CACHE_MAX_SIZE = 1000;
const SESSION_TOKEN_REFRESH_CACHE_TTL_MS = 10 * 1000;

/**
 * Response containing a list of OAuth clients.
 */
export interface OAuthClientsResponse {
  clients: OAuthClientResponse[];
}

/**
 * Response containing a list of OAuth connections.
 */
export interface OAuthConnectionsResponse {
  connections: OAuthConnectionResponse[];
}

/**
 * The service that integrates with UIAM for user authentication and session management.
 */
export interface UiamServicePublic {
  /**
   * Creates a set of authentication headers used to authenticate user with UIAM service.
   * @param accessToken UIAM session access token.
   */
  getAuthenticationHeaders(accessToken: string): Record<string, string>;

  /**
   * Returns the header(s) a trusted loopback caller stamps on a real HTTP request that carries an
   * internal UIAM (`essu_`) credential, so the ES cluster client re-attaches the shared secret on
   * its behalf. Carries a non-reversible HMAC of the shared secret (never the secret itself), bound
   * to `credential` so it authorizes that credential only.
   */
  getInternalCallerAttestationHeaders(credential: HTTPAuthorizationHeader): Record<string, string>;

  /**
   * Returns client authentication for Elasticsearch's `client_authentication` option.
   * Preserves client authentication supplied with a UIAM bearer token, or uses Kibana's own value.
   * @param request Optional request or stored headers for the current credential.
   */
  getClientAuthentication(request?: Pick<KibanaRequest, 'headers'>): ClientAuthentication;

  /**
   * Refreshes the UIAM user session and returns new access and refresh session tokens. Calls that
   * present the same refresh token within a short window share one refresh and get the same tokens.
   * Throws an `InvalidGrantError` when the user has to log in again to get new tokens.
   * @param refreshToken UIAM session refresh token.
   */
  refreshSessionTokens(
    refreshToken: string
  ): Promise<{ accessToken: string; refreshToken: string }>;

  /**
   * Invalidates the UIAM user session represented by the provided access and refresh tokens.
   * @param accessToken UIAM session access token.
   * @param refreshToken UIAM session refresh token.
   */
  invalidateSessionTokens(accessToken: string, refreshToken: string): Promise<void>;

  /**
   * Grants an API key using the UIAM service.
   * @param authorization The HTTP authorization header containing scheme and credentials.
   * @param params The parameters for creating the API key (name and optional expiration), and
   * whether the key is {@link ReferentialApiKeyOption | referential}.
   * @param clientAuthentication The client authentication to present alongside the caller
   * credential: a {@link UiamClientAuthentication} secret to present verbatim, `null` to present
   * none at all, or `undefined` to default to Kibana's own shared secret.
   * @returns A promise that resolves to an object containing the API key details.
   */
  grantApiKey(
    authorization: HTTPAuthorizationHeader,
    params: GrantUiamAPIKeyParams & ReferentialApiKeyOption,
    clientAuthentication?: UiamClientAuthentication | null
  ): Promise<GrantUiamApiKeyResponse>;

  /**
   * Clones a UIAM API key, internal or external (user-created), into an internal key limited to the
   * applications of projects. A referential key is cloned into a referential key, which can't be
   * limited. Unlike a key granted from another key, which belongs to that key, the
   * clone keeps the creator of the key it copies. UIAM authenticates the call by Kibana's client
   * certificate alone, so it carries neither the key's authorization nor client authentication. A
   * key that can't be cloned, such as a revoked one, is refused with a 400. The clone has no
   * expiration of its own: it expires when the key it clones does, and it stays valid when that key
   * is revoked.
   * @param apiKey The secret of the key to clone.
   * @param description The description of the new key.
   * @param options Whether the key to clone is {@link ReferentialApiKeyOption | referential}.
   * @returns A promise that resolves to the cloned key's details.
   */
  cloneApiKey(
    apiKey: string,
    description: string,
    options?: ReferentialApiKeyOption
  ): Promise<CloneUiamApiKeyResponse>;

  /**
   * Exchanges an OAuth access token for an ephemeral UIAM token. Validates that the audience
   * returned by UIAM matches the expected Kibana server audience and throws if there is a mismatch.
   * @param accessToken The OAuth access token.
   * @param spacePrefix The request's space prefix (e.g. `/s/marketing`), or an empty string.
   * @returns The ephemeral token.
   */
  exchangeOAuthToken(accessToken: string, spacePrefix: string): Promise<string>;

  /**
   * Revokes a UIAM API key by its ID. Authenticates the call with the request's own UIAM
   * credential and the client authentication that rode in with it, if any.
   * @param request The request on whose behalf the API key is revoked.
   * @param apiKeyId The ID of the API key to revoke.
   */
  revokeApiKey(request: KibanaRequest, apiKeyId: string): Promise<void>;

  /**
   * Converts Elasticsearch API keys into UIAM API keys. The Elasticsearch endpoint is injected
   * automatically from the cloud.id configuration.
   * @param keys The base64-encoded Elasticsearch API key values to convert.
   * @returns A promise that resolves to a response containing per-key success/failure results.
   */
  convertApiKeys(keys: string[]): Promise<ConvertUiamApiKeysResponse>;

  /**
   * Returns the principal UIAM records as the creator of the UIAM API key a request carries, or
   * `undefined` when UIAM reports none we support. Any other credential resolves to `undefined`
   * without asking UIAM. The lookup carries the client authentication the request already has,
   * which is none for an external (user-created) key, as UIAM rejects it for those.
   * Results are cached per key, so the caller must authenticate the key before it trusts the
   * creator: a cached creator outlives a revoked or expired key. A failed or slow request is
   * thrown for the caller to log and is not cached, while a response without a supported creator
   * resolves to `undefined`.
   */
  getApiKeyCreator(request: KibanaRequest): Promise<UiamApiKeyCreator | undefined>;

  /**
   * Returns whether UIAM authenticates the UIAM credential a request carries as a service account:
   * a service account's access token, or a referential API key, which refers to a service account
   * instead of holding role assignments of its own. A request that carries anything else resolves
   * to `false` without asking UIAM. It shares the lookup and the cache of
   * {@link UiamServicePublic.getApiKeyCreator}, so the caller must authenticate the credential
   * before it trusts the answer, and a failed or slow request is thrown and not cached.
   * The lookup carries the client authentication that goes with the credential, as a grant does.
   */
  authenticatesAsServiceAccount(request: KibanaRequest): Promise<boolean>;

  /**
   * Creates a service account via the UIAM service.
   *
   * Called with the caller's own credential, so UIAM downscopes the new account
   * to a subset of that caller's privileges.
   *
   * @param authorization The caller's UIAM authorization header.
   * @param body The request body for creating the service account.
   * @param clientAuthentication The client authentication to present alongside the caller
   * credential: a {@link UiamClientAuthentication} secret to present verbatim, `null` to present
   * none at all, or `undefined` to default to Kibana's own shared secret.
   */
  createServiceAccount(
    authorization: HTTPAuthorizationHeader,
    body: CreateServiceAccountRequestBody,
    clientAuthentication?: UiamClientAuthentication | null
  ): Promise<UiamServiceAccount>;

  /**
   * Lists service accounts via the UIAM service, one page at a time. Only returns the accounts
   * whose `assumable_by` policy names this Kibana's project.
   */
  listServiceAccounts(params?: {
    limit?: number;
    after?: string;
  }): Promise<UiamListServiceAccountsResponse>;

  /**
   * Fetches one service account via the UIAM service. Only returns the account when its
   * `assumable_by` policy names this Kibana's project. Resolves `null` when UIAM does not know the
   * account, which it says with one of two error codes, on a 403 or a 404. Any other 404 rejects,
   * because it may be about something else or may not come from UIAM at all. So does a success
   * without the account's `id` and a boolean `revoked`. `signal` aborts the request.
   */
  getServiceAccount(
    serviceAccountId: string,
    options?: { signal?: AbortSignal }
  ): Promise<UiamServiceAccountDetails | null>;

  /**
   * Revokes one service account via the UIAM service. Authorized against the account's
   * `assumable_by` policy, the same way as {@link getServiceAccount}.
   *
   * Revoking is a soft delete, and revoking an account again while UIAM still holds its record
   * succeeds. Tokens exchanged before the revoke stay valid until they expire.
   */
  revokeServiceAccount(serviceAccountId: string): Promise<void>;

  /**
   * Exchanges a service account ID for an ephemeral access token via the UIAM service.
   *
   * UIAM authorizes the exchange against the service account's `assumable_by` policy.
   *
   * @param serviceAccountId The ID of the service account to exchange a token for.
   * @returns The token, and its lifetime as an ISO-8601 duration when UIAM reports one.
   */
  exchangeServiceAccountToken(
    serviceAccountId: string
  ): Promise<{ token: string; expires_in?: string }>;

  /**
   * Authenticates to UIAM as Kibana itself, using only the mTLS client certificate, and returns
   * the resulting principal details together with a short-lived, non-refreshable token that
   * identifies this Kibana on cross-region requests to other Elastic services.
   *
   * The response is UIAM's raw `_authenticate` payload; callers validate the shape they need.
   *
   * @param signal Aborts the in-flight request.
   */
  authenticateAsKibana(signal?: AbortSignal): Promise<unknown>;

  /**
   * Creates an OAuth client via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param body The request body for creating the OAuth client.
   */
  createOAuthClient(
    request: KibanaRequest,
    body: CreateOAuthClientRequestBody
  ): Promise<OAuthClientResponse>;

  /**
   * Lists OAuth clients via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param clientId Optional client ID filter.
   * @param projectId Optional project ID filter.
   */
  listOAuthClients(
    request: KibanaRequest,
    clientId?: string,
    projectId?: string
  ): Promise<OAuthClientsResponse>;

  /**
   * Updates an OAuth client's metadata via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param clientId The ID of the client to update.
   * @param body The request body for updating the OAuth client.
   */
  updateOAuthClient(
    request: KibanaRequest,
    clientId: string,
    body: PatchOAuthClientRequestBody
  ): Promise<OAuthClientResponse>;

  /**
   * Revokes an OAuth client via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param clientId The ID of the client to revoke.
   * @param reason Optional reason for revocation.
   */
  revokeOAuthClient(
    request: KibanaRequest,
    clientId: string,
    reason?: string
  ): Promise<OAuthClientResponse>;

  /**
   * Permanently deletes an OAuth client, and all of its connections, via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param clientId The ID of the client to delete.
   */
  deleteOAuthClient(request: KibanaRequest, clientId: string): Promise<void>;

  /**
   * Lists OAuth connections via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param clientId Optional client ID filter.
   * @param connectionId Optional connection ID filter.
   * @param projectId Optional project ID filter.
   */
  listOAuthConnections(
    request: KibanaRequest,
    clientId?: string,
    connectionId?: string,
    projectId?: string
  ): Promise<OAuthConnectionsResponse>;

  /**
   * Updates an OAuth connection's display name via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param clientId The ID of the client owning the connection.
   * @param connectionId The ID of the connection to update.
   * @param body The request body for updating the OAuth connection.
   */
  updateOAuthConnection(
    request: KibanaRequest,
    clientId: string,
    connectionId: string,
    body: PatchOAuthConnectionRequestBody
  ): Promise<OAuthConnectionResponse>;

  /**
   * Revokes an OAuth connection via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param clientId The ID of the client owning the connection.
   * @param connectionId The ID of the connection to revoke.
   * @param reason Optional reason for revocation.
   */
  revokeOAuthConnection(
    request: KibanaRequest,
    clientId: string,
    connectionId: string,
    reason?: string
  ): Promise<OAuthConnectionResponse>;

  /**
   * Permanently deletes an OAuth connection via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param clientId The ID of the client owning the connection.
   * @param connectionId The ID of the connection to delete.
   */
  deleteOAuthConnection(
    request: KibanaRequest,
    clientId: string,
    connectionId: string
  ): Promise<void>;

  /**
   * Resolves one or more user IDs into basic user information via the UIAM service.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param userIds The user IDs to resolve.
   */
  resolveUsers(request: KibanaRequest, userIds: string[]): Promise<ResolvedUsersResponse>;

  /**
   * Asks UIAM whether the principal behind the request may perform each action on each resource.
   * @param request The request carrying the UIAM access token and optional client authentication.
   * @param checks The checks to evaluate.
   */
  checkAuthorization(
    request: KibanaRequest,
    checks: UiamAuthorizationCheck[]
  ): Promise<UiamAuthorizationResult>;
}

interface UiamServiceOptions {
  /** The URL of the Kibana resource server. */
  kibanaServerResourceURL: string;
  /** The URL of the Elasticsearch cluster. */
  elasticsearchUrl?: string;
  /** The Kibana version, used to set the User-Agent header on outbound UIAM requests. */
  kibanaVersion: string;
}

/**
 * See {@link UiamServicePublic}.
 */
export class UiamService implements UiamServicePublic {
  readonly #logger: Logger;
  readonly #config: Required<UiamConfigType>;
  readonly #dispatcher: Agent | undefined;
  readonly #kibanaServerResourceURL: string;
  readonly #elasticsearchUrl?: string;
  readonly #userAgentHeader: string;
  // Keyed by a hash of the credential, so the key itself is never held or logged. It holds the
  // lookups themselves, so concurrent requests for a new key share one call to UIAM.
  readonly #credentialDetails = new LRUCache<string, Promise<UiamCredentialDetails>>({
    max: API_KEY_CREATOR_CACHE_MAX_SIZE,
    ttl: API_KEY_CREATOR_CACHE_TTL_MS,
  });
  // Keyed by a hash of the refresh token, so the token itself is never held as a key. It holds
  // the refreshes themselves, so concurrent requests for the same session share one call to UIAM.
  // Expired tokens are removed at once, so they do not stay in memory until the key is read again.
  readonly #sessionTokenRefreshes = new LRUCache<
    string,
    Promise<{ accessToken: string; refreshToken: string }>
  >({
    max: SESSION_TOKEN_REFRESH_CACHE_MAX_SIZE,
    ttl: SESSION_TOKEN_REFRESH_CACHE_TTL_MS,
    ttlAutopurge: true,
  });

  constructor(logger: Logger, config: UiamConfigType, options: UiamServiceOptions) {
    this.#logger = logger;
    this.#kibanaServerResourceURL = options.kibanaServerResourceURL;
    this.#elasticsearchUrl = options.elasticsearchUrl;
    this.#userAgentHeader = `Kibana/${options.kibanaVersion}`;

    // Destructure existing config and re-create it again after validation to make TypeScript can infer the proper types.
    const { enabled, url, sharedSecret, ssl, unsafe = {} } = config;
    if (!enabled) {
      throw new Error('UIAM is not enabled.');
    }

    if (!url) {
      throw new Error('UIAM URL is not configured.');
    }

    if (!sharedSecret) {
      throw new Error('UIAM shared secret is not configured.');
    }

    this.#config = { enabled, url, sharedSecret, ssl, unsafe };

    if (unsafe.grantedApiKeyDefaultExpiration) {
      this.#logger.warn(
        `\`xpack.security.uiam.unsafe.grantedApiKeyDefaultExpiration\` is set to [${unsafe.grantedApiKeyDefaultExpiration.toISOString()}]: internal API keys granted without an explicit expiration will expire. This setting is intended only for short-lived test projects and must not be used in production or long-lived projects, as rules and other background tasks relying on these API keys will fail once the keys expire.`
      );
    }
    this.#dispatcher = this.#createFetchDispatcher();
  }

  /**
   * Builds the client authentication header for a UIAM call. `undefined` means the caller did not
   * supply anything, so Kibana presents its own shared secret; a {@link UiamClientAuthentication}
   * carries the caller's secret verbatim; `null` deliberately presents none at all, which UIAM
   * requires for external (organization) API keys.
   */
  #getClientAuthenticationHeaders(
    clientAuthentication?: UiamClientAuthentication | null
  ): Record<string, string> {
    if (clientAuthentication === null) {
      return {};
    }

    return {
      [ES_CLIENT_AUTHENTICATION_HEADER]:
        clientAuthentication?.sharedSecret ?? this.#config.sharedSecret,
    };
  }

  #getRequestAuthenticationHeaders(request: KibanaRequest): Record<string, string> {
    const credential = getUiamAuthorizationHeaderFromRequest(request);
    const clientAuthentication = resolveUiamClientAuthentication(
      this.#config.sharedSecret,
      request.isFakeRequest
        ? {
            credentialSource: isExternalUiamCredential(request) ? 'external' : 'internal',
            credential,
          }
        : {
            credentialSource: 'inbound',
            credential,
            relayedClientAuthentication: request.headers[ES_CLIENT_AUTHENTICATION_HEADER],
            requestHeaders: request.headers,
          }
    );

    return {
      ...(typeof clientAuthentication === 'string'
        ? { [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication }
        : {}),
      Authorization: credential.toString(),
    };
  }

  /**
   * See {@link UiamServicePublic.getAuthenticationHeaders}.
   */
  getAuthenticationHeaders(accessToken: string): Record<string, string> {
    return {
      authorization: new HTTPAuthorizationHeader('Bearer', accessToken).toString(),
      [ES_CLIENT_AUTHENTICATION_HEADER]: this.#config.sharedSecret,
    };
  }

  /**
   * See {@link UiamServicePublic.getInternalCallerAttestationHeaders}.
   */
  getInternalCallerAttestationHeaders(credential: HTTPAuthorizationHeader): Record<string, string> {
    return {
      [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
        this.#config.sharedSecret,
        credential
      ),
    };
  }

  /**
   * See {@link UiamServicePublic.getClientAuthentication}.
   */
  getClientAuthentication(request?: Pick<KibanaRequest, 'headers'>): ClientAuthentication {
    const suppliedSharedSecret = request
      ? getUiamClientAuthentication(request)?.sharedSecret
      : undefined;
    return {
      scheme: 'SharedSecret',
      value: suppliedSharedSecret ?? this.#config.sharedSecret,
    };
  }

  /**
   * See {@link UiamServicePublic.refreshSessionTokens}.
   */
  async refreshSessionTokens(refreshToken: string) {
    const cacheKey = createHash('sha256').update(refreshToken).digest('hex');
    const cached = this.#sessionTokenRefreshes.get(cacheKey);
    if (cached) {
      this.#logger.debug('Reusing the session tokens of a refresh that has already been started.');
      return cached;
    }

    const refresh = this.#refreshSessionTokens(refreshToken);
    this.#sessionTokenRefreshes.set(cacheKey, refresh);
    // A failed refresh is not kept, so the next request tries again. A refresh that outlasts the
    // TTL may have been replaced by a newer one, which must stay.
    refresh.catch(() => {
      if (this.#sessionTokenRefreshes.peek(cacheKey) === refresh) {
        this.#sessionTokenRefreshes.delete(cacheKey);
      }
    });
    return refresh;
  }

  async #refreshSessionTokens(refreshToken: string) {
    try {
      this.#logger.debug('Attempting to refresh session tokens.');

      const tokens = await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/tokens/_refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': this.#userAgentHeader,
            [ES_CLIENT_AUTHENTICATION_HEADER]: this.#config.sharedSecret,
          },
          body: JSON.stringify({ refresh_token: refreshToken }),
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );
      return { accessToken: tokens.access_token, refreshToken: tokens.refresh_token };
    } catch (err) {
      // Only these codes mean the user has to log in again. Any other failure, such as a rejected
      // shared secret, stays as is, since a new login can't fix it.
      const errorCode = UiamService.#getErrorCode(err);
      if (errorCode !== undefined && SESSION_REFRESH_NEEDS_LOGIN_CODES.has(errorCode)) {
        this.#logger.warn(
          () => `Session tokens can no longer be refreshed: ${getDetailedErrorMessage(err)}`
        );
        throw InvalidGrantError.expiredOrInvalidRefreshToken();
      }

      this.#logger.error(() => `Failed to refresh session tokens: ${getDetailedErrorMessage(err)}`);

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.invalidateSessionTokens}.
   */
  async invalidateSessionTokens(accessToken: string, refreshToken: string) {
    try {
      this.#logger.debug('Attempting to invalidate session tokens.');

      await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/tokens/_invalidate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': this.#userAgentHeader,
            [ES_CLIENT_AUTHENTICATION_HEADER]: this.#config.sharedSecret,
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ tokens: [accessToken, refreshToken] }),
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );

      this.#logger.debug('Successfully invalidated session tokens.');
    } catch (err) {
      this.#logger.error(
        () => `Failed to invalidate session tokens: ${getDetailedErrorMessage(err)}`
      );

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.exchangeOAuthToken}.
   */
  async exchangeOAuthToken(accessToken: string, spacePrefix: string): Promise<string> {
    this.#logger.debug('Attempting to exchange OAuth access token for ephemeral token.');

    const expectedAudience = getProtectedResource(this.#kibanaServerResourceURL, spacePrefix);
    const url = new URL(`${this.#config.url}/uiam/api/v1/authentication/_authenticate`);
    url.searchParams.set('include_token', 'true');
    url.searchParams.set('audience', expectedAudience);

    const startTime = performance.now();
    try {
      const response = await UiamService.#parseUiamResponse(
        await fetch(url.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': this.#userAgentHeader,
            Authorization: `Bearer ${accessToken}`,
          },
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );

      const audience = response.credentials?.oauth?.audience;
      if (audience !== expectedAudience) {
        throw Boom.badRequest(
          `OAuth token audience mismatch: expected "${expectedAudience}" but got "${audience}".`,
          { oauthErrorType: OAUTH_AUDIENCE_MISMATCH_ERROR_TYPE }
        );
      }

      securityTelemetry.recordOAuthTokenExchangeAttempt(performance.now() - startTime, {
        outcome: 'success',
      });

      return response.token;
    } catch (err) {
      securityTelemetry.recordOAuthTokenExchangeAttempt(performance.now() - startTime, {
        outcome: 'failure',
        ...UiamService.#getOAuthTokenExchangeErrorAttributes(err),
      });

      this.#logger.error(
        () => `Failed to exchange OAuth access token: ${getDetailedErrorMessage(err)}`
      );

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.grantApiKey}.
   */
  async grantApiKey(
    authorization: HTTPAuthorizationHeader,
    params: GrantUiamAPIKeyParams & ReferentialApiKeyOption,
    clientAuthentication?: UiamClientAuthentication | null
  ) {
    this.#logger.debug(
      `Attempting to grant API key using authorization scheme: ${authorization.scheme}`
    );

    try {
      const expiration = params.expiration
        ? schema.duration().validate(params.expiration)
        : this.#config.unsafe.grantedApiKeyDefaultExpiration;
      const body: GrantUiamApiKeyRequestBody = {
        description: params.name,
        internal: true,
        ...(expiration ? { expiration: expiration.toISOString() } : {}),
        // Downscopes the privileges of the key. A referential key can't be limited.
        ...(params.referential ? {} : { role_assignments: APPLICATION_ONLY_ROLE_ASSIGNMENTS }),
      };
      const requestOptions: RequestInit & { dispatcher?: Agent } = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': this.#userAgentHeader,
          ...this.#getClientAuthenticationHeaders(clientAuthentication),
          Authorization: authorization.toString(),
        },
        body: JSON.stringify(body),
        dispatcher: this.#dispatcher,
      };

      const response = await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/api-keys/_grant`, requestOptions)
      );

      this.#logger.debug(`Successfully granted API key with id ${response.id}`);
      return response;
    } catch (err) {
      this.#logger.error(() => `Failed to grant API key: ${getDetailedErrorMessage(err)}`);

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.cloneApiKey}.
   */
  async cloneApiKey(
    apiKey: string,
    description: string,
    { referential = false }: ReferentialApiKeyOption = {}
  ): Promise<CloneUiamApiKeyResponse> {
    this.#logger.debug('Attempting to clone an API key.');

    // The key goes in the body, because the client certificate authenticates the call. The limit is
    // what lets UIAM clone an external key, and it changes nothing for an internal key of ours, which
    // is limited the same way. A referential key can't be limited, so its clone carries none.
    const requestOptions: RequestInit & { dispatcher?: Agent } = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': this.#userAgentHeader },
      body: JSON.stringify({
        api_key: apiKey,
        description,
        ...(referential ? {} : { role_assignments: APPLICATION_ONLY_ROLE_ASSIGNMENTS }),
      }),
      dispatcher: this.#dispatcher,
    };

    const response = await UiamService.#parseUiamResponse(
      await fetch(`${this.#config.url}/uiam/api/v1/api-keys/_clone`, requestOptions)
    );

    const parsed = cloneApiKeyResponseSchema.safeParse(response);
    if (!parsed.success) {
      throw new Error(
        `UIAM returned an unexpected response when cloning an API key: ${parsed.error.message}`
      );
    }

    this.#logger.debug(`Successfully cloned an API key into the API key with id ${parsed.data.id}`);
    return parsed.data;
  }

  /**
   * See {@link UiamServicePublic.revokeApiKey}.
   */
  async revokeApiKey(request: KibanaRequest, apiKeyId: string): Promise<void> {
    try {
      this.#logger.debug(`Attempting to revoke API key: ${apiKeyId}`);

      await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/api-keys/${apiKeyId}`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': this.#userAgentHeader,
            ...this.#getClientAuthenticationHeaders(getUiamClientAuthentication(request)),
            Authorization: `ApiKey ${getUiamCredentialsFromRequest(request)}`,
          },
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );

      this.#logger.debug(`Successfully revoked API key: ${apiKeyId}`);
    } catch (err) {
      this.#logger.error(() => `Failed to revoke API key: ${getDetailedErrorMessage(err)}`);

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.convertApiKeys}.
   */
  async convertApiKeys(keys: string[]): Promise<ConvertUiamApiKeysResponse> {
    if (!this.#elasticsearchUrl) {
      throw new Error(
        'Cannot convert API keys: Elasticsearch URL could not be resolved from cloud.id'
      );
    }

    try {
      this.#logger.debug(`Attempting to convert ${keys.length} API key(s).`);

      const body: ConvertUiamApiKeysRequestBody = {
        keys: keys.map((key) => ({
          type: 'elasticsearch' as const,
          key,
          endpoint: this.#elasticsearchUrl!,
        })),
      };

      const response = await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/api-keys/_convert`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': this.#userAgentHeader,
            [ES_CLIENT_AUTHENTICATION_HEADER]: this.#config.sharedSecret,
          },
          body: JSON.stringify(body),
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );

      this.#logger.debug(`Successfully converted API key(s).`);
      return response;
    } catch (err) {
      this.#logger.error(() => `Failed to convert API keys: ${getDetailedErrorMessage(err)}`);

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.getApiKeyCreator}.
   */
  async getApiKeyCreator(request: KibanaRequest): Promise<UiamApiKeyCreator | undefined> {
    return (await this.#getCredentialDetails(request, ['apikey']))?.creator;
  }

  /**
   * See {@link UiamServicePublic.authenticatesAsServiceAccount}.
   */
  async authenticatesAsServiceAccount(request: KibanaRequest): Promise<boolean> {
    return (
      (await this.#getCredentialDetails(request, ['apikey', 'bearer']))?.serviceAccount ?? false
    );
  }

  async #getCredentialDetails(
    request: KibanaRequest,
    schemes: readonly string[]
  ): Promise<UiamCredentialDetails | undefined> {
    const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
    if (
      !authorization ||
      !schemes.includes(authorization.scheme.toLowerCase()) ||
      !isUiamCredential(authorization)
    ) {
      return undefined;
    }

    const cacheKey = createHash('sha256').update(authorization.credentials).digest('hex');
    const cached = this.#credentialDetails.get(cacheKey);
    if (cached) {
      return cached;
    }

    const lookup = this.#fetchCredentialDetails(request, authorization);
    this.#credentialDetails.set(cacheKey, lookup);
    // A failed lookup says nothing about the credential, so it is not kept.
    lookup.catch(() => this.#credentialDetails.delete(cacheKey));
    return lookup;
  }

  async #fetchCredentialDetails(
    request: KibanaRequest,
    authorization: HTTPAuthorizationHeader
  ): Promise<UiamCredentialDetails> {
    const deadline = timeoutSignal(API_KEY_CREATOR_REQUEST_TIMEOUT_MS);
    try {
      const requestOptions: RequestInit & { dispatcher?: Agent } = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': this.#userAgentHeader,
          // The client authentication that already speaks for the credential is kept, because the
          // credential may be bound to another client. A bearer token on a fake request, such as the
          // one Relay hands over, carries it in its headers, as the grant reads it, while the
          // request-based headers would present Kibana's own secret for a fake request.
          ...(isUiamBearerCredential(authorization)
            ? {
                ...this.#getClientAuthenticationHeaders(getUiamClientAuthentication(request)),
                Authorization: authorization.toString(),
              }
            : this.#getRequestAuthenticationHeaders(request)),
        },
        signal: deadline,
        dispatcher: this.#dispatcher,
      };

      const response = await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/authentication/_authenticate`, requestOptions)
      );

      const principal = authenticatedPrincipalTypeSchema.safeParse(response);
      const serviceAccount =
        principal.success && principal.data.type === SERVICE_ACCOUNT_PRINCIPAL_TYPE;

      const parsed = apiKeyAuthenticateResponseSchema.safeParse(response);
      if (!parsed.success) {
        this.#logger.debug(
          `UIAM did not report a supported creator for the credential: ${parsed.error.message}`
        );
        return { creator: undefined, serviceAccount };
      }

      return { creator: parsed.data.credentials.creator, serviceAccount };
    } finally {
      deadline.dispose();
    }
  }

  /**
   * See {@link UiamService.createServiceAccount}.
   */
  async createServiceAccount(
    authorization: HTTPAuthorizationHeader,
    body: CreateServiceAccountRequestBody,
    clientAuthentication?: UiamClientAuthentication | null
  ): Promise<UiamServiceAccount> {
    try {
      this.#logger.debug('Attempting to create service account.');

      const requestOptions: RequestInit & { dispatcher?: Agent } = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': this.#userAgentHeader,
          ...this.#getClientAuthenticationHeaders(clientAuthentication),
          Authorization: authorization.toString(),
        },
        // Kibana only creates organization service accounts scoped to its own project.
        body: JSON.stringify({ ...body, type: 'organization', scope: 'project' }),
        dispatcher: this.#dispatcher,
      };
      const response = await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/service-accounts`, requestOptions)
      );

      this.#logger.debug(`Successfully created service account with id ${response.id}`);
      return response;
    } catch (err) {
      this.#logger.error(() => `Failed to create service account: ${getDetailedErrorMessage(err)}`);

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.listServiceAccounts}.
   */
  async listServiceAccounts(params?: {
    limit?: number;
    after?: string;
  }): Promise<UiamListServiceAccountsResponse> {
    try {
      this.#logger.debug('Attempting to list service accounts.');

      const url = new URL(`${this.#config.url}/uiam/api/v1/service-accounts`);
      if (params?.limit != null) {
        url.searchParams.set('limit', String(params.limit));
      }
      if (params?.after) {
        url.searchParams.set('after', params.after);
      }

      const response = await UiamService.#parseUiamResponse(
        await fetch(url.toString(), {
          method: 'GET',
          // No credential headers on purpose: the certificate identifies Kibana's project for the
          // `assumable_by` policy, and any `Authorization` header would switch that off.
          headers: { 'User-Agent': this.#userAgentHeader },
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );

      this.#logger.debug('Successfully listed service accounts.');
      return response;
    } catch (err) {
      this.#logger.error(() => `Failed to list service accounts: ${getDetailedErrorMessage(err)}`);

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.getServiceAccount}.
   */
  async getServiceAccount(
    serviceAccountId: string,
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<UiamServiceAccountDetails | null> {
    try {
      this.#logger.debug(`Attempting to get service account [${serviceAccountId}].`);

      const response = await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/service-accounts/${encodeURIComponent(
            serviceAccountId
          )}`,
          {
            method: 'GET',
            // No credential headers on purpose, for the same reason as `listServiceAccounts`.
            headers: { 'User-Agent': this.#userAgentHeader },
            signal,
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          }
        )
      );

      // A 204, a `null` body, or a `revoked` that is not a boolean is not a clear answer either
      // way, so it fails like any other unclear answer instead of reading as a missing account.
      const parsed = serviceAccountResponseSchema.safeParse(response);
      if (!parsed.success) {
        throw new Error(`UIAM answered with an unexpected response: ${parsed.error.message}`);
      }

      this.#logger.debug(`Successfully got service account [${serviceAccountId}].`);
      return response;
    } catch (err) {
      // An unknown account is an answer rather than a failure, so it resolves rather than throws.
      // Only the codes UIAM uses for an unknown account count, whatever the status. A 404 for any
      // other reason, or from a gateway in front of UIAM, says nothing about the account, and
      // callers remove bindings when an account is gone.
      const errorCode = UiamService.#getErrorCode(err);
      if (errorCode !== undefined && SERVICE_ACCOUNT_NOT_FOUND_CODES.has(errorCode)) {
        this.#logger.debug(`Service account [${serviceAccountId}] was not found.`);
        return null;
      }

      this.#logger.error(
        () => `Failed to get service account [${serviceAccountId}]: ${getDetailedErrorMessage(err)}`
      );
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.revokeServiceAccount}.
   */
  async revokeServiceAccount(serviceAccountId: string): Promise<void> {
    try {
      this.#logger.debug(`Attempting to revoke service account [${serviceAccountId}].`);

      await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/service-accounts/${encodeURIComponent(
            serviceAccountId
          )}`,
          {
            method: 'DELETE',
            // No credential headers on purpose, for the same reason as `listServiceAccounts`.
            headers: { 'User-Agent': this.#userAgentHeader },
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          }
        )
      );

      this.#logger.debug(`Successfully revoked service account [${serviceAccountId}].`);
    } catch (err) {
      this.#logger.error(
        () =>
          `Failed to revoke service account [${serviceAccountId}]: ${getDetailedErrorMessage(err)}`
      );

      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.exchangeServiceAccountToken}.
   */
  async exchangeServiceAccountToken(
    serviceAccountId: string
  ): Promise<{ token: string; expires_in?: string }> {
    this.#logger.debug(
      `Attempting to exchange service account [id=${serviceAccountId}] for an ephemeral token.`
    );
    const requestOptions: RequestInit & { dispatcher: Agent | undefined } = {
      method: 'POST',
      headers: { 'User-Agent': this.#userAgentHeader },
      // The certificate identifies Kibana's project for the account's assumable_by policy.
      dispatcher: this.#dispatcher,
    };
    let response: { token: string; expires_in?: string };
    try {
      response = await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/service-accounts/${encodeURIComponent(
            serviceAccountId
          )}/credentials/_exchange`,
          requestOptions
        )
      );
    } catch (err) {
      this.#logger.error(
        `Failed to exchange service account [id=${serviceAccountId}] for a token (HTTP status: ${
          Boom.isBoom(err) ? err.output.statusCode : 'unavailable'
        }).`
      );
      throw err;
    }

    this.#logger.debug(
      `Successfully exchanged service account [id=${serviceAccountId}] for an ephemeral token.`
    );
    return response;
  }

  /**
   * See {@link UiamServicePublic.authenticateAsKibana}.
   */
  async authenticateAsKibana(signal?: AbortSignal): Promise<unknown> {
    this.#logger.debug('Attempting to authenticate as Kibana and obtain an ephemeral token.');

    const url = new URL(`${this.#config.url}/uiam/api/v1/authentication/_authenticate`);
    url.searchParams.set('include_token', 'true');

    const requestOptions: RequestInit & { dispatcher: Agent | undefined } = {
      method: 'POST',
      // No `Authorization` or shared-secret header: the mTLS client certificate presented by the
      // dispatcher is the sole credential, and UIAM resolves Kibana's project service account from it.
      headers: { 'User-Agent': this.#userAgentHeader },
      dispatcher: this.#dispatcher,
      signal,
    };
    let response: unknown;
    try {
      response = await UiamService.#parseUiamResponse(await fetch(url.toString(), requestOptions));
    } catch (err) {
      // A caller cancelling its own request is routine, not a failure to report.
      if (signal?.aborted) {
        this.#logger.debug('Authenticating as Kibana was aborted by the caller.');
        throw err;
      }

      // The failure may carry a credential in its message; log only the status.
      this.#logger.error(
        `Failed to authenticate as Kibana (HTTP status: ${
          Boom.isBoom(err) ? err.output.statusCode : 'unavailable'
        }).`
      );
      throw err;
    }

    this.#logger.debug('Successfully authenticated as Kibana and obtained an ephemeral token.');
    return response;
  }

  /**
   * See {@link UiamServicePublic.createOAuthClient}.
   */
  async createOAuthClient(
    request: KibanaRequest,
    body: CreateOAuthClientRequestBody
  ): Promise<OAuthClientResponse> {
    try {
      this.#logger.debug('Attempting to create OAuth client.');

      const response = await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/oauth/clients`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': this.#userAgentHeader,
            ...this.#getRequestAuthenticationHeaders(request),
          },
          body: JSON.stringify(body),
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );

      this.#logger.debug(`Successfully created OAuth client with id ${response.id}`);
      return response;
    } catch (err) {
      this.#logger.error(() => `Failed to create OAuth client: ${getDetailedErrorMessage(err)}`);
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.listOAuthClients}.
   */
  async listOAuthClients(
    request: KibanaRequest,
    clientId?: string,
    projectId?: string
  ): Promise<OAuthClientsResponse> {
    try {
      this.#logger.debug('Attempting to list OAuth clients.');

      const url = new URL(`${this.#config.url}/uiam/api/v1/oauth/clients`);
      if (clientId) {
        url.searchParams.set('client_id', clientId);
      }
      if (projectId) {
        url.searchParams.set('project_id', projectId);
      }

      const response = await UiamService.#parseUiamResponse(
        await fetch(url.toString(), {
          method: 'GET',
          headers: {
            'User-Agent': this.#userAgentHeader,
            ...this.#getRequestAuthenticationHeaders(request),
          },
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );

      this.#logger.debug('Successfully listed OAuth clients.');
      return response;
    } catch (err) {
      this.#logger.error(() => `Failed to list OAuth clients: ${getDetailedErrorMessage(err)}`);
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.updateOAuthClient}.
   */
  async updateOAuthClient(
    request: KibanaRequest,
    clientId: string,
    body: PatchOAuthClientRequestBody
  ): Promise<OAuthClientResponse> {
    try {
      this.#logger.debug(`Attempting to update OAuth client: ${clientId}`);

      const response = await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/oauth/clients/${encodeURIComponent(clientId)}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': this.#userAgentHeader,
              ...this.#getRequestAuthenticationHeaders(request),
            },
            body: JSON.stringify(body),
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          }
        )
      );

      this.#logger.debug(`Successfully updated OAuth client: ${clientId}`);
      return response;
    } catch (err) {
      this.#logger.error(
        () => `Failed to update OAuth client ${clientId}: ${getDetailedErrorMessage(err)}`
      );
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.revokeOAuthClient}.
   */
  async revokeOAuthClient(
    request: KibanaRequest,
    clientId: string,
    reason?: string
  ): Promise<OAuthClientResponse> {
    try {
      this.#logger.debug(`Attempting to revoke OAuth client: ${clientId}`);

      const response = await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/oauth/clients/${encodeURIComponent(clientId)}/_revoke`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': this.#userAgentHeader,
              ...this.#getRequestAuthenticationHeaders(request),
            },
            body: JSON.stringify({ reason }),
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          }
        )
      );

      this.#logger.debug(`Successfully revoked OAuth client: ${clientId}`);
      return response;
    } catch (err) {
      this.#logger.error(
        () => `Failed to revoke OAuth client ${clientId}: ${getDetailedErrorMessage(err)}`
      );
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.deleteOAuthClient}.
   */
  async deleteOAuthClient(request: KibanaRequest, clientId: string): Promise<void> {
    try {
      this.#logger.debug(`Attempting to delete OAuth client: ${clientId}`);

      await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/oauth/clients/${encodeURIComponent(clientId)}`,
          {
            method: 'DELETE',
            headers: {
              'User-Agent': this.#userAgentHeader,
              ...this.#getRequestAuthenticationHeaders(request),
            },
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          }
        )
      );

      this.#logger.debug(`Successfully deleted OAuth client: ${clientId}`);
    } catch (err) {
      this.#logger.error(
        () => `Failed to delete OAuth client ${clientId}: ${getDetailedErrorMessage(err)}`
      );
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.listOAuthConnections}.
   */
  async listOAuthConnections(
    request: KibanaRequest,
    clientId?: string,
    connectionId?: string,
    projectId?: string
  ): Promise<OAuthConnectionsResponse> {
    try {
      this.#logger.debug('Attempting to list OAuth connections.');

      const url = new URL(`${this.#config.url}/uiam/api/v1/oauth/connections`);
      if (clientId) {
        url.searchParams.set('client_id', clientId);
      }
      if (connectionId) {
        url.searchParams.set('connection_id', connectionId);
      }
      if (projectId) {
        url.searchParams.set('project_id', projectId);
      }

      const response = await UiamService.#parseUiamResponse(
        await fetch(url.toString(), {
          method: 'GET',
          headers: {
            'User-Agent': this.#userAgentHeader,
            ...this.#getRequestAuthenticationHeaders(request),
          },
          // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
          dispatcher: this.#dispatcher,
        })
      );

      this.#logger.debug('Successfully listed OAuth connections.');
      return response;
    } catch (err) {
      this.#logger.error(() => `Failed to list OAuth connections: ${getDetailedErrorMessage(err)}`);
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.updateOAuthConnection}.
   */
  async updateOAuthConnection(
    request: KibanaRequest,
    clientId: string,
    connectionId: string,
    body: PatchOAuthConnectionRequestBody
  ): Promise<OAuthConnectionResponse> {
    try {
      this.#logger.debug(`Attempting to update OAuth connection: ${connectionId}`);

      const response = await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/oauth/clients/${encodeURIComponent(
            clientId
          )}/connections/${encodeURIComponent(connectionId)}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': this.#userAgentHeader,
              ...this.#getRequestAuthenticationHeaders(request),
            },
            body: JSON.stringify(body),
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          }
        )
      );

      this.#logger.debug(`Successfully updated OAuth connection: ${connectionId}`);
      return response;
    } catch (err) {
      this.#logger.error(
        () => `Failed to update OAuth connection ${connectionId}: ${getDetailedErrorMessage(err)}`
      );
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.revokeOAuthConnection}.
   */
  async revokeOAuthConnection(
    request: KibanaRequest,
    clientId: string,
    connectionId: string,
    reason?: string
  ): Promise<OAuthConnectionResponse> {
    try {
      this.#logger.debug(`Attempting to revoke OAuth connection: ${connectionId}`);

      const response = await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/oauth/clients/${encodeURIComponent(
            clientId
          )}/connections/${encodeURIComponent(connectionId)}/_revoke`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': this.#userAgentHeader,
              ...this.#getRequestAuthenticationHeaders(request),
            },
            body: JSON.stringify({ reason }),
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          }
        )
      );

      this.#logger.debug(`Successfully revoked OAuth connection: ${connectionId}`);
      return response;
    } catch (err) {
      this.#logger.error(
        () => `Failed to revoke OAuth connection ${connectionId}: ${getDetailedErrorMessage(err)}`
      );
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.deleteOAuthConnection}.
   */
  async deleteOAuthConnection(
    request: KibanaRequest,
    clientId: string,
    connectionId: string
  ): Promise<void> {
    try {
      this.#logger.debug(`Attempting to delete OAuth connection: ${connectionId}`);

      await UiamService.#parseUiamResponse(
        await fetch(
          `${this.#config.url}/uiam/api/v1/oauth/clients/${encodeURIComponent(
            clientId
          )}/connections/${encodeURIComponent(connectionId)}`,
          {
            method: 'DELETE',
            headers: {
              'User-Agent': this.#userAgentHeader,
              ...this.#getRequestAuthenticationHeaders(request),
            },
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          }
        )
      );

      this.#logger.debug(`Successfully deleted OAuth connection: ${connectionId}`);
    } catch (err) {
      this.#logger.error(
        () =>
          `Failed to delete OAuth connection ${connectionId} for client ${clientId}: ${getDetailedErrorMessage(
            err
          )}`
      );
      throw err;
    }
  }

  /**
   * See {@link UiamServicePublic.resolveUsers}.
   */
  async resolveUsers(request: KibanaRequest, userIds: string[]): Promise<ResolvedUsersResponse> {
    const uniqueUserIds = [...new Set(userIds)];
    if (uniqueUserIds.length === 0) {
      return { users: {} };
    }

    this.#logger.debug(`Attempting to resolve ${uniqueUserIds.length} user(s).`);

    const batches = chunk(uniqueUserIds, RESOLVE_USERS_BATCH_SIZE);
    const results = await Promise.allSettled(
      batches.map(async (batch): Promise<ResolvedUsersResponse> => {
        const url = new URL(`${this.#config.url}/uiam/api/v1/users`);
        url.searchParams.set('user_id', batch.join(','));

        return UiamService.#parseUiamResponse(
          await fetch(url.toString(), {
            method: 'GET',
            headers: {
              'User-Agent': this.#userAgentHeader,
              ...this.#getRequestAuthenticationHeaders(request),
            },
            // @ts-expect-error Undici `fetch` supports `dispatcher` option, see https://github.com/nodejs/undici/pull/1411.
            dispatcher: this.#dispatcher,
          })
        );
      })
    );

    const [fulfilled, failures] = partition(
      results,
      (result): result is PromiseFulfilledResult<ResolvedUsersResponse> =>
        result.status === 'fulfilled'
    );

    const users: ResolvedUsersResponse['users'] = Object.assign(
      {},
      ...fulfilled.map((result) => result.value.users)
    );

    if (failures.length === batches.length) {
      throw failures[0].reason;
    }

    if (failures.length > 0) {
      this.#logger.warn(
        () =>
          `Failed to resolve ${failures.length} of ${batches.length} user batch(es); returning partial results.`
      );
    }

    this.#logger.debug('Successfully resolved users.');
    return { users };
  }

  /**
   * See {@link UiamServicePublic.checkAuthorization}.
   */
  async checkAuthorization(
    request: KibanaRequest,
    checks: UiamAuthorizationCheck[]
  ): Promise<UiamAuthorizationResult> {
    this.#logger.debug(`Attempting to check authorization for ${checks.length} check(s).`);

    const body: UiamCheckAuthorizationRequestBody = { checks };
    const requestOptions: RequestInit & { dispatcher?: Agent } = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': this.#userAgentHeader,
        ...this.#getRequestAuthenticationHeaders(request),
      },
      body: JSON.stringify(body),
      dispatcher: this.#dispatcher,
    };

    try {
      const response: UiamCheckAuthorizationResponse = await UiamService.#parseUiamResponse(
        await fetch(`${this.#config.url}/uiam/api/v1/authorization/_check`, requestOptions)
      );

      this.#logger.debug(`Successfully checked authorization: ${response.decision}.`);
      return {
        permitted: response.decision === 'permit',
        checks: response.checks.map(({ check, decision }) => ({
          ...check,
          permitted: decision === 'permit',
        })),
      };
    } catch (err) {
      this.#logger.error(() => `Failed to check authorization: ${getDetailedErrorMessage(err)}`);

      throw err;
    }
  }

  /**
   * Creates a custom dispatcher for the native `fetch` to use custom TLS connection settings.
   */
  #createFetchDispatcher() {
    const { certificateAuthorities, verificationMode } = this.#config.ssl;

    const readFile = (file: string) => readFileSync(file, 'utf8');

    // Read client certificate and key for mTLS from PEM files.
    const cert = this.#config.ssl.certificate ? readFile(this.#config.ssl.certificate) : undefined;
    const key = this.#config.ssl.key ? readFile(this.#config.ssl.key) : undefined;

    // Read CA certificate(s) from the file paths defined in the config.
    const ca = certificateAuthorities
      ? (Array.isArray(certificateAuthorities)
          ? certificateAuthorities
          : [certificateAuthorities]
        ).map((caPath) => readFile(caPath))
      : undefined;

    // If we don't have any custom TLS settings and the full verification is required, we don't
    // need a custom dispatcher as it's the default `fetch` behavior.
    if (!ca && !cert && !key && verificationMode === 'full') {
      return;
    }

    return new Agent({
      connect: {
        ca,
        cert,
        key,
        // The applications, including Kibana, running inside the MKI cluster should not need access to things like the
        // root CA and should be able to work with the CAs related to that particular cluster. The trust bundle we
        // currently deploy in the Kibana pods includes only the intermediate CA that is scoped to the application
        // cluster. Therefore, we need to allow partial trust chain validation.
        allowPartialTrustChain: true,
        rejectUnauthorized: verificationMode !== 'none',
        // By default, Node.js is checking the server identity to match SAN/CN in certificate.
        ...(verificationMode === 'certificate' ? { checkServerIdentity: () => undefined } : {}),
      },
    });
  }

  /**
   * Parses the UIAM service response as free-form JSON if it's a successful response, otherwise
   * throws a Boom error derived from UIAM's {@link https://github.com/elastic/uiam/blob/main/api/openapi.yaml ErrorDetails}
   * payload (`{ code, message, resource, type }`). The full payload is preserved on
   * `err.output.payload` so downstream loggers pick up the additional context via
   * {@link getDetailedErrorMessage}.
   */
  static async #parseUiamResponse(response: Response) {
    if (response.ok) {
      if (response.status === 204) {
        return;
      }

      return await response.json();
    }

    const payload = await response.json();
    const { code, message, resource, type }: UiamErrorDetails = payload?.error ?? {};

    // Build a compact, greppable summary for log output: `[code/type] message (resource: ...)`.
    const qualifiers: string[] = [];
    if (code) qualifiers.push(code);
    if (type) qualifiers.push(type);
    const prefix = qualifiers.length > 0 ? `[${qualifiers.join('/')}] ` : '';
    const suffix = resource ? ` (resource: ${resource})` : '';
    const summary = `${prefix}${message ?? 'Unknown error'}${suffix}`;

    const err = new Boom.Boom(summary);

    err.output = {
      statusCode: response.status,
      payload,
      headers: Object.fromEntries(response.headers.entries()),
    };

    throw err;
  }

  static #getErrorCode(err: unknown): string | undefined {
    if (!Boom.isBoom(err)) {
      return undefined;
    }

    const payload = err.output?.payload as { error?: UiamErrorDetails } | undefined;
    return payload?.error?.code;
  }

  static #getOAuthTokenExchangeErrorAttributes(err: unknown): {
    oauthErrorType: string;
    oauthErrorCode: string | undefined;
  } {
    if (!Boom.isBoom(err)) {
      return { oauthErrorType: OAUTH_UNKNOWN_ERROR_TYPE, oauthErrorCode: undefined };
    }

    const payload = err.output?.payload as { error?: UiamErrorDetails } | undefined;

    return {
      oauthErrorType: err.data?.oauthErrorType ?? payload?.error?.type ?? OAUTH_UNKNOWN_ERROR_TYPE,
      oauthErrorCode: payload?.error?.code,
    };
  }
}
