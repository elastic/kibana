/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Keycloak } from './keycloak';

describeInputFormats(Keycloak, [
  {
    field: 'userId',
    // searchEvents also takes a user ID, as a filter and not in the path.
    actions: [
      'getUser',
      'getUserGroups',
      'listUserSessions',
      'listUserCredentials',
      'disableUser',
      'enableUser',
      'revokeUserSessions',
      'deleteUserCredential',
      'setRequiredActions',
    ],
    accepts: ['1ea40714-cf80-442c-a67d-f8afb3b35de8', 'f:0f7f5d3a:alice'],
    rejects: ['.', '..', ''],
  },
  {
    field: 'sessionId',
    accepts: ['rvx9sgZd4NiM1PjG2YZFoecq', 'xzFbJ-f4S0G4KKXzZdaaUd5o'],
    rejects: ['.', '..', ''],
  },
  {
    field: 'credentialId',
    accepts: ['65f9c099-c589-4de2-8679-880a0d5d0a3d'],
    rejects: ['.', '..', ''],
  },
  ...['dateFrom', 'dateTo'].map((field) => ({
    field,
    accepts: ['2026-12-27T00:00:00Z', '2026-12-27T23:59:59.999+01:00'],
    rejects: ['2026-12-27T00:00:00', '2026-12-27'],
  })),
]);
