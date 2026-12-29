/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Matrix } from './matrix';

describeInputFormats(Matrix, [
  {
    field: 'roomIdOrAlias',
    accepts: [
      '!O9r8OhMw95K7zgj64oxL:example.com',
      // Since version 12, the ID of a room has no server name.
      '!O9r8OhMw95K7zgj64oxLDfMW0UENqis5K6nvIsyhv-A',
      '#incident-42:example.com',
    ],
    rejects: ['incident-42', '@alice:example.com', ''],
  },
  {
    field: 'roomId',
    accepts: ['!O9r8OhMw95K7zgj64oxL:example.com', '!O9r8OhMw95K7zgj64oxLDfMW0UENqis5K6nvIsyhv-A'],
    rejects: ['#incident-42:example.com', 'incident-42', ''],
  },
  {
    field: 'userId',
    accepts: ['@alice:example.com', '@bot-alerts:example.com:8448'],
    rejects: ['alice', 'alice@example.com', ''],
  },
  {
    field: 'alias',
    accepts: ['incident-42', 'incident_42.fr'],
    rejects: ['#incident-42', ''],
  },
  {
    field: 'threadId',
    accepts: ['$WVKxUnhV1EBC43gQ-j5mGXIVkWpeQWXjoyxc9gQn-nc', '$1735689600abcde:example.com'],
    rejects: ['WVKxUnhV1EBC43gQ-j5mGXIVkWpeQWXjoyxc9gQn-nc', ''],
  },
  {
    field: 'transactionId',
    accepts: ['3f2a1b4c-send_alert', 'alert/42 notify'],
    // The first two would change the path of the request.
    rejects: ['.', '..', ''],
  },
]);
