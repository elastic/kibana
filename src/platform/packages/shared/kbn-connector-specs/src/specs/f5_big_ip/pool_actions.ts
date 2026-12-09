/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { objectPath, pageOf, pageParams, withBigIp } from './client';
import { POOL_PATH } from './constants';
import type { ListPoolMembersInput, ListPoolsInput, PoolMemberInput } from './types';
import { ListPoolMembersInputSchema, ListPoolsInputSchema, PoolMemberInputSchema } from './types';

const memberPath = (input: PoolMemberInput) =>
  `${POOL_PATH}/${objectPath(input.partition, input.pool)}/members/${objectPath(
    input.memberPartition ?? input.partition,
    input.member
  )}`;

/** Sets a pool member's session and state with a PATCH (a merge: other properties stay). */
const setMember = (
  ctx: ActionContext,
  action: string,
  input: PoolMemberInput,
  body: { state: string; session: string }
) =>
  withBigIp(ctx, action, async (bigIp) => {
    const member = await bigIp.patch(memberPath(input), body);
    return {
      pool: input.pool,
      name: member.name,
      fullPath: member.fullPath,
      session: member.session,
      state: member.state,
    };
  });

export const poolActions: ConnectorSpec['actions'] = {
  listPools: {
    isTool: true,
    scope: 'read',
    description:
      'List the LTM load-balancing pools with their load-balancing mode and monitor. Set expandSubcollections to include each pool members; each pool is then about 2 KB (measured), so on a large device pass top (for example 25) and skip to read one page at a time.',
    input: ListPoolsInputSchema,
    handler: async (ctx, input: ListPoolsInput) =>
      withBigIp(ctx, 'listPools', async (bigIp) =>
        pageOf(
          await bigIp.get(POOL_PATH, {
            ...pageParams(input),
            expandSubcollections: input.expandSubcollections ? 'true' : undefined,
          })
        )
      ),
  },

  listPoolMembers: {
    isTool: true,
    scope: 'read',
    description:
      'List the members of an LTM pool with address, session and state. Any session other than user-disabled means enabled (user-enabled or monitor-enabled); state is up, down, unchecked (no monitor) or user-down (forced offline).',
    input: ListPoolMembersInputSchema,
    handler: async (ctx, input: ListPoolMembersInput) =>
      withBigIp(ctx, 'listPoolMembers', async (bigIp) =>
        pageOf(
          await bigIp.get(
            `${POOL_PATH}/${objectPath(input.partition, input.pool)}/members`,
            pageParams(input)
          )
        )
      ),
  },

  getPoolMemberStatus: {
    isTool: true,
    scope: 'read',
    description:
      'Get one pool member session and state (same fields as listPoolMembers). The member is node:port, for example web-01:80.',
    input: PoolMemberInputSchema,
    handler: async (ctx, input: PoolMemberInput) =>
      withBigIp(ctx, 'getPoolMemberStatus', (bigIp) => bigIp.get(memberPath(input))),
  },

  disablePoolMember: {
    isTool: true,
    scope: 'destroy',
    description:
      'Force an LTM pool member offline (state user-down, session user-disabled) to isolate a compromised server without deleting it. The member gets no new connections, persistent ones included; active connections continue until they close. Returns pool, name, fullPath, session and state. enablePoolMember (workflows only) undoes it.',
    input: PoolMemberInputSchema,
    handler: async (ctx, input: PoolMemberInput) =>
      setMember(ctx, 'disablePoolMember', input, { state: 'user-down', session: 'user-disabled' }),
  },

  enablePoolMember: {
    isTool: false,
    scope: 'destroy',
    description:
      'Re-enable an LTM pool member (state user-up, session user-enabled) so it receives traffic again. session is user-enabled until a health monitor reports the member up, then monitor-enabled; state then shows the monitor result.',
    input: PoolMemberInputSchema,
    handler: async (ctx, input: PoolMemberInput) =>
      setMember(ctx, 'enablePoolMember', input, { state: 'user-up', session: 'user-enabled' }),
  },
};
