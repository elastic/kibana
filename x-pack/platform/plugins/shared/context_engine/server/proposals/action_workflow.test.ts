/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW } from '@kbn/workflows/managed';
import { MAINTENANCE_CONFIDENCE_LEVELS } from '../../common/dreaming';
import {
  MAINTENANCE_BATCH_SIZE,
  MAINTENANCE_REVIEW_TRIGGERS,
} from '../../common/step_types/gather_maintenance';
import { REVIEW_ITEM_KINDS } from '../../common/step_types/resolve_review_item';

describe('the resolve review item action workflow', () => {
  const { properties } = parse(CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW.yaml).triggers[0]
    .inputs.properties.actionInput;

  it('accepts what maintenance proposes', () => {
    expect(properties.kind.enum).toEqual([...REVIEW_ITEM_KINDS]);
    expect(properties.trigger.enum).toEqual([...MAINTENANCE_REVIEW_TRIGGERS]);
    expect(properties.confidence.enum).toEqual([...MAINTENANCE_CONFIDENCE_LEVELS]);
    expect(properties.loser_ids.maxItems).toBe(MAINTENANCE_BATCH_SIZE);
  });
});
