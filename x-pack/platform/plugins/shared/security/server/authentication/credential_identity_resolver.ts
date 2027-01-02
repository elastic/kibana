/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHmac, randomBytes } from 'crypto';
import { LRUCache } from 'lru-cache';

import type { IClusterClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { AuthenticatedPrincipal, AuthenticatedUser } from '@kbn/core-security-common';
import {
  extractApiKeyIdFromAuthzHeader,
  HTTPAuthorizationHeader,
  isUiamBearerCredential,
} from '@kbn/core-security-server';

import { BasicHTTPAuthorizationHeaderCredentials } from './http_authentication';
import { ELASTIC_CLOUD_SSO_REALM_NAME, isMinimallyAuthenticatedUser } from './providers/base';
import type { UserProfileWithSecurity } from '../../common';
import { getDetailedErrorMessage, getErrorStatusCode } from '../errors';
import { isUiamApiKey, type UiamServicePublic } from '../uiam';
import { getCloudUserProfileId } from '../user_profile/cloud_user_profile_id';
import type { UserProfileGrant } from '../user_profile/user_profile_grant';

/**
 * The most credentials the resolver caches an identity for. When the cache is full, the least
 * recently used one goes.
 */
const CACHE_MAX_SIZE = 1000;

/**
 * How long an identity stays cached, counted from the start of its lookup. The user a credential
 * acts for never changes, so the limit only bounds how long a profile ID stays stale when
 * Elasticsearch links the user to another profile.
 */
const CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * The most unsupported schemes the resolver remembers having warned about. Kibana authenticates a
 * request before anything resolves its credentials, so the real number is the few schemes it
 * accepts. The limit only keeps the set small if that ever changes.
 */
const WARNED_SCHEMES_MAX_SIZE = 20;

/**
 * The user that a credential acts for.
 */
export interface CredentialIdentity {
  /**
   * The user that the credential acts for:
   * - for a UIAM API key, the user who created it;
   * - for a UIAM access token, the user that Kibana authenticated it as;
   * - for a Stack API key, its owner;
   * - for Basic credentials, their user.
   *
   * Missing when no user stands behind the credential, which happens only for:
   * - a UIAM API key that another API key or an organization service account created, or whose
   *   creator UIAM does not report;
   * - a UIAM access token of a service account or of an anonymous principal.
   */
  username?: string;
  /** The profile ID of that user. Missing in the same cases as `username`. */
  profileId?: string;
  /**
   * Whether the profile ID was derived from the username instead of read from Elasticsearch, as it
   * is for the users behind UIAM credentials. Elasticsearch creates that profile only when the user
   * first logs in, so a caller that reads the profile treats a missing one as expected.
   */
  profileIdIsDerived?: boolean;
}

/**
 * The identity of a credential that {@link CredentialIdentityResolver.activate} resolved.
 */
export interface ActivatedCredentialIdentity extends CredentialIdentity {
  /** The profile that this call activated, for credentials that resolve through an activation. */
  activatedProfile?: UserProfileWithSecurity;
}

/**
 * The services that the {@link CredentialIdentityResolver} uses to look up identities.
 */
export interface CredentialIdentityResolverOptions {
  clusterClient: IClusterClient;
  /** Activates a user profile, for credentials that resolve through an activation. */
  activate: (grant: UserProfileGrant) => Promise<UserProfileWithSecurity>;
  /** Returns the `AuthenticatedUser` that Kibana bound to the request, if any. */
  getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
  /** Returns the `AuthenticatedPrincipal` that Kibana bound to the request, if any. */
  getPrincipal: (request: KibanaRequest) => AuthenticatedPrincipal | null;
  /** Only present when UIAM is enabled. */
  uiam?: UiamServicePublic;
  logger: Logger;
}

/**
 * How the resolver finds the identity of one credential.
 */
interface CredentialLookup {
  /** Finds the identity, or resolves `undefined` when there is none to cache yet. */
  identity: () => Promise<CredentialIdentity | undefined>;
  /** Activates the profile, for credentials that resolve through an activation. */
  activate?: () => Promise<{ identity: CredentialIdentity; profile: UserProfileWithSecurity }>;
  /**
   * Whether the resolver caches the identity. An identity that Kibana's own authentication of the
   * request already gives costs nothing to find again, so it is not cached.
   */
  cacheable: boolean;
}

/**
 * Resolves the user that the credential of a request acts for, and caches the answer so that later
 * requests with the same credential do not ask again:
 *
 * | Credential        | Lookup                                           | Cached when              |
 * |-------------------|--------------------------------------------------|--------------------------|
 * | UIAM API key      | UIAM reports the creator; the ID is derived      | Always                   |
 * | UIAM access token | The user Kibana authenticated; the ID is derived | Never: nothing to ask    |
 * | Stack API key     | The key reads itself, with its owner's profile   | The owner has a profile  |
 * | Basic             | Elasticsearch activates the profile              | Always                   |
 *
 * Other `Bearer` tokens, such as Elasticsearch access tokens and JWTs, are not supported yet.
 *
 * The resolver maps a credential to the user it acts for. It does not validate the credential:
 * authenticating it is the job of whoever accepts the request. A lookup checks the credential as a
 * side effect, and a credential that no longer authenticates at that point acts for no one. A
 * cached identity is not checked again, so it outlives a revoked key or a changed password, for at
 * most the time an identity stays cached. That is safe, because:
 * - The user a credential acts for never changes, so a cached identity is never wrong about who the
 *   credential belongs to. It can only be out of date about whether the credential still works.
 * - Kibana authenticates an HTTP request before it resolves the identity, so a revoked credential
 *   never gets that far.
 * - A fake request is not authenticated by Kibana, but Elasticsearch authenticates its credential
 *   on every call made with it, so the work it runs fails as soon as it touches Elasticsearch.
 * - The profile ID is not a credential and grants nothing by itself. Object-level security reads it
 *   only to narrow access further, on top of the Kibana feature privileges that callers check with
 *   the request's own credential.
 *
 * Requests that bring a new credential at the same time share one lookup. A lookup that fails, or
 * that finds no identity, is not cached.
 */
export class CredentialIdentityResolver {
  // Each key is an HMAC of the credential, with an HMAC key that exists only in this process. So
  // the cache never holds a credential, and a copy of the cache keys does not let anyone test
  // guesses for a password.
  readonly #hmacKey = randomBytes(32);
  readonly #cache = new LRUCache<string, Promise<CredentialIdentity | undefined>>({
    max: CACHE_MAX_SIZE,
    ttl: CACHE_TTL_MS,
  });
  // OLS resolves the credentials of every request it protects, so an unsupported scheme is warned
  // about once, not on every request.
  readonly #warnedSchemes = new Set<string>();

  constructor(private readonly options: Readonly<CredentialIdentityResolverOptions>) {}

  /**
   * Returns the identity that the credential of a request acts for, from the cache when it can. A
   * cached identity is not checked again: see {@link CredentialIdentityResolver} for why.
   * @param request The request that carries the credential in its `Authorization` header.
   * @returns The identity, or `undefined` when the request carries no supported credential, the
   *   lookup finds that the credential no longer authenticates, the owner of a Stack API key has no
   *   profile yet, or Kibana did not authenticate a UIAM access token as an Elastic Cloud user.
   * @throws When a lookup fails for any other reason.
   */
  async resolve(request: KibanaRequest): Promise<CredentialIdentity | undefined> {
    const target = this.#getTarget(request);
    if (!target) {
      return undefined;
    }

    const { cacheKey, lookup } = target;
    if (!lookup.cacheable) {
      return lookup.identity();
    }

    return this.#unlessUnauthorized(
      async () => await (this.#cache.get(cacheKey) ?? this.#store(cacheKey, lookup.identity()))
    );
  }

  /**
   * Activates the profile of credentials that resolve through an activation, Basic credentials
   * today, and caches the identity it resolves. Only an activation copies the user's current roles
   * and details into the profile, and Elasticsearch checks the privileges of a profile against
   * them, so a caller that returns the profile uses this. Any other credential resolves as with
   * {@link resolve}, because nothing refreshes its profile.
   * @param request The request that carries the credential in its `Authorization` header.
   * @returns The identity, with the activated profile when this call activated one, or `undefined`
   *   in the same cases as {@link resolve}.
   * @throws When the activation or lookup fails for any other reason.
   */
  async activate(request: KibanaRequest): Promise<ActivatedCredentialIdentity | undefined> {
    const target = this.#getTarget(request);
    const activateProfile = target?.lookup.activate;
    if (!target || !activateProfile) {
      return this.resolve(request);
    }

    return this.#unlessUnauthorized(async () => {
      const pending = activateProfile();
      // #store handles a failed lookup, and this call awaits the activation itself below.
      void this.#store(
        target.cacheKey,
        pending.then(({ identity }) => identity)
      );
      const { identity, profile } = await pending;
      return { ...identity, activatedProfile: profile };
    });
  }

  /**
   * Finds how to look up the credential that a request carries, and the key it is cached under.
   * @param request The request that carries the credential.
   * @returns The lookup and the cache key, or `undefined` when the request carries no supported
   *   credential.
   */
  #getTarget(request: KibanaRequest) {
    const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
    const lookup = authorization && this.#getLookup(authorization, request);
    if (!authorization || !lookup) {
      return undefined;
    }

    // The scheme is case-insensitive, and the parsed header keeps it as the client sent it.
    const cacheKey = createHmac('sha256', this.#hmacKey)
      .update(`${authorization.scheme.toLowerCase()} ${authorization.credentials}`)
      .digest('base64url');
    return { cacheKey, lookup };
  }

  /**
   * Chooses the lookup for a credential by its scheme.
   * @param authorization The parsed `Authorization` header of the request.
   * @param request The request that carries the credential.
   * @returns The lookup, or `undefined` for a scheme the resolver does not support.
   */
  #getLookup(
    authorization: HTTPAuthorizationHeader,
    request: KibanaRequest
  ): CredentialLookup | undefined {
    const { uiam } = this.options;
    switch (authorization.scheme.toLowerCase()) {
      case 'apikey':
        // Elasticsearch authenticates UIAM API keys but can't look them up, so UIAM resolves them.
        if (uiam && isUiamApiKey(authorization)) {
          return { identity: () => this.#lookUpUiamApiKey(uiam, request), cacheable: true };
        }
        return { identity: () => this.#lookUpStackApiKey(request), cacheable: true };
      case 'basic':
        return this.#getBasicLookup(authorization.credentials);
      case 'bearer':
        if (uiam && isUiamBearerCredential(authorization)) {
          return {
            identity: async () => this.#getUiamAccessTokenIdentity(request),
            cacheable: false,
          };
        }
        this.options.logger.debug(
          'Cannot resolve the identity of a Bearer token that UIAM did not issue.'
        );
        return undefined;
      default:
        this.#warnUnsupportedScheme(authorization.scheme);
        return undefined;
    }
  }

  /**
   * Warns that the resolver cannot resolve credentials with a scheme, once for each scheme.
   * @param scheme The scheme, as the client sent it.
   */
  #warnUnsupportedScheme(scheme: string) {
    const normalizedScheme = scheme.toLowerCase();
    if (
      this.#warnedSchemes.has(normalizedScheme) ||
      this.#warnedSchemes.size >= WARNED_SCHEMES_MAX_SIZE
    ) {
      this.options.logger.debug(
        `Cannot resolve the identity of credentials with the "${scheme}" scheme.`
      );
      return;
    }

    this.#warnedSchemes.add(normalizedScheme);
    this.options.logger.warn(
      `Cannot resolve the identity of credentials with the "${scheme}" scheme. Later requests with this scheme are logged at debug level.`
    );
  }

  /**
   * Resolves a UIAM API key to the user who created it. UIAM authenticates the key when it reports
   * the creator. The creator of a key never changes, so a key that no user created is cached too.
   * @param uiam The UIAM service.
   * @param request The request that carries the key.
   * @returns The creator and the profile ID derived from them, or an identity without a user.
   */
  async #lookUpUiamApiKey(
    uiam: UiamServicePublic,
    request: KibanaRequest
  ): Promise<CredentialIdentity> {
    const creator = await uiam.getApiKeyCreator(request);
    if (creator?.type !== 'user') {
      return {};
    }

    return {
      username: String(creator.user_id),
      profileId: getCloudUserProfileId(creator.user_id),
      profileIdIsDerived: true,
    };
  }

  /**
   * Resolves a UIAM access token to the user that Kibana authenticated it as, without asking
   * anyone. Elastic Cloud users are not part of a security domain, so their profile ID is derived
   * from the username.
   * @param request The request that carries the token.
   * @returns The user and the profile ID derived from them, an identity without a user for a
   *   service account or an anonymous principal, or `undefined` when Kibana did not authenticate
   *   the request as an Elastic Cloud user: for a fake request, for an API key principal, or for a
   *   user of another realm or of a security domain.
   */
  #getUiamAccessTokenIdentity(request: KibanaRequest): CredentialIdentity | undefined {
    const principal = this.options.getPrincipal(request);
    if (!principal) {
      return undefined;
    }

    switch (principal.type) {
      case 'service_account':
      case 'anonymous':
        return {};
      case 'api_key':
        return undefined;
      case 'user':
        break;
      default: {
        const exhaustiveCheck: never = principal;
        throw new Error(`Unhandled principal type: ${String(exhaustiveCheck)}`);
      }
    }

    // Kibana does not authenticate a fake request, so it carries no user to derive the ID from.
    if (request.isFakeRequest) {
      return undefined;
    }

    const user = this.options.getCurrentUser(request);
    if (
      !user ||
      isMinimallyAuthenticatedUser(user) ||
      !user.username ||
      user.authentication_realm?.name !== ELASTIC_CLOUD_SSO_REALM_NAME ||
      user.authentication_realm.domain
    ) {
      return undefined;
    }

    return {
      username: user.username,
      profileId: getCloudUserProfileId(user.username),
      profileIdIsDerived: true,
    };
  }

  /**
   * Resolves a Stack API key to its owner and their profile. The key reads itself, so
   * Elasticsearch also authenticates it.
   * @param request The request that carries the key.
   * @returns The owner and their profile ID, or `undefined` when the owner has no profile yet
   *   (they get one when they first log in, so the key is looked up again) or the key cannot read
   *   itself.
   */
  async #lookUpStackApiKey(request: KibanaRequest): Promise<CredentialIdentity | undefined> {
    const id = extractApiKeyIdFromAuthzHeader(request.headers.authorization);
    if (!id) {
      this.options.logger.warn(`Failed to decode API key ID from Authorization header.`);
      return undefined;
    }

    try {
      const { api_keys: apiKeys } = await this.options.clusterClient
        .asScoped(request)
        .asCurrentUser.security.getApiKey({
          id,
          with_profile_uid: true,
          filter_path: ['api_keys.username', 'api_keys.profile_uid'],
        });
      const [apiKey] = apiKeys ?? [];
      return apiKey?.profile_uid
        ? { username: apiKey.username, profileId: apiKey.profile_uid }
        : undefined;
    } catch (error) {
      // An API key can always read itself, so this is unexpected. The request itself still works,
      // but without an identity, so it is logged where an operator can see it.
      const statusCode = getErrorStatusCode(error);
      if (statusCode === 403 || statusCode === 404) {
        this.options.logger.warn(
          `API key cannot read itself to resolve its identity: ${getDetailedErrorMessage(error)}`
        );
        return undefined;
      }
      throw error;
    }
  }

  /**
   * Builds the lookup for Basic credentials, which resolve through a profile activation. The
   * activation checks the password.
   * @param credentials The credentials from the `Authorization` header, without the scheme.
   * @returns The lookup, which activates the profile with a password grant.
   * @throws When the credentials are malformed.
   */
  #getBasicLookup(credentials: string): CredentialLookup {
    const activate = async () => {
      const { username, password } =
        BasicHTTPAuthorizationHeaderCredentials.parseFromCredentials(credentials);
      if (!username || !password) {
        throw new Error(`Malformed basic credentials in Authorization header.`);
      }

      const profile = await this.options.activate({ type: 'password', username, password });
      return { identity: { username, profileId: profile.uid }, profile };
    };
    return { activate, identity: async () => (await activate()).identity, cacheable: true };
  }

  /**
   * Caches a lookup, so that concurrent and later requests share it, unless it fails or finds no
   * identity.
   * @param cacheKey The key the lookup is cached under.
   * @param lookup The lookup.
   * @returns The lookup.
   */
  #store(cacheKey: string, lookup: Promise<CredentialIdentity | undefined>) {
    this.#cache.set(cacheKey, lookup);
    lookup.then(
      (identity) => identity === undefined && this.#evict(cacheKey, lookup),
      () => this.#evict(cacheKey, lookup)
    );
    return lookup;
  }

  #evict(cacheKey: string, lookup: Promise<CredentialIdentity | undefined>) {
    // A newer lookup can replace this one while it runs. The newer lookup stays.
    if (this.#cache.peek(cacheKey) === lookup) {
      this.#cache.delete(cacheKey);
    }
  }

  /**
   * Runs a lookup, and resolves no identity when the credential no longer authenticates. A task
   * can outlive its credential, and its own calls fail the same way.
   * @param lookUp The lookup to run.
   * @returns What the lookup returns, or `undefined` for a credential that no longer
   *   authenticates.
   * @throws What the lookup throws for any other reason.
   */
  async #unlessUnauthorized<T>(lookUp: () => Promise<T>): Promise<T | undefined> {
    try {
      return await lookUp();
    } catch (error) {
      if (getErrorStatusCode(error) === 401) {
        this.options.logger.debug(`The credential no longer authenticates, so it has no identity.`);
        return undefined;
      }
      throw error;
    }
  }
}
