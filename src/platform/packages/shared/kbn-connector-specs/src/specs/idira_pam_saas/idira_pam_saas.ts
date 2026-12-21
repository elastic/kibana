/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Idira PAM SaaS (formerly CyberArk Privilege Cloud) connector.
 *
 * Privileged-access response actions on the Privilege Cloud REST API (/PasswordVault/API):
 * find and enrich vault accounts, have the CPM rotate, reconcile or verify a credential,
 * manage safe membership, and read, disable or enable vault users.
 *
 * Auth: a service user's OAuth confidential client (client credentials) against the identity
 * tenant's /oauth2/platformtoken endpoint; API calls go to the tenant's Privilege Cloud host.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import { UISchemas } from '../../connector_spec_ui';
import {
  API_URL_QUERY_MESSAGE,
  buildAccountsFilter,
  buildUsersFilter,
  describeUnexpectedBody,
  hasNoQueryOrFragment,
  IdiraApiError,
  idiraPage,
  idiraRecord,
  idiraRequest,
  idiraTotalPage,
  idiraWrite,
  INSECURE_API_URL_MESSAGE,
  INSECURE_TOKEN_URL_MESSAGE,
  isListBody,
  isEmptyBody,
  membersPath,
  memberPath,
  isSecureApiUrl,
  isSecureTokenUrl,
  pathSegment,
  unexpectedListBodyError,
  unexpectedRecordBodyError,
} from './client';
import { isAlreadyMemberError, newestActivities, withEnabledState } from './results';
import {
  ACCOUNTS_DEFAULT_LIMIT,
  AccountActivityInputSchema,
  AccountIdInputSchema,
  AddAccountInputSchema,
  AddSafeMemberInputSchema,
  ChangeAccountPasswordInputSchema,
  ListAccountsInputSchema,
  ListSessionsInputSchema,
  ListSafeMembersInputSchema,
  ListUsersInputSchema,
  MEMBERS_DEFAULT_LIMIT,
  RemoveSafeMemberInputSchema,
  SESSIONS_DEFAULT_LIMIT,
  SessionIdInputSchema,
  SetAccountPasswordInputSchema,
  UpdateAccountInputSchema,
  UserIdInputSchema,
  USERS_DEFAULT_LIMIT,
} from './types';
import type {
  AccountActivityInput,
  AccountIdInput,
  AddAccountInput,
  AddSafeMemberInput,
  ChangeAccountPasswordInput,
  ListAccountsInput,
  ListSessionsInput,
  ListSafeMembersInput,
  ListUsersInput,
  RemoveSafeMemberInput,
  SessionIdInput,
  SetAccountPasswordInput,
  UpdateAccountInput,
  UserIdInput,
} from './types';

const LIST_ACCOUNTS = 'the List accounts permission on the safe';
const CPM_OPERATIONS = 'the Initiate CPM account management operations permission on the safe';
const MANAGE_MEMBERS = 'the Manage Safe members permission on the safe';
const MANAGE_USERS = 'the vault authorization to manage users';
const AUDIT_USERS = 'the Audit users vault authorization';
// The Get active sessions and Get recordings APIs document no required permission.
const MONITOR_SESSIONS = 'the permission to view the sessions of the safe';
/** Terminate, suspend and resume: set in the Live Sessions Monitoring Settings of the tenant. */
const controlSessionPermission = (list: 'Terminating' | 'Suspending') =>
  `membership in "${list} Live Sessions Users and Groups" (Live Sessions Monitoring Settings, with AllowPSMNotifications set to Yes)`;
/** The 403 and 404 hint of disableUser and enableUser: an Identity-managed user is changed in Identity Administration. */
const identityManagedHint = (enabled: boolean) =>
  `On tenants that manage users in Identity Administration, an Identity-managed user cannot be changed through the vault Users API and answers 403 or 404: ${
    enabled ? 'enable' : 'disable'
  } that user in Identity Administration instead.`;

const accountPath = (accountId: string, suffix = '') =>
  `/Accounts/${pathSegment(accountId)}${suffix}`;
const sessionPath = (sessionId: string, suffix: string) =>
  `/LiveSessions/${pathSegment(sessionId)}${suffix}`;
const userPath = (userId: number, suffix = '') => `/Users/${pathSegment(String(userId))}${suffix}`;

/** Queues a CPM operation on an account; the API answers once the CPM has accepted it. */
const queueCpmOperation = async (
  ctx: ActionContext,
  accountId: string,
  operation: 'Change' | 'Reconcile' | 'Verify',
  data?: Record<string, unknown>
) => {
  await idiraWrite(ctx, {
    method: 'POST',
    path: accountPath(accountId, `/${operation}`),
    data,
    permission: CPM_OPERATIONS,
    target: `account ${accountId}`,
  });
  return { accountId, queued: true };
};

/** The account fields addAccount returns; anything else the API returns is left out. */
const NEW_ACCOUNT_FIELDS = [
  'id',
  'name',
  'address',
  'userName',
  'platformId',
  'safeName',
  'secretType',
  'platformAccountProperties',
  'secretManagement',
  'createdTime',
] as const;

/** The account addAccount creates, for the 409 message: its name, or user name and address, and its safe. */
const describeNewAccount = (input: AddAccountInput): string => {
  const account = input.name ?? [input.userName, input.address].filter(Boolean).join('@');
  return `the account ${account ? `${account} ` : ''}in safe ${input.safeName}`;
};

/** Terminates, suspends or resumes a live privileged session. */
const controlSession = async (
  ctx: ActionContext,
  sessionId: string,
  operation: 'Terminate' | 'Suspend' | 'Resume'
) => {
  await idiraWrite(ctx, {
    method: 'POST',
    path: sessionPath(sessionId, `/${operation}`),
    permission: controlSessionPermission(operation === 'Terminate' ? 'Terminating' : 'Suspending'),
    target: `live session ${sessionId}`,
  });
  return { sessionId };
};

/** Reads one page of live sessions or recordings: both APIs take the same filters. */
const listSessions = (
  ctx: ActionContext,
  input: ListSessionsInput,
  path: '/LiveSessions' | '/Recordings'
) => {
  const offset = input.offset ?? 0;
  const limit = input.limit ?? SESSIONS_DEFAULT_LIMIT;
  return idiraTotalPage(ctx, {
    method: 'GET',
    path,
    field: path.slice(1),
    offset,
    limit,
    params: {
      FromTime: input.fromTime,
      ToTime: input.toTime,
      Safe: input.safeName,
      Search: input.search || undefined,
      Activities: input.activities || undefined,
      Sort: input.sort,
      offset,
      Limit: limit,
    },
    permission: MONITOR_SESSIONS,
    target: path === '/LiveSessions' ? 'live sessions' : 'recordings',
  });
};

/** Disables or enables a vault user. */
const setUserEnabled = async (ctx: ActionContext, userId: number, enabled: boolean) => {
  await idiraWrite(ctx, {
    method: 'POST',
    path: userPath(userId, `/${enabled ? 'enable' : 'disable'}`),
    permission: MANAGE_USERS,
    target: `vault user ${userId}`,
    accessHint: identityManagedHint(enabled),
  });
  return { userId, enabled };
};

/**
 * The token URL is checked when the connector is saved: Kibana requests the token, with the
 * client secret, before any action handler runs, so a check inside a handler would come too late.
 */
const TokenUrlSchema = lazySchema(() =>
  z.url().max(2048).refine(isSecureTokenUrl, INSECURE_TOKEN_URL_MESSAGE)
);

export const IdiraPamSaas: ConnectorSpec = {
  metadata: {
    id: '.idira_pam_saas',
    displayName: 'Idira PAM SaaS',
    description: i18n.translate('connectorSpecs.idiraPamSaas.metadata.description', {
      defaultMessage:
        'Find privileged accounts and rotate, reconcile, or verify their credentials in Idira PAM SaaS',
    }),
    // New third party connectors default to an enterprise license by policy. The floor
    // the actions plugin enforces is gold; raise this only, never lower it below gold.
    minimumLicense: 'enterprise',
    // Agent Builder and Workflows. No events: Privilege Cloud does not push to this connector.
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'oauth_client_credentials',
        // The API expects "Authorization: Bearer <token>". A fixed token type keeps that scheme
        // whatever case the token response's token_type uses.
        defaults: { tokenEndpointAuthMethod: 'client_secret_post', tokenType: 'Bearer' },
        overrides: {
          fields: { tokenUrl: TokenUrlSchema },
          meta: {
            scope: { hidden: true },
            tokenEndpointAuthMethod: { hidden: true },
            tokenType: { hidden: true },
            tokenUrl: {
              placeholder: 'https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken',
              helpText: i18n.translate('connectorSpecs.idiraPamSaas.auth.tokenUrl.helpText', {
                defaultMessage:
                  "Your identity tenant's platform token URL: replace your-tenant-id with your identity tenant ID. The service user needs a role with Privilege Cloud API access, and safe membership with these permissions on each safe it acts on: List accounts, View audit log, Initiate CPM account management operations, Specify next account content, Add accounts, Update account properties, Rename accounts, View Safe members, and Manage Safe members. Disabling and enabling vault users needs the vault authorization to manage users, and reading a vault user needs the Audit users vault authorization. Ending, suspending and resuming live sessions needs AllowPSMNotifications set to Yes and the service user in the Terminating or Suspending Live Sessions Users and Groups. Leave out what you do not use.",
              }),
            },
            clientId: {
              helpText: i18n.translate('connectorSpecs.idiraPamSaas.auth.clientId.helpText', {
                defaultMessage:
                  'The user name of the service user, an Identity Administration user marked as an OAuth confidential client.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z.object({
      apiUrl: UISchemas.url('https://your-subdomain.privilegecloud.cyberark.cloud')
        .max(2048)
        .refine(isSecureApiUrl, INSECURE_API_URL_MESSAGE)
        .refine(hasNoQueryOrFragment, API_URL_QUERY_MESSAGE)
        .describe('Privilege Cloud URL of the tenant')
        .meta({
          label: i18n.translate('connectorSpecs.idiraPamSaas.config.apiUrl.label', {
            defaultMessage: 'Privilege Cloud URL',
          }),
          helpText: i18n.translate('connectorSpecs.idiraPamSaas.config.apiUrl.helpText', {
            defaultMessage:
              'Your tenant address, for example https://your-subdomain.privilegecloud.cyberark.cloud. Tenants that have not moved to Shared Services use https://your-subdomain.privilegecloud.cyberark.com. The token URL is entered with the credentials.',
          }),
        }),
    })
  ),

  validateUrls: { fields: ['apiUrl'] },

  actions: {
    listAccounts: {
      isTool: true,
      scope: 'read',
      description:
        'Search privileged accounts in the vault. Use it first to turn what an alert carries (an account user name, a host address) into an account ID: pass those as search keywords, and narrow with safeName, platformId, a raw filter or a savedFilter such as FailedChange or Recently. Returns one page: value (accounts with id, name, address, userName, platformId, safeName, secretType and secretManagement), count (matching accounts), and nextOffset when another page follows; call again with offset set to nextOffset. Only covers safes where the service user has List accounts.',
      input: ListAccountsInputSchema,
      handler: async (ctx, input: ListAccountsInput) => {
        const offset = input.offset ?? 0;
        return idiraPage(ctx, {
          method: 'GET',
          path: '/Accounts',
          offset,
          params: {
            search: input.search || undefined,
            searchType: input.searchType,
            filter: buildAccountsFilter(input),
            savedfilter: input.savedFilter,
            sort: input.sort || undefined,
            offset,
            limit: input.limit ?? ACCOUNTS_DEFAULT_LIMIT,
          },
          permission: LIST_ACCOUNTS,
          target: 'accounts',
        });
      },
    },

    getAccountDetails: {
      isTool: true,
      scope: 'read',
      description:
        'Get one privileged account by ID: safeName, platformId, address, userName, secretType, createdTime, platformAccountProperties, and secretManagement (automaticManagementEnabled, manualManagementReason, status, lastModifiedTime, lastReconciledTime, lastVerifiedTime, as epoch seconds). Use it to enrich an alert, and after changeAccountPassword, reconcileAccountCredentials or verifyAccountCredentials to see whether the CPM finished: the operation is done when the matching time is later than before the call, and secretManagement.status says succeeded or failed (inProcess while it runs). The record carries no credential.',
      input: AccountIdInputSchema,
      handler: async (ctx, input: AccountIdInput) =>
        idiraRecord(
          ctx,
          {
            method: 'GET',
            path: accountPath(input.accountId),
            permission: LIST_ACCOUNTS,
            target: `account ${input.accountId}`,
          },
          'the account record'
        ),
    },

    getAccountActivity: {
      isTool: true,
      scope: 'read',
      description:
        'Get the newest audit activity of one privileged account, for incident investigation. Returns Activities (at most limit, default 100, newest first by Date; each with Date as Privilege Cloud returns it, epoch seconds or a UTC date-time, User, Action such as "Retrieve Password", ActionID, ClientID, MoreInfo, Reason and Alert), total (the number of activities Privilege Cloud reports), truncated (true when older activities were left out) and newestFirst (false when a Date could not be read: the Privilege Cloud order is kept). The endpoint has no paging, so older activities beyond limit cannot be read. Needs View audit log on the safe. May be unavailable on some tenants.',
      input: AccountActivityInputSchema,
      handler: async (ctx, input: AccountActivityInput) => {
        const options = {
          method: 'GET' as const,
          path: accountPath(input.accountId, '/Activities'),
          permission: 'the View audit log permission on the safe',
          target: `activities of account ${input.accountId}`,
        };
        const { status, data } = await idiraRequest<unknown>(ctx, options);
        if (!isListBody(data, 'Activities')) {
          throw unexpectedListBodyError(options, status, data, 'Activities');
        }
        return newestActivities(data, input.limit);
      },
    },

    listLiveSessions: {
      isTool: true,
      scope: 'read',
      description:
        'List the live privileged sessions running through the session manager (PSM), to find a session to watch, suspend or end. Filter by start time (fromTime, toTime as Unix seconds), safeName, search keywords (vault user, account user name, target address) or activities; sort by "-RiskScore" to put the riskiest session first. Returns one page: value (sessions as PAM SaaS returns them, with SessionGuid (the ID that ends, suspends or resumes the session), User, AccountUsername, AccountAddress, SafeName, Protocol, Start, RiskScore, CanTerminate and CanSuspend), count (the Total PAM SaaS reports), and nextOffset when another page follows; call again with offset set to nextOffset.',
      input: ListSessionsInputSchema,
      handler: async (ctx, input: ListSessionsInput) => listSessions(ctx, input, '/LiveSessions'),
    },

    terminateSession: {
      // Not offered to agents: it disconnects a privileged user from the target at once.
      isTool: false,
      scope: 'destroy',
      description:
        'End a live privileged session (PSM) by its SessionGuid from listLiveSessions: the user is disconnected from the target at once, which cuts off an attacker connected through the vault. PSM for SSH sessions cannot be ended this way. Returns sessionId. The service user must be in "Terminating Live Sessions Users and Groups" and the tenant must have AllowPSMNotifications set to Yes; CanTerminate in listLiveSessions tells whether it can end that session.',
      input: SessionIdInputSchema,
      handler: async (ctx, input: SessionIdInput) =>
        controlSession(ctx, input.sessionId, 'Terminate'),
    },

    suspendSession: {
      // Not offered to agents: it freezes a privileged user's session.
      isTool: false,
      scope: 'destroy',
      description:
        'Suspend a live privileged session (PSM) by its SessionGuid from listLiveSessions: the user stays connected but cannot interact with the target until the session is resumed, so a session can be frozen for review before deciding whether to end it. PSM for SSH sessions cannot be suspended. Returns sessionId. Reverse with resumeSession. The service user must be in "Suspending Live Sessions Users and Groups" and the tenant must have AllowPSMNotifications set to Yes; CanSuspend in listLiveSessions tells whether it can suspend that session.',
      input: SessionIdInputSchema,
      handler: async (ctx, input: SessionIdInput) =>
        controlSession(ctx, input.sessionId, 'Suspend'),
    },

    resumeSession: {
      // Not offered to agents: it gives a suspended user control of the target again.
      isTool: false,
      scope: 'destroy',
      description:
        'Resume a suspended live privileged session (PSM) by its SessionGuid, giving the user control of the target again. Returns sessionId. Needs the same rights as suspendSession.',
      input: SessionIdInputSchema,
      handler: async (ctx, input: SessionIdInput) => controlSession(ctx, input.sessionId, 'Resume'),
    },

    listRecordings: {
      isTool: true,
      scope: 'read',
      description:
        'List recorded (ended) privileged sessions, to attach session evidence to an investigation. Takes the same filters as listLiveSessions: fromTime, toTime (Unix seconds), safeName, search keywords (vault user, account user name, target address), activities and sort. Returns one page: value (recordings as PAM SaaS returns them, with SessionID, SessionGuid, User, AccountUsername, AccountAddress, SafeName, Protocol, Start, End, Duration, RiskScore and RecordingFiles, the metadata of each recording file), count (the Total PAM SaaS reports), and nextOffset when another page follows; call again with offset set to nextOffset. Returns metadata only: the recording itself is a video stream and is watched in the PAM SaaS portal.',
      input: ListSessionsInputSchema,
      handler: async (ctx, input: ListSessionsInput) => listSessions(ctx, input, '/Recordings'),
    },

    changeAccountPassword: {
      isTool: true,
      scope: 'destroy',
      description:
        "Have the CPM change the account's credential to a new random value now, on the target and in the vault: the first containment step for a compromised credential. The account must be managed by the CPM. Changes only this account unless changeEntireGroup is true (then every account in its account group changes). Accounts in an account group share one credential: to contain a compromised grouped credential, set changeEntireGroup to true, or the other accounts in the group keep the old value. Returns accountId and queued: true once the CPM accepts the request, not when it finishes; poll getAccountDetails until secretManagement.lastModifiedTime is later than before and secretManagement.status is succeeded.",
      input: ChangeAccountPasswordInputSchema,
      handler: async (ctx, input: ChangeAccountPasswordInput) =>
        queueCpmOperation(ctx, input.accountId, 'Change', {
          // Sent every time, under both names the vendor docs use: when omitted, the whole group changes.
          ChangeEntireGroup: input.changeEntireGroup ?? false,
          ChangeCredsForGroup: input.changeEntireGroup ?? false,
        }),
    },

    reconcileAccountCredentials: {
      isTool: true,
      scope: 'destroy',
      description:
        "Have the CPM reconcile the account: it uses the platform's reconcile account to set a new credential on the target and in the vault, bringing them back in sync after someone changed the credential outside Privilege Cloud. Returns accountId and queued: true once accepted; confirm with getAccountDetails (secretManagement.lastReconciledTime later than before, secretManagement.status succeeded).",
      input: AccountIdInputSchema,
      handler: async (ctx, input: AccountIdInput) =>
        queueCpmOperation(ctx, input.accountId, 'Reconcile'),
    },

    verifyAccountCredentials: {
      isTool: true,
      scope: 'destroy',
      description:
        "Have the CPM check that the vaulted credential still works on the target. It changes no credential, but a failed check marks the account's status as failed. Returns accountId and queued: true once accepted; read the outcome with getAccountDetails (secretManagement.lastVerifiedTime later than before; secretManagement.status succeeded or failed). If it failed, reconcileAccountCredentials restores the sync.",
      input: AccountIdInputSchema,
      handler: async (ctx, input: AccountIdInput) =>
        queueCpmOperation(ctx, input.accountId, 'Verify'),
    },

    setAccountPassword: {
      // Not offered to agents: the caller chooses the new password, and a tool call would put it in
      // the conversation. Run through the connector execute API, the value is passed straight to
      // Privilege Cloud: Kibana keeps no copy (no task params, no event log entry), and the
      // connector never logs or returns it and redacts it from errors.
      isTool: false,
      scope: 'destroy',
      description:
        "Have the CPM change the account's credential to a value you supply (set next password), now or at the next scheduled change. Use changeAccountPassword instead unless a known value is required. newCredentials is a secret: take it from a secret store, never from alert data; it is passed straight to Privilege Cloud and never stored, logged or returned by the connector. Returns accountId and queued: true once accepted; confirm with getAccountDetails. Needs Initiate CPM account management operations and Specify next account content on the safe.",
      input: SetAccountPasswordInputSchema,
      handler: async (ctx, input: SetAccountPasswordInput) => {
        await idiraWrite(ctx, {
          method: 'POST',
          path: accountPath(input.accountId, '/SetNextPassword'),
          data: {
            NewCredentials: input.newCredentials,
            ...(input.changeImmediately === undefined
              ? {}
              : { ChangeImmediately: input.changeImmediately }),
          },
          permission: `${CPM_OPERATIONS}, and Specify next account content`,
          target: `account ${input.accountId}`,
          redact: [input.newCredentials],
        });
        return { accountId: input.accountId, queued: true };
      },
    },

    addAccount: {
      // Not offered to agents: it adds an account that the CPM then manages. It sends no
      // credential: a workflow step stores its input with the execution.
      isTool: false,
      scope: 'write',
      description:
        'Onboard a privileged account into a safe so the vault stores and the CPM manages its credential. safeName and platformId are required; address, userName, name, platformAccountProperties and secretManagement are optional. No credential is sent: have the CPM set one afterwards, for example with reconcileAccountCredentials when the platform has a reconcile account. Returns the id, name, address, userName, platformId, safeName, secretType, platformAccountProperties, secretManagement and createdTime of the new account. Fails with "Already exists" when the account is already in the safe. Needs Add accounts on the safe (and Update account properties when setting properties).',
      input: AddAccountInputSchema,
      handler: async (ctx, input: AddAccountInput) => {
        const account = await idiraRecord(
          ctx,
          {
            method: 'POST',
            path: '/Accounts',
            data: input,
            permission: 'the Add accounts permission on the safe',
            target: `safe ${input.safeName} or platform ${input.platformId}`,
            conflictTarget: describeNewAccount(input),
          },
          'the new account record'
        );
        return Object.fromEntries(
          NEW_ACCOUNT_FIELDS.filter((field) => field in account).map((field) => [
            field,
            account[field],
          ])
        );
      },
    },

    updateAccount: {
      // Not offered to agents: a changed address makes the CPM log on to, and send the
      // credential to, another host.
      isTool: false,
      scope: 'destroy',
      description:
        'Replace stored properties of a privileged account: address, name, platformId, userName, or a platform account property, as JSON Patch replace operations (at most 50). Properties the operations do not name keep their values. It does not change the credential. Returns the updated account record. Read the account with getAccountDetails first to record the old values. Needs Update account properties on the safe, and Rename accounts to change the name.',
      input: UpdateAccountInputSchema,
      handler: async (ctx, input: UpdateAccountInput) =>
        idiraRecord(
          ctx,
          {
            method: 'PATCH',
            path: accountPath(input.accountId),
            data: input.operations,
            permission: 'the Update account properties permission on the safe',
            target: `account ${input.accountId}`,
          },
          'the updated account record'
        ),
    },

    listSafeMembers: {
      isTool: true,
      scope: 'read',
      description:
        'List the members of a safe: who can reach the accounts in it. Returns one page: value (members with memberName, memberType, memberId, permissions, membershipExpirationDate and isPredefinedUser), count, and nextOffset when another page follows; call again with offset set to nextOffset. Use it to see who can reach the accounts of a safe and to record the permissions of a member before access changes. Needs View Safe members on the safe.',
      input: ListSafeMembersInputSchema,
      handler: async (ctx, input: ListSafeMembersInput) => {
        const offset = input.offset ?? 0;
        return idiraPage(ctx, {
          method: 'GET',
          path: membersPath(input.safeName),
          offset,
          params: {
            search: input.search || undefined,
            filter: input.filter || undefined,
            sort: input.sort || undefined,
            offset,
            limit: input.limit ?? MEMBERS_DEFAULT_LIMIT,
          },
          permission: 'the View Safe members permission on the safe',
          target: `safe ${input.safeName}`,
        });
      },
    },

    addSafeMember: {
      // Not offered to agents: it grants access to the privileged credentials in a safe.
      isTool: false,
      scope: 'write',
      description:
        'Grant an existing vault or directory user, group or role access to a safe with the given permissions. Set membershipExpirationDate (epoch seconds) for just-in-time access: the vault removes the membership by itself at that time. Always returns safeName, memberName, memberType, permissions, membershipExpirationDate, added and alreadyMember, and no other field of the member record (read memberId and the rest with listSafeMembers). For a new member these values come from the record the API returned, or from the request when the API answers 201 with an empty body, with added: true and alreadyMember: false. When the member is already in the safe, the membership is not changed or read: added: false, alreadyMember: true, and permissions and membershipExpirationDate are null, so a repeated call is safe; compare with listSafeMembers when the permissions matter. Needs Manage Safe members on the safe.',
      input: AddSafeMemberInputSchema,
      handler: async (ctx, input: AddSafeMemberInput) => {
        const options = {
          method: 'POST' as const,
          path: membersPath(input.safeName),
          data: {
            memberName: input.memberName,
            memberType: input.memberType,
            searchIn: input.searchIn,
            membershipExpirationDate: input.membershipExpirationDate,
            permissions: input.permissions,
          },
          permission: MANAGE_MEMBERS,
          target: `safe ${input.safeName} or member ${input.memberName}`,
        };
        let answer: { status: number; data: unknown };
        try {
          answer = await idiraRequest<unknown>(ctx, options);
        } catch (error) {
          if (isAlreadyMemberError(error)) {
            return {
              safeName: input.safeName,
              memberName: input.memberName,
              memberType: input.memberType,
              permissions: null,
              membershipExpirationDate: null,
              added: false,
              alreadyMember: true,
            };
          }
          throw error;
        }
        const { status, data } = answer;
        let member: Record<string, unknown>;
        if (isRecord(data)) {
          member = data;
        } else if ((status === 201 || status === 204) && isEmptyBody(data)) {
          // The vendor may answer a created member with an empty body: fall back to what was sent.
          member = {};
        } else {
          throw unexpectedRecordBodyError(
            options,
            status,
            data,
            'the safe member record',
            'memberName'
          );
        }
        return {
          safeName: member.safeName ?? input.safeName,
          memberName: member.memberName ?? input.memberName,
          memberType: member.memberType ?? input.memberType,
          permissions: member.permissions ?? input.permissions,
          // An explicit null from the vault means the membership does not expire: keep it.
          membershipExpirationDate:
            member.membershipExpirationDate !== undefined
              ? member.membershipExpirationDate
              : (input.membershipExpirationDate ?? null),
          added: true,
          alreadyMember: false,
        };
      },
    },

    removeSafeMember: {
      // Not offered to agents: removing a member cuts production access at once.
      isTool: false,
      scope: 'destroy',
      description:
        'Remove a member, and all of its permissions, from a safe: the fastest way to cut access to the accounts in it without touching the credentials. Returns safeName, memberName and removed: true. Fails with "Not found" when the member is not in the safe or the safe does not exist. Record the permissions with listSafeMembers first: addSafeMember restores them. Needs Manage Safe members on the safe.',
      input: RemoveSafeMemberInputSchema,
      handler: async (ctx, input: RemoveSafeMemberInput) => {
        await idiraWrite(ctx, {
          method: 'DELETE',
          path: memberPath(input.safeName, input.memberName),
          permission: MANAGE_MEMBERS,
          target: `member ${input.memberName} of safe ${input.safeName}`,
        });
        return { safeName: input.safeName, memberName: input.memberName, removed: true };
      },
    },

    disableUser: {
      // Not offered to agents: disabling a vault user cuts production access at once.
      isTool: false,
      scope: 'destroy',
      description:
        'Disable a vault user by numeric user ID so it can no longer log on to the vault. Acts on vault users only, never on the Identity directory account; users managed in Identity Administration answer 403 or 404. Returns userId and enabled: false. Reverse with enableUser.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => setUserEnabled(ctx, input.userId, false),
    },

    enableUser: {
      // Not offered to agents: it lifts the containment of a disabled user.
      isTool: false,
      scope: 'destroy',
      description:
        'Enable a disabled vault user, by numeric user ID, once the investigation clears it. It does not clear a lockout after failed logons. Vault users only; users managed in Identity Administration answer 403 or 404. Returns userId and enabled: true.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => setUserEnabled(ctx, input.userId, true),
    },

    listUsers: {
      isTool: true,
      scope: 'read',
      description:
        'Find vault users, to turn the user name an alert carries into the numeric user ID that getVaultUser takes: pass userName for an exact match, or search keywords (user name, first and last name); narrow with userType or componentUser, and sort. Set extendedDetails to true to also get the enabled and suspended state of each user and group memberships. Returns one page: value (users as Privilege Cloud returns them, each with id, username, source, userType, componentUser and location), count (the Total Privilege Cloud reports), and nextOffset when another page follows; call again with offset set to nextOffset. Vault users only, not Identity directory accounts. Needs the Audit users vault authorization.',
      input: ListUsersInputSchema,
      handler: async (ctx, input: ListUsersInput) => {
        const offset = input.offset ?? 0;
        const limit = input.limit ?? USERS_DEFAULT_LIMIT;
        return idiraTotalPage(ctx, {
          method: 'GET',
          path: '/Users',
          field: 'Users',
          offset,
          limit,
          params: {
            search: input.search || undefined,
            filter: buildUsersFilter(input),
            sort: input.sort || undefined,
            ExtendedDetails: input.extendedDetails,
            pageOffset: offset,
            pageSize: limit,
          },
          permission: AUDIT_USERS,
          target: 'vault users',
        });
      },
    },

    getVaultUser: {
      isTool: true,
      scope: 'read',
      description:
        'Get one vault user by numeric user ID, as Privilege Cloud returns it (id, username, source, userType, componentUser, location, vaultAuthorization, authenticationMethod, and state fields such as suspended, true after too many failed logons), plus enabled: the user state (false while the user is disabled, true once it is enabled again, null when Privilege Cloud returns no state). Use it to confirm that a vault user was disabled or enabled. Vault users only, not Identity directory accounts. Needs the Audit users vault authorization.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) =>
        withEnabledState(
          await idiraRecord(
            ctx,
            {
              method: 'GET',
              path: userPath(input.userId),
              permission: AUDIT_USERS,
              target: `vault user ${input.userId}`,
            },
            'the vault user record'
          )
        ),
    },
  },

  skill: [
    '## Idira PAM SaaS',
    '',
    'Privileged-access response on the Privilege Cloud vault (formerly CyberArk Privilege Cloud): find accounts, review their audit activity and who can reach their safe, and have the Central Policy Manager (CPM) rotate, reconcile or verify credentials.',
    '',
    '### Finding IDs',
    '- An alert carries a user name or host address, not an account ID. Call `listAccounts` with them as `search` keywords (narrow with `safeName` or `platformId`), then use `value[].id` (for example "12_3") with the other account actions.',
    '- If several accounts match, compare `address`, `userName` and `safeName`, or ask; never act on a guessed ID.',
    '- `safeName` from an account record is the input for `listSafeMembers`.',
    '- A vault user name from an alert becomes a numeric user ID with `listUsers` (`userName` for an exact match, `search` for keywords); `getVaultUser` takes that ID.',
    '',
    '### Privileged sessions',
    '- `listLiveSessions` lists live privileged sessions; set `sort` to "-RiskScore" for the riskiest first, and narrow with `fromTime`/`toTime` (Unix seconds), `safeName` or `search`. `SessionGuid` identifies a session.',
    '- `listRecordings` lists ended sessions with the same filters, for evidence.',
    '- Turn a session into an account with `listAccounts`, searching for the session account user name and address, then investigate with `getAccountDetails` and `getAccountActivity`.',
    '',
    '### Containing a compromised credential',
    '1. `getAccountDetails` and record `secretManagement.lastModifiedTime`.',
    '2. `changeAccountPassword` (random value). It returns `queued: true`, not completion.',
    '3. Poll `getAccountDetails` until `secretManagement.lastModifiedTime` is later than the recorded value; `secretManagement.status` then says `succeeded` or `failed` (`inProcess` while the CPM works). If it failed or the target was changed out of band, call `reconcileAccountCredentials` and poll `secretManagement.lastReconciledTime` the same way.',
    '4. Record who can reach the safe with `listSafeMembers` (with `permissions`) and report it.',
    '5. Ending, suspending or resuming sessions, removing safe members, granting access, disabling or re-enabling vault users, setting a chosen password and changing account properties are done by a person in the PAM SaaS portal or by a workflow: say what should be done.',
    '',
    '### Gotchas',
    '- Rotating and reconciling change production credentials: act only on a confirmed incident or an explicit request, and say what you are about to do.',
    '- `verifyAccountCredentials` changes no credential, but a failed verification marks the account as failed.',
    '- Permissions are per safe: a 403 on one safe and not another means the service user lacks the named permission on that safe.',
    '- `listAccounts`, `listSafeMembers`, `listLiveSessions`, `listRecordings` and `listUsers` return one page; continue with `offset` set to `nextOffset` until `nextOffset` is absent.',
  ].join('\n'),

  test: {
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
    description:
      'Gets a token from the identity tenant and lists at most one account, to verify the token URL, the client credentials, the Privilege Cloud URL, and API access. Fails unless the answer is an accounts list.',
    handler: async (ctx) => {
      const { status, data } = await idiraRequest<unknown>(ctx, {
        method: 'GET',
        path: '/Accounts',
        params: { limit: 1 },
        permission: 'Privilege Cloud API access (a role with Privilege Cloud access)',
        target: 'the Privilege Cloud Accounts API (check the Privilege Cloud URL)',
      });
      if (!isListBody(data)) {
        throw new IdiraApiError(
          `Privilege Cloud answered GET /PasswordVault/API/Accounts with HTTP ${status} and ${describeUnexpectedBody(
            data
          )} instead of an accounts list. Check the Privilege Cloud URL: enter the tenant's Privilege Cloud address, for example https://your-subdomain.privilegecloud.cyberark.cloud, not the portal or identity tenant address.`
        );
      }
      return { message: 'Connected to Idira PAM SaaS.' };
    },
  },
};
