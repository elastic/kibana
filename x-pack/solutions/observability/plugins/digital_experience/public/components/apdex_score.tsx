/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiTextColor, EuiToolTip } from '@elastic/eui';
import { apdexRating } from '../../common/apdex';
import { APDEX_RATING_COLORS, APDEX_RATING_LABELS } from '../utils/apdex_rating';
import { useFormatters } from '../hooks/use_formatters';

/** An Apdex score colored by its rating, with the rating on hover. */
export const ApdexScore = ({
  score,
  'data-test-subj': dataTestSubj,
}: {
  score: number;
  'data-test-subj'?: string;
}) => {
  const { formatDecimal } = useFormatters();
  const rating = apdexRating(score);
  return (
    <EuiToolTip content={APDEX_RATING_LABELS[rating]}>
      <EuiTextColor
        tabIndex={0}
        color={APDEX_RATING_COLORS[rating]}
        data-test-subj={dataTestSubj}
        data-rating={rating}
      >
        {formatDecimal(score, 2)}
      </EuiTextColor>
    </EuiToolTip>
  );
};
