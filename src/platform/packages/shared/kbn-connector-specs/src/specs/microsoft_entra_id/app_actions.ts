/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { GRAPH_VERSION } from './constants';
import {
  buildGraphUrl,
  callGraph,
  callGraphAllowNotFound,
  checkNextLink,
  checkNextLinkTarget,
  isNotFoundResult,
  toPageResult,
  userSegment,
} from './graph_client';
import type { GraphPage } from './graph_client';
import {
  ListUserAppRoleAssignmentsInputSchema,
  RequestInputSchema,
  RevokeUserAppAssignmentInputSchema,
} from './types';
import type {
  ListUserAppRoleAssignmentsInput,
  RequestInput,
  RevokeUserAppAssignmentInput,
} from './types';

const ASSIGNMENTS_PATH = /^\/v1\.0\/users(\/[^/]+|\('[^/]+'\))\/appRoleAssignments\/?$/i;

/** checkNextLink, plus a check that the link was issued for the user in the input. */
const checkedAssignmentsLink = (ctx: ActionContext, nextLink: string, userId: string): string => {
  const url = checkNextLink(ctx, nextLink, ASSIGNMENTS_PATH);
  checkNextLinkTarget(url, 'user', userId);
  return url;
};

export const appActions = {
  listUserAppRoleAssignments: {
    isTool: true,
    scope: 'read',
    description:
      'List the app role assignments of a user: id, resourceId and resourceDisplayName of the application, appRoleId and principalId. Returns one page: value[] and nextLink; found is false when the user does not exist.',
    input: ListUserAppRoleAssignmentsInputSchema,
    handler: async (ctx, input: ListUserAppRoleAssignmentsInput) => {
      const url = input.nextLink
        ? checkedAssignmentsLink(ctx, input.nextLink, input.userId)
        : buildGraphUrl(ctx, `/${userSegment(input.userId)}/appRoleAssignments`, {
            $top: input.top ?? 100,
          });
      const result = await callGraphAllowNotFound<GraphPage>(ctx, 'listUserAppRoleAssignments', {
        method: 'GET',
        url,
      });
      if (isNotFoundResult(result)) {
        return { found: false, userId: input.userId, value: [] };
      }
      return { found: true, ...toPageResult(result.data) };
    },
  },

  revokeUserAppAssignment: {
    isTool: false,
    scope: 'destroy',
    description:
      "Remove one app role assignment of a user, ending the user's access to that application through it. Takes userId and appRoleAssignmentId; find the assignment id with listUserAppRoleAssignments. Returns status requested, or notFound when the user or the assignment does not exist.",
    input: RevokeUserAppAssignmentInputSchema,
    handler: async (ctx, input: RevokeUserAppAssignmentInput) => {
      const ids = { userId: input.userId, appRoleAssignmentId: input.appRoleAssignmentId };
      const result = await callGraphAllowNotFound(ctx, 'revokeUserAppAssignment', {
        method: 'DELETE',
        url: buildGraphUrl(
          ctx,
          `/${userSegment(input.userId)}/appRoleAssignments/${encodeURIComponent(
            input.appRoleAssignmentId
          )}`
        ),
      });
      return isNotFoundResult(result)
        ? { status: 'notFound', ...ids, message: result.message }
        : { status: 'requested', ...ids };
    },
  },

  request: {
    isTool: false,
    scope: 'destroy',
    description:
      "Send a request to a Microsoft Graph path no other action covers, with the connector's permissions. Takes method, a relative path without the version (for example /users/{id}/authentication/methods), query and body; v1.0 is used, or beta when the connector's useBeta setting is true. Returns Graph's HTTP status and response body; an error answer fails the action with Graph's status and message. Operations that create or return a credential (temporary access pass, addPassword, resetPassword, changePassword, or a body with a password) are refused, because Workflows saves inputs and results in the execution history.",
    input: RequestInputSchema,
    handler: async (ctx, input: RequestInput) => {
      const version = ctx.config?.useBeta === 'true' ? 'beta' : GRAPH_VERSION;
      const response = await callGraph(ctx, 'request', {
        method: input.method,
        url: buildGraphUrl(ctx, input.path, input.query ?? {}, version),
        ...(input.body !== undefined ? { data: input.body } : {}),
        // Without an explicit type a POST, PATCH or PUT with no body goes out as a form, which Graph refuses (415).
        ...(input.method === 'GET' || input.method === 'DELETE'
          ? {}
          : { headers: { 'Content-Type': 'application/json' } }),
      });
      return { status: response.status, data: response.data ?? null };
    },
  },
} satisfies ConnectorSpec['actions'];

/** Connectivity check: one cheap read that needs the User.Read.All application permission. */
export const testConnection = async (ctx: ActionContext) => {
  await callGraph(ctx, 'Connection test', {
    method: 'GET',
    url: buildGraphUrl(ctx, '/users', { $top: 1, $select: 'id' }),
  });
  return {};
};
