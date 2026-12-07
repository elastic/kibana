/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ThreeVersionsOf } from '@kbn/security-solution-detection-common';
import { simpleDiffAlgorithm } from './simple_diff_algorithm';

export const singleLineStringDiffAlgorithm = <TValue extends string | undefined>(
  versions: ThreeVersionsOf<TValue>,
  isRuleCustomized: boolean
) => simpleDiffAlgorithm<TValue>(versions, isRuleCustomized);
