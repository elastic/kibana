/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSelectedLabelOffset } from './ki_selected_label';

describe('getSelectedLabelOffset', () => {
  it('offsets by the gap minus the ring-to-box distance scaled by zoom', () => {
    expect(getSelectedLabelOffset({ r: 40, ringRadius: 6.6, zoom: 2 })).toBeCloseTo(-62.8);
  });
});
