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

/** blockIp's default object name: 192.0.2.0/24 -> blk-192.0.2.0_24. */
export const blockObjectName = (ip: string): string =>
  `${BLOCK_OBJECT_PREFIX}${ip.replace(/[/:]/g, '_')}`;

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
      'Block an IP or CIDR: create an ip-netmask address object and add it to an existing static block group that a deny rule uses (3 calls: read the group, create the object, add it; candidate configuration). Fails without a change when the group does not exist. Takes effect after commit (and pushToDeviceGroup on Panorama). Reverse with unblockIp.',
    input: BlockIpInputSchema,
    handler: async (ctx, input: BlockIpInput) => {
      const base = objectXpath(ctx, 'blockIp', input.shared);
      const objectName = input.objectName ?? blockObjectName(input.ip);
      // Adding a member below a missing group would create the group, so the group is read first.
      const groupXpath = entryXpath(`${base}/address-group`, input.groupName);
      if ((await getEntry(ctx, 'blockIp', groupXpath)) === undefined) {
        throw new Error(
          `blockIp: the address group ${input.groupName} does not exist; no change was sent.`
        );
      }
      await configRequest(ctx, 'blockIp', 'set', {
        xpath: `${base}/address`,
        element: `<entry name="${xmlEscape(objectName)}"><ip-netmask>${xmlEscape(
          input.ip
        )}</ip-netmask></entry>`,
      });
      let response;
      try {
        response = await configRequest(ctx, 'blockIp', 'set', {
          xpath: `${groupXpath}/static`,
          element: `<member>${xmlEscape(objectName)}</member>`,
        });
      } catch (error) {
        throw new Error(
          `blockIp created the address object ${objectName} but did not add it to the group ${
            input.groupName
          }: ${(error as Error).message}`
        );
      }
      return { ...writeResult(response), objectName, groupName: input.groupName };
    },
  },

  unblockIp: {
    isTool: false,
    scope: 'destroy',
    description:
      'Unblock an IP or CIDR: remove its address object from the static block group, and with deleteObject also delete the object (1-2 calls, candidate configuration). Returns outcome removed or notFound. Takes effect after commit (and pushToDeviceGroup on Panorama).',
    input: UnblockIpInputSchema,
    handler: async (ctx, input: UnblockIpInput) => {
      const base = objectXpath(ctx, 'unblockIp', input.shared);
      const objectName = input.objectName ?? blockObjectName(input.ip);
      const removal = await configRequest(
        ctx,
        'unblockIp',
        'delete',
        {
          xpath: `${entryXpath(`${base}/address-group`, input.groupName)}/static/member[text()=${xpathLiteral(
            objectName
          )}]`,
        },
        true
      );
      let objectDeleted = false;
      if (input.deleteObject) {
        try {
          const deleted = await deleteNode(
            ctx,
            'unblockIp',
            entryXpath(`${base}/address`, objectName)
          );
          objectDeleted = deleted.outcome === 'deleted';
        } catch (error) {
          throw new Error(
            `unblockIp removed ${objectName} from the group ${input.groupName} but did not delete the address object: ${
              (error as Error).message
            }`
          );
        }
      }
      return {
        ...writeResult(removal),
        outcome: removal.notFound ? ('notFound' as const) : ('removed' as const),
        objectName,
        objectDeleted,
      };
    },
  },
};
