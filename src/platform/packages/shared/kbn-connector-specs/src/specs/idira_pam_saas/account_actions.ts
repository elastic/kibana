/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { accountPath, idiraRequest } from './client';
import {
  AccountIdInputSchema,
  AddAccountInputSchema,
  ListAccountsInputSchema,
  UpdateAccountInputSchema,
  type AccountIdInput,
  type AddAccountInput,
  type ListAccountsInput,
  type UpdateAccountInput,
} from './types';

/** "safeName eq X AND <raw filter>", or undefined when there is no condition. */
export const buildAccountsFilter = ({ safeName, filter }: ListAccountsInput): string | undefined =>
  [safeName && `safeName eq ${safeName}`, filter].filter(Boolean).join(' AND ') || undefined;

export const accountActions: ConnectorSpec['actions'] = {
  listAccounts: {
    isTool: true,
    scope: 'read',
    description:
      'Search privileged accounts in the vault. Use it first to turn what an alert carries (an account user name, a host address) into an account ID: pass those as search keywords (they also match the platform name, for example UnixSSH), and narrow with safeName, a raw filter (only safeName eq and modificationTime gte) or a savedFilter such as FailedChange or Recently. Returns one page: value (accounts with id, name, address, userName, platformId, safeName, secretType and secretManagement), count (matching accounts), and nextLink when another page follows; call again with offset set to the offset in nextLink. Only covers safes where the service user has List accounts.',
    input: ListAccountsInputSchema,
    handler: async (ctx, input: ListAccountsInput) =>
      idiraRequest(ctx, {
        method: 'GET',
        path: '/Accounts',
        params: {
          search: input.search || undefined,
          searchType: input.searchType,
          filter: buildAccountsFilter(input),
          savedfilter: input.savedFilter,
          sort: input.sort || undefined,
          offset: input.offset,
          limit: input.limit,
        },
      }),
  },

  getAccountDetails: {
    isTool: true,
    scope: 'read',
    description:
      'Get one privileged account by ID: safeName, platformId, address, userName, secretType, createdTime, platformAccountProperties, and secretManagement (automaticManagementEnabled, manualManagementReason, status, lastModifiedTime, lastReconciledTime, lastVerifiedTime, as epoch seconds). Use it to enrich an alert, and after a credential change, reconcile or verification to see whether the CPM finished: the operation is done when the matching time is later than before the call, and secretManagement.status says succeeded or failed (inProcess while it runs). The record carries no credential.',
    input: AccountIdInputSchema,
    handler: async (ctx, input: AccountIdInput) =>
      idiraRequest(ctx, { method: 'GET', path: accountPath(input.accountId) }),
  },

  getAccountActivity: {
    isTool: true,
    scope: 'read',
    description:
      'Get the audit activity of one privileged account, for incident investigation. Returns Activities (each with Date, User, Action such as "Retrieve Password", ActionID, ClientID, MoreInfo, Reason and Alert) and Total. The endpoint has no paging or filters: it returns every activity in one answer, so compare Date to find the newest. Needs View audit log on the safe. May be unavailable on some tenants.',
    input: AccountIdInputSchema,
    handler: async (ctx, input: AccountIdInput) =>
      idiraRequest(ctx, { method: 'GET', path: accountPath(input.accountId, '/Activities') }),
  },

  addAccount: {
    // Not offered to agents: it adds an account that the CPM then manages. It sends no
    // credential: a workflow step stores its input with the execution.
    isTool: false,
    scope: 'write',
    description:
      'Onboard a privileged account into a safe so the vault stores and the CPM manages its credential. safeName and platformId are required; address, userName, name, platformAccountProperties and secretManagement are optional. No credential is sent: have the CPM set one afterwards, for example with reconcileAccountCredentials when the platform has a reconcile account. Returns the new account record, with its id. Fails with HTTP 409 when the account is already in the safe. Needs Add accounts on the safe (and Update account properties when setting properties).',
    input: AddAccountInputSchema,
    handler: async (ctx, input: AddAccountInput) =>
      idiraRequest(ctx, { method: 'POST', path: '/Accounts', data: input }),
  },

  updateAccount: {
    // Not offered to agents: a changed address makes the CPM log on to, and send the
    // credential to, another host.
    isTool: false,
    scope: 'destroy',
    description:
      'Replace stored properties of a privileged account: address, name, platformId, userName, or a platform account property, as JSON Patch replace operations (at most 50). Properties the operations do not name keep their values. It does not change the credential. Returns the updated account record: changing the name can give the account a new id, so use the id in the result for later calls. Read the account with getAccountDetails first to record the old values. Needs Update account properties on the safe, and Rename accounts to change the name.',
    input: UpdateAccountInputSchema,
    handler: async (ctx, input: UpdateAccountInput) =>
      idiraRequest(ctx, {
        method: 'PATCH',
        path: accountPath(input.accountId),
        data: input.operations,
      }),
  },
};
