/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Glpi } from './glpi';

describeInputFormats(Glpi, [
  {
    field: 'externalId',
    actions: ['searchTickets', 'createTicket', 'updateTicket'],
    accepts: ['alert-0001', '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b', "rule 12; it's (a,b) 50%"],
    rejects: ['', 'a"b', 'a\\b', 'a\nb', 'null', 'NULL'],
  },
  {
    field: 'titleContains',
    accepts: ['Suspicious login', 'été [prod]', 'disk * full'],
    rejects: ['say "hi"', 'C:\\temp', 'a\nb'],
  },
]);
