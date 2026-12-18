/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EDGE_LABEL_MAX_CHARS, edgeLabelCrossSpan, edgeLabelMainSpan } from './edge_label_metrics';

describe('edgeLabelMainSpan', () => {
  it('is the chip height in TB, whatever the label says', () => {
    expect(edgeLabelMainSpan('', 'TB')).toBe(edgeLabelMainSpan('a-long-but-ordinary-label', 'TB'));
    expect(edgeLabelMainSpan('ok', 'TB')).toBe(edgeLabelCrossSpan('ok', 'LR'));
  });

  it('is the chip width in LR, growing with the label up to the truncation limit', () => {
    expect(edgeLabelMainSpan('ok', 'LR')).toBe(edgeLabelCrossSpan('ok', 'TB'));
    expect(edgeLabelMainSpan('a-long-but-ordinary-label', 'LR')).toBeGreaterThan(
      edgeLabelMainSpan('ok', 'LR')
    );
    expect(edgeLabelMainSpan('x'.repeat(EDGE_LABEL_MAX_CHARS + 20), 'LR')).toBe(
      edgeLabelMainSpan('x'.repeat(EDGE_LABEL_MAX_CHARS), 'LR')
    );
  });
});
