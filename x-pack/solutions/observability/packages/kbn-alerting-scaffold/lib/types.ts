/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PutRuleData } from '@kbn/alerting-v2-schemas';

/** One alerting v2 rule. The scaffold creates only alerting v2 rules. */
export interface RuleDefinition {
  readonly key: string;
  readonly rule: Pick<
    PutRuleData,
    'kind' | 'metadata' | 'schedule' | 'query' | 'grouping' | 'recovery' | 'no_data' | 'time_field'
  >;
}

/** A named set of alerting v2 rules the scaffold creates and deletes together. */
export interface Scenario {
  readonly name: string;
  readonly rules: readonly RuleDefinition[];
}
