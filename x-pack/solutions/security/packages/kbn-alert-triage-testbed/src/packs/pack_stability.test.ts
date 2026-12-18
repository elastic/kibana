/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hashOf } from '../canonical';
import { planRecords } from '../render';
import { CLOUD_PACK } from './cloud_pack';
import { GENEVE_PACK } from './geneve_pack';
import { THIN_PACK } from './thin_pack';

const UPGRADED_RULES = new Set([
  '29052c19-ff3e-42fd-8363-7be14d7c5469',
  '260486ee-7d98-11ee-9599-f661ea17fbcd',
  '90c0ce77-3fb4-484f-a8ad-4648e12b35b1',
  '5beaebc1-cc13-4bfc-9949-776f9e0dc318',
]);

const ALL = [...CLOUD_PACK, ...THIN_PACK, ...GENEVE_PACK];
const WITHOUT_TEMPLATES = ALL.filter((scenario) => scenario.variantKind !== 'routine_template');

const untouched = (ruleId: string): boolean => !UPGRADED_RULES.has(ruleId);

describe('pack output that earlier scores depend on', () => {
  it('leaves every scenario of every other rule as it was', () => {
    const scenarios = WITHOUT_TEMPLATES.filter((scenario) => untouched(scenario.rule.ruleId));
    expect(hashOf(scenarios)).toBe(
      'b98ab47a94932ffca3e54534c04a9370faf59f7cf12945ed934c938a508c83a7'
    );
  });

  it('plans the same fields and timestamps for every other rule, so scored alerts keep their content', () => {
    const planned = planRecords(ALL)
      .filter(
        (entry) =>
          untouched(entry.scenario.rule.ruleId) && entry.scenario.variantKind !== 'routine_template'
      )
      .map(({ key, fields, timestamp }) => ({ key, fields, timestamp }));
    expect(hashOf(planned)).toBe(
      '9c287d877d9443d010abd3e0b0b5ce33c1ccdaf6506cefa2e518cf2d0d1d8beb'
    );
  });
});
