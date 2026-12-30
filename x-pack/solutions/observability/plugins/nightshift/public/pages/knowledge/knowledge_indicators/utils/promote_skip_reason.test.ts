/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPromoteSkipReason } from './promote_skip_reason';
import { PROMOTE_COPY } from '../query_link_copy';

describe('getPromoteSkipReason', () => {
  it('returns nothing when every requested query was promoted', () => {
    expect(
      getPromoteSkipReason({ promoted: 3, skipped_ineligible: 0 }, PROMOTE_COPY)
    ).toBeUndefined();
  });

  it('asks for a filter-only query when a query was skipped', () => {
    expect(getPromoteSkipReason({ promoted: 0, skipped_ineligible: 1 }, PROMOTE_COPY)).toBe(
      PROMOTE_COPY.ineligible
    );
  });
});
