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
      'e94df8ed00f63303e2d68b9f5a5c83c2cf8969e9d7acc51b4dc543173144b1db'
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
      '237456bb8d6a4c80653d3670a24062dff916179f83bd6107c5b47b10cd6f6749'
    );
  });
});
