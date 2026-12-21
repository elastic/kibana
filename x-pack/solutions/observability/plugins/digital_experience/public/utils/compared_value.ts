/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isBelow,
  NEGLIGIBLE_PERCENTAGE_POINTS,
  NEGLIGIBLE_RELATIVE_CHANGE,
  NEGLIGIBLE_SCORE_CHANGE,
  type ChangeUnit,
} from '../../common/negligible_change';
import type { ComparedValue } from '../../common/types/applications';
import type { Formatters } from '../hooks/use_formatters';
import { percentagePointsLabel } from '../labels';

export type { ChangeUnit };

/** Which way a change goes as shown: `0` when it rounds to nothing, e.g. 99.9999% to 99.9995%. */
export type ChangeDirection = -1 | 0 | 1;

export interface FormattedChange {
  /** E.g. "+20%", "-1.5 pp" or "0 pp". */
  readonly label: string;
  readonly direction: ChangeDirection;
  /**
   * Too small to call better or worse, e.g. a load time 0.6% faster: shown, but not colored, so
   * day-to-day noise doesn't read as an improvement or a regression.
   */
  readonly isNegligible: boolean;
}

type SignedFormatters = Pick<
  Formatters,
  'formatDecimal' | 'formatSignedNumber' | 'formatSignedPercent'
>;

const MINUS_SIGN = '−';

/** The change as `format` shows it, and its direction: none when it shows as 0, as its color. */
const toSigned = (
  format: (change: number) => string,
  change: number
): { text: string; direction: ChangeDirection } => {
  const text = format(change);
  if (text === format(0)) {
    return { text, direction: 0 };
  }
  return { text, direction: change > 0 ? 1 : -1 };
};

const relativeChange = ({ value, previous }: ComparedValue): number | null =>
  value !== null && previous !== null && previous !== 0 ? (value - previous) / previous : null;

/** The signed change of a value against the previous period and its direction; `null` when unknown. */
export const formatChange = (
  compared: ComparedValue,
  unit: ChangeUnit,
  { formatDecimal, formatSignedNumber, formatSignedPercent }: SignedFormatters
): FormattedChange | null => {
  if (unit === 'score') {
    const { delta } = compared;
    if (delta === null) {
      return null;
    }
    const amount = formatDecimal(Math.abs(delta), 2);
    const isZero = amount === formatDecimal(0, 2);
    return {
      label: isZero ? amount : `${delta > 0 ? '+' : MINUS_SIGN}${amount}`,
      direction: isZero ? 0 : delta > 0 ? 1 : -1,
      isNegligible: isBelow(delta, NEGLIGIBLE_SCORE_CHANGE),
    };
  }
  if (unit === 'percentagePoints') {
    const { delta } = compared;
    if (delta === null) {
      return null;
    }
    const points = delta * 100;
    const { text, direction } = toSigned(formatSignedNumber, points);
    return {
      label: percentagePointsLabel(text),
      direction,
      isNegligible: isBelow(points, NEGLIGIBLE_PERCENTAGE_POINTS),
    };
  }
  const change = relativeChange(compared);
  if (change === null) {
    return null;
  }
  const { text, direction } = toSigned(formatSignedPercent, change);
  return {
    label: text,
    direction,
    isNegligible: isBelow(change, NEGLIGIBLE_RELATIVE_CHANGE),
  };
};
