/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { findRunAsMode } from './run_as';

describe('findRunAsMode', () => {
  it.each([
    ['owner', 'owner'],
    ['initiator', 'initiator'],
    ['Owner', 'owner'],
    [' INITIATOR ', 'initiator'],
  ])('reads %p as %p', (value, mode) => {
    expect(findRunAsMode(value)).toBe(mode);
  });

  it.each(['kibana/workflows-sa', 'owners', 'workflow-owner', ''])(
    'reads %p as a service account id',
    (value) => {
      expect(findRunAsMode(value)).toBeUndefined();
    }
  );
});
