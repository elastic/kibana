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
  contains,
  getObject,
  itopRequest,
  notFoundError,
  quote,
  searchObjects,
  toItems,
} from './client';
import { ConfigurationItemInputSchema, SearchConfigurationItemsInputSchema } from './types';
import type { ConfigurationItemInput, SearchConfigurationItemsInput } from './types';

/** The iTop class of every configuration item. An answer gives the real class, such as Server. */
const ITEM_CLASS = 'FunctionalCI';
const ITEM_NAME = 'configuration item';

const SEARCH_FIELDS = 'id,finalclass,name,org_id,organization_name,business_criticity';
const ITEM_FIELDS = `${SEARCH_FIELDS},description,contacts_list,services_list,applicationsolution_list,tickets_list`;

/** Looks for the address on the management address, then on the network interfaces. */
const addressQuery = (ipAddress: string): string => {
  const address = quote(ipAddress);
  return [
    `SELECT DatacenterDevice WHERE managementip = ${address}`,
    `SELECT VirtualMachine WHERE managementip = ${address}`,
    `SELECT ConnectableCI AS c JOIN PhysicalInterface AS i ON i.connectableci_id = c.id WHERE i.ipaddress = ${address}`,
    `SELECT VirtualMachine AS v JOIN LogicalInterface AS l ON l.virtualmachine_id = v.id WHERE l.ipaddress = ${address}`,
  ].join(' UNION ');
};

// The schema asks for exactly one of the two.
const itemQuery = ({ nameContains, ipAddress }: SearchConfigurationItemsInput): string =>
  nameContains === undefined
    ? addressQuery(ipAddress as string)
    : `SELECT ${ITEM_CLASS} WHERE name LIKE ${contains(nameContains)}`;

export const inventoryActions: ConnectorSpec['actions'] = {
  searchConfigurationItems: {
    isTool: true,
    scope: 'read',
    input: SearchConfigurationItemsInputSchema,
    description:
      'Find machines, applications, and other configuration items in the iTop inventory, by a part of their name or by exact IPv4 address. The address is looked up on the management address and on the network interfaces of devices and virtual machines. Returns total and items.',
    handler: async (ctx, input: SearchConfigurationItemsInput) =>
      searchObjects(
        ctx,
        { class: ITEM_CLASS, key: itemQuery(input), output_fields: SEARCH_FIELDS },
        input
      ),
  },

  getConfigurationItem: {
    isTool: true,
    scope: 'read',
    input: ConfigurationItemInputSchema,
    description:
      'Get one configuration item by ID: its organization, business criticality, contacts, tickets, and the services and applications linked to it directly. Empty lists do not prove that nothing depends on it: call getImpactedItems too.',
    handler: async (ctx, { configurationItemId }: ConfigurationItemInput) =>
      getObject(
        ctx,
        { class: ITEM_CLASS, key: configurationItemId, output_fields: ITEM_FIELDS },
        ITEM_NAME
      ),
  },

  getImpactedItems: {
    isTool: true,
    scope: 'read',
    input: ConfigurationItemInputSchema,
    description:
      'List what depends on a configuration item, directly or not: applications, business processes, software, virtual machines, and databases, with the linked persons and teams. It never returns services: read services_list with getConfigurationItem, on the item itself and on the applications returned here, before you say that no service is affected. Returns items and relations.',
    handler: async (ctx, { configurationItemId }: ConfigurationItemInput) => {
      const { objects, relations } = await itopRequest(ctx, {
        operation: 'core/get_related',
        class: ITEM_CLASS,
        key: configurationItemId,
        relation: 'impacts',
        direction: 'down',
      });
      // The answer of a known item always holds the item itself.
      if (!objects) {
        throw notFoundError(ITEM_NAME, configurationItemId);
      }
      return { items: toItems(objects), relations };
    },
  },
};
