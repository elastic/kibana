/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const getAgeRangeLabel = (start: string, end: string) =>
  i18n.translate('xpack.dataLifecyclePhases.lifecycleTimeline.ageRangeLabel', {
    defaultMessage: 'From {start} to {end}',
    values: { start, end },
  });

export const getEndMarkerAgeLabel = (start: string) =>
  i18n.translate('xpack.dataLifecyclePhases.lifecycleTimeline.endMarkerAgeLabel', {
    defaultMessage: 'After {start}',
    values: { start },
  });
