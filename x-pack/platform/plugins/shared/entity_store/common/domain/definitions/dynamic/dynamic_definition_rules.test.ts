/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import type { Condition } from '@kbn/streamlang';
import { MAX_DYNAMIC_IDENTITY_FIELDS, type DynamicBlock } from './dynamic_block_schema';
import { isNotEmptyCondition } from '../common_fields';
import {
  ATTRIBUTE_NAME_RULE,
  DISPLAY_LABEL_RULE,
  METRIC_CONSISTENCY_RULE,
  METRIC_NAME_RULE,
  NO_IDENTITY_ATTRIBUTE_RULE,
  NO_IDENTITY_METRIC_RULE,
  RESERVED_ENTITY_ID_FIELD,
  RESERVED_LAST_SEEN_FIELD,
  RESERVED_RAW_COLUMN_PREFIX,
  SERVABLE_IDENTITY_RULE,
  SUGGESTED_FILTER_RULE,
  getIdentityCompositions,
  getPresenceFilter,
} from './dynamic_definition_rules';
import {
  entitySchema,
  type CalculatedEntityIdentity,
  type EntityDefinitionWithoutId,
  type EntityIdentity,
} from '../entity_schema';
import { buildUserEntityDefinition } from '../user';
import { hostEntityDefinition } from '../host';

const dynamic: DynamicBlock = {
  sources: [
    {
      indexPattern: 'metrics-system.*',
      attributes: [{ name: 'os_name', field: 'host.os.name' }],
    },
  ],
};

const definition = (
  identityField: EntityIdentity,
  overrides: Partial<EntityDefinitionWithoutId> = {}
) => ({
  id: 'test-default',
  type: 'test',
  name: 'Test',
  identityField,
  dynamic,
  ...overrides,
});

const issuesOf = (value: unknown) => entitySchema.safeParse(value).error?.issues ?? [];

const expectAccepted = (value: unknown) => {
  expect(issuesOf(value)).toEqual([]);
};

const expectRejected = (value: unknown, path: PropertyKey[], rule: string) => {
  const issues = issuesOf(value);
  expect(issues.map((issue) => issue.path)).toEqual([path]);
  expect(issues[0].message).toContain(`${rule}:`);
};

/** A one-branch ranking of single-field compositions with its exact presence filter. */
const ranked = (fields: string[]): CalculatedEntityIdentity => ({
  euidRanking: { branches: [{ ranking: fields.map((field) => [{ field }]) }] },
  documentsFilter: getPresenceFilter(fields.map((field) => [field])),
});

const hostIdentity = ranked(['host.id', 'host.name', 'host.hostname']);

describe('dynamic definition rules', () => {
  describe('servable identity', () => {
    describe('single field', () => {
      it('accepts a literal field', () => {
        expectAccepted(definition({ singleField: 'k8s.pod.uid' }));
      });

      it('rejects skipTypePrepend', () => {
        expectRejected(
          definition({ singleField: 'k8s.pod.uid', skipTypePrepend: true }),
          ['identityField', 'skipTypePrepend'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('accepts skipTypePrepend: false', () => {
        expectAccepted(definition({ singleField: 'k8s.pod.uid', skipTypePrepend: false }));
      });

      it('rejects the reserved last_seen field', () => {
        expectRejected(
          definition({ singleField: RESERVED_LAST_SEEN_FIELD }),
          ['identityField', 'singleField'],
          SERVABLE_IDENTITY_RULE
        );
        expect(issuesOf(definition({ singleField: 'last_seen' }))[0].message).toContain(
          '"last_seen" is the inventory\'s own output column'
        );
      });

      it('accepts entity.id and a field merely containing last_seen', () => {
        expectAccepted(definition({ singleField: 'entity.id' }));
        expectAccepted(definition({ singleField: 'host.last_seen' }));
      });

      it.each(['k8s.pod.*', 'TO_LOWER(k8s.pod.uid)', 'k8s pod', 'labels.job:name'])(
        'rejects the non-literal field %p',
        (singleField) => {
          expectRejected(
            definition({ singleField }),
            ['identityField', 'singleField'],
            SERVABLE_IDENTITY_RULE
          );
        }
      );
    });

    describe('calculated identity', () => {
      it('accepts the exact derived presence filter', () => {
        expectAccepted(definition(hostIdentity));
      });

      it('accepts a single composition of several fields and separators with its and-filter', () => {
        expectAccepted(
          definition({
            euidRanking: {
              branches: [
                {
                  ranking: [
                    [
                      { field: 'k8s.namespace.name' },
                      { sep: '/' },
                      { field: 'k8s.deployment.name' },
                    ],
                  ],
                },
              ],
            },
            documentsFilter: {
              and: [
                isNotEmptyCondition('k8s.namespace.name'),
                isNotEmptyCondition('k8s.deployment.name'),
              ],
            },
          })
        );
      });

      it('accepts a single one-field composition with that field presence condition', () => {
        expectAccepted(
          definition({
            euidRanking: { branches: [{ ranking: [[{ field: 'k8s.pod.uid' }]] }] },
            documentsFilter: isNotEmptyCondition('k8s.pod.uid'),
          })
        );
      });

      it('rejects skipTypePrepend', () => {
        expectRejected(
          definition({ ...hostIdentity, skipTypePrepend: true }),
          ['identityField', 'skipTypePrepend'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('rejects fieldEvaluations', () => {
        expectRejected(
          definition({
            ...hostIdentity,
            fieldEvaluations: [
              {
                destination: 'entity.namespace',
                sources: [{ field: 'event.module' }],
                fallbackValue: null,
                whenClauses: [],
              },
            ],
          }),
          ['identityField', 'fieldEvaluations'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('accepts an empty fieldEvaluations list', () => {
        expectAccepted(definition({ ...hostIdentity, fieldEvaluations: [] }));
      });

      it('rejects two branches', () => {
        const [branch] = hostIdentity.euidRanking.branches;
        expectRejected(
          definition({ ...hostIdentity, euidRanking: { branches: [branch, branch] } }),
          ['identityField', 'euidRanking', 'branches'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('rejects a when on the branch', () => {
        const [branch] = hostIdentity.euidRanking.branches;
        expectRejected(
          definition({
            ...hostIdentity,
            euidRanking: { branches: [{ ...branch, when: { field: 'host.id', exists: true } }] },
          }),
          ['identityField', 'euidRanking', 'branches', 0, 'when'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('rejects a composition with a non-literal field', () => {
        expectRejected(
          definition({
            euidRanking: {
              branches: [{ ranking: [[{ field: 'host.id' }], [{ field: 'host.*' }]] }],
            },
            documentsFilter: getPresenceFilter([['host.id'], ['host.*']]),
          }),
          ['identityField', 'euidRanking', 'branches', 0, 'ranking', 1, 0, 'field'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('rejects a composition field containing a colon', () => {
        expectRejected(
          definition(ranked(['host.id', 'labels.host:name'])),
          ['identityField', 'euidRanking', 'branches', 0, 'ranking', 1, 0, 'field'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('rejects the reserved last_seen field in a ranking composition', () => {
        expectRejected(
          definition(ranked(['host.id', RESERVED_LAST_SEEN_FIELD])),
          ['identityField', 'euidRanking', 'branches', 0, 'ranking', 1, 0, 'field'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('accepts entity.id as a ranking field', () => {
        expectAccepted(definition(ranked(['entity.id', 'host.name'])));
      });

      it(`accepts ${MAX_DYNAMIC_IDENTITY_FIELDS} distinct fields`, () => {
        const fields = Array.from({ length: MAX_DYNAMIC_IDENTITY_FIELDS }, (_, i) => `f${i}.id`);
        expectAccepted(definition(ranked(fields)));
      });

      it('counts a field referenced by several compositions once', () => {
        // 7 compositions of two fields each: 14 references, 8 distinct fields.
        const compositions = Array.from({ length: MAX_DYNAMIC_IDENTITY_FIELDS - 1 }, (_, i) => [
          `f${i + 1}.id`,
          'f0.id',
        ]);
        expectAccepted(
          definition({
            euidRanking: {
              branches: [
                {
                  ranking: compositions.map(([first, second]) => [
                    { field: first },
                    { sep: '-' },
                    { field: second },
                  ]),
                },
              ],
            },
            documentsFilter: getPresenceFilter(compositions),
          })
        );
      });

      it(`rejects ${MAX_DYNAMIC_IDENTITY_FIELDS + 1} distinct fields`, () => {
        const fields = Array.from(
          { length: MAX_DYNAMIC_IDENTITY_FIELDS + 1 },
          (_, i) => `f${i}.id`
        );
        expectRejected(
          definition(ranked(fields)),
          ['identityField', 'euidRanking'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('rejects a documentsFilter missing a field', () => {
        expectRejected(
          definition({
            ...hostIdentity,
            documentsFilter: {
              or: [isNotEmptyCondition('host.id'), isNotEmptyCondition('host.name')],
            },
          }),
          ['identityField', 'documentsFilter'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('rejects a documentsFilter with an extra condition', () => {
        expectRejected(
          definition({
            ...hostIdentity,
            documentsFilter: {
              and: [
                hostIdentity.documentsFilter,
                { field: 'event.outcome', neq: 'failure' } as Condition,
              ],
            },
          }),
          ['identityField', 'documentsFilter'],
          SERVABLE_IDENTITY_RULE
        );
      });

      it('rejects an equivalent documentsFilter in a different order (the comparison is exact)', () => {
        expectRejected(
          definition({
            ...hostIdentity,
            documentsFilter: {
              or: [
                isNotEmptyCondition('host.hostname'),
                isNotEmptyCondition('host.name'),
                isNotEmptyCondition('host.id'),
              ],
            },
          }),
          ['identityField', 'documentsFilter'],
          SERVABLE_IDENTITY_RULE
        );
      });
    });

    it('accepts the Security host identity', () => {
      expectAccepted(definition(hostEntityDefinition.identityField));
    });

    it('rejects the Security user identity', () => {
      const issues = issuesOf(definition(buildUserEntityDefinition().identityField));
      expect(issues.length).toBeGreaterThan(0);
      expect(issues.every(({ message }) => message.startsWith(SERVABLE_IDENTITY_RULE))).toBe(true);
      expect(issues.map(({ path }) => path)).toEqual(
        expect.arrayContaining([
          ['identityField', 'fieldEvaluations'],
          ['identityField', 'euidRanking', 'branches'],
          ['identityField', 'euidRanking', 'branches', 0, 'when'],
        ])
      );
    });
  });

  describe('attributes are not identity fields', () => {
    const withAttribute = (identityField: EntityIdentity, field: string) =>
      definition(identityField, {
        dynamic: {
          sources: [
            { indexPattern: 'metrics-a-*' },
            { indexPattern: 'metrics-b-*', attributes: [{ name: 'repeated', field }] },
          ],
        },
      });

    it('rejects an attribute on the single identity field', () => {
      expectRejected(
        withAttribute({ singleField: 'k8s.pod.uid' }, 'k8s.pod.uid'),
        ['dynamic', 'sources', 1, 'attributes', 0, 'field'],
        NO_IDENTITY_ATTRIBUTE_RULE
      );
    });

    it('rejects an attribute on a ranking field', () => {
      expectRejected(
        withAttribute(hostIdentity, 'host.name'),
        ['dynamic', 'sources', 1, 'attributes', 0, 'field'],
        NO_IDENTITY_ATTRIBUTE_RULE
      );
    });

    it('accepts an attribute on a different field', () => {
      expectAccepted(withAttribute(hostIdentity, 'host.os.name'));
    });
  });

  describe('reserved raw column prefix', () => {
    const withNames = (
      attributeName: string,
      metricName: string,
      extra: Partial<DynamicBlock> = {}
    ) =>
      definition(hostIdentity, {
        dynamic: {
          sources: [
            {
              indexPattern: 'metrics-a-*',
              attributes: [{ name: attributeName, field: 'host.os.name' }],
              metrics: [{ name: metricName, field: 'system.cpu.utilization', agg: 'avg' }],
            },
          ],
          ...extra,
        },
      });

    it('rejects an attribute name starting with the prefix', () => {
      expectRejected(
        withNames(`${RESERVED_RAW_COLUMN_PREFIX}entity.id`, 'cpu'),
        ['dynamic', 'sources', 0, 'attributes', 0, 'name'],
        ATTRIBUTE_NAME_RULE
      );
      expect(issuesOf(withNames('raw:entity.id', 'cpu'))[0].message).toContain(
        "prefix of the inventory's raw identity columns"
      );
    });

    it('rejects a metric name starting with the prefix', () => {
      expectRejected(
        withNames('os_name', 'raw:host.name'),
        ['dynamic', 'sources', 0, 'metrics', 0, 'name'],
        METRIC_NAME_RULE
      );
      expect(issuesOf(withNames('os_name', 'raw:host.name'))[0].message).toContain(
        "prefix of the inventory's raw identity columns"
      );
    });

    it.each([
      ['containing the prefix later', 'os.raw:name', 'cpu.raw:total'],
      ['starting with raw but no colon', 'raw_name', 'raw.cpu'],
    ])('accepts names %s', (_, attributeName, metricName) => {
      expectAccepted(withNames(attributeName, metricName));
    });

    it('rejects a display label or suggested filter on a prefixed name through the reference rules', () => {
      const issues = issuesOf(
        withNames('raw:entity.id', 'cpu', {
          displayLabels: [{ name: 'raw:host.id', label: 'Raw' }],
          suggestedFilters: ['raw:host.id'],
        })
      );
      expect(issues.map(({ path }) => path)).toEqual([
        ['dynamic', 'sources', 0, 'attributes', 0, 'name'],
        ['dynamic', 'displayLabels', 0, 'name'],
        ['dynamic', 'suggestedFilters', 0],
      ]);
    });
  });

  describe('display labels are identity fields or attributes', () => {
    const withLabels = (displayLabels: Array<{ name: string; label: string }>) =>
      definition(hostIdentity, {
        dynamic: {
          sources: [
            {
              indexPattern: 'metrics-a-*',
              attributes: [{ name: 'os_name', field: 'host.os.name' }],
            },
            {
              indexPattern: 'metrics-b-*',
              attributes: [{ name: 'arch', field: 'host.arch' }],
            },
          ],
          displayLabels,
        },
      });

    it('accepts a label for an attribute of any source', () => {
      expectAccepted(
        withLabels([
          { name: 'os_name', label: 'OS' },
          { name: 'arch', label: 'Architecture' },
        ])
      );
    });

    it('accepts a label and a suggested filter for an attribute whose name contains a colon', () => {
      expectAccepted(
        definition(hostIdentity, {
          dynamic: {
            sources: [
              {
                indexPattern: 'metrics-prometheus-*',
                attributes: [{ name: 'llamacpp:model', field: 'labels.llamacpp:model' }],
                metrics: [
                  {
                    name: 'llamacpp:requests_processing',
                    field: 'metrics.llamacpp:requests_processing',
                    agg: 'avg',
                  },
                ],
              },
            ],
            displayLabels: [{ name: 'llamacpp:model', label: 'Model' }],
            suggestedFilters: ['llamacpp:model'],
          },
        })
      );
    });

    it('accepts a label for an identity field', () => {
      expectAccepted(withLabels([{ name: 'host.name', label: 'Host name' }]));
    });

    it('rejects a label for a name that is neither, with a path to its name', () => {
      expectRejected(
        withLabels([
          { name: 'os_name', label: 'OS' },
          { name: 'host.unknown', label: 'Unknown' },
        ]),
        ['dynamic', 'displayLabels', 1, 'name'],
        DISPLAY_LABEL_RULE
      );
    });

    it('rejects a label for the generated last_seen column', () => {
      expectRejected(
        withLabels([{ name: RESERVED_LAST_SEEN_FIELD, label: 'Last seen' }]),
        ['dynamic', 'displayLabels', 0, 'name'],
        DISPLAY_LABEL_RULE
      );
    });

    it('rejects a label for the generated entity.id column', () => {
      expectRejected(
        withLabels([{ name: 'entity.id', label: 'ID' }]),
        ['dynamic', 'displayLabels', 0, 'name'],
        DISPLAY_LABEL_RULE
      );
    });
  });

  describe('suggested filters are attributes or identity fields', () => {
    const withSuggestedFilters = (identityField: EntityIdentity, suggestedFilters: string[]) =>
      definition(identityField, { dynamic: { ...dynamic, suggestedFilters } });

    it('accepts an attribute of a source', () => {
      expectAccepted(withSuggestedFilters(hostIdentity, ['os_name']));
    });

    it('accepts the single identity field', () => {
      expectAccepted(withSuggestedFilters({ singleField: 'k8s.pod.uid' }, ['k8s.pod.uid']));
    });

    it('accepts a field of a ranking and an attribute together', () => {
      expectAccepted(withSuggestedFilters(hostIdentity, ['host.name', 'os_name']));
    });

    it('rejects the entity id, even when it is the identity field', () => {
      expectRejected(
        withSuggestedFilters({ singleField: 'entity.id' }, ['entity.id']),
        ['dynamic', 'suggestedFilters', 0],
        SUGGESTED_FILTER_RULE
      );
    });

    it('rejects a name that is neither an attribute nor an identity field', () => {
      expectRejected(
        withSuggestedFilters(hostIdentity, ['os_name', 'missing']),
        ['dynamic', 'suggestedFilters', 1],
        SUGGESTED_FILTER_RULE
      );
    });
  });

  describe('metrics rules', () => {
    const withMetrics = (sources: DynamicBlock['sources']) =>
      definition(hostIdentity, { dynamic: { sources } });

    it('rejects a metric field that is an identity field', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: 'host.name', agg: 'last' }],
          },
        ]),
        ['dynamic', 'sources', 0, 'metrics', 0, 'field'],
        NO_IDENTITY_METRIC_RULE
      );
    });

    it('rejects entity.id as a metric field', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: RESERVED_ENTITY_ID_FIELD, agg: 'last' }],
          },
        ]),
        ['dynamic', 'sources', 0, 'metrics', 0, 'field'],
        METRIC_NAME_RULE
      );
    });

    it('rejects last_seen as a metric field', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: RESERVED_LAST_SEEN_FIELD, agg: 'last' }],
          },
        ]),
        ['dynamic', 'sources', 0, 'metrics', 0, 'field'],
        METRIC_NAME_RULE
      );
    });
    it('rejects a metric name that collides with an attribute on another source', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            attributes: [{ name: 'available', field: 'k8s.deployment.available' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [
              { name: 'available', field: 'kubernetes.deployment.replicas.available', agg: 'last' },
            ],
          },
        ]),
        ['dynamic', 'sources', 1, 'metrics', 0, 'name'],
        METRIC_NAME_RULE
      );
    });

    it('rejects a reserved metric name', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: RESERVED_ENTITY_ID_FIELD, field: 'host.cpu', agg: 'last' }],
          },
        ]),
        ['dynamic', 'sources', 0, 'metrics', 0, 'name'],
        METRIC_NAME_RULE
      );
    });

    it('rejects last_seen as a metric name', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: RESERVED_LAST_SEEN_FIELD, field: 'host.cpu', agg: 'last' }],
          },
        ]),
        ['dynamic', 'sources', 0, 'metrics', 0, 'name'],
        METRIC_NAME_RULE
      );
    });

    it('rejects a metric name that is an identity field', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'host.name', field: 'system.cpu.utilization', agg: 'last' }],
          },
        ]),
        ['dynamic', 'sources', 0, 'metrics', 0, 'name'],
        METRIC_NAME_RULE
      );
    });

    it('rejects the same metric name with incompatible aggs across sources (avg vs last)', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: 'a', agg: 'last', unit: 'percent' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [{ name: 'cpu', field: 'b', agg: 'avg', unit: 'percent' }],
          },
        ]),
        ['dynamic', 'sources', 1, 'metrics', 0, 'name'],
        METRIC_CONSISTENCY_RULE
      );
    });

    it('rejects the same metric name with avg vs max across sources', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: 'a', agg: 'avg', unit: 'percent' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [{ name: 'cpu', field: 'b', agg: 'max', unit: 'percent' }],
          },
        ]),
        ['dynamic', 'sources', 1, 'metrics', 0, 'name'],
        METRIC_CONSISTENCY_RULE
      );
    });

    it('rejects sum_rate vs max_rate on the same metric name', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'bytes', field: 'a', agg: 'sum_rate', unit: 'bytes' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [{ name: 'bytes', field: 'b', agg: 'max_rate', unit: 'bytes' }],
          },
        ]),
        ['dynamic', 'sources', 1, 'metrics', 0, 'name'],
        METRIC_CONSISTENCY_RULE
      );
    });

    it('rejects sum_rate vs last on the same metric name', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'bytes', field: 'a', agg: 'sum_rate', unit: 'bytes' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [{ name: 'bytes', field: 'b', agg: 'last', unit: 'bytes' }],
          },
        ]),
        ['dynamic', 'sources', 1, 'metrics', 0, 'name'],
        METRIC_CONSISTENCY_RULE
      );
    });

    it('rejects the same metric name with different units across sources', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: 'a', agg: 'last', unit: 'percent' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [{ name: 'cpu', field: 'b', agg: 'last', unit: 'ratio' }],
          },
        ]),
        ['dynamic', 'sources', 1, 'metrics', 0, 'name'],
        METRIC_CONSISTENCY_RULE
      );
    });

    it('rejects the same metric name when only one source sets unit', () => {
      expectRejected(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: 'a', agg: 'last', unit: 'percent' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [{ name: 'cpu', field: 'b', agg: 'last' }],
          },
        ]),
        ['dynamic', 'sources', 1, 'metrics', 0, 'name'],
        METRIC_CONSISTENCY_RULE
      );
    });

    it('accepts the same metric name with the same agg and unit across sources', () => {
      expectAccepted(
        withMetrics([
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: 'a', agg: 'last', unit: 'percent' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [{ name: 'cpu', field: 'b', agg: 'last', unit: 'percent' }],
          },
        ])
      );
    });
  });

  describe('getIdentityCompositions', () => {
    it('lists the fields of each composition, separators dropped', () => {
      expect(getIdentityCompositions({ singleField: 'service.name' })).toEqual([['service.name']]);
      expect(
        getIdentityCompositions({
          euidRanking: {
            branches: [
              { ranking: [[{ field: 'a' }, { sep: '/' }, { field: 'b' }], [{ field: 'c' }]] },
            ],
          },
          documentsFilter: getPresenceFilter([['a', 'b'], ['c']]),
        })
      ).toEqual([['a', 'b'], ['c']]);
    });
  });

  describe('without dynamic', () => {
    const withoutDynamic = omit(definition(buildUserEntityDefinition().identityField), 'dynamic');

    it('does not apply either rule', () => {
      expectAccepted(withoutDynamic);
      expectAccepted({
        ...withoutDynamic,
        identityField: { singleField: 'a.*', skipTypePrepend: true },
      });
    });
  });
});
