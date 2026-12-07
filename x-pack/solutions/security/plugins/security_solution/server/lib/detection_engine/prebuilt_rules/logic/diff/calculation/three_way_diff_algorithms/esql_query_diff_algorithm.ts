/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  api_detection_engine_prebuilt_rules_RuleEsqlQuery as RuleEsqlQuery,
  api_detection_engine_prebuilt_rules_ThreeVersionsOf as ThreeVersionsOf,
} from '@kbn/security-solution-detection-common';
import { simpleDiffAlgorithm } from './simple_diff_algorithm';

/**
 * Diff algorithm for esql query types
 */
export const esqlQueryDiffAlgorithm = (
  versions: ThreeVersionsOf<RuleEsqlQuery>,
  isRuleCustomized: boolean
) => simpleDiffAlgorithm<RuleEsqlQuery>(versions, isRuleCustomized);
