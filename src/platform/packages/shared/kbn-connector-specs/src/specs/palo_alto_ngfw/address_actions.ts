/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import {
  configRequest,
  deleteNode,
  entryXpath,
  getEntry,
  membersXml,
  objectXpath,
  writeResult,
  xmlEscape,
  xpathLiteral,
} from './client';
import { BLOCK_OBJECT_PREFIX } from './constants';
import {
  AddressByNameInputSchema,
  BlockIpInputSchema,
  CreateAddressInputSchema,
  UnblockIpInputSchema,
} from './address_types';
import type {
  AddressByNameInput,
  BlockIpInput,
  CreateAddressInput,
  UnblockIpInput,
} from './address_types';

/** One spelling per IPv6 address: 2001:DB8:0:0:0:0:0:1 -> 2001:db8::1. IPv4 stays as it is. */
const canonicalIp = (ip: string): string =>
  ip.includes(':') ? new URL(`http://[${ip}]`).hostname.slice(1, -1) : ip;

/**
 * blockIp's default object name: 192.0.2.0/24 -> blk-192.0.2.0-24, 2001:db8::/64 -> blk-2001_db8__-64.
 * `/` and `:` map to different characters, so 2001:db8::1/128 and 2001:db8::1:128 get different names.
 * An IPv6 address gets the same name however it is written, so unblockIp finds what blockIp added.
 */
export const blockObjectName = (ip: string): string => {
  const [address, prefixLength] = ip.split('/');
  const name = [canonicalIp(address), prefixLength].filter(Boolean).join('-');
  return `${BLOCK_OBJECT_PREFIX}${name.replace(/:/g, '_')}`;
};

export const addressActions: ConnectorSpec['actions'] = {
  createAddress: {
    isTool: false,
    scope: 'destroy',
    description:
      'Create (or update) an address object in the candidate configuration of the connection (or shared): type ip-netmask, ip-range, ip-wildcard or fqdn. Takes effect after commit (and pushToDeviceGroup on Panorama).',
    input: CreateAddressInputSchema,
    handler: async (ctx, input: CreateAddressInput) => {
      const element =
        `<entry name="${xmlEscape(input.name)}">` +
        `<${input.type}>${xmlEscape(input.value)}</${input.type}>` +
        (input.description ? `<description>${xmlEscape(input.description)}</description>` : '') +
        (input.tags?.length ? membersXml('tag', input.tags) : '') +
        '</entry>';
      const response = await configRequest(ctx, 'createAddress', 'set', {
        xpath: `${objectXpath(ctx, 'createAddress', input.shared)}/address`,
        element,
      });
      return { ...writeResult(response), name: input.name };
    },
  },

  getAddress: {
    isTool: true,
    scope: 'read',
    description:
      'Get one address object (candidate configuration) by name from the connection (or shared). Returns entry, or no entry when it does not exist.',
    input: AddressByNameInputSchema,
    handler: async (ctx, input: AddressByNameInput) => {
      const entry = await getEntry(
        ctx,
        'getAddress',
        entryXpath(`${objectXpath(ctx, 'getAddress', input.shared)}/address`, input.name)
      );
      return entry ? { entry } : {};
    },
  },

  deleteAddress: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete an address object from the candidate configuration. Fails while a group or rule still uses it. Returns outcome deleted or notFound. Takes effect after commit.',
    input: AddressByNameInputSchema,
    handler: async (ctx, input: AddressByNameInput) =>
      deleteNode(
        ctx,
        'deleteAddress',
        entryXpath(`${objectXpath(ctx, 'deleteAddress', input.shared)}/address`, input.name)
      ),
  },

  blockIp: {
    isTool: false,
    scope: 'destroy',
    description:
      'Block an IP or CIDR in one call: create an ip-netmask address object and add it to the static block group that a deny rule uses, both in one set of the candidate configuration. A group that does not exist is created as a static group with this member. Takes effect after commit (and pushToDeviceGroup on Panorama). Reverse with unblockIp.',
    input: BlockIpInputSchema,
    handler: async (ctx, input: BlockIpInput) => {
      const objectName = input.objectName ?? blockObjectName(input.ip);
      // One set below the location writes the object and the group member together.
      const response = await configRequest(ctx, 'blockIp', 'set', {
        xpath: objectXpath(ctx, 'blockIp', input.shared),
        element:
          `<address><entry name="${xmlEscape(objectName)}"><ip-netmask>${xmlEscape(
            input.ip
          )}</ip-netmask></entry></address>` +
          `<address-group><entry name="${xmlEscape(
            input.groupName
          )}">${membersXml('static', [objectName])}</entry></address-group>`,
      });
      return {
        ...writeResult(response),
        objectName,
        groupName: input.groupName,
      };
    },
  },

  unblockIp: {
    isTool: false,
    scope: 'destroy',
    description:
      'Unblock an IP or CIDR in one call: remove its address object from the static block group (candidate configuration). The address object stays; delete it with deleteAddress. Returns outcome removed or notFound. Takes effect after commit (and pushToDeviceGroup on Panorama).',
    input: UnblockIpInputSchema,
    handler: async (ctx, input: UnblockIpInput) => {
      const objectName = input.objectName ?? blockObjectName(input.ip);
      const groupXpath = entryXpath(
        `${objectXpath(ctx, 'unblockIp', input.shared)}/address-group`,
        input.groupName
      );
      const removal = await configRequest(
        ctx,
        'unblockIp',
        'delete',
        {
          xpath: `${groupXpath}/static/member[text()=${xpathLiteral(objectName)}]`,
        },
        true
      );
      return {
        ...writeResult(removal),
        outcome: removal.notFound ? ('notFound' as const) : ('removed' as const),
        objectName,
      };
    },
  },
};
