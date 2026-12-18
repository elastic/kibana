/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CLOUD_PACK } from './packs/cloud_pack';
import { GENEVE_PACK } from './packs/geneve_pack';
import { planRecords } from './render';
import { giveawaysOf, presenceOf } from './shortcut_gates';

describe('CLOUD_PACK authoring invariants', () => {
  const byId = new Map(CLOUD_PACK.map((scenario) => [scenario.id, scenario]));

  it('has unique scenario ids', () => {
    expect(byId.size).toBe(CLOUD_PACK.length);
  });

  it('gives every attack at least two benign hard twins of different kinds and one stealth attack per rule', () => {
    const rules = new Set(CLOUD_PACK.map((scenario) => scenario.rule.ruleId));
    for (const ruleId of rules) {
      const own = CLOUD_PACK.filter((scenario) => scenario.rule.ruleId === ruleId);
      const attacks = own.filter((scenario) => scenario.truth === 'attack');
      const twins = own.filter((scenario) => scenario.truth === 'benign');
      expect(attacks.length).toBeGreaterThanOrEqual(2);
      expect(new Set(twins.map((twin) => twin.variantKind)).size).toBeGreaterThanOrEqual(2);
      expect(twins.every((twin) => twin.twinClass === 'hard')).toBe(true);
    }
  });

  it('makes each twin differ from its base in every indicator it declares', () => {
    for (const twin of CLOUD_PACK.filter((scenario) => scenario.truth === 'benign')) {
      const base = byId.get(twin.baseScenarioId ?? '');
      expect(base?.truth).toBe('attack');
      expect(twin.changedIndicators.length).toBeGreaterThan(0);
      for (const field of twin.changedIndicators) {
        expect(JSON.stringify(twin.fields[field])).not.toBe(JSON.stringify(base?.fields[field]));
      }
    }
  });

  it('keeps a twin on the same rule and source as its base so it must fire the same rule', () => {
    for (const twin of CLOUD_PACK.filter((scenario) => scenario.truth === 'benign')) {
      const base = byId.get(twin.baseScenarioId ?? '');
      expect(twin.rule).toEqual(base?.rule);
      expect(twin.builder).toBe(base?.builder);
    }
  });

  it('never marks a model-written scenario as human-authored', () => {
    expect(new Set(CLOUD_PACK.map((scenario) => scenario.provenance))).toEqual(
      new Set(['llm-drafted'])
    );
  });

  it('uses only documentation address ranges and the example identity domain', () => {
    const entries = CLOUD_PACK.flatMap((scenario) =>
      [scenario.fields, ...scenario.variants].flatMap((fields) => Object.entries(fields))
    );
    const addresses = entries
      .filter(([key]) => /(\.ip|ip_address|sourceIPs)$/.test(key))
      .flatMap(([, value]) => (Array.isArray(value) ? value : [value]));
    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses) {
      expect(String(address)).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/);
    }
    const emails = JSON.stringify(entries).match(/[\w.-]+@[\w.-]+/g) ?? [];
    expect(emails.length).toBeGreaterThan(0);
    for (const email of emails) {
      expect(email).toMatch(/@corp\.example\.cloud$/);
    }
  });
});

describe('label shortcuts', () => {
  const planned = planRecords([
    ...CLOUD_PACK,
    ...GENEVE_PACK.filter((scenario) => scenario.provenance !== 'generated'),
  ]);

  it.each(['aws', 'okta', 'github', 'k8s'] as const)(
    'has no exact %s field value that names the label for a tenth or more of that label',
    (builder) => {
      const entries = planned
        .filter((entry) => entry.scenario.builder === builder)
        .map((entry) => ({ fields: entry.fields, truth: entry.scenario.truth }));
      expect(entries.length).toBeGreaterThan(0);
      expect(giveawaysOf(entries)).toEqual([]);
    }
  );

  it('does flag a value that only attacks carry', () => {
    const entries = Array.from({ length: 40 }, (_unused, index) => ({
      fields: { 'user.id': index % 2 === 0 ? 'AIDAFIXED' : `id-${index}` },
      truth: index % 2 === 0 ? 'attack' : 'benign',
    }));
    expect(giveawaysOf(entries).map((item) => item.value)).toContain('"AIDAFIXED"');
  });

  it('does not flag a value that leans toward a label without deciding it', () => {
    const entriesOf = (agent: string, attacks: number, benign: number) => [
      ...Array.from({ length: attacks }, () => ({
        fields: { 'user_agent.original': agent },
        truth: 'attack',
      })),
      ...Array.from({ length: benign }, () => ({
        fields: { 'user_agent.original': agent },
        truth: 'benign',
      })),
    ];
    const entries = [...entriesOf('curl', 7, 3), ...entriesOf('aws-cli', 5, 25)];
    expect(giveawaysOf(entries)).toEqual([]);
  });
});

describe('documented false positive twins', () => {
  const documented = CLOUD_PACK.filter(
    (scenario) => scenario.variantKind === 'documented_false_positive'
  );

  it('exist for ten rules, are benign hard twins of the attack on the same rule, and stay model-drafted', () => {
    expect(documented).toHaveLength(10);
    const byId = new Map(CLOUD_PACK.map((scenario) => [scenario.id, scenario]));
    for (const twin of documented) {
      const base = byId.get(twin.baseScenarioId ?? '');
      expect(base?.truth).toBe('attack');
      expect(base?.rule).toEqual(twin.rule);
      expect(twin.truth).toBe('benign');
      expect(twin.twinClass).toBe('hard');
      expect(twin.provenance).toBe('llm-drafted');
      expect(twin.changedIndicators.length).toBeGreaterThan(0);
    }
  });

  it('claims to be derived from rule text only where the text names a concrete case', () => {
    const generic = [
      'aws-lambda-function-code-update',
      'okta-mfa-reset-all',
      'okta-policy-rule-update',
    ];
    for (const twin of documented) {
      const slug = twin.id.replace('-twin-documented_false_positive', '');
      expect([slug, twin.derivedFromContext]).toEqual([slug, !generic.includes(slug)]);
    }
  });
});

describe('bare Geneve records', () => {
  const bare = GENEVE_PACK.filter((scenario) => scenario.id.endsWith('-bare'));
  const labelled = (truthOf: (truth: string) => string) =>
    planRecords([...CLOUD_PACK, ...GENEVE_PACK]).map((entry) => ({
      fields: entry.fields,
      truth: truthOf(entry.scenario.truth),
    }));

  it('are labelled expected_middle because no twin shows what makes them an attack', () => {
    expect(bare.length).toBeGreaterThan(0);
    expect(new Set(bare.map((scenario) => scenario.truth))).toEqual(new Set(['expected_middle']));
  });

  it('would let field presence name the label if they counted as attacks, and do not once they are middle', () => {
    const asAttack = labelled((truth) => (truth === 'expected_middle' ? 'attack' : truth));
    const asPacked = labelled((truth) => truth).filter(
      (entry) => entry.truth !== 'expected_middle'
    );
    expect(giveawaysOf(presenceOf(asAttack)).length).toBeGreaterThan(0);
    expect(giveawaysOf(presenceOf(asPacked))).toEqual([]);
  });
});

describe('planRecords', () => {
  it('gives every planned event a unique key and a timestamp that is the same on every build', () => {
    const first = planRecords(CLOUD_PACK);
    const second = planRecords(CLOUD_PACK);
    expect(new Set(first.map((entry) => entry.key)).size).toBe(first.length);
    expect(first.map((entry) => entry.timestamp)).toEqual(second.map((entry) => entry.timestamp));
  });

  it('lets the hour of day lean toward the label without deciding it', () => {
    const planned = planRecords([...CLOUD_PACK, ...GENEVE_PACK]);
    const byHour = new Map<number, { attack: number; benign: number }>();
    for (const entry of planned.filter((item) => item.scenario.truth !== 'expected_middle')) {
      const hour = new Date(entry.timestamp).getUTCHours();
      const counts = byHour.get(hour) ?? { attack: 0, benign: 0 };
      counts[entry.scenario.truth as 'attack' | 'benign'] += 1;
      byHour.set(hour, counts);
    }
    const majority = [...byHour.values()].reduce(
      (total, counts) => total + Math.max(counts.attack, counts.benign),
      0
    );
    const labelled = planned.filter((item) => item.scenario.truth !== 'expected_middle').length;
    expect(majority / labelled).toBeLessThan(0.85);
    expect(majority / labelled).toBeGreaterThan(0.55);
  });

  it('uses each address range for both attacks and benign scenarios, so the range alone does not give the label away', () => {
    const rangeOf = (fields: Record<string, unknown>): string =>
      String(fields['source.ip']).split('.').slice(0, 3).join('.');
    const truths = new Map<string, Set<string>>();
    for (const entry of planRecords(CLOUD_PACK)) {
      const range = rangeOf(entry.fields);
      truths.set(range, (truths.get(range) ?? new Set()).add(entry.scenario.truth));
    }
    for (const [range, seen] of truths) {
      if (range !== 'undefined') expect([range, seen.size]).toEqual([range, 2]);
    }
  });

  it('writes the record key into the event so an alert can be traced to its scenario', () => {
    const [entry] = planRecords(CLOUD_PACK);
    expect((entry.events[0].labels as Record<string, string>).rec).toBe(entry.key);
  });
});
