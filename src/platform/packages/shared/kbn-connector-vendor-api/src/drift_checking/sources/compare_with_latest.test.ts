/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { classifyChange } from './compare_with_latest';
import { oasdiffEntry } from '../__fixtures__/drift_fixtures';

describe('classifyChange', () => {
  it.each([
    ['response-optional-property-added', 1, 'non-breaking'],
    ['response-property-enum-value-added', 3, 'breaking'],
    ['request-parameter-max-decreased', 3, 'breaking'],
    ['response-body-wrapped-in-one-of-original-preserved', 2, 'breaking'],
    ['endpoint-deprecated', 1, 'deprecation'],
    ['request-parameter-deprecated-sunset-missing', 3, 'deprecation'],
    ['api-removed-with-deprecation', 1, 'breaking'],
    ['api-path-removed-before-sunset', 3, 'breaking'],
  ])('classifies %s (level %i) as %s', (id, level, kind) => {
    expect(classifyChange(oasdiffEntry(id, level))).toBe(kind);
  });
});
