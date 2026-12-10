/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { DeletableMethodType } from './constants';
import {
  buildGraphUrl,
  callGraphAllowNotFound,
  isNotFoundResult,
  userSegment,
} from './graph_client';
import type { GraphPage } from './graph_client';
import { DeleteAuthMethodInputSchema, UserIdInputSchema } from './types';
import type { DeleteAuthMethodInput, UserIdInput } from './types';

interface AuthMethod {
  id?: string;
  '@odata.type'?: string;
  [key: string]: unknown;
}

/**
 * methodType derived from @odata.type ('#microsoft.graph.fido2AuthenticationMethod' -> 'fido2'),
 * the value deleteAuthMethod takes.
 */
export const methodTypeOf = (odataType: unknown): string =>
  typeof odataType === 'string'
    ? odataType.replace(/^#?microsoft\.graph\./, '').replace(/AuthenticationMethod$/, '')
    : 'unknown';

const methodUrl = (ctx: ActionContext, userId: string, type: DeletableMethodType, id: string) =>
  buildGraphUrl(
    ctx,
    `/${userSegment(userId)}/authentication/${type}Methods/${encodeURIComponent(id)}`
  );

const listMethods = (ctx: ActionContext, action: string, userId: string) =>
  callGraphAllowNotFound<GraphPage<AuthMethod>>(ctx, action, {
    method: 'GET',
    url: buildGraphUrl(ctx, `/${userSegment(userId)}/authentication/methods`),
  });

export const authMethodActions = {
  getUserAuthMethods: {
    isTool: true,
    scope: 'read',
    description:
      'List the sign-in and MFA methods a user has registered (password, phone, FIDO2 key, Microsoft Authenticator, software OATH token, email, Windows Hello for Business, Temporary Access Pass). Each item has id, @odata.type and methodType. found is false when the user does not exist.',
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      const result = await listMethods(ctx, 'getUserAuthMethods', input.userId);
      if (isNotFoundResult(result)) {
        return { found: false, userId: input.userId, value: [] };
      }
      const value = (result.data?.value ?? []).map((method) => ({
        ...method,
        methodType: methodTypeOf(method['@odata.type']),
      }));
      return { found: true, userId: input.userId, value };
    },
  },

  deleteAuthMethod: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove one registered sign-in method of a user, for example a stolen FIDO2 key or phone, without a full MFA reset. Takes methodType and methodId from getUserAuthMethods. The password cannot be removed, and a phone that is the default MFA method is refused. Returns status requested, or notFound.',
    input: DeleteAuthMethodInputSchema,
    handler: async (ctx, input: DeleteAuthMethodInput) => {
      const result = await callGraphAllowNotFound(ctx, 'deleteAuthMethod', {
        method: 'DELETE',
        url: methodUrl(ctx, input.userId, input.methodType, input.methodId),
      });
      const ids = { userId: input.userId, methodType: input.methodType, methodId: input.methodId };
      return isNotFoundResult(result)
        ? { status: 'notFound', ...ids, message: result.message }
        : { status: 'requested', ...ids };
    },
  },
} satisfies ConnectorSpec['actions'];
