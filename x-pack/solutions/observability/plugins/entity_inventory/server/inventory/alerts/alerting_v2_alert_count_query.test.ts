/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import {
  hostLikeFixture,
  k8sDeploymentOtelAndAgentFixture,
  k8sNodeFixture,
} from '../__fixtures__/definitions';
import { InventoryDefinitionError } from '../generator';
import { toV2AlertIdentity } from './alert_identity';
import {
  buildAlertingV2AlertCountQuery,
  MAX_V2_ALERT_COUNT_ROWS,
  MAX_V2_RULE_IDS,
  selectRulesForIdentity,
  V2_ALERT_INDEX,
} from './alerting_v2_alert_count_query';

const from = new Date('2026-12-01T00:00:00.000Z');
const HOST_FIELDS = ['host.id', 'host.name'];
const scope = {
  spaceId: 'default',
  from,
  rules: [
    { id: 'rule-a', groupingFields: HOST_FIELDS },
    { id: 'rule-b', groupingFields: ['host.name'] },
  ],
};

describe('toV2AlertIdentity', () => {
  it('lists the distinct identity fields of a ranked identity', () => {
    const { fields } = toV2AlertIdentity(hostLikeFixture);

    expect(fields).toEqual(expect.arrayContaining(['host.id', 'host.name']));
    expect(new Set(fields).size).toBe(fields.length);
  });

  it('lists the fields of a composed identity in both conventions', () => {
    const { fields } = toV2AlertIdentity(k8sDeploymentOtelAndAgentFixture);

    expect(fields).toEqual(expect.arrayContaining(['k8s.namespace.name', 'k8s.deployment.name']));
  });

  it('renames a single field identity to its extracted column', () => {
    const { definition, fields } = toV2AlertIdentity({
      ...k8sNodeFixture,
      identityField: { singleField: 'k8s.node.name' },
    });

    expect(fields).toEqual(['k8s.node.name']);
    expect(definition.identityField).toEqual({ singleField: 'rule_event.group.k8s.node.name' });
  });

  it('does not change the definition it was given', () => {
    const before = JSON.stringify(hostLikeFixture);

    toV2AlertIdentity(hostLikeFixture);

    expect(JSON.stringify(hostLikeFixture)).toBe(before);
  });

  it('rejects an identity with field evaluations', () => {
    expect(() =>
      toV2AlertIdentity({
        ...hostLikeFixture,
        identityField: {
          ...hostLikeFixture.identityField,
          fieldEvaluations: [{ destination: 'entity.namespace', fallbackValue: 'local' }],
        },
      } as never)
    ).toThrow(InventoryDefinitionError);
  });
});

describe('buildAlertingV2AlertCountQuery', () => {
  it.each([
    ['a ranked identity', hostLikeFixture],
    ['a composed ranked identity', k8sDeploymentOtelAndAgentFixture],
    [
      'a single field identity',
      { ...k8sNodeFixture, identityField: { singleField: 'k8s.node.name' } },
    ],
  ])('builds a query that parses for %s', (_name, definition) => {
    const { esql } = buildAlertingV2AlertCountQuery(definition as never, scope);

    expect(Parser.parse(esql).errors).toEqual([]);
  });

  it('reads alert events of the space from the lookback start', () => {
    const { esql, params } = buildAlertingV2AlertCountQuery(hostLikeFixture, scope);

    expect(esql).toContain(`FROM ${V2_ALERT_INDEX}`);
    expect(esql).toContain('`@timestamp` >= ?from AND type == "alert" AND space_id == ?spaceId');
    expect(params).toEqual([
      { from: '2026-12-01T00:00:00.000Z' },
      { spaceId: 'default' },
      { rule_id_0: 'rule-a' },
      { rule_id_1: 'rule-b' },
    ]);
  });

  it('reads only the events of the given rules and sends each rule id as its own parameter', () => {
    const { esql, params } = buildAlertingV2AlertCountQuery(hostLikeFixture, {
      ...scope,
      rules: [{ id: 'rule"a', groupingFields: HOST_FIELDS }],
    });

    expect(esql).toContain('| WHERE `rule.id` IN (?rule_id_0)');
    expect(esql).not.toContain('rule"a');
    expect(params).toContainEqual({ rule_id_0: 'rule"a' });
  });

  it.each([
    ['no rules', []],
    [
      'more rules than a query can be given',
      Array.from({ length: MAX_V2_RULE_IDS + 1 }, (_, i) => ({
        id: `r${i}`,
        groupingFields: HOST_FIELDS,
      })),
    ],
  ])('refuses %s', (_name, rules) => {
    expect(() => buildAlertingV2AlertCountQuery(hostLikeFixture, { ...scope, rules })).toThrow(
      InventoryDefinitionError
    );
  });

  it('sends the space as a parameter and never in the query text', () => {
    const { esql, params } = buildAlertingV2AlertCountQuery(hostLikeFixture, {
      ...scope,
      spaceId: 'my"space',
    });

    expect(esql).not.toContain('my"space');
    expect(params).toContainEqual({ spaceId: 'my"space' });
  });

  it('extracts each identity field from the event data, only for the rules that group by it', () => {
    const { esql } = buildAlertingV2AlertCountQuery(hostLikeFixture, scope);

    // rule-a groups by both fields and rule-b by the name only.
    expect(esql).toContain(
      'extracted_0 = CASE(`rule.id` IN (?rule_id_0), FIELD_EXTRACT(`data`, "host.id"))'
    );
    expect(esql).toContain(
      'extracted_1 = CASE(`rule.id` IN (?rule_id_0, ?rule_id_1), FIELD_EXTRACT(`data`, "host.name"))'
    );
  });

  it('reads a field no rule groups by as an empty column', () => {
    const { esql } = buildAlertingV2AlertCountQuery(hostLikeFixture, {
      ...scope,
      rules: [{ id: 'rule-a', groupingFields: ['host.name'] }],
    });

    expect(esql).toContain('extracted_0 = TO_STRING(null)');
    expect(esql).not.toContain('FIELD_EXTRACT(`data`, "host.id")');
  });

  it('takes the status from the newest event and each group value from the newest event that has one', () => {
    const { esql } = buildAlertingV2AlertCountQuery(hostLikeFixture, scope);

    expect(esql).toContain('last_status = LAST(`alert.status`, `@timestamp`)');
    expect(esql).toMatch(/LAST\(extracted_0, `@timestamp`\) WHERE extracted_0 IS NOT NULL/);
    expect(esql).toContain('BY `alert.id`');
    expect(esql).toContain('| WHERE last_status == "active"');
  });

  it('counts the alerts per entity id with the definition id logic over the extracted columns', () => {
    const { esql } = buildAlertingV2AlertCountQuery(
      { ...k8sNodeFixture, identityField: { singleField: 'k8s.node.name' } },
      { ...scope, rules: [{ id: 'rule-a', groupingFields: ['k8s.node.name'] }] }
    );

    expect(esql).toContain('CONCAT("k8s.node:"');
    expect(esql).toContain('rule_event.group.k8s.node.name');
    expect(esql).toContain('alerts = COUNT(*) BY `entity.id`');
    expect(esql).toContain(`| LIMIT ${MAX_V2_ALERT_COUNT_ROWS}`);
  });

  it('refuses an identity field that is not a plain field path', () => {
    expect(() =>
      buildAlertingV2AlertCountQuery(
        { ...k8sNodeFixture, identityField: { singleField: 'a"), x = ("b' } } as never,
        scope
      )
    ).toThrow(InventoryDefinitionError);
  });
});

describe('selectRulesForIdentity', () => {
  it('keeps the rules that group by at least one identity field', () => {
    const rules = [
      { id: 'both', groupingFields: ['host.id', 'host.name'] },
      { id: 'name-only', groupingFields: ['host.name'] },
      { id: 'name-and-other', groupingFields: ['host.name', 'service.name'] },
    ];

    expect(selectRulesForIdentity(hostLikeFixture, rules).map(({ id }) => id)).toEqual([
      'both',
      'name-only',
      'name-and-other',
    ]);
  });

  it('drops a rule that does not group, because its events carry whole rows of one alert', () => {
    expect(
      selectRulesForIdentity(hostLikeFixture, [{ id: 'ungrouped', groupingFields: [] }])
    ).toEqual([]);
  });

  it('drops a rule that groups only by fields outside the identity', () => {
    expect(
      selectRulesForIdentity(hostLikeFixture, [{ id: 'service', groupingFields: ['service.name'] }])
    ).toEqual([]);
  });
});
