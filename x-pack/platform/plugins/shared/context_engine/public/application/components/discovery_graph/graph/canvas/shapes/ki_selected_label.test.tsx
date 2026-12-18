/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSelectedLabelOffset } from './ki_selected_label';

describe('getSelectedLabelOffset', () => {
  it('accounts for ring inset in the node box at zoom 1', () => {
    const r = 40;
    const ringRadius = 6.6;

    expect(getSelectedLabelOffset({ r, ringRadius, zoom: 1 })).toBeCloseTo(4 - (r - ringRadius));
  });

  it('scales the ring-to-box gap with zoom', () => {
    const r = 40;
    const ringRadius = 6.6;

    expect(getSelectedLabelOffset({ r, ringRadius, zoom: 2 })).toBeCloseTo(
      4 - (r - ringRadius) * 2
    );
  });
});
