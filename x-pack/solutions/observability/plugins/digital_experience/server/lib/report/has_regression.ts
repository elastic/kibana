/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScorecardReport } from '../../../common/types/scorecard';

/**
 * Whether something of the scorecard got worse than in the previous period: a measure that is worse
 * by the Overview's cutoffs, which the summaries list as needing attention, or a Core Web Vitals
 * assessment that fails now and did not before. A page that has failed all along is not a
 * regression, so a report that only repeats it stays quiet when it is sent only on regressions.
 */
export const hasRegression = ({ coreWebVitals, sections }: ScorecardReport): boolean =>
  sections.some(({ measures }) => measures.some(({ direction }) => direction === 'worse')) ||
  (coreWebVitals.current.status === 'failed' &&
    (coreWebVitals.previous.status === 'passed' ||
      (coreWebVitals.previous.status === 'notAssessed' &&
        sections.some(({ measures }) => measures.some(({ previous }) => previous !== null)))));
