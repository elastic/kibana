/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { clampFivePointScore } from '../../utils/scoring';

// Deductive's GoldenGoalEvaluationResult treats a rounded score of at least four as a pass.
const GOAL_PASS_THRESHOLD = 4;

export const goalScorePassed = (raw: number): boolean =>
  clampFivePointScore(raw) >= GOAL_PASS_THRESHOLD;
