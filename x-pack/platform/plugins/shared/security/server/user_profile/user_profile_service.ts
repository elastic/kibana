/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SecurityActivateUserProfileRequest,
  SecurityUserProfile,
} from '@elastic/elasticsearch/lib/api/types';
import pLimit from 'p-limit';

import type { IClusterClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { AuthenticatedPrincipal, AuthenticatedUser } from '@kbn/core-security-common';
import {
  extractApiKeyIdFromAuthzHeader,
  HTTPAuthorizationHeader,
  isUiamBearerCredential,
  isUiamCredential,
} from '@kbn/core-security-server';
import type {
  CheckUserProfilesPrivilegesResponse,
  UserProfileBulkGetParams,
  UserProfileGetCurrentParams,
  UserProfileGetCurrentProfileIdParams,
  UserProfileRequiredPrivileges,
  UserProfileServiceStart,
  UserProfileSuggestParams,
} from '@kbn/security-plugin-types-server';
import type { PublicMethodsOf } from '@kbn/utility-types';

import { getCloudUserProfileId } from './cloud_user_profile_id';
import { ProfileIdCache } from './profile_id_cache';
import {
  createUiamApiKeyProfileIdResolver,
  type UiamApiKeyProfileIdResolver,
} from './uiam_api_key_profile_id_resolver';
import type { UserProfileGrant } from './user_profile_grant';
import type {
  SecurityLicense,
  UserProfile,
  UserProfileData,
  UserProfileWithSecurity,
} from '../../common';
import {
  ELASTIC_CLOUD_SSO_REALM_NAME,
  isMinimallyAuthenticatedUser,
} from '../authentication/providers/base';
import type { AuthorizationServiceSetupInternal } from '../authorization';
import { getDetailedErrorMessage, getErrorStatusCode } from '../errors';
import { securityTelemetry } from '../otel/instrumentation';
import { getPrintableSessionId, type Session } from '../session_management';
import type { UiamServicePublic } from '../uiam';

const KIBANA_DATA_ROOT = 'kibana';
const ACTIVATION_MAX_RETRIES = 10;
const ACTIVATION_RETRY_SCALE_DURATION_MS = 150;
const MAX_SUGGESTIONS_COUNT = 100;
const DEFAULT_SUGGESTIONS_COUNT = 10;
const MIN_SUGGESTIONS_FOR_PRIVILEGES_CHECK = 10;
const BULK_GET_MAX_UIDS_PER_BATCH = 50;
const BULK_GET_MAX_CONCURRENT_BATCH_REQUESTS = 5;
const RUNAS_HEADER = 'es-security-runas-user';

/**
 * The owner of an API key never changes, so the time limit only bounds how long a profile ID stays
 * stale when Elasticsearch links the owner to another profile.
 */
const API_KEY_PROFILE_ID_CACHE_MAX_SIZE = 1000;
const API_KEY_PROFILE_ID_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Each activation also copies the user's current name, email, and roles into the profile. A profile
 * ID for Basic credentials is kept for a short time only, so those changes still reach the profile
 * soon.
 */
const BASIC_PROFILE_ID_CACHE_MAX_SIZE = 1000;
const BASIC_PROFILE_ID_CACHE_TTL_MS = 30 * 1000;

export interface UserProfileServiceStartInternal extends UserProfileServiceStart {
  /**
   * Activates user profile using provided user profile grant.
   * @param grant User profile grant (username/password or access token).
   */
  activate(grant: UserProfileGrant): Promise<UserProfileWithSecurity>;

  /**
   * Updates user preferences by identifier.
   * @param uid User ID
   * @param data Application data to be written (merged with existing data).
   */
  update<D extends UserProfileData>(uid: string, data: D): Promise<void>;

  /**
   * Resolves the profile ID of the user who created the API key a request carries: a Stack key
   * through Elasticsearch, and a UIAM key through UIAM. Unlike `getCurrentProfileId`, it reads only
   * the key, never a session or the user bound to a fake request. The profile ID of a Stack key is
   * kept for later requests with the same key.
   * @param request The request that carries the API key.
   * @returns The profile ID, or `undefined` when the request carries no API key, the key no longer
   *   authenticates or can't read itself, or no user created it.
   * @throws When the lookup fails for any other reason.
   */
  getApiKeyProfileId(request: KibanaRequest): Promise<string | undefined>;
}

export interface UserProfileServiceSetupParams {
  authz: AuthorizationServiceSetupInternal;
  license: SecurityLicense;
}

export interface UserProfileServiceStartParams {
  clusterClient: IClusterClient;
  session: PublicMethodsOf<Session>;
  getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
  getPrincipal: (request: KibanaRequest) => AuthenticatedPrincipal | null;
  /** Only present when UIAM is enabled. */
  uiam?: UiamServicePublic;
}

function parseUserProfile<D extends UserProfileData>(
  rawUserProfile: SecurityUserProfile
): UserProfile<D> {
  return {
    uid: rawUserProfile.uid,
    // Get User Profile API returns `enabled` property, but Suggest User Profile API doesn't since it's assumed that the
    // API returns only enabled profiles. To simplify the API in Kibana we use the same interfaces for user profiles
    // irrespective to the source they are coming from, so we need to "normalize" `enabled` property here.
    enabled: rawUserProfile.enabled ?? true,
    data: rawUserProfile.data?.[KIBANA_DATA_ROOT] ?? {},
    user: {
      username: rawUserProfile.user.username,
      // @elastic/elasticsearch types support `null` values for the `email`, but we don't.
      email: rawUserProfile.user.email ?? undefined,
      // @elastic/elasticsearch types support `null` values for the `full_name`, but we don't.
      full_name: rawUserProfile.user.full_name ?? undefined,
    },
  };
}

function parseUserProfileWithSecurity<D extends UserProfileData>(
  rawUserProfile: SecurityUserProfile
): UserProfileWithSecurity<D> {
  const userProfile = parseUserProfile<D>(rawUserProfile);
  return {
    ...userProfile,
    labels: rawUserProfile.labels?.[KIBANA_DATA_ROOT] ?? {},
    user: {
      ...userProfile.user,
      roles: rawUserProfile.user.roles,
      realm_name: rawUserProfile.user.realm_name,
      realm_domain: rawUserProfile.user.realm_domain,
    },
  };
}

interface GetCurrentTelemetry {
  profileActivationRequired?: boolean;
  apiKeyRetrievalRequired?: boolean;
  fakeRequestProfileResolution?: boolean;
}

interface ResolvedCurrentUserProfileId {
  profileId?: string;
  // Set when `profileId` was derived from a UIAM API key creator or UIAM Bearer user instead of read from a profile,
  // so the profile may not exist yet: `getCurrent` returns `null` for it, as for an Elasticsearch API key without one.
  profileIdIsDerived?: boolean;
  sessionId?: string;
  // Only set when this request activated the profile with Basic credentials, since activation
  // returns the full profile. A profile ID that an earlier activation resolved comes without it.
  // `getCurrent` uses it to avoid a redundant `getUserProfile` re-fetch; `getCurrentProfileId` ignores it.
  activatedProfile?: UserProfileWithSecurity;
  telemetry: GetCurrentTelemetry;
  // Set when a user profile isn't applicable for this request (security disabled, an `es-security-runas-user`
  // proxy header is present, or a non-user Bearer principal) so the caller should return `null` without recording
  // failure telemetry.
  notApplicable?: boolean;
}

export class UserProfileService {
  private authz?: AuthorizationServiceSetupInternal;
  private license?: SecurityLicense;
  private uiamEnabled = false;
  private resolveUiamApiKeyProfileId?: UiamApiKeyProfileIdResolver;
  // UIAM API keys are not kept here, because `UiamService` already keeps their creators.
  private readonly apiKeyProfileIds = new ProfileIdCache({
    max: API_KEY_PROFILE_ID_CACHE_MAX_SIZE,
    ttl: API_KEY_PROFILE_ID_CACHE_TTL_MS,
  });
  private readonly basicProfileIds = new ProfileIdCache({
    max: BASIC_PROFILE_ID_CACHE_MAX_SIZE,
    ttl: BASIC_PROFILE_ID_CACHE_TTL_MS,
  });
  constructor(private readonly logger: Logger) {}

  setup({ authz, license }: UserProfileServiceSetupParams) {
    this.authz = authz;
    this.license = license;
  }

  start({
    clusterClient,
    session,
    getCurrentUser,
    getPrincipal,
    uiam,
  }: UserProfileServiceStartParams) {
    this.uiamEnabled = Boolean(uiam);
    this.resolveUiamApiKeyProfileId =
      uiam &&
      createUiamApiKeyProfileIdResolver({
        uiam,
        clusterClient,
        logger: this.logger,
      });

    return {
      activate: this.activate.bind(this, clusterClient),
      getCurrent: this.getCurrent.bind(this, clusterClient, session, getCurrentUser, getPrincipal),
      getCurrentProfileId: this.getCurrentProfileId.bind(
        this,
        clusterClient,
        session,
        getCurrentUser,
        getPrincipal
      ),
      bulkGet: this.bulkGet.bind(this, clusterClient),
      getApiKeyProfileId: this.getApiKeyProfileId.bind(this, clusterClient),
      update: this.update.bind(this, clusterClient),
      suggest: this.suggest.bind(this, clusterClient),
    } as UserProfileServiceStartInternal;
  }

  /**
   * See {@link UserProfileServiceStartInternal} for documentation.
   */
  private async activate(clusterClient: IClusterClient, grant: UserProfileGrant) {
    this.logger.debug(`Activating user profile via ${grant.type} grant.`);

    const activateRequest: SecurityActivateUserProfileRequest =
      grant.type === 'password'
        ? { grant_type: 'password', username: grant.username, password: grant.password }
        : {
            grant_type: 'access_token',
            access_token: grant.accessToken,
            ...(grant.type === 'uiamAccessToken'
              ? { client_authentication: grant.clientAuthentication }
              : {}),
          };

    // Profile activation is a multistep process that might or might not cause profile document to be created or
    // updated. If Elasticsearch needs to handle multiple profile activation requests for the same user in parallel
    // it can hit document version conflicts and fail (409 status code). In this case it's safe to retry activation
    // request after some time. Most of the Kibana users won't be affected by this issue, but there are edge cases
    // when users can be hit by the conflicts during profile activation, e.g. for PKI or Kerberos authentication when
    // client certificate/ticket changes and multiple requests can trigger profile re-activation at the same time.
    let activationRetriesLeft = ACTIVATION_MAX_RETRIES;
    do {
      try {
        const response = await clusterClient.asInternalUser.security.activateUserProfile({
          ...activateRequest,
        });

        this.logger.debug(`Successfully activated profile for "${response.user.username}".`);

        return parseUserProfileWithSecurity<{}>(response);
      } catch (err) {
        const detailedErrorMessage = getDetailedErrorMessage(err);
        const statusCode = getErrorStatusCode(err);
        // Retry on 409 (conflict) and 503 (service unavailable) errors
        if (statusCode !== 409 && statusCode !== 503) {
          this.logger.error(`Failed to activate user profile: ${detailedErrorMessage}.`);
          throw err;
        }

        activationRetriesLeft--;
        this.logger.error(
          `Failed to activate user profile (retries left: ${activationRetriesLeft}): ${detailedErrorMessage}.`
        );

        if (activationRetriesLeft === 0) {
          throw err;
        }
      }

      await new Promise((resolve) =>
        setTimeout(
          resolve,
          (ACTIVATION_MAX_RETRIES - activationRetriesLeft) * ACTIVATION_RETRY_SCALE_DURATION_MS
        )
      );
    } while (activationRetriesLeft > 0);

    // This should be unreachable code, unless we have a bug in retry handling logic.
    throw new Error('Failed to activate user profile, max retries exceeded.');
  }

  /**
   * Determines the type of authorization from the Authorization header.
   * @param authHeader The Authorization header value
   * @returns The type of authorization ('basic', 'apikey', 'bearer', or null if none match)
   */
  private getAuthHeaderType(
    authHeader: string | string[] | undefined
  ): 'basic' | 'apikey' | 'bearer' | null {
    if (!authHeader || typeof authHeader !== 'string') {
      return null;
    }

    const normalizedHeader = authHeader.trim().toLowerCase();

    if (normalizedHeader.startsWith('basic ')) {
      return 'basic';
    }

    if (normalizedHeader.startsWith('apikey ')) {
      return 'apikey';
    }

    if (normalizedHeader.startsWith('bearer ')) {
      return 'bearer';
    }

    return null;
  }

  /**
   * Retrieves the current user profile ID from a session-authenticated request.
   * @param session Session service instance
   * @param request The HTTP request
   * @returns The profile ID if found, null otherwise
   */
  private async getCurrentUserProfileIdViaSession(
    session: PublicMethodsOf<Session>,
    request: UserProfileGetCurrentParams['request']
  ): Promise<{ profileId?: string; sessionId?: string }> {
    let userSession;
    try {
      userSession = await session.get(request);
    } catch (error) {
      this.logger.error(`Failed to retrieve user session: ${getDetailedErrorMessage(error)}`);
      throw error;
    }

    if (userSession.error) {
      this.logger.debug(`Retrieved user session has error: ${userSession.error.message}`);
      return {
        profileId: undefined,
        sessionId: undefined,
      };
    }

    if (!userSession.value.userProfileId) {
      this.logger.debug(
        `User profile missing from the current session [sid=${getPrintableSessionId(
          userSession.value.sid
        )}].`
      );
    }

    return {
      profileId: userSession.value.userProfileId ?? undefined,
      sessionId: userSession.value.sid,
    };
  }

  /**
   * Retrieves the user profile ID from a Basic auth authenticated request. It activates the
   * profile, unless an activation with the same credentials succeeded a short time before.
   * @param clusterClient The cluster client
   * @param request The HTTP request
   * @returns The profile ID, and the activated profile when this call activated it
   */
  private async getCurrentUserProfileIdViaBasicAuth(
    clusterClient: IClusterClient,
    request: UserProfileGetCurrentParams['request']
  ): Promise<Pick<ResolvedCurrentUserProfileId, 'profileId' | 'activatedProfile'>> {
    const authHeader = request.headers.authorization as string;
    const base64Credentials = authHeader.trim().substring('basic '.length);

    let activatedProfile: UserProfileWithSecurity | undefined;
    const profileId = await this.basicProfileIds.resolve(base64Credentials, {
      lookup: async () => {
        activatedProfile = await this.activateProfileViaBasicAuth(clusterClient, base64Credentials);
        return activatedProfile.uid;
      },
      // An activation checks the password, but a kept profile ID would outlive a changed one, and
      // nothing else checked the credentials of a fake request.
      authenticate: request.isFakeRequest
        ? () => clusterClient.asScoped(request).asCurrentUser.security.authenticate()
        : undefined,
    });

    return { profileId, activatedProfile };
  }

  /**
   * Activates the user profile with Basic credentials.
   * @param clusterClient The cluster client
   * @param base64Credentials The credentials from the Authorization header
   * @returns The activated profile
   */
  private async activateProfileViaBasicAuth(
    clusterClient: IClusterClient,
    base64Credentials: string
  ): Promise<UserProfileWithSecurity> {
    const [username, password] = Buffer.from(base64Credentials, 'base64').toString().split(':');
    if (!username || !password) {
      throw new Error(`Malformed basic credentials in Authorization header.`);
    }

    const activatedProfile = await this.activate(clusterClient, {
      type: 'password',
      username,
      password,
    });

    return activatedProfile;
  }

  /**
   * Retrieves the user profile ID from an API key authenticated request. A UIAM API key is resolved through UIAM, which
   * derives the ID from the key's creator, and any other key by retrieving the API Key itself. A failed lookup is logged
   * and gives no ID.
   * @param clusterClient The cluster client
   * @param request The HTTP request
   * @returns The profile ID if found, and whether it was derived from the creator of a UIAM API key
   */
  private async getCurrentUserProfileIdViaApiKey(
    clusterClient: IClusterClient,
    request: UserProfileGetCurrentParams['request']
  ): Promise<Pick<ResolvedCurrentUserProfileId, 'profileId' | 'profileIdIsDerived'>> {
    const isUiamApiKey = this.isUiamApiKeyRequest(request);
    try {
      return {
        profileId: await this.getApiKeyProfileId(clusterClient, request),
        profileIdIsDerived: isUiamApiKey,
      };
    } catch (error) {
      const message = getDetailedErrorMessage(error);
      this.logger.error(
        isUiamApiKey
          ? `Failed to resolve the creator of a UIAM API key for user profile retrieval: ${message}`
          : `Failed to retrieve API key for user profile retrieval: ${message}`
      );
      return {};
    }
  }

  /**
   * Resolves the user profile ID for a UIAM Bearer-authenticated request. Leaves non-UIAM Bearer
   * tokens and deployments without UIAM unresolved, marks UIAM service account and anonymous
   * principals as not applicable, and derives the ID for `cloud-saml-kibana` users without a
   * security domain.
   */
  private getCurrentUserProfileIdViaBearer(
    getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null,
    getPrincipal: (request: KibanaRequest) => AuthenticatedPrincipal | null,
    request: KibanaRequest
  ): Pick<ResolvedCurrentUserProfileId, 'profileId' | 'profileIdIsDerived' | 'notApplicable'> {
    if (!this.uiamEnabled) {
      return {};
    }

    const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
    if (!authorization || !isUiamBearerCredential(authorization)) {
      return {};
    }

    const principal = getPrincipal(request);
    if (!principal) {
      return {};
    }

    switch (principal.type) {
      case 'service_account':
      case 'anonymous':
        return { notApplicable: true };
      case 'api_key':
        return {};
      case 'user':
        break;
      default: {
        const exhaustiveCheck: never = principal;
        throw new Error(`Unhandled principal type: ${String(exhaustiveCheck)}`);
      }
    }

    if (request.isFakeRequest) {
      return {};
    }

    const user = getCurrentUser(request);
    if (
      !user ||
      isMinimallyAuthenticatedUser(user) ||
      !user.username ||
      user.authentication_realm?.name !== ELASTIC_CLOUD_SSO_REALM_NAME ||
      user.authentication_realm.domain
    ) {
      return {};
    }

    return {
      profileId: getCloudUserProfileId(user.username),
      profileIdIsDerived: true,
    };
  }

  /**
   * See {@link UserProfileServiceStartInternal} for documentation.
   */
  private async getApiKeyProfileId(
    clusterClient: IClusterClient,
    request: KibanaRequest
  ): Promise<string | undefined> {
    // Elasticsearch authenticates UIAM API keys but can't look them up (`with_profile_uid`), so
    // those are resolved through UIAM instead.
    if (this.isUiamApiKeyRequest(request)) {
      return await this.resolveUiamApiKeyProfileId?.(request);
    }

    const id = extractApiKeyIdFromAuthzHeader(request.headers.authorization);
    const credentials = HTTPAuthorizationHeader.parseFromRequest(request)?.credentials;
    if (!id || !credentials) {
      this.logger.debug(`Failed to decode API key ID from Authorization header.`);
      return;
    }

    try {
      return await this.apiKeyProfileIds.resolve(credentials, {
        lookup: () => this.lookUpApiKeyProfileId(clusterClient, request, id),
        // A kept profile ID would outlive a revoked or expired key, and nothing else checked the
        // key of a fake request.
        authenticate: request.isFakeRequest
          ? () => clusterClient.asScoped(request).asCurrentUser.security.authenticate()
          : undefined,
      });
    } catch (error) {
      // A key that no longer authenticates, for example because it was invalidated, has no profile.
      // That is expected for a task that outlives its key, and the task's own calls fail the same way.
      const statusCode = getErrorStatusCode(error);
      if (statusCode === 401) {
        this.logger.debug(`The API key no longer authenticates, cannot retrieve profile id.`);
        return;
      }

      // An API key can always read itself, so this is unexpected. The request itself still works,
      // but without a profile, so it is logged where an operator can see it.
      if (statusCode === 403 || statusCode === 404) {
        this.logger.warn(
          `API key cannot read itself to retrieve its profile id: ${getDetailedErrorMessage(error)}`
        );
        return;
      }
      throw error;
    }
  }

  /**
   * Asks Elasticsearch for the profile ID of the user who created a Stack API key. The key reads
   * itself, so Elasticsearch also authenticates it.
   * @param clusterClient The cluster client
   * @param request The request that carries the API key
   * @param id The ID of the API key
   * @returns The profile ID, or `undefined` when the key or its creator's profile is not found
   */
  private async lookUpApiKeyProfileId(
    clusterClient: IClusterClient,
    request: KibanaRequest,
    id: string
  ): Promise<string | undefined> {
    const { api_keys: apiKeys } = await clusterClient
      .asScoped(request)
      .asCurrentUser.security.getApiKey({ with_profile_uid: true, id });
    if (!apiKeys || apiKeys.length === 0) {
      this.logger.debug(
        `No API keys were returned from query, cannot retrieve associated profile id.`
      );
      return;
    }
    return apiKeys[0].profile_uid;
  }

  /**
   * Whether a request carries a UIAM API key that UIAM can resolve.
   */
  private isUiamApiKeyRequest(request: KibanaRequest) {
    const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
    return (
      !!this.resolveUiamApiKeyProfileId &&
      !!authorization &&
      authorization.scheme.toLowerCase() === 'apikey' &&
      isUiamCredential(authorization)
    );
  }

  private recordGetCurrentSuccess(params: GetCurrentTelemetry) {
    securityTelemetry.recordGetCurrentProfileInvocation({
      profileActivationRequired: params.profileActivationRequired,
      apiKeyRetrievalRequired: params.apiKeyRetrievalRequired,
      fakeRequestProfileResolution: params.fakeRequestProfileResolution,
      outcome: 'success',
    });
  }

  private recordGetCurrentFailure(params: GetCurrentTelemetry) {
    securityTelemetry.recordGetCurrentProfileInvocation({
      profileActivationRequired: params.profileActivationRequired,
      apiKeyRetrievalRequired: params.apiKeyRetrievalRequired,
      fakeRequestProfileResolution: params.fakeRequestProfileResolution,
      outcome: 'failure',
    });
  }

  private recordGetCurrentProfileIdSuccess(params: GetCurrentTelemetry) {
    securityTelemetry.recordGetCurrentProfileIdInvocation({
      profileActivationRequired: params.profileActivationRequired,
      apiKeyRetrievalRequired: params.apiKeyRetrievalRequired,
      fakeRequestProfileResolution: params.fakeRequestProfileResolution,
      outcome: 'success',
    });
  }

  private recordGetCurrentProfileIdFailure(params: GetCurrentTelemetry) {
    securityTelemetry.recordGetCurrentProfileIdInvocation({
      profileActivationRequired: params.profileActivationRequired,
      apiKeyRetrievalRequired: params.apiKeyRetrievalRequired,
      fakeRequestProfileResolution: params.fakeRequestProfileResolution,
      outcome: 'failure',
    });
  }

  /**
   * Resolves the profile identifier of the current user extracted from the specified request, without fetching the
   * full user profile document from Elasticsearch. Shared by {@link getCurrent} and {@link getCurrentProfileId}.
   * @param clusterClient The cluster client
   * @param session Session service instance
   * @param getCurrentUser Function that returns the `AuthenticatedUser` bound to the request, if any
   * @param getPrincipal Function that returns the `AuthenticatedPrincipal` bound to the request, if any
   * @param request The HTTP request
   * @param recordFailure Callback used to record the caller's own failure telemetry. Only invoked when the Basic
   * auth activation step throws, since that's the one path that can fail before a `profileId` is determined.
   */
  private async resolveCurrentUserProfileId(
    clusterClient: IClusterClient,
    session: PublicMethodsOf<Session>,
    getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null,
    getPrincipal: (request: KibanaRequest) => AuthenticatedPrincipal | null,
    request: KibanaRequest,
    recordFailure: (telemetry: GetCurrentTelemetry) => void
  ): Promise<ResolvedCurrentUserProfileId> {
    if (!this.license?.isEnabled()) {
      this.logger.debug(
        'Skipping user profile retrieval: security features are disabled in Elasticsearch.'
      );
      return { telemetry: {}, notApplicable: true };
    }

    // Fake requests carry a bound `profile_uid` instead of an HTTP auth state,
    // so the standard `auth.isAuthenticated === false` gate doesn't apply.
    if (!request.isFakeRequest && request.auth.isAuthenticated === false) {
      throw new Error('Request to get current user profile is not authenticated.');
    }

    let profileId: string | undefined;
    let profileIdIsDerived: boolean | undefined;
    let sessionId: string | undefined;
    let activatedProfile: UserProfileWithSecurity | undefined;
    let profileActivationRequired: boolean | undefined;
    let apiKeyRetrievalRequired: boolean | undefined;
    let fakeRequestProfileResolution: boolean | undefined;

    if (request.isFakeRequest) {
      profileId = getCurrentUser(request)?.profile_uid;
      if (profileId) {
        fakeRequestProfileResolution = true;
        this.logger.debug(`Resolving current user profile directly from profile_uid [fake=true].`);
      }
    }

    if (!profileId && (await session.getSID(request))) {
      this.logger.debug(`Request to get current user profile is authenticated via session.`);
      ({ profileId, sessionId } = await this.getCurrentUserProfileIdViaSession(session, request));
    } else if (!profileId && request.headers[RUNAS_HEADER]) {
      // When a proxy sets `es-security-runas-user`, the Authorization header belongs to the proxy
      // credential (e.g. `elastic`), not the effective user. Activating a profile from those
      // credentials would associate the avatar with the proxy account, not the impersonated user.
      // Return null because a user profile is not applicable in this context.
      this.logger.debug(
        `Skipping user profile retrieval for request with 'es-security-runas-user' header.`
      );
      return { telemetry: {}, notApplicable: true };
    } else if (!profileId) {
      const authType = this.getAuthHeaderType(request.headers.authorization);

      if (authType === 'basic') {
        profileActivationRequired = true;

        this.logger.debug(
          `Request to get current user profile is authenticated via Basic credentials [fake=${!!fakeRequestProfileResolution}].`
        );

        try {
          ({ profileId, activatedProfile } = await this.getCurrentUserProfileIdViaBasicAuth(
            clusterClient,
            request
          ));
        } catch (error) {
          recordFailure({
            profileActivationRequired,
            apiKeyRetrievalRequired,
            fakeRequestProfileResolution,
          });
          this.logger.debug(
            `Failed to resolve profile via basic credentials: ${getDetailedErrorMessage(error)}`
          );
          throw error;
        }
      } else if (authType === 'apikey') {
        apiKeyRetrievalRequired = true;
        this.logger.debug(
          `Request to get current user profile is authenticated via API key [fake=${!!fakeRequestProfileResolution}].`
        );

        ({ profileId, profileIdIsDerived } = await this.getCurrentUserProfileIdViaApiKey(
          clusterClient,
          request
        ));
      } else if (authType === 'bearer') {
        let notApplicable: boolean | undefined;
        ({ profileId, profileIdIsDerived, notApplicable } = this.getCurrentUserProfileIdViaBearer(
          getCurrentUser,
          getPrincipal,
          request
        ));

        if (notApplicable) {
          this.logger.debug(
            `Skipping user profile retrieval for non-user Bearer principal [fake=${!!fakeRequestProfileResolution}].`
          );
          return { telemetry: {}, notApplicable: true };
        }

        this.logger.debug(
          profileId
            ? `Derived user profile id for UIAM Bearer request [fake=${!!fakeRequestProfileResolution}].`
            : `Cannot derive user profile id for Bearer request [fake=${!!fakeRequestProfileResolution}].`
        );
      }
    }

    return {
      profileId,
      profileIdIsDerived,
      sessionId,
      activatedProfile,
      telemetry: {
        profileActivationRequired,
        apiKeyRetrievalRequired,
        fakeRequestProfileResolution,
      },
    };
  }

  /**
   * See {@link UserProfileServiceStart} for documentation.
   */
  private async getCurrent<D extends UserProfileData>(
    clusterClient: IClusterClient,
    session: PublicMethodsOf<Session>,
    getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null,
    getPrincipal: (request: KibanaRequest) => AuthenticatedPrincipal | null,
    { request, dataPath }: UserProfileGetCurrentParams
  ) {
    const resolved = await this.resolveCurrentUserProfileId(
      clusterClient,
      session,
      getCurrentUser,
      getPrincipal,
      request,
      (telemetry) => this.recordGetCurrentFailure(telemetry)
    );

    if (resolved.notApplicable) {
      return null;
    }

    const { profileId, profileIdIsDerived, sessionId, activatedProfile, telemetry } = resolved;

    // It is not possible to select/filter profile data when activating, so unless the dataPath is empty,
    // we will need to re-fetch the profile like in the other cases (session, API key).
    if (activatedProfile && !dataPath) {
      this.recordGetCurrentSuccess(telemetry);
      return activatedProfile;
    }

    if (!profileId) {
      this.recordGetCurrentFailure(telemetry);
      return null;
    }

    const requestDescriptor = sessionId
      ? ` [sid=${getPrintableSessionId(sessionId)}]`
      : ` [fake=${!!telemetry.fakeRequestProfileResolution}]`;

    let body;
    try {
      body = await clusterClient.asInternalUser.security.getUserProfile({
        uid: profileId,
        data: dataPath ? prefixCommaSeparatedValues(dataPath, KIBANA_DATA_ROOT) : undefined,
      });
    } catch (error) {
      this.recordGetCurrentFailure(telemetry);
      this.logger.error(
        `Failed to retrieve user profile for the current user${requestDescriptor}: ${getDetailedErrorMessage(
          error
        )}`
      );
      throw error;
    }

    if (body.profiles.length === 0) {
      this.recordGetCurrentFailure(telemetry);
      if (profileIdIsDerived) {
        this.logger.debug(
          `The user profile for the current user${requestDescriptor} has not been created yet.`
        );
        return null;
      }

      this.logger.error(`The user profile for the current user${requestDescriptor} is not found.`);
      throw new Error(`User profile is not found.`);
    }

    this.recordGetCurrentSuccess(telemetry);
    this.logger.debug(`Returning current user profile.`);
    return parseUserProfileWithSecurity<D>(body.profiles[0]);
  }

  /**
   * See {@link UserProfileServiceStart} for documentation.
   */
  private async getCurrentProfileId(
    clusterClient: IClusterClient,
    session: PublicMethodsOf<Session>,
    getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null,
    getPrincipal: (request: KibanaRequest) => AuthenticatedPrincipal | null,
    { request }: UserProfileGetCurrentProfileIdParams
  ): Promise<string | null> {
    const resolved = await this.resolveCurrentUserProfileId(
      clusterClient,
      session,
      getCurrentUser,
      getPrincipal,
      request,
      (telemetry) => this.recordGetCurrentProfileIdFailure(telemetry)
    );

    if (resolved.notApplicable) {
      return null;
    }

    const { profileId, telemetry } = resolved;
    if (!profileId) {
      this.recordGetCurrentProfileIdFailure(telemetry);
      return null;
    }

    this.recordGetCurrentProfileIdSuccess(telemetry);
    this.logger.debug(`Returning current user profile id.`);
    return profileId;
  }

  /**
   * See {@link UserProfileServiceStart} for documentation.
   */
  private async bulkGet<D extends UserProfileData>(
    clusterClient: IClusterClient,
    { uids, dataPath }: UserProfileBulkGetParams
  ): Promise<Array<UserProfile<D>>> {
    if (uids.size === 0) {
      return [];
    }

    const uidArray = [...uids];

    // Because the Bulk Get User Profile API is a GET there is a limit on how many UIDs we can pass in a single request.
    // To avoid hitting the limit we split UIDs into batches and perform multiple requests if needed
    const batches = [];
    for (let i = 0; i < uidArray.length; i += BULK_GET_MAX_UIDS_PER_BATCH) {
      batches.push(uidArray.slice(i, i + BULK_GET_MAX_UIDS_PER_BATCH));
    }

    try {
      const limit = pLimit(BULK_GET_MAX_CONCURRENT_BATCH_REQUESTS);
      const batchPromises = batches.map((batchUids) => {
        return limit(async () => {
          const body = await clusterClient.asInternalUser.security.getUserProfile({
            uid: batchUids.join(','),
            data: dataPath ? prefixCommaSeparatedValues(dataPath, KIBANA_DATA_ROOT) : undefined,
          });
          return body.profiles.map((rawUserProfile) => parseUserProfile<D>(rawUserProfile));
        });
      });

      const batchResults = await Promise.all(batchPromises);
      return batchResults.flat();
    } catch (error) {
      this.logger.error(`Failed to bulk get user profiles: ${getDetailedErrorMessage(error)}`);
      throw error;
    }
  }

  /**
   * See {@link UserProfileServiceStartInternal} for documentation.
   */
  private async update<D extends UserProfileData>(
    clusterClient: IClusterClient,
    uid: string,
    data: D
  ) {
    try {
      await clusterClient.asInternalUser.security.updateUserProfileData({
        uid,
        data: { [KIBANA_DATA_ROOT]: data },
      });
    } catch (error) {
      this.logger.error(
        `Failed to update user profile [uid=${uid}]: ${getDetailedErrorMessage(error)}`
      );
      throw error;
    }
  }

  /**
   * See {@link UserProfileServiceStart} for documentation.
   */
  private async suggest<D extends UserProfileData>(
    clusterClient: IClusterClient,
    params: UserProfileSuggestParams
  ): Promise<Array<UserProfile<D>>> {
    if (!this.license?.getFeatures().allowUserProfileCollaboration) {
      throw Error("Current license doesn't support user profile collaboration APIs.");
    }

    const { name, hint, size = DEFAULT_SUGGESTIONS_COUNT, dataPath, requiredPrivileges } = params;
    if (size > MAX_SUGGESTIONS_COUNT) {
      throw Error(
        `Can return up to ${MAX_SUGGESTIONS_COUNT} suggestions, but ${size} suggestions were requested.`
      );
    }

    // 1. If privileges are not defined, request as many results as has been requested
    // 2. If privileges are defined, request two times more suggestions than requested to account
    // for the results that don't pass privileges check, but not less than minimal batch size
    // used to perform privileges check (fetching is cheap, privileges check is not).
    const numberOfResultsToRequest =
      (requiredPrivileges?.privileges.kibana.length ?? 0) > 0
        ? Math.max(size * 2, MIN_SUGGESTIONS_FOR_PRIVILEGES_CHECK)
        : size;

    try {
      const body = await clusterClient.asInternalUser.security.suggestUserProfiles({
        name,
        size: numberOfResultsToRequest,
        hint,
        // If fetching data turns out to be a performance bottleneck, we can try to fetch data
        // only for the profiles that pass privileges check as a separate bulkGet request.
        data: dataPath ? prefixCommaSeparatedValues(dataPath, KIBANA_DATA_ROOT) : undefined,
      });

      const filteredProfiles =
        requiredPrivileges && requiredPrivileges?.privileges.kibana.length > 0
          ? await this.filterProfilesByPrivileges(body.profiles, requiredPrivileges, size)
          : body.profiles;
      return filteredProfiles.map((rawProfile) => parseUserProfile<D>(rawProfile));
    } catch (error) {
      this.logger.error(
        `Failed to get user profiles suggestions [name=${name}]: ${getDetailedErrorMessage(error)}`
      );
      throw error;
    }
  }

  private async filterProfilesByPrivileges(
    profilesToFilter: SecurityUserProfile[],
    requiredPrivileges: UserProfileRequiredPrivileges,
    requiredSize: number
  ): Promise<SecurityUserProfile[]> {
    // First try to check privileges for the maximum amount of profiles prioritizing a happy path i.e. first
    // `requiredSize` profiles have all necessary privileges. Otherwise, check privileges for the remaining profiles in
    // reasonably sized batches to optimize network round-trips until we find `requiredSize` profiles with necessary
    // privileges, or we check all returned profiles.
    const filteredProfiles = [];
    while (profilesToFilter.length > 0 && filteredProfiles.length < requiredSize) {
      const profilesBatch: Map<string, SecurityUserProfile> = new Map(
        profilesToFilter
          .splice(
            0,
            Math.max(requiredSize - filteredProfiles.length, MIN_SUGGESTIONS_FOR_PRIVILEGES_CHECK)
          )
          .map((profile) => [profile.uid, profile])
      );

      const profileUidsToFilter = new Set(profilesBatch.keys());
      let response: CheckUserProfilesPrivilegesResponse;
      try {
        response = await this.authz!.checkUserProfilesPrivileges(profileUidsToFilter).atSpace(
          requiredPrivileges.spaceId,
          requiredPrivileges.privileges
        );
      } catch (error) {
        this.logger.error(
          `Failed to check required privileges for the suggested profiles: ${getDetailedErrorMessage(
            error
          )}`
        );
        throw error;
      }

      const unknownUids = [];
      for (const profileUid of response.hasPrivilegeUids) {
        const filteredProfile = profilesBatch.get(profileUid);
        // We check privileges in batches and the batch can have more users than requested. We ignore "excessive" users,
        // but still iterate through entire batch to collect and report all unknown uids.
        if (filteredProfile && filteredProfiles.length < requiredSize) {
          filteredProfiles.push(filteredProfile);
        } else if (!filteredProfile) {
          unknownUids.push(profileUid);
        }
      }

      // Log unknown profile UIDs.
      if (unknownUids.length > 0) {
        this.logger.error(`Privileges check API returned unknown profile UIDs: ${unknownUids}.`);
      }

      // Log profile UIDs and reason for which an error was encountered.
      if (response.errors?.count) {
        const uids = Object.keys(response.errors.details);

        for (const uid of uids) {
          this.logger.error(
            `Privileges check API failed for UID ${uid} because ${response.errors.details[uid].reason}.`
          );
        }
      }
    }

    return filteredProfiles;
  }
}

/**
 * Returns string of comma separated values prefixed with `prefix`.
 * @param str String of comma separated values
 * @param prefix Prefix to use prepend to each value
 */
export function prefixCommaSeparatedValues(str: string, prefix: string) {
  return str
    .split(',')
    .reduce<string[]>((accumulator, value) => {
      const trimmedValue = value.trim();
      if (trimmedValue) {
        accumulator.push(`${prefix}.${trimmedValue}`);
      }
      return accumulator;
    }, [])
    .join(',');
}
