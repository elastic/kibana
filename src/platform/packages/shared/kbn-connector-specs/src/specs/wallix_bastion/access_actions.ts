/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pick } from 'lodash';
import type { ConnectorSpec } from '../../connector_spec';
import { bastionRequest, NOT_THE_API, searchQuery } from './client';
import {
  CancelApprovalInputSchema,
  ListAccountsInputSchema,
  ListApprovalsInputSchema,
  RejectApprovalInputSchema,
  RotateAccountCredentialInputSchema,
} from './types';
import type {
  CancelApprovalInput,
  ListAccountsInput,
  ListApprovalsInput,
  RejectApprovalInput,
  RotateAccountCredentialInput,
} from './types';

const ACCOUNT_FIELDS =
  'id,account_name,account_login,domain,device,application,description,domain_password_change,auto_change_password,auto_change_ssh_key,checkout_policy,credentials';

interface BastionAccount extends Record<string, unknown> {
  credentials?: Array<Record<string, unknown>>;
}

export const accessActions: ConnectorSpec['actions'] = {
  listApprovals: {
    isTool: true,
    scope: 'read',
    description:
      'List the access requests, newest first. Returns the user, target, status, period, ticket, and comment of each one, and the responses of the approvers.',
    input: ListApprovalsInputSchema,
    handler: async (ctx, input: ListApprovalsInput) => ({
      approvals: await bastionRequest(ctx, {
        method: 'GET',
        path: '/approvals',
        params: {
          approval_id: input.approvalId,
          q: searchQuery({ user_name: input.username, status: input.status }),
          sort: '-begin,id',
          limit: input.limit,
          offset: input.offset,
        },
      }),
    }),
  },

  rejectApproval: {
    // It takes an access from a person, so it is kept for workflows.
    isTool: false,
    scope: 'destroy',
    description:
      'Reject a pending access request. This is final, and WALLIX Bastion sends the comment to the user. The connector user must be an approver of the request. Returns the requested status, so check it with listApprovals.',
    input: RejectApprovalInputSchema,
    handler: async (ctx, { approvalId, comment }: RejectApprovalInput) => {
      await bastionRequest(ctx, {
        method: 'POST',
        path: '/approvals/assignments',
        data: { id: approvalId, approved: false, comment },
      });
      return { approvalId, requestedStatus: 'rejected' };
    },
  },

  cancelApproval: {
    // It takes an access from a person, so it is kept for workflows.
    isTool: false,
    scope: 'destroy',
    description:
      'Cancel an accepted access request that has not expired, so that the user cannot connect again with it. Run it before killSession. The user can send a new request. The connector user must be an approver of the request. Returns the requested status, so check it with listApprovals.',
    input: CancelApprovalInputSchema,
    handler: async (ctx, { approvalId, comment }: CancelApprovalInput) => {
      await bastionRequest(ctx, {
        method: 'POST',
        path: '/approvals/assignments/cancel',
        data: { id: approvalId, comment },
      });
      return { approvalId, requestedStatus: 'cancelled' };
    },
  },

  listAccounts: {
    isTool: true,
    scope: 'read',
    description:
      'List the target accounts that WALLIX Bastion manages. Returns the domain, the device, and the id and type of each stored credential, never a password or a key.',
    input: ListAccountsInputSchema,
    handler: async (ctx, input: ListAccountsInput) => {
      const accounts = await bastionRequest<BastionAccount[]>(ctx, {
        method: 'GET',
        path: '/accounts',
        params: {
          q: searchQuery({
            id: input.accountId,
            account_name: input.accountName,
            domain: input.domain,
            device: input.device,
          }),
          fields: ACCOUNT_FIELDS,
          sort: 'account_name,id',
          limit: input.limit,
          offset: input.offset,
        },
      });
      if (!Array.isArray(accounts)) {
        throw new Error(NOT_THE_API);
      }
      return {
        accounts: accounts.map(({ credentials, ...account }) => ({
          ...account,
          // The rest of a credential describes the secret. WALLIX can leave out the whole field.
          credentials: credentials?.map((credential) => pick(credential, ['id', 'type'])),
        })),
      };
    },
  },

  rotateAccountCredential: {
    // People and services lose their access to the target, so it is kept for workflows.
    isTool: false,
    scope: 'destroy',
    description:
      'Replace the password or SSH key of a target account with a generated one, on the target too. People and services that use the old one lose access. Needs a password change policy on the domain of the account. Returns that the request was accepted: compare the id of the credential in listAccounts before and after.',
    input: RotateAccountCredentialInputSchema,
    handler: async (ctx, { accountId, credentialType }: RotateAccountCredentialInput) => {
      await bastionRequest(ctx, {
        method: 'PUT',
        path: `/accountchangepassword/${encodeURIComponent(accountId)}/${credentialType}`,
        // Without a value, WALLIX generates one.
        data: {},
      });
      return { accountId, credentialType, rotationRequested: true };
    },
  },
};
