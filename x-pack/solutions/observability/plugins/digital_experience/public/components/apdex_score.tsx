/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiTextColor, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { APDEX_MIN_RATED_SAMPLES, apdexRating } from '../../common/apdex';
import { APDEX_RATING_COLORS, APDEX_RATING_LABELS } from '../utils/apdex_rating';
import { useFormatters } from '../hooks/use_formatters';

const tooFewSamplesLabel = (samples: number) =>
  i18n.translate('xpack.digitalExperience.apdexScore.tooFewSamples', {
    defaultMessage:
      'Too few page loads to rate ({samples, plural, one {# page load} other {# page loads}})',
    values: { samples },
  });

/**
 * An Apdex score colored by its rating, with the rating on hover; below `APDEX_MIN_RATED_SAMPLES`
 * page loads it is shown in the default color and unrated.
 */
export const ApdexScore = ({
  score,
  samples,
  'data-test-subj': dataTestSubj,
}: {
  score: number;
  samples: number;
  'data-test-subj'?: string;
}) => {
  const { formatDecimal } = useFormatters();
  const rating = samples >= APDEX_MIN_RATED_SAMPLES ? apdexRating(score) : undefined;
  return (
    <EuiToolTip content={rating ? APDEX_RATING_LABELS[rating] : tooFewSamplesLabel(samples)}>
      <EuiTextColor
        tabIndex={0}
        color={rating ? APDEX_RATING_COLORS[rating] : 'default'}
        data-test-subj={dataTestSubj}
        data-rating={rating ?? 'unrated'}
      >
        {formatDecimal(score, 2)}
      </EuiTextColor>
    </EuiToolTip>
  );
};
