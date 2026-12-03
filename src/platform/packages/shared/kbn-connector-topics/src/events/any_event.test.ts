/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { anyEventSchema } from './any_event';

const bodyDescription =
  'Raw request body delivered to the connector. Vendor fields are not guaranteed.';

describe('anyEventSchema', () => {
  it('accepts a raw body of any JSON shape', () => {
    expect(anyEventSchema.safeParse({ body: { event: 'push' } }).success).toBe(true);
    expect(anyEventSchema.safeParse({ body: 'challenge' }).success).toBe(true);
    expect(anyEventSchema.safeParse({ body: null }).success).toBe(true);
    expect(anyEventSchema.safeParse({ body: ['a'] }).success).toBe(true);
  });

  it('rejects a payload without body', () => {
    expect(anyEventSchema.safeParse({}).success).toBe(false);
  });

  it('keeps the body field description', () => {
    expect(anyEventSchema.shape.body.description).toBe(bodyDescription);
  });
});
