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
  listEntries,
  listWindow,
  membersXml,
  objectXpath,
  writeResult,
  xmlEscape,
  xpathLiteral,
} from './client';
import {
  CreateAddressGroupInputSchema,
  EditAddressGroupInputSchema,
  GroupByNameInputSchema,
  SharedOnlyInputSchema,
} from './address_types';
import type {
  CreateAddressGroupInput,
  EditAddressGroupInput,
  GroupByNameInput,
  SharedOnlyInput,
} from './address_types';

export const groupActions: ConnectorSpec['actions'] = {
  createAddressGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      "Create an address group in the candidate configuration: static with members, or dynamic with a tag filter (for example 'bad-ip'), which is what makes registerIpTag enforce. Takes effect after commit.",
    input: CreateAddressGroupInputSchema,
    handler: async (ctx, input: CreateAddressGroupInput) => {
      const isStatic = input.groupType === 'static';
      if (isStatic && (!input.members?.length || input.filter !== undefined)) {
        throw new Error(
          'createAddressGroup: a static group needs members (at least one) and takes no filter; no request was sent.'
        );
      }
      if (!isStatic && (input.filter === undefined || input.members !== undefined)) {
        throw new Error(
          'createAddressGroup: a dynamic group needs filter and takes no members; no request was sent.'
        );
      }
      const body = isStatic
        ? membersXml('static', input.members ?? [])
        : `<dynamic><filter>${xmlEscape(input.filter ?? '')}</filter></dynamic>`;
      const element =
        `<entry name="${xmlEscape(input.name)}">${body}` +
        (input.description ? `<description>${xmlEscape(input.description)}</description>` : '') +
        '</entry>';
      const response = await configRequest(ctx, 'createAddressGroup', 'set', {
        xpath: `${objectXpath(ctx, 'createAddressGroup', input.shared)}/address-group`,
        element,
      });
      return { ...writeResult(response), name: input.name };
    },
  },

  editAddressGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Edit a static address group in the candidate configuration: add members (one call) and/or remove members (one call each). Returns added, removed and notFound. Takes effect after commit.',
    input: EditAddressGroupInputSchema,
    handler: async (ctx, input: EditAddressGroupInput) => {
      const add = input.add ?? [];
      const remove = input.remove ?? [];
      if (add.length === 0 && remove.length === 0) {
        throw new Error(
          'editAddressGroup needs add or remove (at least one); no request was sent.'
        );
      }
      const groupXpath = `${entryXpath(
        `${objectXpath(ctx, 'editAddressGroup', input.shared)}/address-group`,
        input.name
      )}/static`;
      let last;
      if (add.length > 0) {
        last = await configRequest(ctx, 'editAddressGroup', 'set', {
          xpath: groupXpath,
          element: add.map((member) => `<member>${xmlEscape(member)}</member>`).join(''),
        });
      }
      const removed: string[] = [];
      const notFound: string[] = [];
      for (const member of remove) {
        const response = await configRequest(
          ctx,
          'editAddressGroup',
          'delete',
          { xpath: `${groupXpath}/member[text()=${xpathLiteral(member)}]` },
          true
        );
        last = response;
        (response.notFound ? notFound : removed).push(member);
      }
      if (add.length === 0 && removed.length === 0) {
        throw new Error(
          `editAddressGroup found none of the members to remove in ${input.name}: ${notFound.join(
            ', '
          )}`
        );
      }
      return {
        ...(last ? writeResult(last) : {}),
        added: add,
        removed,
        notFound,
      };
    },
  },

  getAddressGroup: {
    isTool: true,
    scope: 'read',
    description:
      'Get one address group (candidate configuration) by name. Returns entry with static.member[] or dynamic.filter, or no entry when it does not exist.',
    input: GroupByNameInputSchema,
    handler: async (ctx, input: GroupByNameInput) => {
      const entry = await getEntry(
        ctx,
        'getAddressGroup',
        entryXpath(`${objectXpath(ctx, 'getAddressGroup', input.shared)}/address-group`, input.name)
      );
      return entry ? { entry } : {};
    },
  },

  listAddressGroups: {
    isTool: true,
    scope: 'read',
    description:
      'List the address groups (candidate configuration) of the connection (or shared). Returns total, truncated and entry[]: at most limit entries (default 25) from offset.',
    input: SharedOnlyInputSchema,
    handler: async (ctx, input: SharedOnlyInput) =>
      listWindow(
        await listEntries(
          ctx,
          'listAddressGroups',
          `${objectXpath(ctx, 'listAddressGroups', input.shared)}/address-group`,
          'address-group'
        ),
        input
      ),
  },

  deleteAddressGroup: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete an address group from the candidate configuration. Fails while a rule uses it. Returns outcome deleted or notFound. Takes effect after commit.',
    input: GroupByNameInputSchema,
    handler: async (ctx, input: GroupByNameInput) =>
      deleteNode(
        ctx,
        'deleteAddressGroup',
        entryXpath(
          `${objectXpath(ctx, 'deleteAddressGroup', input.shared)}/address-group`,
          input.name
        )
      ),
  },
};
