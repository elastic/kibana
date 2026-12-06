/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { ftdRequest, withContext } from './client';
import type { FtdPage } from './client';
import { BlockIpInputSchema, UnblockIpInputSchema } from './types';
import type { BlockIpInput, UnblockIpInput } from './types';

interface FtdItem {
  id: string;
  name?: string;
  subType?: string;
  value?: string;
  ruleAction?: string;
  version?: string;
}

interface FtdRule extends FtdItem {
  sourceNetworks: Array<{ id: string }>;
  destinationNetworks: Array<{ id: string }>;
}

const policyPath = (parentId: string) =>
  `/policy/accesspolicies/${encodeURIComponent(parentId)}/accessrules`;

/**
 * The given access policy id, or the first access policy of the device. A given id is checked
 * first: the device answers a name-filtered rule list of an unknown policy with an empty page,
 * and only the unfiltered list with 404.
 */
export const resolvePolicyId = async (
  ctx: ActionContext,
  action: string,
  parentId?: string
): Promise<string> => {
  if (parentId) {
    await ftdRequest(ctx, { method: 'GET', path: policyPath(parentId), params: { limit: 1 } });
    return parentId;
  }
  const page = await ftdRequest<FtdPage<FtdItem>>(ctx, {
    method: 'GET',
    path: '/policy/accesspolicies',
    params: { limit: 1 },
  });
  const first = page.items?.[0]?.id;
  if (!first) {
    throw new Error(`${action}: the device returned no access policy; pass parentId.`);
  }
  return first;
};

/** The network object with exactly this name, if any. */
const findObjectByName = async (ctx: ActionContext, name: string): Promise<FtdItem | undefined> => {
  const page = await ftdRequest<FtdPage<FtdItem>>(ctx, {
    method: 'GET',
    path: '/object/networks',
    params: { filter: `name:${name}`, limit: 100 },
  });
  return page.items?.find((item) => item.name === name);
};

/** The access rule with exactly this name, if any (the device name filter is not case-sensitive). */
const findRuleByName = async (
  ctx: ActionContext,
  parentId: string,
  name: string
): Promise<FtdRule | undefined> => {
  const page = await ftdRequest<FtdPage<FtdRule>>(ctx, {
    method: 'GET',
    path: policyPath(parentId),
    params: { filter: `name:${name}`, limit: 100 },
  });
  return page.items?.find((item) => item.name === name);
};

/** Default object and rule name; the device refuses ':' in names, so an IPv6 address uses '-'. */
const defaultName = (ip: string) => `block-${ip.replace(/:/g, '-')}`;

const sameAddress = (a?: string, b?: string) =>
  typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

const usesObject = (references: Array<{ id: string }>, objectId: string) =>
  references.some((reference) => reference.id === objectId);

export const blockActions: ConnectorSpec['actions'] = {
  blockIp: {
    isTool: true,
    scope: 'write',
    description:
      'Block one IPv4 or IPv6 address: creates a HOST network object and a DENY access rule with it as source (or destination) at the top of the access policy. Staged: enforced only after a deployment. Returns the object and rule ids; alreadyBlocked is true when both already exist and the rule blocks this address in that direction. A same-name DENY rule that does not fails before anything is changed. An unknown parentId fails before anything is created.',
    input: BlockIpInputSchema,
    handler: async (ctx, input: BlockIpInput) => {
      const name = input.ruleName ?? defaultName(input.ip);
      const parentId = await resolvePolicyId(ctx, 'blockIp', input.parentId);
      const existingObject = await findObjectByName(ctx, name);
      if (
        existingObject &&
        (existingObject.subType !== 'HOST' || !sameAddress(existingObject.value, input.ip))
      ) {
        throw new Error(
          `blockIp: a network object named ${name} already exists with ${existingObject.subType} ${existingObject.value}; choose another ruleName. Nothing was changed.`
        );
      }
      const existingRule = await findRuleByName(ctx, parentId, name);
      if (existingRule && existingRule.ruleAction !== 'DENY') {
        throw new Error(
          `blockIp: an access rule named ${name} already exists with action ${existingRule.ruleAction}; choose another ruleName. Nothing was changed.`
        );
      }
      const direction = input.direction === 'destination' ? 'destination' : 'source';
      const side = direction === 'destination' ? 'destinationNetworks' : 'sourceNetworks';
      if (existingRule && !(existingObject && usesObject(existingRule[side], existingObject.id))) {
        throw new Error(
          `blockIp: the DENY rule named ${name} does not block ${input.ip} as ${direction}; choose another ruleName. Nothing was changed.`
        );
      }

      const object =
        existingObject ??
        (await ftdRequest<FtdItem>(ctx, {
          method: 'POST',
          path: '/object/networks',
          data: { name, subType: 'HOST', value: input.ip, type: 'networkobject' },
        }));
      const objectCreated = !existingObject;

      let rule: FtdItem | undefined = existingRule;
      if (!rule) {
        const reference = [{ id: object.id, type: 'networkobject', name }];
        try {
          rule = await ftdRequest<FtdItem>(ctx, {
            method: 'POST',
            path: policyPath(parentId),
            params: { at: 0 },
            data: {
              name,
              ruleAction: 'DENY',
              [side]: reference,
              type: 'accessrule',
            },
          });
        } catch (error) {
          withContext(
            error,
            `blockIp: network object ${name} (${object.id}) is ${
              objectCreated ? 'created' : 'in place'
            }, but creating the access rule failed; call blockIp again or delete the object.`
          );
        }
      }
      const ruleCreated = !existingRule;
      return {
        parentId,
        objectId: object.id,
        objectName: name,
        objectCreated,
        ruleId: rule?.id,
        ruleName: name,
        ruleCreated,
        alreadyBlocked: !objectCreated && !ruleCreated,
        deployRequired: objectCreated || ruleCreated,
      };
    },
  },

  unblockIp: {
    isTool: false,
    scope: 'destroy',
    description:
      'Reverse blockIp: deletes the DENY rule named ruleName (default: the blockIp default name) from the access policy, then the network object of that name. Staged until a deployment. Reports what was not found in notFound instead of failing; an unknown parentId, a same-name object with another address, or a rule that does not use that object fails before anything is deleted.',
    input: UnblockIpInputSchema,
    handler: async (ctx, input: UnblockIpInput) => {
      const name = input.ruleName ?? defaultName(input.ip);
      const parentId = await resolvePolicyId(ctx, 'unblockIp', input.parentId);
      const rule = await findRuleByName(ctx, parentId, name);
      if (rule && rule.ruleAction !== 'DENY') {
        throw new Error(
          `unblockIp: the access rule named ${name} has action ${rule.ruleAction}, not DENY. Nothing was deleted.`
        );
      }
      const object = await findObjectByName(ctx, name);
      if (object && (object.subType !== 'HOST' || !sameAddress(object.value, input.ip))) {
        throw new Error(
          `unblockIp: the network object named ${name} holds ${object.subType} ${object.value}, not ${input.ip}; check ruleName. Nothing was deleted.`
        );
      }
      if (
        rule &&
        object &&
        !usesObject([...rule.sourceNetworks, ...rule.destinationNetworks], object.id)
      ) {
        throw new Error(
          `unblockIp: the DENY rule named ${name} does not use the network object ${name}; check ruleName. Nothing was deleted.`
        );
      }
      const notFound: string[] = [];

      if (rule) {
        await ftdRequest(ctx, {
          method: 'DELETE',
          path: `${policyPath(parentId)}/${encodeURIComponent(rule.id)}`,
        });
      } else {
        notFound.push('rule');
      }

      let objectDeleted = false;
      if (!object) {
        notFound.push('object');
      } else {
        try {
          await ftdRequest(ctx, {
            method: 'DELETE',
            path: `/object/networks/${encodeURIComponent(object.id)}`,
          });
          objectDeleted = true;
        } catch (error) {
          withContext(
            error,
            `unblockIp: ${
              rule ? `the access rule ${name} (${rule.id}) is deleted, but ` : ''
            }deleting the network object ${name} (${object.id}) failed.`
          );
        }
      }

      return {
        parentId,
        ruleName: name,
        ruleId: rule?.id ?? null,
        ruleDeleted: Boolean(rule),
        objectId: object?.id ?? null,
        objectDeleted,
        notFound,
        deployRequired: Boolean(rule) || objectDeleted,
      };
    },
  },
};
