/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { StormshieldSns } from './stormshield_sns';

describeInputFormats(StormshieldSns, [
  {
    field: 'address',
    actions: ['getIpBanStatus', 'banIp'],
    accepts: ['203.0.113.10', '2001:db8:1f90:0:0:0:0:0'],
    rejects: ['203.0.113.20-203.0.113.30', '203.0.113.0/24', '0.0.0.0', '255.255.255.255', '::'],
  },
  {
    field: 'address',
    actions: ['unbanIp'],
    accepts: ['203.0.113.10', '203.0.113.20-203.0.113.30', '2001:db8::1-2001:db8::2'],
    rejects: ['203.0.113.20-2001:db8::2', '203.0.113.0/24'],
  },
]);
