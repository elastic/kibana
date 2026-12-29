/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Opnsense } from './opnsense';

describeInputFormats(Opnsense, [
  {
    field: 'ip',
    actions: ['findAliasesByIp', 'blockIp', 'unblockIp', 'listStates'],
    accepts: ['203.0.113.10', '2001:db8::10', '2001:DB8::AB'],
    rejects: ['203.0.113.0/24', '2001:db8::/64', '0.0.0.0', '::', 'ALL', ''],
  },
  {
    field: 'ip',
    actions: ['killStatesByIp'],
    accepts: ['203.0.113.10'],
    rejects: ['2001:db8::10', '203.0.113.10/32', '0.0.0.0', 'tcp', ''],
  },
  {
    field: 'alias',
    accepts: ['elastic_blocklist', 'a'],
    rejects: ['', '.', '..', 'an_alias_name_of_32_characters__'],
  },
  {
    field: 'stateId',
    accepts: ['a1b2/c3d4', '6A7B8C9D00000001/0'],
    rejects: ['a1b2', 'a1b2/c3d4/e5f6', '../c3d4', ''],
  },
]);
