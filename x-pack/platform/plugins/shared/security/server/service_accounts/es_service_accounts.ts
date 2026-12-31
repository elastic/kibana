/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';
import pMap from 'p-map';

import type {
  AuthenticatedUser,
  ElasticsearchClient,
  IClusterClient,
  KibanaRequest,
  Logger,
} from '@kbn/core/server';
import type { AuthenticatedPrincipal } from '@kbn/core-security-common';
import { SERVICE_ACCOUNT_REALM_TYPE } from '@kbn/core-security-common';
import type {
  CreateServiceAccountServerParams,
  ServiceAccount,
  ServiceAccountSummary,
} from '@kbn/core-security-server';
import { i18n } from '@kbn/i18n';
import type {
  AuditLogger,
  AuditServiceSetup,
  CheckPrivilegesWithRequest,
} from '@kbn/security-plugin-types-server';
import { lazySchema, z } from '@kbn/zod';

import { bestEffortUserProfileIdResolver, resolveWorkloadBinder } from './bindings';
import { ensureClusterPrivilege } from './cluster_privilege';
import { auditableName, parseCreateServiceAccountParams } from './create_params';
import { ServiceAccountCredentialRefusedError } from './credential_refused_error';
import { isBoundBeforeCredential } from './credentials';
import type { ServiceAccountCredentialStore } from './credentials';
import { toDescriptionField } from './description_field';
import {
  ES_SERVICE_ACCOUNT_MAX_ROLES,
  ES_SERVICE_ACCOUNT_ROLE_LIMITS,
  ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH,
} from './es_role_limits';
import type { EsServiceAccountPrincipal } from './es_service_account_id';
import { parseBindableEsServiceAccountId, parseEsServiceAccountId } from './es_service_account_id';
import { ServiceAccountExchangeRefusedError } from './exchange_refused_error';
import type {
  CreateServiceAccountFakeRequestParams,
  ServiceAccountMintedToken,
} from './fake_requests';
import { SERVICE_ACCOUNT_TOKEN_RETRY_REUSE_MS, ServiceAccountFakeRequests } from './fake_requests';
import { toFullNameField } from './full_name_field';
import { getOperationErrorType, serviceAccountsMetrics } from './metrics';
import { ServiceAccountTokenExchangeError } from './token_exchange_error';
import type {
  ListServiceAccountsParams,
  ServiceAccountLookup,
  ServiceAccountsBackend,
  ServiceAccountSummaryBinding,
} from './types';
import type { SecurityLicense } from '../../common';
import type {
  DeleteServiceAccountResponse,
  ListServiceAccountsResponse,
  ServiceAccountDirectoryCreator,
  ServiceAccountDirectoryEntry,
} from '../../common/service_accounts';
import {
  ES_SERVICE_ACCOUNT_NAMESPACE,
  ES_SERVICE_ACCOUNT_TOKEN_NAME,
  SERVICE_ACCOUNT_LIST_MAX_PAGE_SIZE,
} from '../../common/service_accounts';
import { ServiceAccountAuditAction, serviceAccountAuditEvent } from '../audit';
import { getDetailedErrorMessage, getErrorStatusCode } from '../errors';

/** Elasticsearch's namespace for its built-in service accounts. */
const ES_BUILT_IN_SERVICE_ACCOUNT_NAMESPACE = 'elastic';

/** The realm Elasticsearch authenticates service accounts, and the tokens issued to them, in. */
const SERVICE_ACCOUNT_REALM_NAME = '_service_account';

const getUndeletedTokensWarning = (id: string, name: string, tokenNames: string[]): string =>
  i18n.translate('xpack.security.serviceAccounts.delete.undeletedTokensWarning', {
    defaultMessage:
      'Service account [{id}] was deleted, but its tokens [{tokenNames}] could not be. They can no longer authenticate, but an account named [{name}] cannot be created again until they are deleted.',
    values: { id, name, tokenNames: tokenNames.join(', ') },
  });

const getAccessTokensWarning = (id: string): string =>
  i18n.translate('xpack.security.serviceAccounts.delete.accessTokensNotInvalidatedWarning', {
    defaultMessage:
      'Service account [{id}] was deleted, but the access tokens it was issued could not be invalidated.',
    values: { id },
  });

/** How many of an account's tokens are deleted at once. */
const TOKEN_DELETE_CONCURRENCY = 10;

/**
 * The discriminator on an account Elasticsearch reports, which decides whether the account is one
 * Kibana manages at all.
 */
const userManagedEntrySchema = z.object({ type: z.literal('user_managed') });

/**
 * The rest of what Elasticsearch reports for an account keyed by its `{namespace}/{service}`
 * principal. Parsed separately from the discriminator above, so "this is not Kibana's account"
 * and "Kibana cannot read this account" stay different answers.
 *
 * The roles are bounded by what Elasticsearch allows, the same limits Kibana sends with. An
 * account written outside Kibana can hold that much, and it must still read as "taken" rather
 * than as unreadable. The description is left unbounded for the same reason.
 */
const accountEntrySchema = lazySchema(() =>
  z.object({
    roles: z
      .array(z.string().min(1).max(ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH))
      .max(ES_SERVICE_ACCOUNT_MAX_ROLES),
    enabled: z.boolean(),
    // codeql[js/kibana/unbounded-string-in-schema] Elasticsearch caps it at 1,000 characters on write.
    description: z.string().optional(),
    // codeql[js/kibana/unbounded-string-in-schema] Elasticsearch caps it on write.
    full_name: z.string().optional(),
  })
);

/**
 * The longest name Kibana reads from a recorded creator. Elasticsearch allows 1,024 characters
 * for a username and for an API key name. A creator past it is dropped rather than shown cut off.
 */
const CREATOR_FIELD_MAX_LENGTH = 1024;

/**
 * Who created an account, as Elasticsearch records it. A write made with an API key is recorded
 * as the key's owner, with the key itself under `api_key`. `created_by_profile_uid` is the
 * owner's user profile, and is only there when the request asked for it and a profile exists.
 */
const creatorEntrySchema = lazySchema(() =>
  z.object({
    created_by: z.object({
      username: z.string().min(1).max(CREATOR_FIELD_MAX_LENGTH),
      realm_type: z.string().max(CREATOR_FIELD_MAX_LENGTH),
      api_key: z
        .object({
          id: z.string().min(1).max(CREATOR_FIELD_MAX_LENGTH),
          name: z.string().max(CREATOR_FIELD_MAX_LENGTH).optional(),
        })
        .optional(),
    }),
    created_by_profile_uid: z.string().min(1).max(CREATOR_FIELD_MAX_LENGTH).optional(),
  })
);

type ElasticsearchServiceAccountCreator = z.infer<typeof creatorEntrySchema>;

/**
 * One account as the query API reports it. Unlike the keyed GET response, the principal is a
 * `username` field on each item. The API only ever returns user-managed accounts.
 */
interface QueriedServiceAccount {
  username: string;
  roles: string[];
  enabled: boolean;
  full_name?: string;
  description?: string;
  created_by?: unknown;
  created_by_profile_uid?: unknown;
}

/** An Elasticsearch user-managed service account, as Elasticsearch reports it. */
interface ElasticsearchServiceAccount {
  id: string;
  name: string;
  namespace: string;
  roles: string[];
  enabled: boolean;
  fullName?: string;
  description?: string;
  createdBy?: ElasticsearchServiceAccountCreator;
}

/**
 * Maps a recorded creator onto the directory's creator, the way `resolveWorkloadBinder` records a
 * binder: a write made with an API key is that key, whoever owns it. Its `displayName` names the
 * owner, by the full name on their user profile or else their username, so a key that a service
 * account owns is named by that account's principal. Without a key, a service account is named by
 * its principal, and a user by the full name on their profile.
 */
const toCreatedBy = (
  {
    created_by: { username, realm_type: realmType, api_key: apiKey },
    created_by_profile_uid: userProfileId,
  }: ElasticsearchServiceAccountCreator,
  fullNames: ReadonlyMap<string, string>
): ServiceAccountDirectoryCreator => {
  const fullName = userProfileId ? fullNames.get(userProfileId) : undefined;
  const profile = userProfileId ? { userProfileId } : {};

  if (apiKey) {
    return {
      type: 'api_key',
      apiKeyId: apiKey.id,
      variant: 'stack',
      ...profile,
      ...(apiKey.name ? { apiKeyName: apiKey.name } : {}),
      displayName: fullName ?? username,
    };
  }

  if (realmType === SERVICE_ACCOUNT_REALM_TYPE) {
    return { type: 'service_account', serviceAccountId: username };
  }

  return { type: 'user', username, ...profile, ...(fullName ? { displayName: fullName } : {}) };
};

/** A creator Kibana could not read, so its account is reported without one. */
interface UnreadableCreator {
  principal: string;
  error: string;
}

/** How many accounts a warning about unreadable creators names before it stops listing them. */
const UNREADABLE_CREATORS_LOGGED = 10;

/** Narrows an account to the directory entry. */
const toDirectoryEntry = (
  { id, name, fullName, roles, enabled, description, createdBy }: ElasticsearchServiceAccount,
  assumable: boolean,
  fullNames: ReadonlyMap<string, string>
): ServiceAccountDirectoryEntry => ({
  id,
  name,
  ...toFullNameField(fullName),
  roles,
  ...toDescriptionField(description),
  enabled,
  assumable,
  ...(createdBy ? { createdBy: toCreatedBy(createdBy, fullNames) } : {}),
});

/** The part of a user profile Kibana reads to name an account's creator. */
export interface ServiceAccountCreatorProfile {
  uid: string;
  user: { full_name?: string | null };
}

export interface EsServiceAccountsOptions {
  logger: Logger;
  requestLifetimeMs: number;
  license: SecurityLicense;
  clusterClient: IClusterClient;
  checkPrivilegesWithRequest: CheckPrivilegesWithRequest;
  audit: AuditServiceSetup;
  credentialStore: ServiceAccountCredentialStore;
  /** Whether saved object encryption is possible; without it the token cannot be stored. */
  canEncrypt: boolean;
  getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
  getCurrentUserProfileId: (request: KibanaRequest) => Promise<string | null>;
  /** Reads user profiles by uid, to name the people who created accounts. */
  getUserProfiles: (uids: Set<string>) => Promise<ServiceAccountCreatorProfile[]>;
}

/**
 * Elasticsearch-backed service accounts, used when UIAM is not available.
 *
 * Creating an account also mints the one long-lived service account token Kibana manages for it
 * and stores that token encrypted. The token never leaves the security plugin: consumers are
 * handed a short-lived token exchanged from it.
 */
export class EsServiceAccounts implements ServiceAccountsBackend {
  readonly type = 'stack';

  private readonly fakeRequests: ServiceAccountFakeRequests;
  private readonly logger: Logger;
  private readonly license: SecurityLicense;
  private readonly clusterClient: IClusterClient;
  private readonly checkPrivilegesWithRequest: CheckPrivilegesWithRequest;
  private readonly audit: AuditServiceSetup;
  private readonly credentialStore: ServiceAccountCredentialStore;
  private readonly canEncrypt: boolean;
  private readonly getCurrentUser: EsServiceAccountsOptions['getCurrentUser'];
  private readonly getCurrentUserProfileId: EsServiceAccountsOptions['getCurrentUserProfileId'];
  private readonly getUserProfiles: EsServiceAccountsOptions['getUserProfiles'];

  constructor({
    logger,
    requestLifetimeMs,
    license,
    clusterClient,
    checkPrivilegesWithRequest,
    audit,
    credentialStore,
    canEncrypt,
    getCurrentUser,
    getCurrentUserProfileId,
    getUserProfiles,
  }: EsServiceAccountsOptions) {
    this.logger = logger;
    this.license = license;
    this.clusterClient = clusterClient;
    this.checkPrivilegesWithRequest = checkPrivilegesWithRequest;
    this.audit = audit;
    this.credentialStore = credentialStore;
    this.canEncrypt = canEncrypt;
    this.getCurrentUser = getCurrentUser;
    this.getCurrentUserProfileId = getCurrentUserProfileId;
    this.getUserProfiles = getUserProfiles;
    this.fakeRequests = new ServiceAccountFakeRequests(
      logger,
      (serviceAccountId, { boundAt, trigger }) =>
        serviceAccountsMetrics.measureTokenExchange({ backend: this.type, trigger }, () =>
          this.exchangeToken(serviceAccountId, boundAt)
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
    const cleanup: CreateCleanupReport = {};
    try {
      const account = await this.createAccount(request, params, auditLogger, cleanup);
      auditLogger.log(
        serviceAccountAuditEvent({
          action: ServiceAccountAuditAction.CREATE,
          serviceAccount: { id: account.id, name: account.name },
        })
      );
      serviceAccountsMetrics.recordOperation({ operation: 'create', backend: this.type });
      return account;
    } catch (e) {
      // Only two failures are audited. An authorization refusal is logged where it happens, by
      // `createAccount`. The other is a create that failed after the write and could not confirm
      // its cleanup: the account may still exist, so its event names it and says `unknown`.
      // Reporting a plain failure there would be as wrong as a success for an account that was
      // never written.
      if (cleanup.accountMayRemain) {
        auditLogger.log(
          serviceAccountAuditEvent({
            action: ServiceAccountAuditAction.CREATE,
            serviceAccount: cleanup.accountMayRemain,
            outcome: 'unknown',
            error: e,
          })
        );
      }
      serviceAccountsMetrics.recordOperation({
        operation: 'create',
        backend: this.type,
        errorType: getOperationErrorType(e),
      });
      throw e;
    }
  }

  /**
   * `auditLogger` records an authorization refusal. `cleanup` is filled in on the way out when a
   * failed create could not confirm that it left no account behind, so that the caller can say so
   * in the audit log.
   */
  private async createAccount(
    request: KibanaRequest,
    params: CreateServiceAccountServerParams,
    auditLogger: AuditLogger,
    cleanup: CreateCleanupReport
  ): Promise<ServiceAccount> {
    if (!this.license.isEnabled()) {
      throw Boom.forbidden(
        'Cannot create a service account: security features are disabled in Elasticsearch'
      );
    }

    if (!this.canEncrypt) {
      throw Boom.failedDependency(
        'Cannot create a service account: `xpack.encryptedSavedObjects.encryptionKey` is not ' +
          'configured, so the account credential cannot be stored securely'
      );
    }

    await ensureClusterPrivilege({
      request,
      checkPrivilegesWithRequest: this.checkPrivilegesWithRequest,
      logger: this.logger,
      privilege: 'manage_security',
      action: 'create a service account',
      // The name has not been validated at this point, so it is only recorded when it would pass.
      onRefused: (error) =>
        auditLogger.log(
          serviceAccountAuditEvent({
            action: ServiceAccountAuditAction.CREATE,
            serviceAccount: auditableName(params),
            error,
          })
        ),
    });

    const user = this.getCurrentUser(request);
    if (!user) {
      throw Boom.unauthorized('Cannot create a service account: the request is not authenticated');
    }

    const namespace = ES_SERVICE_ACCOUNT_NAMESPACE;
    const { name, fullName, roles, description, platformAssumers } =
      parseCreateServiceAccountParams(params, ES_SERVICE_ACCOUNT_ROLE_LIMITS);
    if (name === undefined) {
      throw Boom.badRequest('Cannot create a service account: `name` is required');
    }
    // Elasticsearch service accounts cannot be assumed by anything outside this Kibana. Dropping
    // the assumers would hand back an account the platform service cannot use.
    if (platformAssumers?.length) {
      throw Boom.badRequest(
        'Cannot create a service account: `platformAssumers` is only supported when service accounts are backed by UIAM'
      );
    }
    const serviceAccountId = `${namespace}/${name}`;

    const esClient = this.clusterClient.asScoped(request).asCurrentUser;

    // Elasticsearch's PUT is a full replacement: writing over an existing account would silently
    // reset its roles and re-enable it. Creating is therefore refused outright for a name that is
    // taken. The check and the write are not atomic; concurrent creates of one name are a narrow,
    // accepted race.
    if (await this.readAccount(esClient, namespace, name)) {
      throw Boom.conflict(`A service account named [${name}] already exists`);
    }

    this.logger.debug(`Attempting to create service account [${serviceAccountId}]`);

    try {
      await esClient.transport.request({
        method: 'PUT',
        path: `/_security/service/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
        body: {
          roles,
          // Only sent when the caller gave one. Elasticsearch then has no `full_name`, and readers
          // fall back to the name, instead of Kibana storing a copy of it.
          ...(fullName !== undefined && { full_name: fullName }),
          ...toDescriptionField(description),
        },
        querystring: { refresh: 'wait_for' },
      });
    } catch (e) {
      if (!(await this.reconcileFailedAccountWrite(esClient, namespace, name))) {
        cleanup.accountMayRemain = { id: serviceAccountId, name };
      }
      this.logger.error(
        `Failed to create service account [${serviceAccountId}]: ${getDetailedErrorMessage(e)}`
      );
      throw e;
    }

    let token: string;
    try {
      token = await this.createToken(esClient, namespace, name);
    } catch (e) {
      // A token that already exists means a concurrent create of this name got there first and
      // owns the account. Rolling back would delete the account, token and credential it just
      // made, so the loser steps aside and leaves everything in place.
      if (getErrorStatusCode(e) === 409) {
        this.logger.warn(
          `Service account [${serviceAccountId}] was created concurrently, so this create stepped ` +
            `aside without a rollback: ${getDetailedErrorMessage(e)}`
        );
        throw Boom.conflict(`A service account named [${name}] already exists`);
      }
      if (!(await this.rollback(esClient, namespace, name))) {
        cleanup.accountMayRemain = { id: serviceAccountId, name };
      }
      this.logger.error(
        `Failed to create service account [${serviceAccountId}]: ${getDetailedErrorMessage(e)}`
      );
      throw e;
    }

    try {
      await this.credentialStore.set({
        serviceAccountId,
        namespace,
        name,
        tokenName: ES_SERVICE_ACCOUNT_TOKEN_NAME,
        createdAt: new Date().toISOString(),
        createdBy: await resolveWorkloadBinder(
          user,
          bestEffortUserProfileIdResolver(this.getCurrentUserProfileId, request, this.logger)
        ),
        token,
      });
    } catch (e) {
      // The account and any token it already has are Kibana's to clean up: leaving behind a
      // credential Kibana cannot reach would be worse than the failure that got us here.
      if (!(await this.rollback(esClient, namespace, name))) {
        cleanup.accountMayRemain = { id: serviceAccountId, name };
      }
      this.logger.error(
        `Failed to create service account [${serviceAccountId}]: ${getDetailedErrorMessage(e)}`
      );
      throw e;
    }
    return {
      id: serviceAccountId,
      name,
      ...toFullNameField(fullName),
      roles,
      ...toDescriptionField(description),
    };
  }

  /**
   * Lists every user-managed account in the cluster, whichever namespace it lives in, sorted by
   * principal. The cursor is the principal of the last account Elasticsearch reported for the
   * page, which `search_after` resumes from — the last one reported, not the last one returned,
   * so that an account this page skipped is stepped over rather than served again.
   *
   * Unlike {@link get}, a stored credential is taken at face value here. Confirming each one the
   * way {@link isAssumable} does would cost an Elasticsearch round trip per account, up to a
   * hundred of them on one page, so a listed account that was deleted and recreated outside
   * Kibana keeps a stale `assumable` until it is opened.
   */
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

    const esClient = this.clusterClient.asScoped(request).asCurrentUser;

    // One more than the page, so that "is there another page" is answered by the same query
    // without trusting a total that a concurrent create could shift.
    const { service_accounts: rawAccounts } = await this.withCreatorProfileUids(
      'list service accounts',
      (withProfileUid) =>
        esClient.transport.request<{ service_accounts: QueriedServiceAccount[] }>({
          method: 'POST',
          path: '/_security/_query/service',
          querystring: { with_profile_uid: withProfileUid },
          body: {
            size: limit + 1,
            sort: ['username'],
            ...(after !== undefined ? { search_after: [after] } : {}),
          },
        })
    );

    // An account whose principal Kibana cannot split is skipped rather than taken as a reason to
    // refuse the page: an oddity in one account must not make the whole directory unreadable.
    const unreadableCreators: UnreadableCreator[] = [];
    const accounts = rawAccounts
      .slice(0, limit)
      .flatMap((rawAccount): ElasticsearchServiceAccount[] => {
        const { username, roles, enabled, description, full_name: fullName } = rawAccount;
        const principal = parseEsServiceAccountId(username);
        if (!principal) {
          this.logger.warn(
            `Skipping service account [${username}], which Elasticsearch reported with an unrecognized principal`
          );
          return [];
        }

        const createdBy = this.readCreator(username, rawAccount, unreadableCreators);
        return [
          {
            id: username,
            ...principal,
            roles,
            enabled,
            ...toFullNameField(fullName),
            description,
            ...(createdBy && { createdBy }),
          },
        ];
      });

    this.warnUnreadableCreators(unreadableCreators);

    const [credentialled, fullNames] = await Promise.all([
      this.credentialStore.findExisting(accounts.map(({ id }) => id)),
      this.readCreatorFullNames(accounts),
    ]);

    const serviceAccounts = accounts.map((account) =>
      toDirectoryEntry(account, credentialled.has(account.id), fullNames)
    );

    if (rawAccounts.length <= limit) {
      return { serviceAccounts };
    }

    // The cursor comes off the raw page rather than the entries above, so that skipping an entry
    // cannot rewind paging over everything that followed it.
    return { serviceAccounts, nextPage: rawAccounts[limit - 1].username };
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

    // An id that is not `{namespace}/{service}` names no Elasticsearch account, so it is missing
    // rather than malformed.
    const principal = parseEsServiceAccountId(id);
    if (!principal) {
      throw Boom.notFound(`Service account [${id}] was not found`);
    }

    const esClient = this.clusterClient.asScoped(request).asCurrentUser;

    // Built-in accounts resolve to `undefined` here too, so `elastic/kibana` is a 404 rather
    // than a directory entry: they are not Kibana's to list or bind.
    const account = await this.readAccount(esClient, principal.namespace, principal.name, {
      withCreator: true,
    });
    if (!account) {
      throw Boom.notFound(`Service account [${id}] was not found`);
    }

    const [stored, fullNames] = await Promise.all([
      this.credentialStore.findExisting([id]).then((existing) => existing.has(id)),
      this.readCreatorFullNames([account]),
    ]);
    return toDirectoryEntry(
      account,
      await this.isAssumable(esClient, principal, stored),
      fullNames
    );
  }

  /**
   * Sends a read that asks Elasticsearch for creators' profile uids, and sends it again without
   * them if Elasticsearch fails it. Elasticsearch fails the whole read when it cannot look up any
   * one creator's profile, and its error asks the caller to retry without `with_profile_uid`.
   * Without the uids, creators are named by username.
   */
  private async withCreatorProfileUids<T>(
    action: string,
    send: (withProfileUid: boolean) => Promise<T>
  ): Promise<T> {
    try {
      return await send(true);
    } catch (e) {
      // Only a 5xx can be the profile lookup failing. A 4xx is about the read itself, and an error
      // with no status got no answer from Elasticsearch, so a second try would fail the same way.
      const statusCode = getErrorStatusCode(e);
      if (typeof statusCode !== 'number' || statusCode < 500) {
        throw e;
      }

      this.logger.warn(
        `Failed to ${action} with creator profiles, so retrying without them: ${getDetailedErrorMessage(
          e
        )}`
      );
      return send(false);
    }
  }

  /**
   * Reads the creator Elasticsearch recorded for an account. A creator Kibana cannot read is
   * dropped rather than failing the read, because it only names who made the account. It is
   * added to `unreadable`, so the caller can warn about every one in a single line.
   */
  private readCreator(
    principal: string,
    entry: unknown,
    unreadable: UnreadableCreator[]
  ): ElasticsearchServiceAccountCreator | undefined {
    const parsed = creatorEntrySchema.safeParse(entry);
    if (parsed.success) {
      return parsed.data;
    }

    // An account with no recorded creator is expected, and not worth a log line.
    if (typeof entry === 'object' && entry !== null && 'created_by' in entry) {
      unreadable.push({ principal, error: parsed.error.message });
    }
    return undefined;
  }

  /**
   * Warns about creators Kibana could not read. One that Elasticsearch changed the shape of would
   * otherwise leave every account showing an unknown creator with nothing in the logs to say why.
   */
  private warnUnreadableCreators(unreadable: UnreadableCreator[]) {
    if (unreadable.length === 0) {
      return;
    }

    const principals = unreadable
      .slice(0, UNREADABLE_CREATORS_LOGGED)
      .map(({ principal }) => principal)
      .join(', ');
    const more =
      unreadable.length > UNREADABLE_CREATORS_LOGGED
        ? ` and ${unreadable.length - UNREADABLE_CREATORS_LOGGED} more`
        : '';
    this.logger.warn(
      `Elasticsearch reported the creator of ${unreadable.length} service account(s) in an ` +
        `unrecognized shape, so they are reported without one: [${principals}]${more}. ` +
        `First error: ${unreadable[0].error}`
    );
  }

  /**
   * Reads the full names of the people who created the given accounts, keyed by user profile uid.
   * Best effort: when the profiles cannot be read, the accounts are named by username instead.
   */
  private async readCreatorFullNames(
    accounts: ElasticsearchServiceAccount[]
  ): Promise<Map<string, string>> {
    const uids = new Set(
      accounts.flatMap(({ createdBy }) =>
        createdBy?.created_by_profile_uid ? [createdBy.created_by_profile_uid] : []
      )
    );
    if (uids.size === 0) {
      return new Map();
    }

    try {
      const profiles = await this.getUserProfiles(uids);
      return new Map(
        profiles.flatMap(({ uid, user: { full_name: fullName } }) =>
          fullName ? [[uid, fullName] as const] : []
        )
      );
    } catch (error) {
      // The profile service has already logged the failure as an error. This only records that
      // the accounts fell back to usernames.
      this.logger.debug(
        `Naming ${uids.size} service account creator(s) by username, because their user ` +
          `profiles could not be read: ${getDetailedErrorMessage(error)}`
      );
      return new Map();
    }
  }

  /**
   * Reads the account as `kibana_system`, which can read service accounts but not their tokens.
   * So `assumable` comes from the stored credential alone, the same as in {@link list}. It is
   * `false` when the exchange would refuse the binding because it predates the credential, or
   * because Kibana cannot decrypt stored credentials.
   */
  async getSummary(
    id: string,
    binding?: ServiceAccountSummaryBinding
  ): Promise<ServiceAccountSummary | null> {
    const account = await this.readAccountAsInternalUser(id);
    if (!account) {
      return null;
    }

    // `kibana_system` cannot read the account's tokens, so unlike `get` this cannot confirm that
    // the token Kibana minted still exists. The stored credential is the best answer available,
    // and the same one `list` gives.
    const credentialCreatedAt = await this.credentialStore.getCreatedAt(id);
    const assumable =
      this.canEncrypt &&
      credentialCreatedAt !== null &&
      !(binding && isBoundBeforeCredential(binding.boundAt, credentialCreatedAt));
    return {
      id: account.id,
      name: account.name,
      ...toFullNameField(account.fullName),
      enabled: account.enabled,
      assumable,
    };
  }

  async lookupAccountAsInternalUser(
    id: string,
    { signal }: { signal?: AbortSignal }
  ): Promise<ServiceAccountLookup> {
    try {
      const account = await this.readAccountAsInternalUser(id, { signal });
      if (!account) {
        return { status: 'missing' };
      }

      // Do not start a non-cancellable credential read after the account lookup was cancelled.
      signal?.throwIfAborted();
      const credential = await this.credentialStore.getDecrypted(id);
      // The saved objects client takes no signal, so the read above runs to the end. An answer
      // that arrives after the caller gave up is dropped here instead of reaching the cleanup.
      signal?.throwIfAborted();
      if (!credential) {
        return { status: 'present' };
      }
      if (credential.serviceAccountId !== id) {
        this.logger.debug(`Stored credential for service account [${id}] names another account`);
        return { status: 'unknown' };
      }
      return { status: 'present', credentialCreatedAt: credential.createdAt };
    } catch (e) {
      this.logger.debug(`Unable to look up service account [${id}]: ${getDetailedErrorMessage(e)}`);
      return { status: 'unknown' };
    }
  }

  /**
   * Deletes the account's tokens, then the account, and invalidates the access tokens it was
   * issued. The credential Kibana stored for the account goes too, at whichever point keeps a
   * concurrent create of the same name from losing its own.
   *
   * Every token goes, not only the one Kibana minted, because a token that outlives its account
   * blocks re-creating that name. The token deletes are best effort: a token that cannot be
   * deleted does not stop the account delete, which is then forced, and is reported back as a
   * warning. When every token is gone the account delete stays unforced, so a token minted in the
   * meantime makes Elasticsearch refuse rather than leave it behind with no warning.
   *
   * An account that is already gone is a 404, unless something is left over from it: service
   * tokens, or access tokens it was issued. Those are cleaned up, so a retry can finish what an
   * earlier delete, or a forced one, left behind.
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

    // `elastic` is Elasticsearch's namespace for built-in accounts, which are not Kibana's to
    // delete, nor are their tokens.
    const principal = parseEsServiceAccountId(id);
    if (!principal || principal.namespace === ES_BUILT_IN_SERVICE_ACCOUNT_NAMESPACE) {
      throw Boom.notFound(`Service account [${id}] was not found`);
    }
    const { namespace, name } = principal;

    const esClient = this.clusterClient.asScoped(request).asCurrentUser;

    try {
      if (!(await this.readAccount(esClient, namespace, name))) {
        return await this.deleteLeftoverTokens(esClient, principal);
      }

      this.logger.debug(`Attempting to delete service account [${id}]`);
      return await this.deleteAccountAndCredentials(esClient, principal);
    } catch (e) {
      if (!Boom.isBoom(e) || e.output.statusCode !== 404) {
        this.logger.error(
          `Failed to delete service account [${id}]: ${getDetailedErrorMessage(e)}`
        );
      }
      throw e;
    }
  }

  private async deleteAccountAndCredentials(
    esClient: ElasticsearchClient,
    { namespace, name }: EsServiceAccountPrincipal
  ): Promise<DeleteServiceAccountResponse> {
    const id = `${namespace}/${name}`;
    const undeletedTokens = await this.deleteTokens(
      esClient,
      namespace,
      name,
      await this.readTokenNames(esClient, namespace, name)
    );
    const keptManagedToken = undeletedTokens.includes(ES_SERVICE_ACCOUNT_TOKEN_NAME);

    // Once Kibana's token is gone, the credential no longer works and there is no reason to keep
    // it. Deleting it while the account still exists also means no create can take the name, and
    // write a credential of its own, until this delete is done with it.
    if (!keptManagedToken) {
      await this.credentialStore.delete(id);
    }

    await this.deleteAccount(esClient, namespace, name, { force: undeletedTokens.length > 0 });

    const warnings: string[] = [];
    if (undeletedTokens.length > 0) {
      warnings.push(getUndeletedTokensWarning(id, name, undeletedTokens));
    }

    if ((await this.invalidateAccessTokens(esClient, id)) === null) {
      warnings.push(getAccessTokensWarning(id));
    }

    // While Kibana's token is left, Elasticsearch refuses to create an account with this name, so
    // deleting the credential this late cannot remove one a new account just wrote. Best effort:
    // the account is gone, and a credential left behind is overwritten by the next create.
    if (keptManagedToken) {
      try {
        await this.credentialStore.delete(id);
      } catch (e) {
        this.logger.error(
          `Deleted service account [${id}], but failed to delete its credential: ${getDetailedErrorMessage(
            e
          )}`
        );
      }
    }

    return { warnings };
  }

  /**
   * Cleans up after an account that is already gone. A forced delete leaves its tokens behind,
   * and Elasticsearch can delete them without the account. Deleting the account does not
   * invalidate the access tokens it was issued either, so a retry after a failed invalidation, or
   * an account deleted straight through Elasticsearch, still has those to clean up. A create of
   * the same name that lands in between would lose its access tokens too, which only costs it a
   * fresh exchange.
   *
   * A create can also land before the tokens are read, and then the tokens are the new account's.
   * So the account is read again once tokens turn up, and if it exists now, it's deleted as a whole.
   * Otherwise every token read is a leftover, and Elasticsearch refuses to create an account with
   * this name until they are all deleted, so a create can't land in the meantime. That only fails
   * if someone else deletes those tokens first and a create then lands before this delete does.
   *
   * The credential is left alone: the next create overwrites it and nothing reports it for an
   * account that does not exist, while deleting it here could remove one a concurrent create just
   * wrote.
   */
  private async deleteLeftoverTokens(
    esClient: ElasticsearchClient,
    principal: EsServiceAccountPrincipal
  ): Promise<DeleteServiceAccountResponse> {
    const { namespace, name } = principal;
    const id = `${namespace}/${name}`;
    const tokenNames = await this.readTokenNames(esClient, namespace, name);
    if (tokenNames.length > 0 && (await this.readAccount(esClient, namespace, name))) {
      this.logger.debug(
        `Service account [${id}] was created again while its leftover tokens were being read. Deleting the new account.`
      );
      return await this.deleteAccountAndCredentials(esClient, principal);
    }

    const undeletedTokens =
      tokenNames.length > 0 ? await this.deleteTokens(esClient, namespace, name, tokenNames) : [];
    const invalidated = await this.invalidateAccessTokens(esClient, id);

    if (tokenNames.length === 0 && invalidated === 0) {
      throw Boom.notFound(`Service account [${id}] was not found`);
    }

    this.logger.debug(
      `Service account [${id}] no longer exists. Deleted ${
        tokenNames.length - undeletedTokens.length
      } leftover tokens and invalidated ${invalidated ?? 0} access tokens.`
    );
    const warnings: string[] = [];
    if (undeletedTokens.length > 0) {
      warnings.push(getUndeletedTokensWarning(id, name, undeletedTokens));
    }
    if (invalidated === null) {
      warnings.push(getAccessTokensWarning(id));
    }
    return { warnings };
  }

  /**
   * Invalidates the access tokens the account was issued through the token grant, which would
   * otherwise stay valid until they expire. Best effort, resolving how many it invalidated, or
   * `null` when it could not finish.
   */
  private async invalidateAccessTokens(
    esClient: ElasticsearchClient,
    serviceAccountId: string
  ): Promise<number | null> {
    try {
      const { invalidated_tokens: invalidated = 0, error_count: errorCount = 0 } =
        await esClient.security.invalidateToken(
          { username: serviceAccountId, realm_name: SERVICE_ACCOUNT_REALM_NAME },
          // Elasticsearch answers 404 when there is nothing to invalidate.
          { ignore: [404] }
        );
      if (errorCount === 0) {
        return invalidated;
      }
      this.logger.warn(
        `Failed to invalidate ${errorCount} access tokens of deleted service account [${serviceAccountId}]`
      );
    } catch (e) {
      this.logger.warn(
        `Failed to invalidate the access tokens of deleted service account [${serviceAccountId}]: ${getDetailedErrorMessage(
          e
        )}`
      );
    }
    return null;
  }

  /**
   * Whether Kibana can act as this account, which on Elasticsearch means holding a token the
   * account still recognizes.
   *
   * A credential document is keyed by principal alone, so it outlives the account it was written
   * for: delete `namespace/name` through Elasticsearch and recreate it, and Kibana's document is
   * still there, holding a token that cannot authenticate the new account. Answering `true` off
   * the document alone would send a caller into an exchange that fails, so the account is asked
   * whether it still holds the token Kibana mints.
   *
   * Two limits worth knowing. An operator who recreates the account and then mints their own
   * token under Kibana's reserved name passes this check, because the name is all Elasticsearch
   * exposes. And a check that cannot be completed falls through to the stored document rather
   * than calling the account unassumable: the caller's `manage_security` covers reading an
   * account's tokens, so this is a transient failure rather than an authorization one, and one
   * call that did not land is weaker evidence than the record Kibana holds.
   */
  private async isAssumable(
    esClient: ElasticsearchClient,
    { namespace, name }: EsServiceAccountPrincipal,
    stored: boolean
  ): Promise<boolean> {
    // Ordered so that an account Kibana never created costs no extra round trip.
    if (!stored) {
      return false;
    }

    try {
      if (await this.hasManagedToken(esClient, namespace, name)) {
        return true;
      }
    } catch (e) {
      this.logger.debug(
        `Could not confirm the credential of service account [${namespace}/${name}], so the ` +
          `stored one was reported as it is: ${getDetailedErrorMessage(e)}`
      );
      return true;
    }

    this.logger.debug(
      `Service account [${namespace}/${name}] no longer holds a [${ES_SERVICE_ACCOUNT_TOKEN_NAME}] ` +
        `token, so the credential Kibana stored for it was not reported.`
    );
    return false;
  }

  async createFakeRequest(params: CreateServiceAccountFakeRequestParams): Promise<KibanaRequest> {
    return await this.fakeRequests.create(params);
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

  releaseFakeRequest(request: KibanaRequest): void {
    this.fakeRequests.release(request);
  }

  getFakeRequestPrincipal(request: KibanaRequest): AuthenticatedPrincipal | null {
    const serviceAccountId = this.fakeRequests.getServiceAccountId(request);
    return serviceAccountId
      ? { type: 'service_account', serviceAccountId, variant: 'stack' }
      : null;
  }

  private async exchangeToken(
    serviceAccountId: string,
    boundAt?: string
  ): Promise<ServiceAccountMintedToken> {
    if (!this.license.isEnabled()) {
      throw new ServiceAccountExchangeRefusedError(
        'security_disabled',
        'Cannot exchange a service account token: security features are disabled in Elasticsearch',
        403
      );
    }
    if (!this.canEncrypt) {
      throw new ServiceAccountExchangeRefusedError(
        'encryption_unavailable',
        'Cannot exchange a service account token: saved object encryption is not available. Set `xpack.encryptedSavedObjects.encryptionKey`.',
        403
      );
    }

    const principal = parseBindableEsServiceAccountId(serviceAccountId);
    if (!principal) {
      throw new ServiceAccountExchangeRefusedError(
        'account_id_invalid',
        'Invalid Elasticsearch service account ID.',
        400
      );
    }

    // Only the reads are wrapped. The refusals in between are Kibana's own, carry nothing from
    // upstream, and say why the account cannot be used, which an audit record needs.
    const credential = await this.wrapExchangeFailure(serviceAccountId, () =>
      this.credentialStore.getDecrypted(serviceAccountId)
    );
    if (!credential) {
      const errorMessage = `Unable to exchange token for service account [${serviceAccountId}]: missing stored credential`;
      this.logger.error(errorMessage);
      throw new ServiceAccountExchangeRefusedError('account_not_found', errorMessage, 404);
    }
    const mismatches = [
      ['serviceAccountId', serviceAccountId, credential.serviceAccountId],
      ['namespace', principal.namespace, credential.namespace],
      ['name', principal.name, credential.name],
      ['tokenName', ES_SERVICE_ACCOUNT_TOKEN_NAME, credential.tokenName],
    ]
      .filter(([, expected, actual]) => expected !== actual)
      .map(
        ([field, expected, actual]) =>
          `${field}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
      );
    if (mismatches.length > 0) {
      this.logger.error(
        `Stored credential for service account [${serviceAccountId}] is inconsistent (${mismatches.join(
          '; '
        )}).`
      );
      throw new ServiceAccountExchangeRefusedError(
        'credential_integrity',
        'The stored service account credential is inconsistent.',
        403
      );
    }

    // An account deleted and created again keeps its `{namespace}/{name}` id, so a binding left
    // over from the earlier account would otherwise run as the new one. Both timestamps are
    // authenticated, and one that does not parse is refused rather than waved through.
    if (boundAt !== undefined && isBoundBeforeCredential(boundAt, credential.createdAt)) {
      this.logger.error(
        `Refusing to exchange service account [${serviceAccountId}]: its workload was bound at ` +
          `[${boundAt}], before the account was created at [${credential.createdAt}]. Bind the ` +
          'workload again to run it as this account.'
      );
      throw new ServiceAccountExchangeRefusedError(
        'account_replaced',
        'The workload was bound to an earlier service account with the same name.',
        403
      );
    }

    return await this.wrapExchangeFailure(serviceAccountId, async () => {
      const response = await this.clusterClient.asInternalUser.security.getToken({
        // @ts-expect-error Elasticsearch client types do not yet include the `_user_managed_service_account` grant
        grant_type: '_user_managed_service_account',
        service_account_token: credential.token,
      });
      return {
        token: response.access_token,
        // Elasticsearch reports the lifetime in seconds.
        expiresInMs: response.expires_in * 1000,
      };
    });
  }

  /**
   * Runs one upstream step of an exchange, and replaces its failure with a
   * {@link ServiceAccountTokenExchangeError} that says whether to retry.
   */
  private async wrapExchangeFailure<T>(
    serviceAccountId: string,
    step: () => Promise<T>
  ): Promise<T> {
    try {
      return await step();
    } catch (error) {
      const cause =
        error instanceof Error ? error : new Error('Service account token exchange failed.');
      const retryDelay = getExchangeRetryDelay(cause);
      const statusCode = getErrorStatusCode(cause);
      // Transport errors can contain the credential, so neither log them nor retain them as a cause.
      this.logger.error(
        `Failed to exchange service account [${serviceAccountId}] for an ephemeral token (${
          retryDelay === null ? 'terminal' : 'retryable'
        } failure)`
      );
      throw new ServiceAccountTokenExchangeError(
        new Error(`Service account token exchange failed for [${serviceAccountId}].`),
        {
          retryable: retryDelay !== null,
          retryAfterMs: retryDelay ?? 0,
          statusCode: typeof statusCode === 'number' ? statusCode : undefined,
        }
      );
    }
  }

  /**
   * Reads an account as `kibana_system`, for the callers that have no user request. Resolves
   * `undefined` when there is no such account. An ID Kibana could never run as names no account a
   * workload can be bound to, so it is missing too, the same as the exchange refusing it for good.
   * The read is strict, so an answer that does not clearly leave the account out throws.
   */
  private async readAccountAsInternalUser(
    id: string,
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<ElasticsearchServiceAccount | undefined> {
    if (!this.license.isEnabled()) {
      throw Boom.forbidden(
        'Cannot get a service account: security features are disabled in Elasticsearch'
      );
    }

    const principal = parseBindableEsServiceAccountId(id);
    if (!principal) {
      return undefined;
    }

    return await this.readAccount(
      this.clusterClient.asInternalUser,
      principal.namespace,
      principal.name,
      { signal, strict: true }
    );
  }

  /**
   * Reads the account back, resolving `undefined` when it does not exist, or when the principal
   * resolves to a built-in account: those are not Kibana's to manage, and must never be mistaken
   * for one it created.
   *
   * Throws when a user-managed account is there but Kibana cannot read it. The caller refuses a
   * taken name on the strength of this, and the Elasticsearch PUT behind it is a full
   * replacement, so "I cannot parse this" must never read as "the name is free".
   *
   * `withCreator` reads the account's creator too, and asks Elasticsearch for the creator's user
   * profile, which costs it a profile lookup. Only reads that show the creator ask for it.
   *
   * `strict` resolves `undefined` only for the empty object Elasticsearch answers an unknown
   * principal with. A 404, which a proxy in front of Elasticsearch can send too, any other answer
   * that leaves the account out, and an entry that is not user-managed all throw instead. It is
   * for callers that remove bindings when an account is absent, where a wrong "absent" is the
   * costly mistake.
   */
  private async readAccount(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string,
    {
      withCreator = false,
      signal,
      strict = false,
    }: { withCreator?: boolean; signal?: AbortSignal; strict?: boolean } = {}
  ): Promise<ElasticsearchServiceAccount | undefined> {
    const principal = `${namespace}/${name}`;

    const send = (withProfileUid: boolean) =>
      esClient.transport.request<Record<string, unknown>>(
        {
          method: 'GET',
          path: `/_security/service/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
          // Asked for explicitly, because the API's default depends on the shape of the path.
          // Kibana only ever manages user-managed accounts.
          querystring: { type: 'user_managed', ...(withProfileUid && { with_profile_uid: true }) },
        },
        // An unknown principal is an empty 200 rather than a 404. Ignore 404 as well, so a future
        // tightening upstream does not turn "no such account" into an error. A strict read does
        // not, because it cannot tell that 404 from one a proxy sent.
        { ...(strict ? {} : { ignore: [404] }), ...(signal ? { signal } : {}) }
      );
    const response = withCreator
      ? await this.withCreatorProfileUids(`read service account [${principal}]`, send)
      : await send(false);

    if (strict && (typeof response !== 'object' || response === null || Array.isArray(response))) {
      throw Boom.badGateway(
        `Cannot determine the state of service account [${name}]: Elasticsearch did not answer with an object.`
      );
    }

    const entry = response?.[principal];
    if (entry === undefined) {
      // Elasticsearch answers an unknown principal with an empty object. A strict read takes only
      // that as "absent", so an error body or a different principal is never read as one.
      if (strict && Object.keys(response).length > 0) {
        throw Boom.badGateway(
          `Cannot determine the state of service account [${name}]: Elasticsearch answered without the account and without an empty result.`
        );
      }
      return undefined;
    }

    // The type filter above should keep built-in accounts out of the response. This is what holds
    // if it does not, and what makes a future third account type read as "not Kibana's" rather
    // than as unreadable. A strict read cannot take that view, because "not Kibana's" is absent.
    if (!userManagedEntrySchema.safeParse(entry).success) {
      if (strict) {
        throw Boom.badGateway(
          `Cannot determine the state of service account [${name}]: Elasticsearch did not report it as user-managed.`
        );
      }
      this.logger.debug(`Service account [${principal}] is not a user-managed account`);
      return undefined;
    }

    const parsed = accountEntrySchema.safeParse(entry);
    if (!parsed.success) {
      // Refused rather than reported absent: this name belongs to an account Kibana manages, and
      // the caller would otherwise overwrite it.
      this.logger.error(
        `Elasticsearch reported service account [${principal}] in an unrecognized shape: ${parsed.error.message}`
      );
      throw Boom.badGateway(
        `Cannot determine the state of service account [${name}]: Elasticsearch reported it in an unrecognized shape.`
      );
    }

    let createdBy: ElasticsearchServiceAccountCreator | undefined;
    if (withCreator) {
      const unreadableCreators: UnreadableCreator[] = [];
      createdBy = this.readCreator(principal, entry, unreadableCreators);
      this.warnUnreadableCreators(unreadableCreators);
    }
    return {
      id: principal,
      name,
      namespace,
      roles: parsed.data.roles,
      enabled: parsed.data.enabled,
      ...toFullNameField(parsed.data.full_name),
      ...toDescriptionField(parsed.data.description),
      ...(createdBy && { createdBy }),
    };
  }

  private async createToken(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string
  ): Promise<string> {
    const { token } = await esClient.transport.request<{ token: { value: string } }>({
      method: 'POST',
      path:
        `/_security/service/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}` +
        `/credential/token/${encodeURIComponent(ES_SERVICE_ACCOUNT_TOKEN_NAME)}`,
    });

    return token.value;
  }

  /**
   * Whether the account already holds the one token Kibana mints for it. The `nodes_credentials`
   * the same response carries are file-realm tokens an operator deployed, and Kibana only ever
   * mints through the API, so they are deliberately not consulted.
   */
  private async hasManagedToken(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string
  ): Promise<boolean> {
    return (await this.readTokenNames(esClient, namespace, name)).includes(
      ES_SERVICE_ACCOUNT_TOKEN_NAME
    );
  }

  /**
   * The names of the tokens minted for the account through the API. Leaves out the
   * `nodes_credentials` file-realm tokens, which the API cannot delete and which do not stop an
   * account delete.
   */
  private async readTokenNames(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string
  ): Promise<string[]> {
    const { tokens } = await esClient.transport.request<{ tokens: Record<string, unknown> }>({
      method: 'GET',
      path:
        `/_security/service/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}` +
        `/credential`,
    });

    return Object.keys(tokens);
  }

  /**
   * Deletes the given tokens of the account, a few at a time, and resolves with the names of the
   * ones that could not be deleted. Best effort, so a failure is logged rather than thrown.
   */
  private async deleteTokens(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string,
    tokenNames: string[]
  ): Promise<string[]> {
    const undeleted = await pMap(
      tokenNames,
      async (tokenName) => {
        try {
          await this.deleteToken(esClient, namespace, name, tokenName);
          return null;
        } catch (e) {
          this.logger.warn(
            `Failed to delete token [${tokenName}] of service account [${namespace}/${name}]: ${getDetailedErrorMessage(
              e
            )}`
          );
          return tokenName;
        }
      },
      { concurrency: TOKEN_DELETE_CONCURRENCY }
    );

    return undeleted.filter((tokenName): tokenName is string => tokenName !== null);
  }

  /** Deletes one token of the account. A token that is already gone is not an error. */
  private async deleteToken(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string,
    tokenName: string
  ): Promise<void> {
    await esClient.transport.request(
      {
        method: 'DELETE',
        path:
          `/_security/service/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}` +
          `/credential/token/${encodeURIComponent(tokenName)}`,
      },
      { ignore: [404] }
    );
  }

  /**
   * Deletes the account. An account that is already gone is not an error. Without `force`,
   * Elasticsearch refuses while the account still has tokens. With it, the tokens are left behind.
   */
  private async deleteAccount(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string,
    { force }: { force: boolean }
  ): Promise<void> {
    await esClient.transport.request(
      {
        method: 'DELETE',
        path: `/_security/service/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
        ...(force ? { querystring: { force: 'true' } } : {}),
      },
      { ignore: [404] }
    );
  }

  /**
   * A rejected account write may still have landed, with only the response lost. Left alone that
   * strands an account with no token, and the pre-flight refuses that name on every retry that
   * follows.
   *
   * Elasticsearch records no owner on a user-managed account, so ownership is inferred. The
   * pre-flight found the name free moments ago, so an account here is either this call's or a
   * concurrent create's. The token tells them apart: this call failed before `createToken`, so a
   * token on the account came from the other create, and the account stays. Not the stored
   * credential, which can outlive its account and would have us strand the orphan we came for.
   *
   * What is left is a concurrent create that wrote the account but has not minted yet. Same race
   * the pre-flight already accepts, and that create rolls itself back.
   *
   * Best effort: the caller needs the error that got us here, not this one. Returns whether this
   * create is confirmed to have left no account behind: it was never written, it belongs to the
   * concurrent create, or it was removed.
   */
  private async reconcileFailedAccountWrite(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string
  ): Promise<boolean> {
    const principal = `${namespace}/${name}`;

    try {
      if (!(await this.readAccount(esClient, namespace, name))) {
        return true;
      }

      if (await this.hasManagedToken(esClient, namespace, name)) {
        this.logger.warn(
          `Service account [${principal}] is present after a failed create, but it already holds ` +
            `a [${ES_SERVICE_ACCOUNT_TOKEN_NAME}] token, so it was left in place.`
        );
        return true;
      }
    } catch (e) {
      serviceAccountsMetrics.recordRollbackFailure('account');
      this.logger.error(
        `Could not determine whether the failed create of service account [${principal}] left an ` +
          `account behind. It may need to be removed manually: ${getDetailedErrorMessage(e)}`
      );
      return false;
    }

    return await this.rollback(esClient, namespace, name);
  }

  /**
   * Best effort: the error that triggered the rollback is the one the caller needs, so a failure
   * here is logged rather than thrown. An account left behind blocks re-creating that name until
   * an operator removes it, which is why the principal is named in the log.
   *
   * The deletes are attempted independently. A token Elasticsearch would not give up is the case
   * the forced account delete exists for, so it must not also be what stops it from running. The
   * credential is included because a rejected `set` does not prove Elasticsearch never committed
   * the document, but only once the account it belongs to is actually gone.
   *
   * Returns whether the account is confirmed gone. The credential delete does not count against
   * that: a stale credential is Kibana's own leftover, and nothing in Elasticsearch stands behind
   * it.
   */
  private async rollback(
    esClient: ElasticsearchClient,
    namespace: string,
    name: string
  ): Promise<boolean> {
    const principal = `${namespace}/${name}`;

    try {
      await this.deleteToken(esClient, namespace, name, ES_SERVICE_ACCOUNT_TOKEN_NAME);
    } catch (e) {
      serviceAccountsMetrics.recordRollbackFailure('token');
      this.logger.error(
        `Failed to delete the token of partially created service account [${principal}]: ` +
          getDetailedErrorMessage(e)
      );
    }

    let accountDeleted = false;
    try {
      // `force`, so the account still goes away if the token delete above did not land:
      // Elasticsearch refuses an unforced delete while any token remains.
      await this.deleteAccount(esClient, namespace, name, { force: true });
      accountDeleted = true;
    } catch (e) {
      serviceAccountsMetrics.recordRollbackFailure('account');
      this.logger.error(
        `Failed to roll back partially created service account [${principal}]. It may need to be ` +
          `removed manually: ${getDetailedErrorMessage(e)}`
      );
    }

    // While the account may still be alive, this credential is Kibana's one record of the token
    // it holds. Dropping that record is the one outcome worse than the failure that got us here,
    // so the credential outlives a rollback that could not finish.
    if (!accountDeleted) {
      return false;
    }

    // The delete is idempotent, so the paths that never reached `set` cost nothing here.
    try {
      await this.credentialStore.delete(principal);
    } catch (e) {
      serviceAccountsMetrics.recordRollbackFailure('credential');
      this.logger.error(
        `Failed to delete the credential of partially created service account [${principal}]. ` +
          `It may need to be removed manually: ${getDetailedErrorMessage(e)}`
      );
    }
    return true;
  }
}

/**
 * What a failed create learned about its own cleanup. `accountMayRemain` names the account when
 * the create cannot confirm that it left none behind, which is what the audit event has to say.
 */
interface CreateCleanupReport {
  accountMayRemain?: { id: string; name: string };
}

const RETRYABLE_EXCHANGE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

const getExchangeRetryDelay = (error: Error): number | null => {
  if (
    error instanceof errors.ConnectionError ||
    error instanceof errors.TimeoutError ||
    error instanceof errors.NoLivingConnectionsError
  ) {
    return 0;
  }
  if (!RETRYABLE_EXCHANGE_STATUSES.has(getErrorStatusCode(error))) {
    return null;
  }

  const headers = Boom.isBoom(error)
    ? error.output.headers
    : error instanceof errors.ResponseError
      ? error.headers
      : undefined;
  const retryAfter = headers?.['retry-after'];
  if (typeof retryAfter !== 'string' || retryAfter.trim() === '') {
    return 0;
  }
  const delay = /^\d+$/.test(retryAfter.trim())
    ? Number(retryAfter) * 1000
    : Date.parse(retryAfter) - Date.now();
  return Number.isFinite(delay) && delay > 0 ? delay : 0;
};
