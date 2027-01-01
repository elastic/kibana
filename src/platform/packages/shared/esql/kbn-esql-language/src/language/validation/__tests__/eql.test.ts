/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { setup } from './helpers';

// Kept out of the shared suites: the integration run validates them against an Elasticsearch
// release that may not have the EQL command yet.
describe('EQL command validation', () => {
  it.each([
    'EQL index "any where true" | KEEP keywordField',
    'EQL index "any where true" METADATA _id | KEEP _id, keywordField',
    'EQL index "sequence [any where true] [any where true]" | KEEP _sequence, _sequence_stage, _join_keys, keywordField',
    'EQL index "any where true" | FORK (WHERE keywordField == "a") (LIMIT 1)',
    'FROM index, (EQL other_index "any where true" | KEEP keywordField) | KEEP keywordField',
    'FROM index | WHERE keywordField IN (EQL other_index "any where true" | KEEP keywordField)',
  ])('reads the columns of the EQL targets: %s', async (query) => {
    const { expectErrors } = await setup();

    await expectErrors(query, []);
  });

  it('reports a column the EQL targets do not have', async () => {
    const { expectErrors } = await setup();

    await expectErrors('EQL index "any where true" | KEEP missingField', [
      'Unknown column "missingField"',
    ]);
  });

  it('has no match columns for an event query', async () => {
    const { expectErrors } = await setup();

    await expectErrors('EQL index "any where true" | KEEP _sequence', [
      'Unknown column "_sequence"',
    ]);
  });

  it('reports an unknown index, also in a subquery', async () => {
    const { expectErrors } = await setup();

    await expectErrors('EQL missingIndex "any where true"', ['Unknown index "missingIndex"']);
    await expectErrors('FROM index, (EQL missingIndex "any where true")', [
      'Unknown index "missingIndex"',
    ]);
  });
});
