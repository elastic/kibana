/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { parse } from 'yaml';
import { getGapAutoFillSchedulerRuleTypes } from '../../../../../../common/detection_engine/rule_gaps/constants';

const SCHEMA_PATH = join(
  __dirname,
  '../../../../../../common/api/detection_engine/rule_gaps/gap_auto_fill_scheduler/gap_auto_fill_scheduler_route.schema.yaml'
);

/**
 * The OpenAPI examples are static yaml, so this keeps them aligned with the rule types the
 * server actually assigns to the scheduler.
 */
describe('gap_auto_fill_scheduler_route.schema.yaml examples', () => {
  const schema = parse(readFileSync(SCHEMA_PATH, 'utf8'));
  const path = schema.paths['/api/detection_engine/gap_auto_fill_scheduler'];
  const responseExamples = (['get', 'put', 'patch', 'delete'] as const).map(
    (method) => [method, path[method].responses[200].content['application/json'].examples] as const
  );

  it.each(responseExamples)(
    '%s response examples list every rule type the default scheduler covers',
    (_method, examples) => {
      expect(Object.keys(examples)).not.toHaveLength(0);
      for (const example of Object.values<{ value: { rule_types: unknown } }>(examples)) {
        expect(example.value.rule_types).toEqual(getGapAutoFillSchedulerRuleTypes());
      }
    }
  );
});
