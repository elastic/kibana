/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isModelProvenance } from '../schema';
import { GENEVE_EVENTS } from './geneve_cloud_events';
import { GENEVE_PACK } from './geneve_pack';

const bare = GENEVE_PACK.filter((scenario) => scenario.id.endsWith('-bare'));

describe('bare Geneve scenarios', () => {
  it('has one per rule that has profiled scenarios', () => {
    const profiledRules = new Set(
      GENEVE_PACK.filter((scenario) => !scenario.id.endsWith('-bare')).map(
        (scenario) => scenario.rule.ruleId
      )
    );
    expect(bare.map((scenario) => scenario.rule.ruleId).sort()).toEqual([...profiledRules].sort());
  });

  it('is not model-written, which is the point of adding them', () => {
    expect(bare.every((scenario) => !isModelProvenance(scenario.provenance))).toBe(true);
  });

  it('carries only the generator document, none of the drafted actor profile', () => {
    for (const scenario of bare) {
      const event = GENEVE_EVENTS.find((candidate) => candidate.ruleId === scenario.rule.ruleId);
      expect(scenario.fields).toEqual({});
      expect(scenario.variants).toEqual([event?.fields]);
    }
  });

  it('is never a twin of another scenario, so twin counts only see drafted twins', () => {
    expect(bare.every((scenario) => scenario.baseScenarioId === undefined)).toBe(true);
    expect(bare.every((scenario) => scenario.twinClass === undefined)).toBe(true);
  });
});
