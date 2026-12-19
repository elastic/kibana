/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAttachmentLinkUuid } from './utils';

describe('getAttachmentLinkUuid', () => {
  // Captured with object-hash 3.0.0. Stored attachment links use this UUID, so it must not change.
  it('keeps the existing UUID', () => {
    expect(getAttachmentLinkUuid({ id: 'dashboard-1', type: 'dashboard' })).toBe(
      'f8edbca9ffddb851ade2173f6171457de7b42b51'
    );
  });
});
