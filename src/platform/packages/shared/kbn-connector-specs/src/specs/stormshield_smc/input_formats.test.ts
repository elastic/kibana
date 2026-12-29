/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { StormshieldSmc } from './stormshield_smc';

describeInputFormats(StormshieldSmc, [
  {
    field: 'address',
    actions: ['createHost'],
    accepts: ['203.0.113.10', '2001:db8:1f90:0:0:0:0:0'],
    rejects: ['203.0.113.20-203.0.113.30', '203.0.113.0/24', '0.0.0.0', '255.255.255.255', '::'],
  },
  {
    field: 'group',
    actions: ['addGroupMembers', 'removeGroupMembers'],
    accepts: ['soc-blocklist', '93a6a0a3-aa28-4a71-b6b1-59f956057780'],
    rejects: ['.', '..', ''],
  },
  {
    field: 'name',
    actions: ['getFirewall', 'createHost'],
    accepts: ['blocked-203.0.113.10', 'My Firewall'],
    rejects: ['.', '..', ''],
  },
  {
    field: 'owner',
    actions: ['listFilterRules', 'createFilterRule'],
    accepts: ['MySMC', '93a6a0a3-aa28-4a71-b6b1-59f956057780'],
    rejects: ['.', '..', ''],
  },
  {
    field: 'position',
    actions: ['createFilterRule'],
    accepts: [
      'first',
      'last',
      '15fa884e-5498-49c7-8f96-fc6b971103f7',
      '15fa884e-5498-49c7-7e85-fc6b971103f7',
    ],
    rejects: ['top', '1', ''],
  },
  {
    field: 'uuid',
    actions: ['deleteFilterRule'],
    accepts: ['15fa884e-5498-49c7-8f96-fc6b971103f7', '15fa884e-5498-49c7-7e85-fc6b971103f7'],
    rejects: ['Block', '../objects/3'],
  },
]);
