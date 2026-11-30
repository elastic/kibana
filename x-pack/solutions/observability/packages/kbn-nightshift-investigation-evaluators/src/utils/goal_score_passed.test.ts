/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { goalScorePassed } from './goal_score_passed';

it('treats >= 4 as a pass, matching deductive goal_achieved', () => {
  expect(goalScorePassed(3)).toBe(false);
  expect(goalScorePassed(4)).toBe(true);
  expect(goalScorePassed(5)).toBe(true);
  // Fractional model output is rounded before the threshold check (3.4 -> 3, 3.9 -> 4).
  expect(goalScorePassed(3.4)).toBe(false);
  expect(goalScorePassed(3.9)).toBe(true);
});
