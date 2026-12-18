/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Fields } from '../pack';
import { flattenDoc, planRecords } from '../render';
import type { PlannedRecord } from '../render';
import { renderPack } from '../render_pack';
import { assignSplit } from '../split';
import type { Stack } from '../stack';
import { CLOUD_PACK } from './cloud_pack';
import { GENEVE_PACK } from './geneve_pack';
import {
  MANAGED_FIELD,
  NOVELTY_PACK,
  NOVELTY_RULES,
  noveltyRuleBodies,
  noveltyRuleId,
} from './novelty_rules';
import type { NoveltyRule } from './novelty_rules';
import { THIN_PACK } from './thin_pack';

const TESTBED_SEED = 'alert-triage-testbed-v1';

const planned = planRecords(NOVELTY_PACK);

interface Occurrence {
  key: string;
  timestamp: string;
  fields: Fields;
}

const occurrencesOf = (): Occurrence[] =>
  planned.flatMap((entry) =>
    entry.events.map((event) => ({
      key: String(flattenDoc(event)['labels.rec']),
      timestamp: String(event['@timestamp']),
      fields: flattenDoc(event),
    }))
  );

const termOf = (rule: NoveltyRule, fields: Fields): string =>
  JSON.stringify(rule.newTermsFields.map((field) => fields[field]));

const hasTerms = (rule: NoveltyRule, fields: Fields): boolean =>
  rule.newTermsFields.every((field) => fields[field] != null);

const alertsOf = (rule: NoveltyRule): string[] => {
  const seen = new Set<string>();
  return occurrencesOf()
    .filter((occurrence) => rule.matches(occurrence.fields) && hasTerms(rule, occurrence.fields))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .filter((occurrence) => {
      const term = termOf(rule, occurrence.fields);
      const fresh = !seen.has(term);
      seen.add(term);
      return fresh && !occurrence.key.endsWith('~history');
    })
    .map((occurrence) => occurrence.key);
};

const ownKeys = (rule: NoveltyRule): string[] =>
  planned
    .filter((entry) => entry.scenario.rule.ruleId === noveltyRuleId(rule))
    .map((entry) => entry.key);

describe('NOVELTY_PACK new_terms behaviour, simulated over the events the render will index', () => {
  it.each(NOVELTY_RULES.map((rule) => [rule.name, rule] as const))(
    '%s alerts on every record of its own and on nothing else',
    (_name, rule) => {
      expect(alertsOf(rule).sort()).toEqual(ownKeys(rule).sort());
    }
  );

  it('puts every history event before every alert event, so the term is already known when the alert fires', () => {
    const all = occurrencesOf();
    const latestHistory = Math.max(
      ...all.filter((o) => o.key.endsWith('~history')).map((o) => Date.parse(o.timestamp))
    );
    const earliestAlert = Math.min(
      ...all.filter((o) => !o.key.endsWith('~history')).map((o) => Date.parse(o.timestamp))
    );
    expect(latestHistory).toBeLessThan(earliestAlert);
  });
});

describe('NOVELTY_PACK identities', () => {
  const identityKeys = ['user.name', 'user.email', 'source.ip', 'json.token_id'];
  const valuesOf = (entries: PlannedRecord[]): Set<string> =>
    new Set(
      entries.flatMap((entry) =>
        identityKeys.flatMap((key) =>
          entry.fields[key] == null ? [] : [String(entry.fields[key])]
        )
      )
    );

  it('shares no user, address or token with any other pack, so no existing rule can fire on these events or lose its own new terms to them', () => {
    const others = valuesOf(planRecords([...CLOUD_PACK, ...THIN_PACK, ...GENEVE_PACK]));
    const own = [...valuesOf(planned)];
    expect(own.filter((value) => others.has(value))).toEqual([]);
  });

  it('gives each address-keyed rule history addresses that differ from every alert address, so history never makes the alert address known', () => {
    const addressKeyed = new Set(
      NOVELTY_RULES.filter((rule) => rule.newTermsFields.includes('source.ip')).map(noveltyRuleId)
    );
    const own = planned.filter((entry) => addressKeyed.has(entry.scenario.rule.ruleId));
    const histories = own.flatMap((entry) =>
      entry.events
        .filter((event) => String(flattenDoc(event)['labels.rec']).endsWith('~history'))
        .map((event) => String(flattenDoc(event)['source.ip']))
    );
    const alertAddresses = own.map((entry) => String(entry.fields['source.ip']));
    expect(histories).toHaveLength(own.length);
    expect(histories.filter((address) => alertAddresses.includes(address))).toEqual([]);
  });
});

describe('NOVELTY_PACK labels and the managed-address field', () => {
  const unmanagedRate = (rule: NoveltyRule, truth: 'attack' | 'benign'): number => {
    const own = planned.filter(
      (entry) =>
        entry.scenario.rule.ruleId === noveltyRuleId(rule) && entry.scenario.truth === truth
    );
    return own.filter((entry) => entry.fields[MANAGED_FIELD] === false).length / own.length;
  };

  it.each(NOVELTY_RULES.map((rule) => [rule.name, rule] as const))(
    '%s: unmanaged addresses are more common among attacks than benign twins, and neither share is 0 or 1',
    (_name, rule) => {
      const attack = unmanagedRate(rule, 'attack');
      const benign = unmanagedRate(rule, 'benign');
      expect(attack).toBeGreaterThan(benign);
      for (const rate of [attack, benign]) {
        expect(rate).toBeGreaterThan(0);
        expect(rate).toBeLessThan(1);
      }
    }
  );

  it('gives every rule one attack, one stealth attack and three hard twins of four records each', () => {
    for (const rule of NOVELTY_RULES) {
      const own = NOVELTY_PACK.filter((s) => s.rule.ruleId === noveltyRuleId(rule));
      expect(own.filter((s) => s.truth === 'attack')).toHaveLength(2);
      expect(own.filter((s) => s.truth === 'benign' && s.twinClass === 'hard')).toHaveLength(3);
      expect(own.every((s) => s.variants.length === 4)).toBe(true);
    }
  });
});

describe('NOVELTY_PACK rule bodies', () => {
  it('derives each rule id from its slug and pins it as a custom rule at version 1', () => {
    const bodies = noveltyRuleBodies();
    for (const scenario of NOVELTY_PACK) {
      expect(scenario.rule.source).toBe('custom');
      expect(scenario.rule.version).toBe(1);
      expect(bodies.get(scenario.rule.ruleId)?.version).toBe(1);
    }
    expect(bodies.size).toBe(NOVELTY_RULES.length);
  });

  it('declares the new terms fields the simulation uses', () => {
    for (const rule of NOVELTY_RULES) {
      expect(noveltyRuleBodies().get(noveltyRuleId(rule))?.new_terms_fields).toEqual(
        rule.newTermsFields
      );
    }
  });

  it('keeps each rule in the split it was assigned under the real seed, so a rename cannot move a test rule into dev', () => {
    const splits = Object.fromEntries(
      NOVELTY_RULES.map((rule) => [rule.slug, assignSplit(noveltyRuleId(rule), TESTBED_SEED)])
    );
    expect(splits).toEqual({
      'novelty-service-key-new-address': 'test',
      'novelty-token-new-action': 'test',
      'novelty-token-new-country': 'test',
      'novelty-private-repo-new-address': 'test',
      'novelty-registry-push-new-address': 'dev',
      'novelty-sso-new-region': 'dev',
    });
  });
});

describe('renderPack with custom rules', () => {
  const eventsByStream = new Map<string, Array<Record<string, unknown>>>();
  const previews: Array<Record<string, unknown>> = [];
  const lookups: string[] = [];

  const fakeStack = (): Stack => ({
    es: async (method, path, body) => {
      if (path.endsWith('/_count')) {
        const stream = path.split('/')[1];
        return { count: (eventsByStream.get(stream) ?? []).length };
      }
      if (path.endsWith('/_search')) {
        const ruleId = String(
          ((body as Fields).query as Fields & { term: Fields }).term['kibana.alert.rule.rule_id']
        );
        const rule = noveltyRuleBodies().get(ruleId) as Fields;
        const hits = [...eventsByStream.values()]
          .flat()
          .filter((event) => !String((event.labels as Fields).rec).endsWith('~history'))
          .filter((event) => {
            const owner = planned.find(
              (entry) => entry.key === String((event.labels as Fields).rec)
            );
            return owner?.scenario.rule.ruleId === ruleId;
          })
          .map((event) => ({
            _source: {
              ...event,
              'kibana.alert.rule.rule_id': ruleId,
              'kibana.alert.rule.name': rule.name,
              'kibana.alert.rule.description': rule.description,
              'kibana.alert.rule.parameters': {
                version: rule.version,
                language: rule.language,
                query: rule.query,
              },
            },
          }));
        return { hits: { hits } };
      }
      return {};
    },
    bulk: async (lines) => {
      for (let at = 0; at < lines.length; at += 2) {
        const stream = String(((JSON.parse(lines[at]) as Fields).create as Fields)._index);
        const event = JSON.parse(lines[at + 1]) as Record<string, unknown>;
        eventsByStream.set(stream, [...(eventsByStream.get(stream) ?? []), event]);
      }
      return { items: [] };
    },
    kibana: async (method, path, body) => {
      if (method === 'GET' || path.includes('prebuilt_rules')) {
        lookups.push(path);
        throw new Error('GET failed with 404');
      }
      previews.push(body as Record<string, unknown>);
      return { logs: [] };
    },
  });

  it('previews the custom rule body without looking the rule up among prebuilt rules, and marks the records custom', async () => {
    const result = await renderPack(fakeStack(), NOVELTY_PACK, 'testbed', () => undefined, {
      customRules: noveltyRuleBodies(),
    });
    expect(lookups).toEqual([]);
    expect(previews).toHaveLength(NOVELTY_RULES.length);
    expect(previews.map((body) => body.type)).toEqual(NOVELTY_RULES.map(() => 'new_terms'));
    expect(result.records).toHaveLength(NOVELTY_PACK.reduce((n, s) => n + s.variants.length, 0));
    expect(new Set(result.records.map((record) => record.rule.source))).toEqual(
      new Set(['custom'])
    );
    expect(result.notFired).toEqual([]);
  });
});

describe('NOVELTY_PACK declared indicators', () => {
  it('name the alert field, not the event field, for the managed-address stand-in', () => {
    const declared = NOVELTY_PACK.flatMap((scenario) => scenario.changedIndicators);
    expect(declared).toContain('kibana.alert.context.source_ip.managed');
    expect(declared.some((field) => field.startsWith('network_enrichment'))).toBe(false);
  });
});
