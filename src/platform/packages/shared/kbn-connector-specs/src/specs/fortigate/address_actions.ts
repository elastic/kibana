/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  addGroupMember,
  hostSubnet,
  managedAddressName,
  memberNames,
  readAddressGroup,
  readAddressObject,
  removeGroupMember,
} from './address_client';
import {
  BlockDomainInputSchema,
  BlockIpInputSchema,
  CreateFirewallAddressInputSchema,
  DeleteFirewallAddressInputSchema,
  UnblockDomainInputSchema,
  UnblockIpInputSchema,
  UpdateFirewallAddressGroupInputSchema,
} from './address_types';
import type {
  BlockDomainInput,
  BlockIpInput,
  CreateFirewallAddressInput,
  DeleteFirewallAddressInput,
  UnblockDomainInput,
  UnblockIpInput,
  UpdateFirewallAddressGroupInput,
} from './address_types';
import {
  encodeSegment,
  fgRequest,
  isDuplicateError,
  isHttpNotFound,
  isInUseError,
  requireMemberName,
  requireObjectName,
  toEnvelope,
} from './client';
import { MANAGED_ADDRESS_PREFIX } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';

interface BlockPlan {
  action: string;
  groupName: string;
  /** Value that names the managed object: the address or the domain. */
  value: string;
  /** Body of the address object the connector creates when it is missing. */
  objectBody: Record<string, unknown>;
  /** Field of an existing object that must match, so an unrelated object is never reused. */
  expect: { field: string; value: string };
  vdom?: string;
}

/**
 * An object of the managed name is reused only when it holds exactly what this call would
 * write. A different type, or an expected field that is absent or holds another value, means
 * the name belongs to something else and is never silently blocked in its place.
 */
interface ExpectedObject {
  type: unknown;
  field: string;
  value: string;
}

const BLOCK_ADVICE = 'Remove or rename the object, or block the value it holds.';
const UNBLOCK_ADVICE = 'Nothing was removed: check the group member by hand before you remove it.';

const blockExpectation = (plan: BlockPlan): ExpectedObject => ({
  type: (plan.objectBody as { type?: unknown }).type,
  ...plan.expect,
});

const assertSameObject = (
  existing: Record<string, unknown>,
  expected: ExpectedObject,
  addressName: string,
  advice: string = BLOCK_ADVICE
): void => {
  const expectedType = expected.type;
  if (existing.type !== expectedType) {
    throw new Error(
      `Address object "${addressName}" already exists as type "${String(
        existing.type ?? 'unset'
      )}", not "${String(expectedType)}". ${advice}`
    );
  }
  const actual = existing[expected.field];
  // Domain names are case-insensitive, so a stored fqdn that differs only in letter case matches.
  const sameValue =
    expected.field === 'fqdn' && typeof actual === 'string'
      ? actual.toLowerCase() === expected.value.toLowerCase()
      : actual === expected.value;
  if (!sameValue) {
    throw new Error(
      `Address object "${addressName}" already exists with ${expected.field} ${
        typeof actual === 'string' ? `"${actual}"` : 'not set'
      }, not "${expected.value}". ${advice}`
    );
  }
};

/**
 * Shared flow of blockIp and blockDomain: confirm the group, reuse or create the managed
 * address object, add it to the group with one member request, then read the group back.
 * Nothing is written when the address is already a member. Every path that reuses an object
 * (already a member, already existing, created by another caller a moment earlier) checks it.
 */
const runBlock = async (ctx: ActionContext, plan: BlockPlan) => {
  const groupName = requireObjectName(plan.groupName, 'Address group name');
  const addressName = requireMemberName(managedAddressName(plan.value));

  const before = await readAddressGroup(ctx, plan.action, groupName, plan.vdom);
  if (memberNames(before.entry).includes(addressName)) {
    const member = await readAddressObject(ctx, plan.action, addressName, plan.vdom);
    if (member) assertSameObject(member, blockExpectation(plan), addressName);
    return {
      addressName,
      groupName,
      objectCreated: false,
      alreadyBlocked: true,
      // A member whose address object is no longer found cannot be confirmed as the block.
      verified: member !== undefined,
      groupMemberCount: memberNames(before.entry).length,
      ...toEnvelope(before.body),
    };
  }

  const existing = await readAddressObject(ctx, plan.action, addressName, plan.vdom);
  let objectCreated = false;
  if (existing) {
    assertSameObject(existing, blockExpectation(plan), addressName);
  } else {
    try {
      await fgRequest(ctx, {
        action: plan.action,
        method: 'POST',
        path: '/cmdb/firewall/address',
        body: { name: addressName, ...plan.objectBody },
        vdom: plan.vdom,
      });
      objectCreated = true;
    } catch (error) {
      // Another caller created the same object a moment earlier; it is reused only when it
      // holds what this call would have written.
      if (!isDuplicateError(error)) throw error;
      const raced = await readAddressObject(ctx, plan.action, addressName, plan.vdom);
      if (raced) assertSameObject(raced, blockExpectation(plan), addressName);
    }
  }

  let added: 'added' | 'already_present';
  try {
    added = await addGroupMember(ctx, plan.action, groupName, addressName, plan.vdom);
  } catch (error) {
    // An address object that is in no group blocks nothing, so an object this call created is
    // removed again: a failed block leaves no orphan behind. The clean-up never replaces the
    // original failure, which is what the caller must see.
    if (objectCreated) {
      try {
        await fgRequest(ctx, {
          action: plan.action,
          method: 'DELETE',
          path: `/cmdb/firewall/address/${encodeSegment(addressName)}`,
          vdom: plan.vdom,
        });
      } catch {
        // best effort
      }
    }
    throw error;
  }
  const after = await readAddressGroup(ctx, plan.action, groupName, plan.vdom);
  const members = memberNames(after.entry);
  return {
    addressName,
    groupName,
    objectCreated,
    alreadyBlocked: added === 'already_present',
    verified: members.includes(addressName),
    groupMemberCount: members.length,
    ...toEnvelope(after.body),
  };
};

interface UnblockPlan {
  action: string;
  groupName: string;
  /** Value that names the managed object: the address or the domain. */
  value: string;
  /** What the member's address object must hold, so a member that blocks something else is never removed. */
  expected: ExpectedObject;
  deleteAddressObject?: boolean;
  vdom?: string;
}

/**
 * Shared flow of unblockIp and unblockDomain: remove the managed address object from the group
 * when it is a member, read the group back, then delete the object only when its name carries
 * the managed prefix and nothing references it.
 */
const runUnblock = async (ctx: ActionContext, plan: UnblockPlan) => {
  const groupName = requireObjectName(plan.groupName, 'Address group name');
  const addressName = requireMemberName(managedAddressName(plan.value));
  const deleteObject = plan.deleteAddressObject ?? true;

  const before = await readAddressGroup(ctx, plan.action, groupName, plan.vdom);
  const wasMember = memberNames(before.entry).includes(addressName);
  let removed = false;
  if (wasMember) {
    const member = await readAddressObject(ctx, plan.action, addressName, plan.vdom);
    if (member) assertSameObject(member, plan.expected, addressName, UNBLOCK_ADVICE);
    removed =
      (await removeGroupMember(ctx, plan.action, groupName, addressName, plan.vdom)) === 'removed';
  }
  const after = await readAddressGroup(ctx, plan.action, groupName, plan.vdom);
  const members = memberNames(after.entry);

  let objectDeleted = false;
  let objectKept: string | null = null;
  if (!deleteObject) {
    objectKept = 'deleteAddressObject was false, so the address object was kept.';
  } else if (!addressName.startsWith(MANAGED_ADDRESS_PREFIX)) {
    objectKept = `The address object "${addressName}" is not managed by this connector, so it was kept.`;
  } else if (members.includes(addressName)) {
    objectKept = `The address object "${addressName}" is still a member of "${groupName}", so it was kept.`;
  } else {
    try {
      await fgRequest(ctx, {
        action: plan.action,
        method: 'DELETE',
        path: `/cmdb/firewall/address/${encodeSegment(addressName)}`,
        vdom: plan.vdom,
      });
      objectDeleted = true;
    } catch (error) {
      if (isInUseError(error)) {
        objectKept = `FortiGate kept the address object: another group or policy still references it (error -23).`;
      } else if (isHttpNotFound(error)) {
        objectKept = `The address object "${addressName}" does not exist, so there was nothing to delete.`;
      } else {
        throw error;
      }
    }
  }

  return {
    addressName,
    groupName,
    removed,
    wasMember,
    objectDeleted,
    objectKept,
    verified: !members.includes(addressName),
    groupMemberCount: members.length,
    ...toEnvelope(after.body),
  };
};

export const addressActions: ConnectorSpec['actions'] = {
  blockIp: {
    isTool: true,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.blockIp,
    input: BlockIpInputSchema,
    handler: async (ctx, input: BlockIpInput) =>
      runBlock(ctx, {
        action: 'blockIp',
        groupName: input.groupName,
        value: input.ip,
        objectBody: {
          type: 'ipmask',
          subnet: hostSubnet(input.ip),
          ...(input.comment !== undefined ? { comment: input.comment } : {}),
        },
        expect: { field: 'subnet', value: hostSubnet(input.ip) },
        vdom: input.vdom,
      }),
  },

  blockDomain: {
    isTool: true,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.blockDomain,
    input: BlockDomainInputSchema,
    handler: async (ctx, input: BlockDomainInput) =>
      runBlock(ctx, {
        action: 'blockDomain',
        groupName: input.groupName,
        value: input.domain,
        objectBody: {
          type: 'fqdn',
          fqdn: input.domain,
          ...(input.comment !== undefined ? { comment: input.comment } : {}),
        },
        expect: { field: 'fqdn', value: input.domain },
        vdom: input.vdom,
      }),
  },

  unblockIp: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.unblockIp,
    input: UnblockIpInputSchema,
    handler: async (ctx, input: UnblockIpInput) =>
      runUnblock(ctx, {
        action: 'unblockIp',
        groupName: input.groupName,
        value: input.ip,
        expected: { type: 'ipmask', field: 'subnet', value: hostSubnet(input.ip) },
        deleteAddressObject: input.deleteAddressObject,
        vdom: input.vdom,
      }),
  },

  unblockDomain: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.unblockDomain,
    input: UnblockDomainInputSchema,
    handler: async (ctx, input: UnblockDomainInput) =>
      runUnblock(ctx, {
        action: 'unblockDomain',
        groupName: input.groupName,
        value: input.domain,
        expected: { type: 'fqdn', field: 'fqdn', value: input.domain },
        deleteAddressObject: input.deleteAddressObject,
        vdom: input.vdom,
      }),
  },

  updateFirewallAddressGroup: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateFirewallAddressGroup,
    input: UpdateFirewallAddressGroupInputSchema,
    handler: async (ctx, input: UpdateFirewallAddressGroupInput) => {
      const groupName = requireObjectName(input.name, 'Address group name');
      // Every member name is checked before the first request: a blank name must never reach
      // the member route, where a missing name deletes every member of the group.
      const toAdd = (input.addMembers ?? []).map(requireMemberName);
      const toRemove = (input.removeMembers ?? []).map(requireMemberName);

      const added: string[] = [];
      const alreadyPresent: string[] = [];
      for (const member of toAdd) {
        const result = await addGroupMember(
          ctx,
          'updateFirewallAddressGroup',
          groupName,
          member,
          input.vdom
        );
        (result === 'added' ? added : alreadyPresent).push(member);
      }

      const removed: string[] = [];
      const notFound: string[] = [];
      for (const member of toRemove) {
        const result = await removeGroupMember(
          ctx,
          'updateFirewallAddressGroup',
          groupName,
          member,
          input.vdom
        );
        (result === 'removed' ? removed : notFound).push(member);
      }

      // The group is read before the outcome is judged: a member DELETE answers 404 both for a
      // name that is not a member and for a group that does not exist, and only this read tells
      // them apart (a missing group fails here with its own error).
      const after = await readAddressGroup(
        ctx,
        'updateFirewallAddressGroup',
        groupName,
        input.vdom
      );

      // Removing only names that are not in the group changes nothing: that is reported as a
      // failure naming them, not as a successful update.
      if (toAdd.length === 0 && removed.length === 0 && notFound.length > 0) {
        throw new Error(
          `None of the names given in removeMembers are members of address group "${groupName}": ${notFound.join(
            ', '
          )}. Nothing was changed.`
        );
      }

      const members = memberNames(after.entry);
      return {
        groupName,
        members,
        memberCount: members.length,
        added,
        alreadyPresent,
        removed,
        notFound,
        verified:
          toAdd.every((member) => members.includes(member)) &&
          toRemove.every((member) => !members.includes(member)),
        ...toEnvelope(after.body),
      };
    },
  },

  createFirewallAddress: {
    isTool: true,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createFirewallAddress,
    input: CreateFirewallAddressInputSchema,
    handler: async (ctx, input: CreateFirewallAddressInput) => {
      const name = requireObjectName(input.name, 'Address object name');
      const body: Record<string, unknown> = { name, type: input.type };
      if (input.type === 'ipmask') body.subnet = input.subnet;
      if (input.type === 'iprange') {
        body['start-ip'] = input.startIp;
        body['end-ip'] = input.endIp;
      }
      if (input.type === 'fqdn') body.fqdn = input.fqdn;
      if (input.type === 'geography') body.country = input.country;
      if (input.comment !== undefined) body.comment = input.comment;

      try {
        const response = await fgRequest(ctx, {
          action: 'createFirewallAddress',
          method: 'POST',
          path: '/cmdb/firewall/address',
          body,
          vdom: input.vdom,
        });
        return {
          mkey: typeof response.mkey === 'string' ? response.mkey : name,
          created: true,
          alreadyExists: false,
          ...toEnvelope(response),
        };
      } catch (error) {
        if (isDuplicateError(error)) {
          return {
            mkey: name,
            created: false,
            alreadyExists: true,
            message: `An address object named "${name}" already exists; nothing was overwritten.`,
            status: null,
            vdom: null,
            version: null,
            build: null,
            serial: null,
          };
        }
        throw error;
      }
    },
  },

  deleteFirewallAddress: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteFirewallAddress,
    input: DeleteFirewallAddressInputSchema,
    handler: async (ctx, input: DeleteFirewallAddressInput) => {
      const name = requireObjectName(input.name, 'Address object name');
      try {
        const response = await fgRequest(ctx, {
          action: 'deleteFirewallAddress',
          method: 'DELETE',
          path: `/cmdb/firewall/address/${encodeSegment(name)}`,
          vdom: input.vdom,
        });
        return { name, deleted: true, notFound: false, reason: null, ...toEnvelope(response) };
      } catch (error) {
        if (isInUseError(error)) {
          return {
            name,
            deleted: false,
            notFound: false,
            reason:
              'FortiGate kept the object: an address group or a policy still references it (error -23). Remove the reference first.',
            status: null,
            vdom: null,
            version: null,
            build: null,
            serial: null,
          };
        }
        if (isHttpNotFound(error)) {
          return {
            name,
            deleted: false,
            notFound: true,
            reason: `No address object named "${name}" exists in this virtual domain.`,
            status: null,
            vdom: null,
            version: null,
            build: null,
            serial: null,
          };
        }
        throw error;
      }
    },
  },
};
