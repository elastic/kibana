/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { WallixBastion } from './wallix_bastion';

describeInputFormats(WallixBastion, [
  ...['fromDate', 'toDate'].map((field) => ({
    field,
    accepts: ['2026-12-29', '2026-12-29 08:00:00', '2026-12-29 08:00:00\n'],
    // Before version 12.1, WALLIX Bastion gives an HTTP 500 error for a date that is not valid.
    rejects: ['2026-12-29T08:00:00Z', '2026-13-01', '2026-12-29 24:00:00', '29/12/2026', ''],
  })),
  {
    field: 'username',
    actions: ['getUser', 'listUserSessionRights', 'disableUser', 'enableUser'],
    accepts: ['jdoe', 'jane.doe@example.com', 'EXAMPLE\\jdoe', 'a#b?c/d'],
    // In a path, the last two lead to another route.
    rejects: ['', ' ', '.', '..'],
  },
  {
    field: 'accountId',
    actions: ['rotateAccountCredential'],
    accepts: ['18f2b7c1d3e4a5b6525400b5c5a7'],
    rejects: ['', '.', '..'],
  },
]);
