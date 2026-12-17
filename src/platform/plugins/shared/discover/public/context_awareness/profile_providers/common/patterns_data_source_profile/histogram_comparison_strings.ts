/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';

export const inspectorTitle = i18n.translate('discover.histogramComparison.inspectorTitle', {
  defaultMessage: 'Pattern comparison',
});

export const selectedPatternLabel = i18n.translate('discover.histogramComparison.selectedPattern', {
  defaultMessage: 'Selected pattern',
});

export const approximateReason = i18n.translate('discover.histogramComparison.approximateReason', {
  defaultMessage:
    'Counts are approximate. The chart counts messages that contain this pattern’s words. This can include messages grouped under other patterns, so counts may be higher than the pattern’s count.',
});

export const compareWithTotalLabel = i18n.translate('discover.patternsProfile.compareWithTotal', {
  defaultMessage: 'Compare with total',
});

export const stopComparingWithTotalLabel = i18n.translate(
  'discover.patternsProfile.stopComparingWithTotal',
  {
    defaultMessage: 'Stop comparing with total',
  }
);

export const compareWithTotalTooltip = i18n.translate(
  'discover.patternsProfile.compareWithTotalTooltip',
  {
    defaultMessage:
      'Show this pattern on the histogram to compare with total document volume. Counts are approximate and can include messages from other patterns that contain the same words.',
  }
);

export const stopComparingWithTotalTooltip = i18n.translate(
  'discover.patternsProfile.stopComparingWithTotalTooltip',
  {
    defaultMessage: 'Stop comparing this pattern with total document volume.',
  }
);
