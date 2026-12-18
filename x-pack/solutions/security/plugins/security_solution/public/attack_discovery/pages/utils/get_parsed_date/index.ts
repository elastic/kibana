/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import datemath from '@kbn/datemath';

/**
 * Resolves a date math expression (e.g. `now/d`) to an ISO timestamp in the
 * browser's time zone. Absolute dates are returned unchanged. Pass `roundUp`
 * for an end bound so that `now/d` resolves to the end of the day.
 */
export const getParsedDate = (date: string, roundUp = false): string => {
  if (date.includes('now')) {
    return datemath.parse(date, { roundUp })?.toISOString() ?? date;
  }

  return date;
};
