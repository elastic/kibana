/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ApdexRating } from '../../common/apdex';

export const APDEX_RATING_COLORS: Record<ApdexRating, 'success' | 'warning' | 'danger'> = {
  good: 'success',
  fair: 'warning',
  poor: 'danger',
};

export const APDEX_RATING_LABELS: Record<ApdexRating, string> = {
  good: i18n.translate('xpack.digitalExperience.apdexRating.goodLabel', {
    defaultMessage: 'Good',
  }),
  fair: i18n.translate('xpack.digitalExperience.apdexRating.fairLabel', {
    defaultMessage: 'Fair',
  }),
  poor: i18n.translate('xpack.digitalExperience.apdexRating.poorLabel', {
    defaultMessage: 'Poor',
  }),
};
