/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  displayLearnedInLabel,
  learnedInWhen,
  scanConnectorNameFromLabel,
  scanLearnedInLabel,
} from './learned_in';

describe('scan learned-in labels', () => {
  it('includes the UTC time to the second', () => {
    const at = new Date('2026-12-09T15:04:05.000Z');
    expect(learnedInWhen(at)).toBe('9 Dec, 15:04:05');
    expect(scanLearnedInLabel('Rootly', at)).toBe('Rootly scan · 9 Dec, 15:04:05');
  });

  it('keeps two same-day scans distinct', () => {
    expect(scanLearnedInLabel('Rootly', new Date('2026-12-09T10:00:00Z'))).toBe(
      'Rootly scan · 9 Dec, 10:00:00'
    );
    expect(scanLearnedInLabel('Rootly', new Date('2026-12-09T18:30:45Z'))).toBe(
      'Rootly scan · 9 Dec, 18:30:45'
    );
  });

  it('refreshes a day-only stored scan label from at', () => {
    expect(scanConnectorNameFromLabel('Rootly scan · 9 Dec')).toBe('Rootly');
    expect(
      displayLearnedInLabel({
        kind: 'scan',
        label: 'Rootly scan · 9 Dec',
        at: '2026-12-09T11:22:33.000Z',
      })
    ).toBe('Rootly scan · 9 Dec, 11:22:33');
  });

  it('leaves investigation labels alone', () => {
    expect(
      displayLearnedInLabel({
        kind: 'investigation',
        label: 'Checkout is slow',
        at: '2026-12-09T11:22:33.000Z',
      })
    ).toBe('Checkout is slow');
  });
});
