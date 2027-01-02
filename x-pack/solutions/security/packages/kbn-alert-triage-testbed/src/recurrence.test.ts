/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildManifest } from './corpus_io';
import type { PackScenario } from './pack';
import {
  MAX_OCCURRENCES,
  RECURRENCE_SPAN_DAYS,
  earlierOffsetsOf,
  recurrenceSignals,
} from './recurrence';
import { DAY_MS, isEarlierOccurrence, planRecords, toRecord } from './render';
import { checkRecurrenceGate } from './report';
import { renderPack } from './render_pack';
import type { Stack } from './stack';
import { attackRecord, twinRecord } from './test_helpers';
import { validateManifest } from './validate';

const scenario = (id: string, overrides: Partial<PackScenario> = {}): PackScenario => ({
  id,
  rule: { ruleId: 'rule-1', version: 1, kind: 'aws', type: 'query' },
  builder: 'aws',
  truth: 'benign',
  provenance: 'llm-drafted',
  variantKind: 'lookalike',
  fields: { 'event.action': 'X', 'user.name': 'svc' },
  changedIndicators: [],
  hour: 3,
  variants: [{}],
  ...overrides,
});

const manyScenarios = (count: number, overrides: Partial<PackScenario> = {}): PackScenario[] =>
  Array.from({ length: count }, (_unused, at) => scenario(`s${at}`, overrides));

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

describe('earlierOffsetsOf', () => {
  it('draws nothing without a profile, and nothing for new-terms rules that cannot name a fresh value', () => {
    expect(earlierOffsetsOf('none', 'seed', scenario('a'))).toEqual([]);
    const newTerms = manyScenarios(40, {
      rule: { ruleId: 'r', version: 1, kind: 'aws', type: 'new_terms' },
    });
    expect(newTerms.flatMap((entry) => earlierOffsetsOf('independent', 'seed', entry))).toEqual([]);
  });

  it('draws repeats for a new-terms rule that names the fields to change, because each repeat is then a new value', () => {
    const newTerms = manyScenarios(40, {
      rule: { ruleId: 'r', version: 1, kind: 'aws', type: 'new_terms' },
      repeatFields: { 'source.ip': '10.0.{slot}.{n}' },
    });
    expect(
      newTerms.flatMap((entry) => earlierOffsetsOf('independent', 'seed', entry)).length
    ).toBeGreaterThan(0);
    expect(newTerms.flatMap((entry) => earlierOffsetsOf('none', 'seed', entry))).toEqual([]);
  });

  it('is deterministic, bounded, and counts back no further than the corpus window', () => {
    const all = manyScenarios(300).map((entry) => earlierOffsetsOf('independent', 'seed', entry));
    expect(all).toEqual(
      manyScenarios(300).map((entry) => earlierOffsetsOf('independent', 'seed', entry))
    );
    for (const offsets of all) {
      expect(offsets.length).toBeLessThan(MAX_OCCURRENCES);
      for (const days of offsets) {
        expect(days).toBeGreaterThanOrEqual(1);
        expect(days).toBeLessThanOrEqual(RECURRENCE_SPAN_DAYS);
      }
      expect([...offsets].sort((a, b) => b - a)).toEqual(offsets);
      expect(new Set(offsets).size).toBe(offsets.length);
    }
    expect(mean(all.map((offsets) => offsets.length))).toBeGreaterThan(1.5);
    expect(mean(all.map((offsets) => offsets.length))).toBeLessThan(2.5);
  });

  it('gives a twin the same plan as its base, so recurrence cannot tell them apart', () => {
    const base = scenario('base', { truth: 'attack', variantKind: 'base' });
    const twins = manyScenarios(30).map((entry, at) => ({
      ...entry,
      id: `twin-${at}`,
      baseScenarioId: 'base',
    }));
    const expected = earlierOffsetsOf('independent', 'seed', {
      ...base,
      id: 'base',
    });
    for (const twin of twins) {
      expect(earlierOffsetsOf('independent', 'seed', twin)).toEqual(expected);
    }
  });

  it('draws the same counts for attack and benign scenarios in the independent profile', () => {
    const attack = manyScenarios(400, { truth: 'attack', variantKind: 'base' });
    const benign = manyScenarios(400, { truth: 'benign', variantKind: 'routine_admin' });
    const sizes = (list: PackScenario[]) =>
      mean(list.map((entry) => earlierOffsetsOf('independent', 'seed', entry).length));
    expect(Math.abs(sizes(attack) - sizes(benign))).toBeLessThan(0.3);
  });

  it('makes routine benign scenarios repeat more than attacks in the routine_heavy profile', () => {
    const attack = manyScenarios(400, { truth: 'attack', variantKind: 'base' });
    const routine = manyScenarios(400, { truth: 'benign', variantKind: 'routine_admin' });
    const sizes = (list: PackScenario[]) =>
      mean(list.map((entry) => earlierOffsetsOf('routine_heavy', 'seed', entry).length));
    expect(sizes(routine)).toBeGreaterThan(sizes(attack) + 2);
  });
});

describe('repeat fields', () => {
  const newTerms = (overrides: Partial<PackScenario> = {}) =>
    scenario('fresh', {
      rule: { ruleId: 'r', version: 1, kind: 'aws', type: 'new_terms' },
      fields: { 'user.name': 'svc', 'source.ip': '192.0.2.1', 'user_agent.original': 'agent/1' },
      repeatFields: {
        'source.ip': '10.0.{slot}.{n}',
        'user_agent.original': '{value} (build {slot}.{n})',
      },
      variants: [{}, { 'user.name': 'other' }],
      ...overrides,
    });
  const seed = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].find(
    (candidate) =>
      planRecords([newTerms()], {
        recurrence: { profile: 'independent', seed: candidate },
      }).filter(isEarlierOccurrence).length > 1
  )!;
  const planned = () => planRecords([newTerms()], { recurrence: { profile: 'independent', seed } });

  it('gives every earlier occurrence a fresh value of its own and leaves the alert itself alone', () => {
    const entries = planned();
    const earlier = entries.filter(isEarlierOccurrence);
    expect(earlier.length).toBeGreaterThan(1);
    for (const entry of earlier) {
      const n = (entry.occurrence?.index ?? 0) + 1;
      const slot = entry.variantIndex;
      expect(entry.fields['source.ip']).toBe(`10.0.${slot}.${n}`);
      expect(entry.fields['user_agent.original']).toBe(`agent/1 (build ${slot}.${n})`);
    }
    for (const entry of entries.filter((item) => !isEarlierOccurrence(item))) {
      expect(entry.fields['source.ip']).toBe('192.0.2.1');
    }
  });

  it('never repeats a value for the same user, so each occurrence is new to a new-terms rule', () => {
    const pairs = planned().map(
      (entry) => `${entry.fields['user.name']}|${entry.fields['source.ip']}`
    );
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('changes nothing for a scenario without repeat fields', () => {
    const plain = scenario('plain', { variants: [{}] });
    const entries = planRecords([plain], { recurrence: { profile: 'independent', seed } });
    expect(entries.every((entry) => entry.fields['user.name'] === 'svc')).toBe(true);
  });
});

describe('planRecords with recurrence', () => {
  const entry = scenario('s-recur', { variants: [{}, { 'user.name': 'other' }] });
  const withProfile = (profile: 'none' | 'independent') =>
    planRecords([entry], { recurrence: { profile, seed: 'seed' } });

  it('plans the same records as before when the profile is none', () => {
    expect(withProfile('none')).toEqual(planRecords([entry]));
    expect(withProfile('none').every((record) => record.occurrence === undefined)).toBe(true);
  });

  it('adds earlier occurrences of the same event, in time order, ending at the primary', () => {
    const scenarios = manyScenarios(40);
    const planned = planRecords(scenarios, {
      recurrence: { profile: 'independent', seed: 'seed' },
    });
    const grouped = planned.filter((record) => record.occurrence && record.occurrence.total > 1);
    expect(grouped.length).toBeGreaterThan(40);
    const family = planned.filter((record) => record.key.startsWith('s0#0'));
    const stamps = family.map((record) => Date.parse(record.timestamp));
    expect([...stamps].sort((a, b) => a - b)).toEqual(stamps);
    const primary = family[family.length - 1];
    expect(primary.key).toBe('s0#0');
    expect(isEarlierOccurrence(primary)).toBe(false);
    family.slice(0, -1).forEach((earlier, at) => {
      expect(isEarlierOccurrence(earlier)).toBe(true);
      expect(earlier.occurrence).toEqual({ index: at, total: family.length });
      expect(earlier.fields).toEqual(primary.fields);
      expect(Date.parse(primary.timestamp) - Date.parse(earlier.timestamp)).toBeLessThanOrEqual(
        RECURRENCE_SPAN_DAYS * DAY_MS
      );
      expect(earlier.events).toHaveLength(primary.events.length);
    });
  });

  it('labels every earlier event with its own key so a fired alert maps back to it', () => {
    const planned = planRecords(manyScenarios(40), {
      recurrence: { profile: 'independent', seed: 'seed' },
    });
    const keys = planned.map((record) => record.key);
    expect(new Set(keys).size).toBe(keys.length);
    const earlier = planned.find(isEarlierOccurrence);
    expect(earlier?.key).toMatch(/~r\d+$/);
    expect(JSON.stringify(earlier?.events)).toContain(earlier?.key as string);
  });

  it('carries the occurrence onto the corpus record', () => {
    const planned = planRecords(manyScenarios(40), {
      recurrence: { profile: 'independent', seed: 'seed' },
    }).find(isEarlierOccurrence) as ReturnType<typeof planRecords>[number];
    const record = toRecord(planned, { '@timestamp': planned.timestamp, labels: {} }, 'seed');
    expect(record.occurrence).toEqual(planned.occurrence);
  });
});

describe('recurrence in the manifest and the report', () => {
  it('leaves the manifest, and so the corpus hash, unchanged for the none profile', () => {
    const records = [attackRecord(), twinRecord()];
    expect(buildManifest(records, 's', 'none')).toEqual(buildManifest(records, 's'));
    expect(buildManifest(records, 's', 'none').recurrence).toBeUndefined();
  });

  it('records the profile, and whether it is assumed to link recurrence to the label', () => {
    expect(buildManifest([attackRecord()], 's', 'independent').recurrence).toEqual({
      profile: 'independent',
      assumed: false,
    });
    expect(buildManifest([attackRecord()], 's', 'routine_heavy').recurrence?.assumed).toBe(true);
  });

  it('flags records that carry occurrences when the manifest declares no profile', () => {
    const records = [attackRecord({ occurrence: { index: 0, total: 2 } })];
    expect(
      validateManifest(records, buildManifest(records, 's')).map((found) => found.code)
    ).toEqual(['manifest_mismatch']);
    expect(validateManifest(records, buildManifest(records, 's', 'independent'))).toEqual([]);
  });
});

describe('recurrence gate', () => {
  const group = (truth: 'attack' | 'benign', entity: string, days: number, rule = 'rule-1') =>
    Array.from({ length: days }, (_unused, at) =>
      attackRecord({
        id: `${truth}-${entity}-${at}`,
        truth,
        scenarioId: `${truth}-${entity}`,
        rule: { ...attackRecord().rule, uuid: rule },
        alert: {
          'user.name': entity,
          '@timestamp': `2026-12-${String(at + 1).padStart(2, '0')}T10:00:00Z`,
        },
      })
    );

  const balanced = [
    ...['a1', 'a2', 'a3', 'a4'].flatMap((entity, at) => group('attack', entity, 1 + (at % 3))),
    ...['b1', 'b2', 'b3', 'b4'].flatMap((entity, at) => group('benign', entity, 1 + (at % 3))),
  ];
  const linked = [
    ...['a1', 'a2', 'a3', 'a4'].flatMap((entity) => group('attack', entity, 1)),
    ...['b1', 'b2', 'b3', 'b4'].flatMap((entity) => group('benign', entity, 6)),
  ];

  it('measures how well entity recurrence alone ranks attacks', () => {
    const balancedAuc = recurrenceSignals(balanced).map((signal) => signal.auc);
    expect(balancedAuc.every((value) => value > 0.4 && value < 0.6)).toBe(true);
    expect(recurrenceSignals(linked).every((signal) => signal.auc < 0.1)).toBe(true);
  });

  it('passes a label-independent profile and fails one that predicts the label', () => {
    const declared = { profile: 'independent', assumed: false };
    expect(checkRecurrenceGate(balanced, declared)[0].pass).toBe(true);
    expect(checkRecurrenceGate(linked, declared)[0].pass).toBe(false);
  });

  it('shows an assumed label-linked profile for information instead of failing it', () => {
    const [gate] = checkRecurrenceGate(linked, { profile: 'routine_heavy', assumed: true });
    expect(gate.pass).toBe(true);
    expect(gate.description).toContain('assumed');
  });

  it('adds no gate when the corpus declares no recurrence', () => {
    expect(checkRecurrenceGate(balanced, undefined)).toEqual([]);
  });
});

describe('renderPack with recurrence', () => {
  const rendered = async (
    profile: 'none' | 'independent',
    skipFiring: (key: string) => boolean
  ) => {
    const entry = scenario('recurs', { truth: 'attack', variantKind: 'base', variants: [{}] });
    let written = 0;
    let keys: string[] = [];
    const stack: Stack = {
      es: async (_method, path) => {
        if (path.endsWith('/_count')) return { count: written };
        if (path.includes('/_search')) {
          return {
            hits: {
              hits: keys
                .filter((key) => !skipFiring(key))
                .map((key) => ({
                  _source: {
                    '@timestamp': '2026-12-05T00:00:00.000Z',
                    labels: { rec: key },
                    'kibana.alert.rule.name': 'rule',
                  },
                })),
            },
          };
        }
        return {};
      },
      bulk: async (lines) => {
        const events = lines.filter((_line, at) => at % 2 === 1).map((line) => JSON.parse(line));
        written = events.length;
        keys = events.map((event) => event.labels.rec as string);
        return { items: events.map(() => ({ create: {} })) };
      },
      kibana: async (_method, path) =>
        path.includes('rule_id=')
          ? { rule_id: 'rule-1', version: 1, name: 'rule', type: 'query' }
          : { logs: [] },
    };
    const result = await renderPack(stack, [entry], 'seed', () => undefined, {
      recurrence: profile,
    });
    return { result, entry };
  };

  it('writes the earlier occurrences as records of the same scenario and reports planned against fired', async () => {
    const { result } = await rendered('independent', () => false);
    const earlier = result.records.filter((record) => (record.occurrence?.total ?? 1) > 1);
    expect(result.records.length).toBeGreaterThan(1);
    expect(earlier).toHaveLength(result.records.length);
    expect(new Set(result.records.map((record) => record.scenarioId))).toEqual(new Set(['recurs']));
    expect(result.occurrences).toEqual({
      plannedEarlier: result.records.length - 1,
      firedEarlier: result.records.length - 1,
    });
    expect(result.notFired).toEqual([]);
  });

  it('drops an earlier occurrence that did not fire on its own, without failing or dropping the scenario', async () => {
    const { result } = await rendered('independent', (key) => key.endsWith('~r0'));
    expect(result.notFired).toEqual([]);
    expect(result.records.some((record) => record.occurrence?.index === 0)).toBe(false);
    expect(result.records.some((record) => record.scenarioId === 'recurs')).toBe(true);
    expect(result.occurrences.firedEarlier).toBe(result.occurrences.plannedEarlier - 1);
  });

  it('still fails a primary that did not fire', async () => {
    const { result } = await rendered('independent', (key) => key === 'recurs#0');
    expect(result.notFired).toEqual(['recurs#0']);
  });

  it('renders one record and no occurrences when the profile is none', async () => {
    const { result } = await rendered('none', () => false);
    expect(result.records).toHaveLength(1);
    expect(result.records[0].occurrence).toBeUndefined();
    expect(result.occurrences).toEqual({ plannedEarlier: 0, firedEarlier: 0 });
  });
});

describe('renderPack with recurrence of an aggregating rule', () => {
  const aggregating = scenario('agg', {
    rule: { ruleId: 'rule-1', version: 1, kind: 'aws', type: 'esql', aggregation: true },
    truth: 'attack',
    variantKind: 'base',
    attributeBy: 'user.name',
    fields: { 'user.name': 'svc-a' },
    variants: [{}, { 'user.name': 'svc-b' }],
  });

  const render = async (
    scenarios: PackScenario[],
    profile: 'none' | 'independent',
    seed: string,
    hitsPerWindow = 1
  ) => {
    let written: Array<Record<string, unknown>> = [];
    let windowOf: [number, number] = [0, Infinity];
    const bodies: Array<Record<string, unknown>> = [];
    const stack: Stack = {
      es: async (_method, path) => {
        if (path.endsWith('/_count')) return { count: written.length };
        if (path.includes('/_search')) {
          const inWindow = written.filter((event) => {
            const at = Date.parse(String(event['@timestamp']));
            return at >= windowOf[0] && at <= windowOf[1];
          });
          const seen = new Set<string>();
          const hits = inWindow.flatMap((event) => {
            const name = (event.user as { name: string }).name;
            if (seen.has(name)) return [];
            seen.add(name);
            return Array.from({ length: hitsPerWindow }, () => ({
              _source: { '@timestamp': '2027-01-01T00:00:00.000Z', user: { name } },
            }));
          });
          return { hits: { hits: hitsPerWindow > 1 ? hits.slice(0, hitsPerWindow) : hits } };
        }
        return {};
      },
      bulk: async (lines) => {
        written = lines
          .filter((_line, at) => at % 2 === 1)
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        return { items: written.map(() => ({ create: {} })) };
      },
      kibana: async (_method, path, body) => {
        if (path.includes('rule_id=')) {
          return { rule_id: 'rule-1', version: 1, name: 'rule', type: 'esql' };
        }
        const preview = body as Record<string, string>;
        bodies.push(preview);
        const now = Date.parse(preview.timeframeEnd);
        const relative = (value: string): number =>
          value === 'now'
            ? now
            : now -
              Number(value.replace(/^now-(\d+)[sd]$/, '$1')) *
                (value.endsWith('d') ? 86400000 : 1000);
        windowOf = [relative(preview.from), relative(preview.to)];
        return { logs: [] };
      },
    };
    const result = await renderPack(stack, scenarios, seed, () => undefined, {
      recurrence: profile,
    });
    return { result, bodies };
  };

  const seedWithRepeats = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].find(
    (seed) =>
      planRecords([aggregating], { recurrence: { profile: 'independent', seed } }).filter(
        isEarlierOccurrence
      ).length >= 3
  ) as string;

  it('previews each day on its own, so the repeats of one principal stay separate alerts', async () => {
    const { result, bodies } = await render([aggregating], 'independent', seedWithRepeats);
    const planned = planRecords([aggregating], {
      recurrence: { profile: 'independent', seed: seedWithRepeats },
    });
    const days = new Set(planned.map((entry) => entry.timestamp.slice(0, 10)));
    expect(bodies).toHaveLength(days.size);
    expect(
      bodies.every((body) => body.to !== undefined && body.timestamp_override === '@timestamp')
    ).toBe(true);
    expect(result.notFired).toEqual([]);
    expect(result.records).toHaveLength(planned.length);
    expect(new Set(result.records.map((record) => record.alert['@timestamp'])).size).toBe(
      planned.length
    );
  });

  it('renders one whole-range preview when the profile is none', async () => {
    const { bodies, result } = await render([aggregating], 'none', seedWithRepeats);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].to).toBe('now');
    expect(result.records).toHaveLength(2);
  });

  it('fails loudly when a preview returns as many alerts as the render can read', async () => {
    await expect(render([aggregating], 'none', 'a', 1000)).rejects.toThrow(
      /the most the render can read/
    );
  });

  it('refuses a burst that runs past midnight, because the daily window would split it', async () => {
    const straddling = scenario('late', {
      ...aggregating,
      id: 'late',
      burst: { count: 3, spreadSeconds: 86000 },
      variants: [{}],
    });
    await expect(render([straddling], 'independent', seedWithRepeats)).rejects.toThrow(
      /runs past midnight/
    );
  });
});
