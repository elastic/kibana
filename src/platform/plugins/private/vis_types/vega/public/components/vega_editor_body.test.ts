/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { VEGA_MAX_FILTERS, VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import { getExceededLimits } from './vega_editor_body';

const textOfLength = (length: number) => `"${'x'.repeat(length - 2)}"`;

describe('getExceededLimits', () => {
  it('allows an HJSON spec and filters at the limits', () => {
    expect(
      getExceededLimits({
        spec: textOfLength(VEGA_MAX_SPEC_LENGTH),
        format: 'hjson',
        filters: new Array(VEGA_MAX_FILTERS).fill({}),
      })
    ).toEqual([]);
  });

  it('returns both limits when the HJSON spec is too long and there are too many filters', () => {
    expect(
      getExceededLimits({
        spec: textOfLength(VEGA_MAX_SPEC_LENGTH + 1),
        format: 'hjson',
        filters: new Array(VEGA_MAX_FILTERS + 1).fill({}),
      })
    ).toEqual(['specLength', 'filterCount']);
  });

  it('does not limit a spec that is saved as JSON', () => {
    expect(
      getExceededLimits({
        spec: `{ "mark": ${textOfLength(VEGA_MAX_SPEC_LENGTH)} }`,
        format: 'json',
      })
    ).toEqual([]);
  });

  it('limits JSON-format text that no longer parses, because it is saved as HJSON', () => {
    expect(
      getExceededLimits({
        spec: `{ mark: ${textOfLength(VEGA_MAX_SPEC_LENGTH)} }`,
        format: 'json',
      })
    ).toEqual(['specLength']);
  });
});
