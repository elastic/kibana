/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Account security actions: third-party OAuth grants, app passwords and 2SV backup codes. */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  arrayField,
  assertWriteCapableAuth,
  directoryPath,
  googleRequest,
  withoutBookkeeping,
} from './client';
import { redactVerificationCodes } from './format';
import {
  RevokeAppPasswordsInputSchema,
  RevokeUserTokenInputSchema,
  UserKeyInputSchema,
} from './types';
import type { RevokeAppPasswordsInput, RevokeUserTokenInput, UserKeyInput } from './types';

const listUserItems = async (ctx: ActionContext, userKey: string, collection: string) => {
  const { data } = await googleRequest<unknown>(ctx, {
    method: 'GET',
    path: directoryPath('users', userKey, collection),
  });
  return arrayField<Record<string, unknown>>(data, 'items');
};

export const securityActions = {
  listUserTokens: {
    isTool: true,
    scope: 'read',
    description:
      "List the third-party apps a user granted OAuth access to, with each app's clientId, display name and granted scopes. Revoking a grant is done by an administrator, not by an agent. Needs OAuth 2.0 authorization code or bearer token authentication; it fails on a connector that uses Quick Connect (Elastic managed) authentication.",
    input: UserKeyInputSchema,
    handler: async (ctx, input: UserKeyInput) => {
      assertWriteCapableAuth(ctx, 'listUserTokens');
      return {
        items: (await listUserItems(ctx, input.userKey, 'tokens')).map(withoutBookkeeping),
      };
    },
  },

  revokeUserToken: {
    isTool: false,
    scope: 'destroy',
    description:
      "Revoke a user's OAuth grant for one third-party app by clientId, cutting that app's access to the account. Returns status revoked. Google also accepts a clientId the user never granted, so revoked does not prove a grant existed.",
    input: RevokeUserTokenInputSchema,
    handler: async (ctx, input: RevokeUserTokenInput) => {
      assertWriteCapableAuth(ctx, 'revokeUserToken');
      await googleRequest(ctx, {
        method: 'DELETE',
        path: directoryPath('users', input.userKey, 'tokens', input.clientId),
      });
      return { userKey: input.userKey, clientId: input.clientId, status: 'revoked' };
    },
  },

  listAppPasswords: {
    isTool: true,
    scope: 'read',
    description:
      "List a user's app passwords with their codeId, name, creation time and last-used time. Revoking an app password is done by an administrator, not by an agent. Needs OAuth 2.0 authorization code or bearer token authentication; it fails on a connector that uses Quick Connect (Elastic managed) authentication.",
    input: UserKeyInputSchema,
    handler: async (ctx, input: UserKeyInput) => {
      assertWriteCapableAuth(ctx, 'listAppPasswords');
      return {
        items: (await listUserItems(ctx, input.userKey, 'asps')).map(withoutBookkeeping),
      };
    },
  },

  revokeAppPasswords: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete one app password of a user by codeId, so apps that use it can no longer sign in. Returns status revoked.',
    input: RevokeAppPasswordsInputSchema,
    handler: async (ctx, input: RevokeAppPasswordsInput) => {
      assertWriteCapableAuth(ctx, 'revokeAppPasswords');
      await googleRequest(ctx, {
        method: 'DELETE',
        path: directoryPath('users', input.userKey, 'asps', input.codeId),
      });
      return { userKey: input.userKey, codeId: input.codeId, status: 'revoked' };
    },
  },

  listVerificationCodes: {
    isTool: true,
    scope: 'read',
    description:
      'Count the 2-step verification backup codes that are currently valid for a user, for example to check whether usable codes exist during an account investigation. Returns count and one entry per code; the code values are never returned. Needs OAuth 2.0 authorization code or bearer token authentication; it fails on a connector that uses Quick Connect (Elastic managed) authentication.',
    input: UserKeyInputSchema,
    handler: async (ctx, input: UserKeyInput) => {
      assertWriteCapableAuth(ctx, 'listVerificationCodes');
      return redactVerificationCodes(await listUserItems(ctx, input.userKey, 'verificationCodes'));
    },
  },

  invalidateVerificationCodes: {
    isTool: false,
    scope: 'destroy',
    description:
      'Invalidate all current 2-step verification backup codes of a user, for example when they may be exposed. The user needs new codes afterwards. Returns invalidated true and status invalidated.',
    input: UserKeyInputSchema,
    handler: async (ctx, input: UserKeyInput) => {
      assertWriteCapableAuth(ctx, 'invalidateVerificationCodes');
      await googleRequest(ctx, {
        method: 'POST',
        path: directoryPath('users', input.userKey, 'verificationCodes', 'invalidate'),
      });
      return { userKey: input.userKey, invalidated: true, status: 'invalidated' };
    },
  },
} satisfies ConnectorSpec['actions'];
