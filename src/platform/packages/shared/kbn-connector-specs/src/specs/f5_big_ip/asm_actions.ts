/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { pageOf, pageParams, withBigIp, withBigIpMessage } from './client';
import { ASM_APPLY_POLICY_PATH, ASM_POLICIES_PATH, ASM_POLICY_FIELDS } from './constants';
import type {
  AddAsmIpExceptionInput,
  ListAsmIpExceptionsInput,
  ListAsmPoliciesInput,
} from './types';
import {
  AddAsmIpExceptionInputSchema,
  ListAsmIpExceptionsInputSchema,
  ListAsmPoliciesInputSchema,
} from './types';

const exceptionsPath = (policyId: string) =>
  `${ASM_POLICIES_PATH}/${encodeURIComponent(policyId)}/whitelist-ips`;

export const asmActions: ConnectorSpec['actions'] = {
  listAsmPolicies: {
    isTool: true,
    scope: 'read',
    description:
      "List the ASM (WAF) security policies with id, name, fullPath, active, enforcementMode and virtualServers. addAsmIpException and listAsmIpExceptions need the policy id (a hash), not the name; filter by name with filter, for example name eq 'my_policy'.",
    input: ListAsmPoliciesInputSchema,
    handler: async (ctx, input: ListAsmPoliciesInput) =>
      withBigIp(ctx, 'listAsmPolicies', async (bigIp) =>
        pageOf(
          await bigIp.get(ASM_POLICIES_PATH, {
            $select: ASM_POLICY_FIELDS,
            $filter: input.filter,
            ...pageParams(input),
          })
        )
      ),
  },

  addAsmIpException: {
    isTool: false,
    scope: 'write',
    description:
      "Add an IP address exception to an ASM (WAF) policy. The change takes effect after the policy is applied: set applyPolicy to start BIG-IP's apply task, which runs asynchronously; the action returns the task id and status without waiting. When the exception is added but the apply task cannot be started, the action still succeeds with applyTask null and applyError holding BIG-IP's error; apply the policy on BIG-IP then, since adding the same IP again is refused.",
    input: AddAsmIpExceptionInputSchema,
    handler: async (ctx, input: AddAsmIpExceptionInput) =>
      withBigIp(ctx, 'addAsmIpException', async (bigIp) => {
        const exception = await bigIp.post(exceptionsPath(input.policyId), {
          ipAddress: input.ipAddress,
          ...(input.ipMask !== undefined ? { ipMask: input.ipMask } : {}),
          blockRequests: input.blockRequests,
          ...(input.description !== undefined ? { description: input.description } : {}),
        });
        let applyTask = null;
        let applyError: string | null = null;
        if (input.applyPolicy) {
          // The exception is stored at this point: an apply failure is reported, not thrown,
          // because a repeated call would be refused as a duplicate IP.
          try {
            // BIG-IP names the policy by its own localhost link; the task runs on the device.
            const task = await bigIp.post(ASM_APPLY_POLICY_PATH, {
              policyReference: {
                link: `https://localhost${ASM_POLICIES_PATH}/${encodeURIComponent(input.policyId)}`,
              },
            });
            applyTask = { id: task.id, status: task.status };
          } catch (error) {
            const failed = withBigIpMessage('Applying the policy', error);
            applyError = failed instanceof Error ? failed.message : String(failed);
          }
        }
        return {
          id: exception.id,
          ipAddress: exception.ipAddress,
          ipMask: exception.ipMask,
          blockRequests: exception.blockRequests,
          description: exception.description,
          applyTask,
          applyError,
        };
      }),
  },

  listAsmIpExceptions: {
    isTool: true,
    scope: 'read',
    description:
      'List the IP address exceptions of an ASM (WAF) policy with ipAddress, ipMask and blockRequests. Needs the policy id from listAsmPolicies.',
    input: ListAsmIpExceptionsInputSchema,
    handler: async (ctx, input: ListAsmIpExceptionsInput) =>
      withBigIp(ctx, 'listAsmIpExceptions', async (bigIp) =>
        pageOf(await bigIp.get(exceptionsPath(input.policyId), pageParams(input)))
      ),
  },
};
