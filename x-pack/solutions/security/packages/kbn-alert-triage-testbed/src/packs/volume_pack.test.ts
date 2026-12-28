/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Fields, PackScenario } from '../pack';
import { planRecords } from '../render';
import { THIN_PACK } from './thin_pack';
import { thinRoutineScenariosOf, VOLUME_PACK, VOLUME_ROUTINE_STORIES } from './volume_pack';

const AWS_KEY_RULE = '9f8e3c5e-f72e-4e91-93f6-e98a4fae3e4f';
const GITHUB_ADDRESS_RULE = '3af4cb9b-973f-4c54-be2b-7623c0e21b2b';

const NEW_TERMS: Record<string, [string, string]> = {
  [AWS_KEY_RULE]: ['aws.cloudtrail.user_identity.access_key_id', 'source.ip'],
  [GITHUB_ADDRESS_RULE]: ['user.name', 'github.actor_ip'],
};

const templates = VOLUME_PACK.filter((scenario) => scenario.variantKind === 'routine_template');
const everyScenarioOf = (ruleId: string): PackScenario[] =>
  [...THIN_PACK, ...VOLUME_PACK].filter((scenario) => scenario.rule.ruleId === ruleId);

describe('volume pack', () => {
  it('adds routine alerts that are benign, routine, model-drafted and not paired with an attack', () => {
    expect(templates.length).toBeGreaterThan(0);
    for (const scenario of templates) {
      expect(scenario).toMatchObject({
        truth: 'benign',
        twinClass: 'routine',
        provenance: 'llm-drafted',
        optional: true,
        changedIndicators: [],
      });
      expect(scenario.baseScenarioId).toBeUndefined();
    }
  });

  it('plans 30 routine alerts for each rule, the size the first three template rules have', () => {
    const planned = planRecords(templates);
    for (const [spec] of VOLUME_ROUTINE_STORIES) {
      expect(
        planned.filter((entry) => entry.scenario.rule.ruleId === spec.rule.ruleId)
      ).toHaveLength(30);
    }
  });

  it('names where each routine story comes from, so a reader can check it against the rule', () => {
    for (const [, stories] of VOLUME_ROUTINE_STORIES) {
      for (const story of stories) {
        expect(story.source).toMatch(/^(documented false positive|rule description): \S/);
      }
    }
  });

  it('gives a rule that the main packs lack an attack, a stealth attack and three kinds of hard twin', () => {
    const own = VOLUME_PACK.filter(
      (scenario) =>
        scenario.rule.ruleId === AWS_KEY_RULE && scenario.variantKind !== 'routine_template'
    );
    expect(own.filter((scenario) => scenario.truth === 'attack')).toHaveLength(2);
    const twins = own.filter((scenario) => scenario.truth === 'benign');
    expect(new Set(twins.map((twin) => twin.variantKind)).size).toBe(3);
    expect(twins.every((twin) => twin.twinClass === 'hard' && twin.changedIndicators.length)).toBe(
      true
    );
  });

  it('does not repeat scenarios of the main packs, which are rendered in the same run', () => {
    const main = new Set(THIN_PACK.map((scenario) => scenario.id));
    expect(VOLUME_PACK.filter((scenario) => main.has(scenario.id))).toEqual([]);
  });

  it.each(Object.keys(NEW_TERMS))(
    'keeps every new-terms pair of rule %s new: no two alerts share it and no history event holds it',
    (ruleId) => {
      const [entity, value] = NEW_TERMS[ruleId];
      const pairOf = (fields: Fields): string => `${fields[entity]}|${fields[value]}`;
      const scenarios = everyScenarioOf(ruleId);
      expect(scenarios.length).toBeGreaterThan(5);
      const alerts = scenarios.flatMap((scenario) =>
        scenario.variants.map((variant) => ({ ...scenario.fields, ...variant }))
      );
      const histories = scenarios.flatMap((scenario) =>
        scenario.variants.map((variant, at) => ({
          ...scenario.fields,
          ...variant,
          ...scenario.history?.[at],
        }))
      );
      const pairs = alerts.map(pairOf);
      expect(new Set(pairs).size).toBe(pairs.length);
      expect(
        histories.map(pairOf).filter((pair, at) => pair !== pairs[at] && pairs.includes(pair))
      ).toEqual([]);
      expect(
        scenarios.every((scenario) => scenario.history?.length === scenario.variants.length)
      ).toBe(true);
    }
  );

  it('carries the burst and attribution settings of the rule into its routine alerts', () => {
    const [spec] = VOLUME_ROUTINE_STORIES[0];
    const [scenario] = thinRoutineScenariosOf(
      { ...spec, attributeBy: 'source.ip', limits: { minCount: 3, maxSpreadSeconds: 60 } },
      [
        {
          name: 'burst',
          source: 'rule description: test',
          hour: 1,
          fields: {},
          variants: [{}],
          burst: { count: 4, spreadSeconds: 30 },
        },
      ]
    );
    expect(scenario).toMatchObject({
      id: `${spec.slug}-routine-burst`,
      attributeBy: 'source.ip',
      burstLimits: { minCount: 3, maxSpreadSeconds: 60 },
      burst: { count: 4, spreadSeconds: 30 },
    });
  });
});
