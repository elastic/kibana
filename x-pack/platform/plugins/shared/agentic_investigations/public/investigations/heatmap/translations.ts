/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const HEATMAP_NAME = i18n.translate(
  'xpack.agenticInvestigations.investigationsHeatmap.name',
  {
    defaultMessage: 'Investigations started',
  }
);

export const HEATMAP_ERROR_TITLE = i18n.translate(
  'xpack.agenticInvestigations.investigationsHeatmap.errorTitle',
  {
    defaultMessage: 'Unable to load the investigations heatmap',
  }
);

export const HEATMAP_ARIA_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigationsHeatmap.ariaLabel',
  {
    defaultMessage: 'Investigations started per time bucket and severity',
  }
);
