/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import moment from 'moment';

import type { AuthenticatedUser, KibanaRequest, Logger } from '@kbn/core/server';
import type { AuthenticatedPrincipal } from '@kbn/core-security-common';
import { getAuthenticatedPrincipal } from '@kbn/core-security-common';
import type {
  CreateServiceAccountServerParams,
  ServiceAccount,
  ServiceAccountSummary,
} from '@kbn/core-security-server';
import { HTTPAuthorizationHeader, UIAM_ERROR_CODES } from '@kbn/core-security-server';
import type {
  AuditLogger,
  AuditServiceSetup,
  CheckPrivilegesWithRequest,
} from '@kbn/security-plugin-types-server';
import { lazySchema, z } from '@kbn/zod';

import { buildAssumableBy } from './assumable_by';
import { ensureClusterPrivilege } from './cluster_privilege';
import { parseCreateServiceAccountParams } from './create_params';
import { ServiceAccountCredentialRefusedError } from './credential_refused_error';
import { toDescriptionField } from './description_field';
import { ServiceAccountExchangeRefusedError } from './exchange_refused_error';
import type {
  CreateServiceAccountFakeRequestParams,
  ServiceAccountMintedToken,
} from './fake_requests';
import { SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS, ServiceAccountFakeRequests } from './fake_requests';
import { getOperationErrorType, serviceAccountsMetrics } from './metrics';
import { getPlatformAssumerServiceAccountIds } from './platform_assumers';
import { buildRoleAssignments, readApplicationRoles } from './role_assignments';
import { ServiceAccountTokenExchangeError } from './token_exchange_error';
import type {
  CloudProjectContext,
  ListServiceAccountsParams,
  ServiceAccountLookup,
  ServiceAccountsBackend,
} from './types';
import { UIAM_SERVICE_ACCOUNT_ROLE_LIMITS } from './uiam_role_limits';
import type { SecurityLicense } from '../../common';
import type {
  DeleteServiceAccountResponse,
  ListServiceAccountsResponse,
  ServiceAccountDirectoryCreator,
  ServiceAccountDirectoryEntry,
} from '../../common/service_accounts';
import {
  SERVICE_ACCOUNT_LIST_MAX_PAGE_SIZE,
  SERVICE_ACCOUNT_MAX_STRING_FIELD_LENGTH,
  SERVICE_ACCOUNT_TOKEN_MAX_LENGTH,
} from '../../common/service_accounts';
import { ServiceAccountAuditAction, serviceAccountAuditEvent } from '../audit';
import { getDetailedErrorMessage } from '../errors';
import {
  assertUiamCredential,
  getUiamAuthorizationHeaderFromRequest,
  isExternalApiKey,
  type UiamServiceAccount,
  type UiamServiceAccountCreator,
  type UiamServiceAccountDetails,
  type UiamServicePublic,
} from '../uiam';

/**
 * UIAM identifies a user by the numeric id that is also their Kibana username on serverless, so
 * the id maps straight onto the binder's `username`. That id is all the binder can say, which is
 * why the creator's own name comes along as `displayName`: nothing downstream could resolve it
 * from the id. UIAM names an API key by its description, and does not say who owns it.
 */
const toCreatedBy = (creator: UiamServiceAccountCreator): ServiceAccountDirectoryCreator => {
  if (creator.type === 'user') {
    const displayName = [creator.first_name, creator.last_name].filter(Boolean).join(' ');
    return { type: 'user', username: creator.id, ...(displayName ? { displayName } : {}) };
  }

  return {
    type: 'api_key',
    apiKeyId: creator.id,
    variant: 'uiam',
    ...(creator.description ? { apiKeyName: creator.description } : {}),
  };
};

/**
 * Narrows a UIAM account to the directory entry. UIAM has no disabled state, so `enabled` is a
 * constant.
 *
 * So is `assumable`, for a different reason: UIAM authorizes both reads against the account's
 * `assumable_by` policy and will not report an account this project cannot assume. Anything that
 * reaches this function is assumable by definition, which is why the policy itself is left
 * unparsed rather than re-checked here.
 */
const toDirectoryEntry = (
  cloudProjectContext: CloudProjectContext,
  { id, name, description, role_assignments: roleAssignments, creator }: UiamServiceAccountDetails
): ServiceAccountDirectoryEntry => ({
  id,
  // UIAM has one name. It is both `name` and `fullName` here, so readers of either keep working.
  name,
  fullName: name,
  roles: readApplicationRoles(cloudProjectContext, roleAssignments),
  ...toDescriptionField(description),
  enabled: true,
  assumable: true,
  createdBy: toCreatedBy(creator),
});

/**
 * Validates the token exchange payload UIAM returns, so that a shape change fails loudly here
 * rather than leaking partially-undefined objects to consumers. Verified against image
 * `docker.elastic.co/cloud-ci/uiam:git-a67a2f75a615`, whose exchange response carries `token`
 * plus an `expires_in` ISO-8601 duration (currently `PT5M`). The duration is advisory and read
 * leniently, so a change to its type or format can never fail an exchange: a token whose lifetime
 * is unknown falls back to age-based refresh ahead of a self call.
 */
const exchangeTokenResponseSchema = lazySchema(() =>
  z.object({
    // codeql[js/kibana/unbounded-string-in-schema] upstream response — not caller-controlled input
    token: z.string().min(1).max(SERVICE_ACCOUNT_TOKEN_MAX_LENGTH),
    expires_in: z.unknown().optional(),
  })
);

/**
 * Reads an ISO-8601 duration such as `PT5M` in milliseconds, or `undefined` for anything else.
 * Bare numbers are refused rather than guessed at: `moment` reads `"300"` as 300 milliseconds.
 */
const parseIsoDurationMs = (value: unknown): number | undefined => {
  if (typeof value !== 'string' || value.length > 64 || !value.startsWith('P')) {
    return undefined;
  }

  const durationMs = moment.duration(value).asMilliseconds();
  return Number.isFinite(durationMs) && durationMs > 0 ? durationMs : undefined;
};

const uiamErrorResponseSchema = z.object({
  error: z.object({ code: z.string().max(SERVICE_ACCOUNT_MAX_STRING_FIELD_LENGTH) }),
});

/**
 * UIAM refusals of a create request that are the caller's to fix, keyed by UIAM error code and
 * reworded for them: the upstream messages are written for UIAM's own clients.
 *
 * The first one never fires because of the roles that were requested. Kibana always sends at
 * least one application role, so the only branch of UIAM's check that can trip is the creator
 * resolving to no application roles in the organization. A user who asks for more than they hold
 * gets a 200 and is limited at runtime instead.
 */
const CREATE_REFUSALS: Record<string, string> = {
  [UIAM_ERROR_CODES.CREATE_SA_RESULTS_IN_NO_PRIVS]:
    'your credential grants no application roles in this organization. An account is limited to ' +
    "the privileges of both its own roles and its creator's, so it would have none",
  [UIAM_ERROR_CODES.ALREADY_DOWNSCOPED]:
    'the credential making this request is itself downscoped, and an account cannot be downscoped ' +
    'twice. Make the request from a user session',
  [UIAM_ERROR_CODES.SA_SERVICE_ACCOUNT_NOT_SUPPORTED]:
    'a service account cannot create service accounts. Make the request from a user session',
};

export interface UiamServiceAccountsOptions {
  logger: Logger;
  requestLifetimeMs: number;
  license: SecurityLicense;
  uiam: UiamServicePublic;
  checkPrivilegesWithRequest: CheckPrivilegesWithRequest;
  audit: AuditServiceSetup;
  cloudProjectContext: CloudProjectContext;
  getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
}

export class UiamServiceAccounts implements ServiceAccountsBackend {
  readonly type = 'uiam';

  private readonly logger: Logger;
  private readonly license: SecurityLicense;
  private readonly uiam: UiamServicePublic;
  private readonly checkPrivilegesWithRequest: CheckPrivilegesWithRequest;
  private readonly audit: AuditServiceSetup;
  private readonly cloudProjectContext: CloudProjectContext;
  private readonly getCurrentUser: UiamServiceAccountsOptions['getCurrentUser'];
  private readonly fakeRequests: ServiceAccountFakeRequests;

  constructor({
    logger,
    requestLifetimeMs,
    license,
    uiam,
    checkPrivilegesWithRequest,
    audit,
    cloudProjectContext,
    getCurrentUser,
  }: UiamServiceAccountsOptions) {
    this.logger = logger;
    this.license = license;
    this.uiam = uiam;
    this.checkPrivilegesWithRequest = checkPrivilegesWithRequest;
    this.audit = audit;
    this.cloudProjectContext = cloudProjectContext;
    this.getCurrentUser = getCurrentUser;
    this.fakeRequests = new ServiceAccountFakeRequests(
      logger,
      // `boundAt` is not consulted: UIAM issues a new id on every create, so a binding can never
      // name a later account than the one it was made for.
      (serviceAccountId, { trigger }) =>
        serviceAccountsMetrics.measureTokenExchange({ backend: this.type, trigger }, () =>
          this.exchangeToken(serviceAccountId)
        ),
      requestLifetimeMs,
      this.type
    );
  }

  async create(
    request: KibanaRequest,
    params: CreateServiceAccountServerParams
  ): Promise<ServiceAccount> {
    const auditLogger = this.audit.asScoped(request);
    try {
      const account = await this.createAccount(request, params, auditLogger);
      serviceAccountsMetrics.recordOperation({ operation: 'create', backend: this.type });
      return account;
    } catch (e) {
      // An authorization refusal is the one failure audited. `createAccount` logs it, and the
      // success event, where the validated parameters are in scope.
      serviceAccountsMetrics.recordOperation({
        operation: 'create',
        backend: this.type,
        errorType: getOperationErrorType(e),
      });
      throw e;
    }
  }

  /** `auditLogger` records the created account, or an authorization refusal. */
  private async createAccount(
    request: KibanaRequest,
    params: CreateServiceAccountServerParams,
    auditLogger: AuditLogger
  ): Promise<ServiceAccount> {
    if (!this.license.isEnabled()) {
      throw Boom.forbidden(
        'Cannot create a service account: security features are disabled in Elasticsearch'
      );
    }

    const {
      name: requestedName,
      fullName: requestedFullName,
      roles,
      description,
      platformAssumers,
    } = parseCreateServiceAccountParams(params, UIAM_SERVICE_ACCOUNT_ROLE_LIMITS);
    // The parameters carry at least one of the two. UIAM has only one name, so the display name
    // wins, and a caller that passed only `name` gets that.
    const fullName = requestedFullName ?? requestedName;
    if (fullName === undefined) {
      throw Boom.badRequest('Cannot create a service account: `fullName` or `name` is required');
    }

    const authorization = getUiamAuthorizationHeaderFromRequest(request);

    await ensureClusterPrivilege({
      request,
      checkPrivilegesWithRequest: this.checkPrivilegesWithRequest,
      logger: this.logger,
      privilege: 'manage_security',
      action: 'create a service account',
      onRefused: (error) =>
        auditLogger.log(
          serviceAccountAuditEvent({
            action: ServiceAccountAuditAction.CREATE,
            serviceAccount: { name: fullName },
            platformAssumers,
            error,
          })
        ),
    });

    this.logger.debug('Attempting to create a service account');

    let result: UiamServiceAccount;
    try {
      result = await this.uiam.createServiceAccount(
        authorization,
        {
          organization_id: this.cloudProjectContext.organizationId,
          name: fullName,
          ...toDescriptionField(description),
          project_type: this.cloudProjectContext.projectType,
          project_id: this.cloudProjectContext.projectId,
          role_assignments: buildRoleAssignments(this.cloudProjectContext, roles),
          assumable_by: buildAssumableBy({
            ...this.cloudProjectContext,
            platformServiceAccountIds: getPlatformAssumerServiceAccountIds(platformAssumers ?? []),
          }),
        },
        // External API keys must not carry client authentication (`null`); everything else is
        // vouched for with Kibana's own shared secret.
        isExternalApiKey(this.getCurrentUser(request)) ? null : undefined
      );
    } catch (e) {
      this.logger.error(
        `Failed to create service account [${fullName}]: ${getDetailedErrorMessage(e)}`
      );
      throw getNameConflict(fullName, e) ?? getCreateRefusal(e) ?? e;
    }

    // By this point the account exists, so the response is taken as typed rather than re-checked:
    // refusing to report an account Kibana just created would leave the audit event, and the
    // caller, describing a failure that did not happen. The roles are echoed from the request
    // rather than read back. UIAM stores them as sent, and the directory reads the same roles out
    // of its role assignments on list and get.
    auditLogger.log(
      serviceAccountAuditEvent({
        action: ServiceAccountAuditAction.CREATE,
        serviceAccount: { id: result.id, name: result.name },
        platformAssumers,
      })
    );

    return {
      id: result.id,
      name: result.name,
      fullName: result.name,
      roles,
      ...toDescriptionField(result.description),
    };
  }

  async list(
    request: KibanaRequest,
    { limit = SERVICE_ACCOUNT_LIST_MAX_PAGE_SIZE, after }: ListServiceAccountsParams = {}
  ): Promise<ListServiceAccountsResponse> {
    if (!this.license.isEnabled()) {
      throw Boom.forbidden(
        'Cannot list service accounts: security features are disabled in Elasticsearch'
      );
    }

    await ensureClusterPrivilege({
      request,
      checkPrivilegesWithRequest: this.checkPrivilegesWithRequest,
      logger: this.logger,
      privilege: 'manage_security',
      action: 'list service accounts',
    });

    this.logger.debug('Attempting to list service accounts');

    try {
      const { service_accounts: accounts, next_page: nextPage } =
        await this.uiam.listServiceAccounts({
          limit,
          // Forwarded unchecked: the cursor's shape is UIAM's, not Kibana's. UIAM validates it as
          // an id of 1 to 100 characters and answers a bad one with its own 400, which
          // `#parseUiamResponse` turns into the Boom this method propagates.
          ...(after !== undefined ? { after } : {}),
        });

      const serviceAccounts = accounts.map((account) =>
        toDirectoryEntry(this.cloudProjectContext, account)
      );

      return {
        serviceAccounts,
        ...(nextPage !== undefined ? { nextPage } : {}),
      };
    } catch (e) {
      this.logger.error(`Failed to list service accounts: ${getDetailedErrorMessage(e)}`);
      throw e;
    }
  }

  async lookupAccountAsInternalUser(
    id: string,
    { signal }: { signal?: AbortSignal }
  ): Promise<ServiceAccountLookup> {
    try {
      const account = await this.readAccountAsInternalUser(id, { signal });
      return account ? { status: 'present' } : { status: 'missing' };
    } catch (e) {
      this.logger.debug(`Unable to look up service account [${id}]: ${getDetailedErrorMessage(e)}`);
      return { status: 'unknown' };
    }
  }

  async get(request: KibanaRequest, id: string): Promise<ServiceAccountDirectoryEntry> {
    if (!this.license.isEnabled()) {
      throw Boom.forbidden(
        'Cannot get a service account: security features are disabled in Elasticsearch'
      );
    }

    await ensureClusterPrivilege({
      request,
      checkPrivilegesWithRequest: this.checkPrivilegesWithRequest,
      logger: this.logger,
      privilege: 'manage_security',
      action: 'get a service account',
    });

    this.logger.debug(`Attempting to get service account ${id}`);

    let account: UiamServiceAccountDetails | null;
    try {
      account = await this.uiam.getServiceAccount(id);
    } catch (e) {
      this.logger.error(`Failed to get service account [${id}]: ${getDetailedErrorMessage(e)}`);
      throw e;
    }

    if (!account) {
      throw Boom.notFound(`Service account [${id}] was not found`);
    }

    // UIAM keeps a revoked account around for a while, but it is gone as far as Kibana is
    // concerned: it cannot be exchanged, restored or listed.
    if (account.revoked) {
      this.logger.debug(`Service account [${id}] was found, but it was revoked`);
      throw Boom.notFound(`Service account [${id}] was not found`);
    }

    return toDirectoryEntry(this.cloudProjectContext, account);
  }

  /**
   * UIAM reads are already authorized against Kibana's certificate rather than the user, so this
   * is {@link get} without the user's privilege check.
   */
  async getSummary(id: string): Promise<ServiceAccountSummary | null> {
    let account: UiamServiceAccountDetails | undefined;
    try {
      account = await this.readAccountAsInternalUser(id);
    } catch (e) {
      this.logger.error(`Failed to get service account [${id}]: ${getDetailedErrorMessage(e)}`);
      throw e;
    }

    if (!account) {
      return null;
    }

    const { name, fullName, enabled, assumable } = toDirectoryEntry(
      this.cloudProjectContext,
      account
    );
    return { id: account.id, name, fullName, enabled, assumable };
  }

  /**
   * Reads an account as Kibana, for the callers that have no user request. Resolves `undefined`
   * when UIAM does not know the account, or when it was revoked.
   */
  private async readAccountAsInternalUser(
    id: string,
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<UiamServiceAccountDetails | undefined> {
    if (!this.license.isEnabled()) {
      throw Boom.forbidden(
        'Cannot get a service account: security features are disabled in Elasticsearch'
      );
    }

    const account = await this.uiam.getServiceAccount(id, { signal });
    if (!account) {
      return undefined;
    }

    // UIAM keeps a revoked account around for a while, but it is gone as far as Kibana is
    // concerned: it cannot be exchanged, restored or listed.
    if (account.revoked) {
      this.logger.debug(`Service account [${id}] was found, but it was revoked`);
      return undefined;
    }

    return account;
  }

  /**
   * Revokes the account in UIAM. UIAM authorizes the revoke against Kibana's certificate and the
   * account's `assumable_by` policy, not against the end user, so the user-level gates are all
   * Kibana's. They match {@link create}: the `manage_security` privilege, a UIAM credential, and a
   * caller that is not a service account. Create gets the last two from UIAM, which sees the
   * caller's credential there.
   *
   * Repeating a revoke while UIAM still holds the record succeeds, so a retry is safe. Once UIAM
   * drops the record, the same call answers 404.
   */
  async delete(request: KibanaRequest, id: string): Promise<DeleteServiceAccountResponse> {
    if (!this.license.isEnabled()) {
      throw Boom.forbidden(
        'Cannot delete a service account: security features are disabled in Elasticsearch'
      );
    }

    await ensureClusterPrivilege({
      request,
      checkPrivilegesWithRequest: this.checkPrivilegesWithRequest,
      logger: this.logger,
      privilege: 'manage_security',
      action: 'delete a service account',
    });

    assertUiamCredential(HTTPAuthorizationHeader.parseFromRequest(request));

    const user = this.getCurrentUser(request);
    if (!user) {
      throw Boom.unauthorized('Cannot delete a service account: the request is not authenticated');
    }
    if (getAuthenticatedPrincipal(user).type === 'service_account') {
      throw Boom.badRequest(
        'Cannot delete a service account: a service account cannot delete service accounts. Make ' +
          'the request from a user session'
      );
    }

    this.logger.debug(`Attempting to delete service account [${id}]`);

    try {
      await this.uiam.revokeServiceAccount(id);
    } catch (e) {
      this.logger.error(`Failed to delete service account [${id}]: ${getDetailedErrorMessage(e)}`);
      throw getNotFound(id, e) ?? e;
    }

    return { warnings: [] };
  }

  /**
   * Exchanges the service account ID for an ephemeral access token under Kibana's own system
   * credential. Deliberately private: the raw credential never leaves this backend — consumers
   * get a fake request bound to it instead.
   */
  private async exchangeToken(serviceAccountId: string): Promise<ServiceAccountMintedToken> {
    if (!this.license.isEnabled()) {
      throw new ServiceAccountExchangeRefusedError(
        'security_disabled',
        'Cannot exchange a service account token: security features are disabled in Elasticsearch',
        403
      );
    }

    this.logger.debug(
      `Attempting to exchange service account ${serviceAccountId} for an ephemeral token`
    );
    let result: { token: string; expires_in?: string };
    try {
      result = await this.uiam.exchangeServiceAccountToken(serviceAccountId);
    } catch (e) {
      const cause =
        e instanceof Error ? e : new Error('Unknown token exchange failure.', { cause: e });
      const retryDelay = getExchangeRetryDelay(cause);
      // Upstream messages can contain credentials; retain the cause without logging its contents.
      this.logger.error(
        `Failed to exchange service account ${serviceAccountId} for an ephemeral token (${
          retryDelay === null ? 'terminal' : 'retryable'
        } failure)`
      );
      throw new ServiceAccountTokenExchangeError(cause, {
        retryable: retryDelay !== null,
        retryAfterMs: retryDelay ?? 0,
        statusCode: Boom.isBoom(cause) ? cause.output.statusCode : undefined,
        errorCode: getUiamErrorCode(cause),
        notSent: hasTransportCode(cause, CONNECT_FAILURE_CODES),
      });
    }

    const parsed = exchangeTokenResponseSchema.safeParse(result);
    if (!parsed.success) {
      this.logger.error(
        `Token exchange payload from UIAM failed validation for service account ${serviceAccountId}`
      );
      throw new ServiceAccountTokenExchangeError(parsed.error, { retryable: false });
    }

    const { token, expires_in: expiresIn } = parsed.data;
    return { token, expiresInMs: parseIsoDurationMs(expiresIn) };
  }

  async createFakeRequest(params: CreateServiceAccountFakeRequestParams): Promise<KibanaRequest> {
    // The license gate is enforced by `exchangeToken`, which mints the initial credential.
    return await this.fakeRequests.create(params);
  }

  releaseFakeRequest(request: KibanaRequest): void {
    this.fakeRequests.release(request);
  }

  getFakeRequestPrincipal(request: KibanaRequest): AuthenticatedPrincipal | null {
    const serviceAccountId = this.fakeRequests.getServiceAccountId(request);
    return serviceAccountId ? { type: 'service_account', serviceAccountId, variant: 'uiam' } : null;
  }

  async reauthenticateFakeRequest(
    request: KibanaRequest
  ): Promise<{ authorization: string } | null> {
    if (!this.fakeRequests.carriesIssuedToken(request)) {
      return null;
    }

    try {
      const token = await this.fakeRequests.ensureFreshToken(
        request,
        SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS,
        'reauthenticate'
      );
      return { authorization: `Bearer ${token}` };
    } catch {
      return null;
    }
  }

  async refreshFakeRequestBeforeUse(
    request: KibanaRequest,
    validForMs: number
  ): Promise<{ authorization: string } | null> {
    if (!this.fakeRequests.carriesIssuedToken(request)) {
      return null;
    }

    try {
      const token = await this.fakeRequests.refreshTokenBeforeUse(request, validForMs);
      return { authorization: `Bearer ${token}` };
    } catch (err) {
      if (err instanceof ServiceAccountCredentialRefusedError) {
        throw err;
      }
      return null;
    }
  }
}

const TERMINAL_EXCHANGE_CODES = new Set<string>([
  UIAM_ERROR_CODES.ORGANIZATION_SERVICE_ACCOUNT_NOT_FOUND,
  UIAM_ERROR_CODES.ORGANIZATION_SERVICE_ACCOUNT_REVOKED,
  UIAM_ERROR_CODES.AUTHZ_DENY,
]);
const RETRYABLE_EXCHANGE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const RETRYABLE_TRANSPORT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);
/** The transport failures that happen before the request is sent, so UIAM never saw it. */
const CONNECT_FAILURE_CODES = new Set([
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/**
 * Rewords a UIAM create refusal listed in {@link CREATE_REFUSALS} as a 400 the caller can act on,
 * or returns `null` for anything else so the original error propagates unchanged.
 */
const getCreateRefusal = (error: unknown): Boom.Boom | null => {
  if (!Boom.isBoom(error)) {
    return null;
  }
  const parsed = uiamErrorResponseSchema.safeParse(error.output.payload);
  const reason = parsed.success ? CREATE_REFUSALS[parsed.data.error.code] : undefined;
  return reason ? Boom.badRequest(`Cannot create a service account: ${reason}`) : null;
};

/**
 * Turns UIAM's refusal of a name that another account in the project already uses into the 409 the
 * Elasticsearch backend gives, with a message the create form can show as it is. It returns `null`
 * for anything else, so the original error propagates unchanged.
 */
const getNameConflict = (name: string, error: unknown): Boom.Boom | null => {
  if (!Boom.isBoom(error)) {
    return null;
  }
  const parsed = uiamErrorResponseSchema.safeParse(error.output.payload);
  return parsed.success && parsed.data.error.code === UIAM_ERROR_CODES.SA_NAME_ALREADY_EXISTS
    ? Boom.conflict(`A service account named [${name}] already exists`)
    : null;
};

/**
 * Turns UIAM's answer for an account it does not know into a 404, or returns `null` for anything
 * else. UIAM answers that with a 403, and the error code is what separates it from a real refusal.
 */
const getNotFound = (id: string, error: unknown): Boom.Boom | null => {
  if (!Boom.isBoom(error)) {
    return null;
  }
  const parsed = uiamErrorResponseSchema.safeParse(error.output.payload);
  return parsed.success &&
    parsed.data.error.code === UIAM_ERROR_CODES.ORGANIZATION_SERVICE_ACCOUNT_NOT_FOUND
    ? Boom.notFound(`Service account [${id}] was not found`)
    : null;
};

/** The error code of a UIAM error response, or `undefined` when the error is not one. */
const getUiamErrorCode = (error: Error): string | undefined => {
  if (!Boom.isBoom(error)) {
    return undefined;
  }
  const parsed = uiamErrorResponseSchema.safeParse(error.output.payload);
  return parsed.success ? parsed.data.error.code : undefined;
};

/** Whether a transport failure carries one of the given socket error codes. */
const hasTransportCode = (error: Error, codes: ReadonlySet<string>): boolean =>
  // Native fetch wraps transport failures in a TypeError with the socket error as its cause.
  [error, error.cause].some(
    (cause) =>
      typeof cause === 'object' &&
      cause !== null &&
      'code' in cause &&
      typeof cause.code === 'string' &&
      codes.has(cause.code)
  );

const getExchangeRetryDelay = (error: Error): number | null => {
  if (Boom.isBoom(error)) {
    const { statusCode, payload, headers } = error.output;
    const parsed = uiamErrorResponseSchema.safeParse(payload);
    if (
      (parsed.success && TERMINAL_EXCHANGE_CODES.has(parsed.data.error.code)) ||
      !RETRYABLE_EXCHANGE_STATUSES.has(statusCode)
    ) {
      return null;
    }

    const retryAfter = headers['retry-after'];
    if (typeof retryAfter !== 'string' || retryAfter.trim() === '') {
      return 0;
    }

    const delay = /^\d+$/.test(retryAfter.trim())
      ? Number(retryAfter) * 1000
      : Date.parse(retryAfter) - Date.now();
    return Number.isFinite(delay) && delay > 0 ? delay : 0;
  }

  return hasTransportCode(error, RETRYABLE_TRANSPORT_CODES) ? 0 : null;
};
