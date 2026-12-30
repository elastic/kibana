/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { EXPERIENCE_RATINGS, type ExperienceRating } from '../../common/experience_rating';

export const EXPERIENCE_LABEL = i18n.translate(
  'xpack.digitalExperience.sessions.table.experienceColumn',
  { defaultMessage: 'Experience' }
);

/** The badge color and label of each experience rating. */
export const EXPERIENCE_RATING_BADGES: Record<
  ExperienceRating,
  { color: 'success' | 'warning' | 'danger'; label: string }
> = {
  good: {
    color: 'success',
    label: i18n.translate('xpack.digitalExperience.sessions.experience.goodLabel', {
      defaultMessage: 'Good',
    }),
  },
  tolerating: {
    color: 'warning',
    label: i18n.translate('xpack.digitalExperience.sessions.experience.toleratingLabel', {
      defaultMessage: 'Tolerating',
    }),
  },
  frustrated: {
    color: 'danger',
    label: i18n.translate('xpack.digitalExperience.sessions.experience.frustratedLabel', {
      defaultMessage: 'Frustrated',
    }),
  },
};

/** The ratings to pick from in a filter. */
export const EXPERIENCE_OPTIONS = EXPERIENCE_RATINGS.map((rating) => ({
  value: rating,
  label: EXPERIENCE_RATING_BADGES[rating].label,
}));
