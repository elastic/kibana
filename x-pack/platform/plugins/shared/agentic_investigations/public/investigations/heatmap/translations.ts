/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const HEATMAP_TITLE = i18n.translate(
  'xpack.agenticInvestigations.investigationsHeatmap.title',
  {
    defaultMessage: 'Investigations count',
  }
);

export const HEATMAP_ERROR_TITLE = i18n.translate(
  'xpack.agenticInvestigations.investigationsHeatmap.errorTitle',
  {
    defaultMessage: 'Unable to load the investigations heatmap',
  }
);

export const LEGEND_LESS = i18n.translate(
  'xpack.agenticInvestigations.investigationsHeatmap.legendLess',
  {
    defaultMessage: 'Less',
  }
);

export const LEGEND_MORE = i18n.translate(
  'xpack.agenticInvestigations.investigationsHeatmap.legendMore',
  {
    defaultMessage: 'More',
  }
);

export const LEGEND_ARIA_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigationsHeatmap.legendAriaLabel',
  {
    defaultMessage: 'Fewer to more investigations',
  }
);

export const heatmapAriaLabel = (total: number) =>
  i18n.translate('xpack.agenticInvestigations.investigationsHeatmap.ariaLabel', {
    defaultMessage:
      '{total} investigations opened, by severity over the selected time range',
    values: { total },
  });

export const cellCountLabel = (count: number) =>
  i18n.translate('xpack.agenticInvestigations.investigationsHeatmap.cellCount', {
    defaultMessage:
      '{count, plural, =0 {No investigations} one {# investigation} other {# investigations}}',
    values: { count },
  });
