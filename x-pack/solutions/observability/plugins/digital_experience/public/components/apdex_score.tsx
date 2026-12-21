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
import { EXPERIENCE_SCORE_MIN_RATED_SESSIONS } from '../../common/experience_score';
import { APDEX_RATING_COLORS, APDEX_RATING_LABELS } from '../utils/apdex_rating';
import { useFormatters } from '../hooks/use_formatters';

const tooFewPageLoadsLabel = (samples: number) =>
  i18n.translate('xpack.digitalExperience.apdexScore.tooFewSamples', {
    defaultMessage:
      'Too few page loads to rate ({samples, plural, one {# page load} other {# page loads}})',
    values: { samples },
  });

const tooFewSessionsLabel = (samples: number) =>
  i18n.translate('xpack.digitalExperience.experienceScore.tooFewSessions', {
    defaultMessage:
      'Too few sessions to rate ({samples, plural, one {# session} other {# sessions}})',
    values: { samples },
  });

interface ScoreProps {
  score: number;
  samples: number;
  'data-test-subj'?: string;
}

/** A score from 0 to 1 colored by its rating, with the rating on hover; unrated below `minSamples`. */
const RatedScore = ({
  score,
  samples,
  minSamples,
  unratedLabel,
  'data-test-subj': dataTestSubj,
}: ScoreProps & { minSamples: number; unratedLabel: (samples: number) => string }) => {
  const { formatDecimal } = useFormatters();
  const rating = samples >= minSamples ? apdexRating(score) : undefined;
  return (
    <EuiToolTip content={rating ? APDEX_RATING_LABELS[rating] : unratedLabel(samples)}>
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

/** An Apdex score over `samples` timed page loads; unrated below `APDEX_MIN_RATED_SAMPLES`. */
export const ApdexScore = (props: ScoreProps) => (
  <RatedScore {...props} minSamples={APDEX_MIN_RATED_SAMPLES} unratedLabel={tooFewPageLoadsLabel} />
);

/** A Session Apdex over `samples` rated sessions; unrated below `EXPERIENCE_SCORE_MIN_RATED_SESSIONS`. */
export const ExperienceScore = (props: ScoreProps) => (
  <RatedScore
    {...props}
    minSamples={EXPERIENCE_SCORE_MIN_RATED_SESSIONS}
    unratedLabel={tooFewSessionsLabel}
  />
);
