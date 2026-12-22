/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getQuerySteps } from '@kbn/esql-utils';
import { canPreviewStep, getStepPreviewQuery } from './step_preview_query';

describe('step preview query', () => {
  const steps = getQuerySteps('FROM logs | WHERE a > 1 | STATS c = COUNT(*)');

  it('runs the query up to the step, with one row more than is shown', () => {
    expect(getStepPreviewQuery(steps[1])).toMatch(/^FROM logs \| WHERE a > 1\s*\| LIMIT 11$/);
  });

  it('previews every step, and nothing outside of them', () => {
    expect(steps.map((_, index) => canPreviewStep(steps, index))).toEqual([true, true, true]);
    expect(canPreviewStep(steps, -1)).toBe(false);
    expect(canPreviewStep(steps, 3)).toBe(false);
    expect(canPreviewStep([], 0)).toBe(false);
  });
});
