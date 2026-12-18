/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildNoDataGapDetail } from './no_data_gap_detail';

describe('the no_data_for_technology gap detail', () => {
  it('names the technology, then what was checked', () => {
    expect(
      buildNoDataGapDetail('Siemens RUGGEDCOM APE1808', [
        'IOC Hunt found no match in any index',
        "no dataset matched the report's vendor or product",
      ])
    ).toBe(
      "Siemens RUGGEDCOM APE1808. Checked: IOC Hunt found no match in any index; no dataset matched the report's vendor or product."
    );
  });
});
