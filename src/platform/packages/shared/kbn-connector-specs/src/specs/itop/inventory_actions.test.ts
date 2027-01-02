/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { inventoryActions } from './inventory_actions';
import {
  answering,
  INVALID_LOGIN,
  itopObject,
  NOTHING_FOUND,
  run,
  sentOperation,
} from './test_helpers';

const SEARCH_FIELDS = 'id,finalclass,name,org_id,organization_name,business_criticity';

// The answers of iTop 3.3.0-1 to these operations.
const SERVER = {
  id: '1',
  finalclass: 'Server',
  name: 'Server1',
  org_id: '6',
  organization_name: 'IT Department',
  business_criticity: 'low',
};
const SERVER_DETAILS = {
  ...SERVER,
  description: '',
  contacts_list: [
    {
      contact_id: '29',
      contact_name: 'Verne',
      friendlyname: 'Verne / Server1',
      contact_id_friendlyname: 'Jules Verne',
      contact_id_finalclass_recall: 'Person',
      contact_id_obsolescence_flag: '',
    },
  ],
  services_list: [],
  applicationsolution_list: [],
  tickets_list: [
    {
      ticket_id: '8',
      ticket_ref: 'I-000013',
      ticket_title: 'Alert I',
      impact: '',
      impact_code: 'manual',
      friendlyname: 'Server1 / I-000013',
      ticket_id_friendlyname: 'I-000013',
      ticket_id_finalclass_recall: 'Incident',
    },
  ],
};
const NOTHING_RELATED = { code: 0, message: 'Nothing found', objects: null, relations: [] };

describe('iTop inventory actions', () => {
  it.each([
    [{ nameContains: 'server' }, "SELECT FunctionalCI WHERE name LIKE '%server%'"],
    [
      { nameContains: "x' OR 1=1 OR name = 'x" },
      String.raw`SELECT FunctionalCI WHERE name LIKE '%x\' OR 1=1 OR name = \'x%'`,
    ],
    [
      { ipAddress: '10.0.0.5' },
      "SELECT DatacenterDevice WHERE managementip = '10.0.0.5' UNION SELECT VirtualMachine WHERE managementip = '10.0.0.5' UNION SELECT ConnectableCI AS c JOIN PhysicalInterface AS i ON i.connectableci_id = c.id WHERE i.ipaddress = '10.0.0.5' UNION SELECT VirtualMachine AS v JOIN LogicalInterface AS l ON l.virtualmachine_id = v.id WHERE l.ipaddress = '10.0.0.5'",
    ],
  ])('searches for a configuration item with %j', async (input, key) => {
    const request = answering({
      code: 0,
      message: 'Found: 1',
      objects: itopObject('Server', SERVER),
    });
    await expect(run(inventoryActions.searchConfigurationItems, request, input)).resolves.toEqual({
      total: 1,
      items: [{ class: 'Server', ...SERVER }],
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sentOperation(request)).toEqual({
      operation: 'core/get',
      class: 'FunctionalCI',
      key,
      output_fields: SEARCH_FIELDS,
      limit: '20',
      page: '1',
    });
  });

  it('asks for one page', async () => {
    const request = answering(NOTHING_FOUND);
    const input = { nameContains: 'server', limit: 100, page: 3 };
    await expect(run(inventoryActions.searchConfigurationItems, request, input)).resolves.toEqual({
      total: 0,
      items: [],
    });
    expect(sentOperation(request)).toMatchObject({ limit: '100', page: '3' });
  });

  it('gets a configuration item with what is linked to it directly', async () => {
    const request = answering({
      code: 0,
      message: 'Found: 1',
      objects: itopObject('Server', SERVER_DETAILS),
    });
    await expect(
      run(inventoryActions.getConfigurationItem, request, { configurationItemId: '1' })
    ).resolves.toEqual({ class: 'Server', ...SERVER_DETAILS });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sentOperation(request)).toEqual({
      operation: 'core/get',
      class: 'FunctionalCI',
      key: '1',
      output_fields: `${SEARCH_FIELDS},description,contacts_list,services_list,applicationsolution_list,tickets_list`,
    });
  });

  it('lists what depends on a configuration item, with the links', async () => {
    const relations = { 'Server::1': [{ key: 'Hypervisor::18' }, { key: 'Person::29' }] };
    const request = answering({
      code: 0,
      message: 'Scope: 1; Related objects: Server= 1, Hypervisor= 1, Person= 1',
      objects: {
        ...itopObject('Server', { id: '1', friendlyname: 'Server1' }),
        ...itopObject('Hypervisor', { id: '18', friendlyname: 'ESX1' }),
        ...itopObject('Person', { id: '29', friendlyname: 'Jules Verne' }),
      },
      relations,
    });
    await expect(
      run(inventoryActions.getImpactedItems, request, { configurationItemId: '1' })
    ).resolves.toEqual({
      items: [
        { class: 'Server', id: '1', friendlyname: 'Server1' },
        { class: 'Hypervisor', id: '18', friendlyname: 'ESX1' },
        { class: 'Person', id: '29', friendlyname: 'Jules Verne' },
      ],
      relations,
    });
    expect(request).toHaveBeenCalledTimes(1);
    // No depth and no redundancy: with redundancy, iTop hides most of what depends on the item.
    expect(sentOperation(request)).toEqual({
      operation: 'core/get_related',
      class: 'FunctionalCI',
      key: '1',
      relation: 'impacts',
      direction: 'down',
    });
  });

  it.each([
    ['getConfigurationItem', NOTHING_FOUND],
    ['getImpactedItems', NOTHING_RELATED],
  ])('%s does not take an unknown item for one that nothing depends on', async (name, body) => {
    const input = { configurationItemId: '99999' };
    await expect(run(inventoryActions[name], answering(body), input)).rejects.toThrow(
      'iTop found no configuration item with ID 99999, or the account has no right to see it.'
    );
    await expect(run(inventoryActions[name], answering(INVALID_LOGIN), input)).rejects.toThrow(
      'iTop refused the request (code 1): Error: Invalid login'
    );
  });
});
