/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { addressEntries, addressNames, objectPath, pageOf, pageParams, withBigIp } from './client';
import { ADDRESS_LIST_PATH, FIREWALL_POLICY_PATH } from './constants';
import type {
  AddressListIpInput,
  CreateAddressListInput,
  GetAddressListInput,
  ListAddressListsInput,
  ListFirewallRulesInput,
} from './types';
import {
  AddressListIpInputSchema,
  CreateAddressListInputSchema,
  GetAddressListInputSchema,
  ListAddressListsInputSchema,
  ListFirewallRulesInputSchema,
} from './types';

const BLOCK_HINT =
  'Traffic is blocked only when a deny rule of an enforced firewall policy references this list; check it with listFirewallRules.';

const toEntries = (names: string[]) => names.map((name) => ({ name }));

export const firewallActions: ConnectorSpec['actions'] = {
  listAddressLists: {
    isTool: true,
    scope: 'read',
    description:
      'List the AFM firewall address lists on the BIG-IP device with their addresses. Use it to find the block list for blockIp and getAddressList. Without top it returns the whole collection; with top it returns one page (items, totalItems, nextLink), and skip reads the next page.',
    input: ListAddressListsInputSchema,
    handler: async (ctx, input: ListAddressListsInput) =>
      withBigIp(ctx, 'listAddressLists', async (bigIp) =>
        pageOf(await bigIp.get(ADDRESS_LIST_PATH, { ...pageParams(input), $select: input.select }))
      ),
  },

  getAddressList: {
    isTool: true,
    scope: 'read',
    description:
      'Get one AFM address list by name and partition, with its addresses. Use it to check whether an IP is on a block list. Every address of the list is returned (about 30 bytes each), so a list with thousands of addresses can be cut off in an agent tool result.',
    input: GetAddressListInputSchema,
    handler: async (ctx, input: GetAddressListInput) =>
      withBigIp(ctx, 'getAddressList', (bigIp) =>
        bigIp.get(`${ADDRESS_LIST_PATH}/${objectPath(input.partition, input.name)}`)
      ),
  },

  createAddressList: {
    isTool: false,
    scope: 'write',
    description:
      'Create an AFM address list with a name and 1 to 1,000 IP addresses or CIDRs. BIG-IP rejects a name that already exists in the partition.',
    input: CreateAddressListInputSchema,
    handler: async (ctx, input: CreateAddressListInput) =>
      withBigIp(ctx, 'createAddressList', (bigIp) =>
        bigIp.post(ADDRESS_LIST_PATH, {
          name: input.name,
          partition: input.partition,
          ...(input.description !== undefined ? { description: input.description } : {}),
          addresses: toEntries(input.addresses),
        })
      ),
  },

  blockIp: {
    isTool: true,
    scope: 'write',
    description:
      'Add an IP address or CIDR to an existing AFM address list. Traffic is blocked only when a deny rule of an enforced firewall policy references the list; check that with listFirewallRules. Returns the ip, alreadyPresent when the IP was on the list already, and addressCount, the number of addresses on the list after the change; getAddressList reads the addresses.',
    input: AddressListIpInputSchema,
    handler: async (ctx, input: AddressListIpInput) =>
      withBigIp(ctx, 'blockIp', async (bigIp) => {
        const path = `${ADDRESS_LIST_PATH}/${objectPath(input.partition, input.name)}`;
        // PATCH replaces the whole addresses array, so the current entries are read first.
        const list = await bigIp.get(path);
        const addresses = addressNames(list);
        if (addresses.includes(input.ip)) {
          return {
            name: input.name,
            ip: input.ip,
            alreadyPresent: true,
            addressCount: addresses.length,
            hint: BLOCK_HINT,
          };
        }
        const updated = await bigIp.patch(path, {
          addresses: [...addressEntries(list), { name: input.ip }],
        });
        return {
          name: input.name,
          ip: input.ip,
          alreadyPresent: false,
          addressCount: addressNames(updated).length,
          hint: BLOCK_HINT,
        };
      }),
  },

  unblockIp: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove an IP address or CIDR from an AFM address list (exact match with the stored entry). When the IP is not on the list nothing is sent and removed is false. Returns the ip, removed and addressCount, the number of addresses left on the list. BIG-IP refuses to remove the last entry of a list and its message is returned.',
    input: AddressListIpInputSchema,
    handler: async (ctx, input: AddressListIpInput) =>
      withBigIp(ctx, 'unblockIp', async (bigIp) => {
        const path = `${ADDRESS_LIST_PATH}/${objectPath(input.partition, input.name)}`;
        const list = await bigIp.get(path);
        const addresses = addressNames(list);
        if (!addresses.includes(input.ip)) {
          return { name: input.name, ip: input.ip, removed: false, addressCount: addresses.length };
        }
        const updated = await bigIp.patch(path, {
          addresses: addressEntries(list).filter((entry) => entry.name !== input.ip),
        });
        return {
          name: input.name,
          ip: input.ip,
          removed: true,
          addressCount: addressNames(updated).length,
        };
      }),
  },

  listFirewallRules: {
    isTool: true,
    scope: 'read',
    description:
      'List the rules of an AFM firewall policy with their action, status and the source and destination address lists. Use it to confirm that a block list is referenced by a deny (drop or reject) rule.',
    input: ListFirewallRulesInputSchema,
    handler: async (ctx, input: ListFirewallRulesInput) =>
      withBigIp(ctx, 'listFirewallRules', async (bigIp) =>
        pageOf(
          await bigIp.get(
            `${FIREWALL_POLICY_PATH}/${objectPath(input.partition, input.policy)}/rules`,
            pageParams(input)
          )
        )
      ),
  },
};
