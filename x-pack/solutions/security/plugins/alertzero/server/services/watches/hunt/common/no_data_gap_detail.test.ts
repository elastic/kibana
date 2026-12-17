/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildNoDataGapDetail, parseNoDataGapDetail } from './no_data_gap_detail';

describe('the no_data_for_technology gap detail', () => {
  it('reads back what it was built from', () => {
    const detail = buildNoDataGapDetail('Siemens RUGGEDCOM APE1808', [
      'IOC Hunt found no match in any index',
      "no dataset matched the report's vendor or product",
    ]);

    expect(parseNoDataGapDetail(detail)).toEqual({
      technology: 'Siemens RUGGEDCOM APE1808',
      checked:
        "IOC Hunt found no match in any index; no dataset matched the report's vendor or product.",
    });
  });

  it('keeps a technology that itself contains a period', () => {
    expect(parseNoDataGapDetail(buildNoDataGapDetail('Acme Corp. IED 2.0', ['one check']))).toEqual(
      { technology: 'Acme Corp. IED 2.0', checked: 'one check.' }
    );
  });

  it('reads a detail without the separator as unparseable', () => {
    expect(parseNoDataGapDetail('no data here')).toBeUndefined();
  });
});
