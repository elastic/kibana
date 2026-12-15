/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasVisibleProfileFields, resolveProfileFieldFlags } from './profile_fields';

describe('hasVisibleProfileFields', () => {
  it('is true when any field is shown', () => {
    expect(
      hasVisibleProfileFields({
        oneExtraCopy: false,
        prewarm: false,
        pinned: true,
      })
    ).toBe(true);
  });

  it('is false when every field is hidden', () => {
    expect(
      hasVisibleProfileFields({
        oneExtraCopy: false,
        prewarm: false,
        pinned: false,
      })
    ).toBe(false);
  });
});

describe('resolveProfileFieldFlags', () => {
  it('hides pinned along with prewarm', () => {
    expect(resolveProfileFieldFlags({ oneExtraCopy: true, prewarm: false, pinned: true })).toEqual({
      oneExtraCopy: true,
      prewarm: false,
      pinned: false,
    });
  });

  it('leaves the flags as they are when prewarm is shown', () => {
    const flags = { oneExtraCopy: false, prewarm: true, pinned: true };

    expect(resolveProfileFieldFlags(flags)).toEqual(flags);
    expect(resolveProfileFieldFlags({ ...flags, pinned: false })).toEqual({
      ...flags,
      pinned: false,
    });
  });
});
