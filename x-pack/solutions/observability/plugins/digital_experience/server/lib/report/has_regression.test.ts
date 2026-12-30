/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreWebVitalsAssessment,
  ScorecardMeasure,
  ScorecardReport,
  ScorecardVerdict,
} from '../../../common/types/scorecard';
import { hasRegression } from './has_regression';

const measure = (direction: ScorecardVerdict): ScorecardMeasure => ({
  id: 'm',
  label: 'Measure',
  unit: 'count',
  value: 1,
  previous: 1,
  change: 0,
  changeUnit: 'relative',
  direction,
  baseline: null,
  baselineChange: null,
  sampleCount: null,
  rating: null,
  ratings: null,
});

const assessment = (status: CoreWebVitalsAssessment['status']): CoreWebVitalsAssessment => ({
  status,
  failing: status === 'failed' ? ['lcp'] : [],
});

const report = ({
  directions = [],
  current = 'passed',
  previous = 'passed',
}: {
  directions?: ScorecardVerdict[];
  current?: CoreWebVitalsAssessment['status'];
  previous?: CoreWebVitalsAssessment['status'];
}): ScorecardReport => ({
  serviceName: 'shop',
  environments: [],
  period: { start: 0, end: 1 },
  previousPeriod: { start: 0, end: 1 },
  baselinePeriod: { start: 0, end: 1 },
  coreWebVitals: { current: assessment(current), previous: assessment(previous) },
  generatedAt: 0,
  worstPages: [],
  sections: [
    { id: 'traffic', title: 'Traffic', measures: directions.slice(0, 1).map(measure) },
    { id: 'webVitals', title: 'Core Web Vitals', measures: directions.slice(1).map(measure) },
  ],
});

describe('hasRegression', () => {
  it('is true when a measure got worse, in any section', () => {
    expect(hasRegression(report({ directions: ['worse'] }))).toBe(true);
    expect(hasRegression(report({ directions: ['better', 'worse'] }))).toBe(true);
  });

  it('is false when nothing got worse', () => {
    expect(
      hasRegression(report({ directions: ['better', 'unchanged', 'neutral', 'unknown'] }))
    ).toBe(false);
    expect(hasRegression(report({}))).toBe(false);
  });

  it('is true when the Core Web Vitals assessment starts to fail', () => {
    expect(hasRegression(report({ current: 'failed', previous: 'passed' }))).toBe(true);
    expect(
      hasRegression(report({ current: 'failed', previous: 'notAssessed', directions: ['neutral'] }))
    ).toBe(true);
  });

  it('does not treat missing comparison history as a new failure', () => {
    const scorecard = report({
      current: 'failed',
      previous: 'notAssessed',
      directions: ['unknown'],
    });
    scorecard.sections[0].measures[0].previous = null;
    expect(hasRegression(scorecard)).toBe(false);
  });

  it('is false for an assessment that failed before as well, or that improved', () => {
    expect(hasRegression(report({ current: 'failed', previous: 'failed' }))).toBe(false);
    expect(hasRegression(report({ current: 'passed', previous: 'failed' }))).toBe(false);
  });
});
