/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Itop } from './itop';

describeInputFormats(Itop, [
  ...[
    'ticketId',
    'organizationId',
    'callerId',
    'serviceId',
    'serviceSubcategoryId',
    'teamId',
    'agentId',
    'configurationItemId',
  ].map((field) => ({
    field,
    accepts: ['1', '51', '9223372036854775807'],
    rejects: ['0', '007', '', 'I-000013', "SELECT Organization WHERE name = 'Demo'", 12],
  })),
  {
    field: 'ipAddress',
    accepts: ['10.0.0.5', '10.0.0.77'],
    rejects: ['10.0.0.0/24', '10.0.0', '2001:db8::1', ''],
  },
]);
