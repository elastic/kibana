/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  OBSERVABILITY_RULE_TYPE_IDS,
  STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
} from '@kbn/rule-data-utils';

/**
 * The classic rule types whose alerts an investigation can read: the alert lookup authorizes
 * against them, and the automation form offers them as rule type filters.
 */
export const INVESTIGABLE_RULE_TYPE_IDS: readonly string[] = [
  ...OBSERVABILITY_RULE_TYPE_IDS,
  ...STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
];
