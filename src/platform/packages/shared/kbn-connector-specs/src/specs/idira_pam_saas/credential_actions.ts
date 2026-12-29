/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { accountPath, idiraRequest } from './client';
import {
  AccountIdInputSchema,
  ChangeAccountPasswordInputSchema,
  SetAccountPasswordInputSchema,
  type AccountIdInput,
  type ChangeAccountPasswordInput,
  type SetAccountPasswordInput,
} from './types';

/** Asks the CPM for an operation. The answer is empty: the CPM runs it in the background. */
const startCpmOperation = async (
  ctx: ActionContext,
  accountId: string,
  operation: 'Change' | 'Reconcile' | 'Verify',
  data?: Record<string, unknown>
) => {
  await idiraRequest(ctx, { method: 'POST', path: accountPath(accountId, `/${operation}`), data });
  return { accountId };
};

export const credentialActions: ConnectorSpec['actions'] = {
  changeAccountPassword: {
    // Not offered to agents: it replaces a production credential and cannot be undone.
    isTool: false,
    scope: 'destroy',
    description:
      "Have the CPM change the account's credential to a new random value now, on the target and in the vault: the first containment step for a compromised credential. The account must be managed by the CPM. Changes only this account unless changeEntireGroup is true (then every account in its account group changes). Accounts in an account group share one credential: to contain a compromised grouped credential, set changeEntireGroup to true, or the other accounts in the group keep the old value. Returns accountId once the CPM accepts the request, not when it finishes; poll getAccountDetails until secretManagement.lastModifiedTime is later than before and secretManagement.status is succeeded.",
    input: ChangeAccountPasswordInputSchema,
    handler: async (ctx, input: ChangeAccountPasswordInput) =>
      startCpmOperation(ctx, input.accountId, 'Change', {
        // Sent every time, under both names the vendor docs use: when omitted, the whole group changes.
        ChangeEntireGroup: input.changeEntireGroup ?? false,
        ChangeCredsForGroup: input.changeEntireGroup ?? false,
      }),
  },

  reconcileAccountCredentials: {
    // Not offered to agents: it replaces a production credential and cannot be undone.
    isTool: false,
    scope: 'destroy',
    description:
      "Have the CPM reconcile the account: it uses the platform's reconcile account to set a new credential on the target and in the vault, bringing them back in sync after someone changed the credential outside Privilege Cloud. Returns accountId once the request is accepted, not when it finishes; confirm with getAccountDetails (secretManagement.lastReconciledTime later than before, secretManagement.status succeeded).",
    input: AccountIdInputSchema,
    handler: async (ctx, input: AccountIdInput) =>
      startCpmOperation(ctx, input.accountId, 'Reconcile'),
  },

  verifyAccountCredentials: {
    isTool: true,
    scope: 'destroy',
    description:
      "Have the CPM check that the vaulted credential still works on the target. The check itself changes no credential, but a failed check marks the account's status as failed, and the CPM can then replace the credential if the account's platform reconciles out-of-sync passwords automatically. Returns accountId once the request is accepted, not when it finishes; read the outcome with getAccountDetails (secretManagement.lastVerifiedTime later than before; secretManagement.status succeeded or failed). If it failed and the platform does not reconcile automatically, a person or a workflow has to reconcile the account.",
    input: AccountIdInputSchema,
    handler: async (ctx, input: AccountIdInput) =>
      startCpmOperation(ctx, input.accountId, 'Verify'),
  },

  setAccountPassword: {
    // Not offered to agents: the caller chooses the new password, and a tool call would put it in
    // the conversation.
    isTool: false,
    scope: 'destroy',
    description:
      "Have the CPM change the account's credential to a value you supply (set next password), now or at the next scheduled change. Use changeAccountPassword instead unless a known value is required. newCredentials is a secret: take it from a secret store, never from alert data; the connector does not log or return it, but in a workflow the step input, this value included, is saved with the execution. Returns accountId once the request is accepted, not when it finishes; confirm with getAccountDetails. Needs Initiate CPM account management operations and Specify next account content on the safe.",
    input: SetAccountPasswordInputSchema,
    handler: async (ctx, input: SetAccountPasswordInput) => {
      await idiraRequest(ctx, {
        method: 'POST',
        path: accountPath(input.accountId, '/SetNextPassword'),
        data: {
          NewCredentials: input.newCredentials,
          ChangeImmediately: input.changeImmediately,
        },
        sendsSecret: true,
      });
      return { accountId: input.accountId };
    },
  },
};
