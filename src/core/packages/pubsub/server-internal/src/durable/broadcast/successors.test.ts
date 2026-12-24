/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { RECOVERY_TARGET, SUCCESSORS } from './successors';

describe('drain graph', () => {
  it('lists the routes between control states, and where a bug recovers', () => {
    expect({ SUCCESSORS, RECOVERY_TARGET }).toMatchInlineSnapshot(`
      Object {
        "RECOVERY_TARGET": "READ_CHECKPOINT",
        "SUCCESSORS": Object {
          "HANDLE_EVENT": Array [
            "HANDLE_EVENT",
            "READ_EVENTS",
            "WAIT_FOR_CHANGE",
          ],
          "READ_CHECKPOINT": Array [
            "READ_CHECKPOINT",
            "WAIT_FOR_CHANGE",
            "READ_EVENTS",
          ],
          "READ_EVENTS": Array [
            "READ_CHECKPOINT",
            "WAIT_FOR_CHANGE",
            "HANDLE_EVENT",
          ],
          "WAIT_FOR_CHANGE": Array [
            "WAIT_FOR_CHANGE",
            "READ_EVENTS",
            "READ_CHECKPOINT",
          ],
        },
      }
    `);
  });
});
