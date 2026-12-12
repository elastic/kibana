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

import type {
  GetAuthHeaders,
  Headers,
  IClusterClient,
  KibanaRequest,
  Logger,
} from '@kbn/core/server';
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
   * the key, never a session or the user bound to a fake request.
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
  getAuthHeaders: GetAuthHeaders;
  /** Only present when UIAM is enabled. */
  uiam?: UiamServicePublic;
}

interface UserProfileResolutionDeps {
  readonly clusterClient: IClusterClient;
  readonly session: PublicMethodsOf<Session>;
  readonly getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
  readonly getPrincipal: (request: KibanaRequest) => AuthenticatedPrincipal | null;
  readonly getAuthHeaders: GetAuthHeaders;
  readonly uiam?: UiamServicePublic;
  readonly uiamBearerActivations: WeakMap<Headers, Promise<UserProfileWithSecurity>>;
}

type AuthHeaderType = 'basic' | 'apikey' | 'bearer';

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

type ResolvedCurrentUserProfileId =
  | { readonly status: 'not_applicable' }
  | { readonly status: 'missing'; readonly telemetry: GetCurrentTelemetry }
  | {
      readonly status: 'resolved';
      readonly profileId: string;
      // Set when `profileId` was derived from the creator of a UIAM API key instead of read from a profile, so the
      // profile may not exist yet: `getCurrent` returns `null` for it, as for an Elasticsearch API key without one.
      readonly profileIdIsDerived?: boolean;
      readonly sessionId?: string;
      readonly activatedProfile?: UserProfileWithSecurity;
      readonly telemetry: GetCurrentTelemetry;
    }
  | {
      readonly status: 'failed';
      readonly error: unknown;
      readonly telemetry: GetCurrentTelemetry;
    };

export class UserProfileService {
  private authz?: AuthorizationServiceSetupInternal;
  private license?: SecurityLicense;
  private resolveUiamApiKeyProfileId?: UiamApiKeyProfileIdResolver;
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
    getAuthHeaders,
    uiam,
  }: UserProfileServiceStartParams) {
    this.resolveUiamApiKeyProfileId =
      uiam &&
      createUiamApiKeyProfileIdResolver({
        uiam,
        clusterClient,
        logger: this.logger,
      });

    const resolutionDeps: UserProfileResolutionDeps = {
      clusterClient,
      session,
      getCurrentUser,
      getPrincipal,
      getAuthHeaders,
      uiam,
      uiamBearerActivations: new WeakMap(),
    };

    return {
      activate: this.activate.bind(this, clusterClient),
      getCurrent: this.getCurrent.bind(this, resolutionDeps),
      getCurrentProfileId: this.getCurrentProfileId.bind(this, resolutionDeps),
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

  private getAuthHeaderType(authHeader: string | string[] | undefined): AuthHeaderType | null {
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
   * Activates the user profile from a Basic auth authenticated request.
   * @param clusterClient The cluster client
   * @param request The HTTP request
   * @returns The activated profile
   */
  private async activateProfileViaBasicAuth(
    clusterClient: IClusterClient,
    request: UserProfileGetCurrentParams['request']
  ): Promise<UserProfileWithSecurity> {
    const authHeader = request.headers.authorization as string;
    const base64Credentials = authHeader.trim().substring('basic '.length);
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
  ): Promise<{ profileId?: string; profileIdIsDerived?: boolean }> {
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
    if (!id) {
      this.logger.debug(`Failed to decode API key ID from Authorization header.`);
      return;
    }

    try {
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

  private async resolveCurrentUserProfileId(
    deps: UserProfileResolutionDeps,
    request: KibanaRequest
  ): Promise<ResolvedCurrentUserProfileId> {
    if (!this.license?.isEnabled()) {
      this.logger.debug(
        'Skipping user profile retrieval: security features are disabled in Elasticsearch.'
      );
      return { status: 'not_applicable' };
    }

    // Fake requests carry a bound `profile_uid` instead of an HTTP auth state,
    // so the standard `auth.isAuthenticated === false` gate doesn't apply.
    if (!request.isFakeRequest && request.auth.isAuthenticated === false) {
      throw new Error('Request to get current user profile is not authenticated.');
    }

    if (request.isFakeRequest) {
      const profileId = deps.getCurrentUser(request)?.profile_uid;
      if (profileId) {
        this.logger.debug(`Resolving current user profile directly from profile_uid [fake=true].`);
        return {
          status: 'resolved',
          profileId,
          telemetry: { fakeRequestProfileResolution: true },
        };
      }
    }

    if (await deps.session.getSID(request)) {
      this.logger.debug(`Request to get current user profile is authenticated via session.`);
      const { profileId, sessionId } = await this.getCurrentUserProfileIdViaSession(
        deps.session,
        request
      );
      if (!profileId) {
        return { status: 'missing', telemetry: {} };
      }
      return { status: 'resolved', profileId, sessionId, telemetry: {} };
    }

    if (request.headers[RUNAS_HEADER]) {
      // When a proxy sets `es-security-runas-user`, the Authorization header belongs to the proxy
      // credential (e.g. `elastic`), not the effective user. Activating a profile from those
      // credentials would associate the avatar with the proxy account, not the impersonated user.
      // Return null because a user profile is not applicable in this context.
      this.logger.debug(
        `Skipping user profile retrieval for request with 'es-security-runas-user' header.`
      );
      return { status: 'not_applicable' };
    }

    const authType = this.getAuthHeaderType(request.headers.authorization);

    switch (authType) {
      case 'basic': {
        const telemetry: GetCurrentTelemetry = { profileActivationRequired: true };
        this.logger.debug(
          `Request to get current user profile is authenticated via Basic credentials [fake=${request.isFakeRequest}].`
        );

        try {
          const activatedProfile = await this.activateProfileViaBasicAuth(
            deps.clusterClient,
            request
          );
          return {
            status: 'resolved',
            profileId: activatedProfile.uid,
            activatedProfile,
            telemetry,
          };
        } catch (error) {
          this.logger.debug(
            `Failed to activate profile via basic credentials: ${getDetailedErrorMessage(error)}`
          );
          return { status: 'failed', error, telemetry };
        }
      }
      case 'apikey': {
        const telemetry: GetCurrentTelemetry = { apiKeyRetrievalRequired: true };
        this.logger.debug(
          `Request to get current user profile is authenticated via API key [fake=${request.isFakeRequest}].`
        );

        const { profileId, profileIdIsDerived } = await this.getCurrentUserProfileIdViaApiKey(
          deps.clusterClient,
          request
        );
        if (!profileId) {
          return { status: 'missing', telemetry };
        }
        return { status: 'resolved', profileId, profileIdIsDerived, telemetry };
      }
      case 'bearer':
        return this.resolveCurrentUserProfileIdViaBearer(deps, request);
      case null:
        return { status: 'missing', telemetry: {} };
      default: {
        const exhaustiveCheck: never = authType;
        return exhaustiveCheck;
      }
    }
  }

  private async resolveCurrentUserProfileIdViaBearer(
    deps: UserProfileResolutionDeps,
    request: KibanaRequest
  ): Promise<ResolvedCurrentUserProfileId> {
    const principal = deps.getPrincipal(request);
    if (!principal) {
      return { status: 'missing', telemetry: {} };
    }

    switch (principal.type) {
      case 'service_account':
      case 'anonymous':
        this.logger.debug(
          `Skipping user profile retrieval for '${principal.type}' principal authenticated via Bearer token.`
        );
        return { status: 'not_applicable' };
      case 'api_key':
        return { status: 'missing', telemetry: {} };
      case 'user':
        break;
      default: {
        const exhaustiveCheck: never = principal;
        return exhaustiveCheck;
      }
    }

    const { uiam } = deps;
    if (!uiam) {
      return { status: 'missing', telemetry: {} };
    }

    const authHeaders = deps.getAuthHeaders(request) ?? request.headers;
    const authorization = HTTPAuthorizationHeader.parseFromRequest({ headers: authHeaders });
    if (!authorization || !isUiamBearerCredential(authorization)) {
      return { status: 'missing', telemetry: {} };
    }

    const telemetry: GetCurrentTelemetry = { profileActivationRequired: true };
    this.logger.debug(
      `Request to get current user profile is authenticated via UIAM Bearer token [fake=${request.isFakeRequest}].`
    );

    try {
      const activatedProfile = await this.activateProfileViaUiamBearer(
        deps,
        uiam,
        authHeaders,
        authorization.credentials
      );
      return {
        status: 'resolved',
        profileId: activatedProfile.uid,
        activatedProfile,
        telemetry,
      };
    } catch (error) {
      this.logger.debug(
        `Failed to activate profile via UIAM Bearer token: ${getDetailedErrorMessage(error)}`
      );
      return { status: 'failed', error, telemetry };
    }
  }

  private activateProfileViaUiamBearer(
    deps: UserProfileResolutionDeps,
    uiam: UiamServicePublic,
    authHeaders: Headers,
    accessToken: string
  ): Promise<UserProfileWithSecurity> {
    const cached = deps.uiamBearerActivations.get(authHeaders);
    if (cached) {
      return cached;
    }

    const clientAuthentication = uiam.getClientAuthentication({ headers: authHeaders });
    const activation = this.activate(deps.clusterClient, {
      type: 'uiamAccessToken',
      accessToken,
      clientAuthentication,
    });
    deps.uiamBearerActivations.set(authHeaders, activation);
    activation.catch(() => {
      if (deps.uiamBearerActivations.get(authHeaders) === activation) {
        deps.uiamBearerActivations.delete(authHeaders);
      }
    });
    return activation;
  }

  /**
   * See {@link UserProfileServiceStart} for documentation.
   */
  private async getCurrent<D extends UserProfileData>(
    deps: UserProfileResolutionDeps,
    { request, dataPath }: UserProfileGetCurrentParams
  ) {
    const resolved = await this.resolveCurrentUserProfileId(deps, request);

    switch (resolved.status) {
      case 'not_applicable':
        return null;
      case 'missing':
        this.recordGetCurrentFailure(resolved.telemetry);
        return null;
      case 'failed':
        this.recordGetCurrentFailure(resolved.telemetry);
        throw resolved.error;
      case 'resolved':
        break;
      default: {
        const exhaustiveCheck: never = resolved;
        return exhaustiveCheck;
      }
    }

    const { profileId, profileIdIsDerived, sessionId, activatedProfile, telemetry } = resolved;

    // It is not possible to select/filter profile data when activating, so unless the dataPath is empty,
    // we will need to re-fetch the profile like in the other cases (session, API key).
    if (activatedProfile && !dataPath) {
      this.recordGetCurrentSuccess(telemetry);
      return activatedProfile;
    }

    const requestDescriptor = sessionId
      ? ` [sid=${getPrintableSessionId(sessionId)}]`
      : ` [fake=${!!telemetry.fakeRequestProfileResolution}]`;

    let body;
    try {
      body = await deps.clusterClient.asInternalUser.security.getUserProfile({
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
    deps: UserProfileResolutionDeps,
    { request }: UserProfileGetCurrentProfileIdParams
  ): Promise<string | null> {
    const resolved = await this.resolveCurrentUserProfileId(deps, request);

    switch (resolved.status) {
      case 'not_applicable':
        return null;
      case 'missing':
        this.recordGetCurrentProfileIdFailure(resolved.telemetry);
        return null;
      case 'failed':
        this.recordGetCurrentProfileIdFailure(resolved.telemetry);
        throw resolved.error;
      case 'resolved':
        this.recordGetCurrentProfileIdSuccess(resolved.telemetry);
        this.logger.debug(`Returning current user profile id.`);
        return resolved.profileId;
      default: {
        const exhaustiveCheck: never = resolved;
        return exhaustiveCheck;
      }
    }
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
