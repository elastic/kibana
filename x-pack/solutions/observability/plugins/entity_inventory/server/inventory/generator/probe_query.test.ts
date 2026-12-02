/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import { k8sDeploymentFixture, k8sNodeFixture } from '../__fixtures__/definitions';
import { InventoryDefinitionError } from './errors';
import { assertParses } from './parse_guard';
import { buildProbeQuery, probeFieldsByPattern } from './probe_query';

jest.mock('./parse_guard', () => {
  const actual = jest.requireActual('./parse_guard');
  return { ...actual, assertParses: jest.fn(actual.assertParses) };
});

describe('buildProbeQuery', () => {
  beforeEach(() => {
    jest.mocked(assertParses).mockClear();
  });

  it.each(['metrics-kubeletstatsreceiver.otel-default', 'metrics-*-*'])(
    'probes %s for one row per index mode half, keeping the given fields, with no parameters',
    (indexPattern) => {
      const query = buildProbeQuery(indexPattern, ['kubernetes.namespace', 'system.load.1']);
      const { esql, params } = query;

      expect(query).toMatchSnapshot();
      expect(esql.split('\n')).toEqual([
        'SET unmapped_fields="nullify";',
        `FROM ${indexPattern} METADATA _index_mode`,
        '| FORK (WHERE `_index_mode` == "time_series" | LIMIT 1)',
        '       (WHERE `_index_mode` != "time_series" | LIMIT 1)',
        '| KEEP _fork, _index_mode, `@timestamp`, `kubernetes.namespace`, `system.load.1`',
      ]);
      expect(params).toEqual([]);
      expect(Parser.parse(esql).errors).toEqual([]);
      expect(assertParses).toHaveBeenCalledTimes(1);
      expect(assertParses).toHaveBeenCalledWith(esql);
    }
  );

  it('keeps only @timestamp when given no fields', () => {
    const { esql } = buildProbeQuery('metrics-*', []);
    expect(esql.split('\n').at(-1)).toBe('| KEEP _fork, _index_mode, `@timestamp`');
  });

  it('quotes a field holding a backtick, so it cannot end the identifier', () => {
    const { esql } = buildProbeQuery('metrics-*', ['a`b | DROP x']);
    expect(esql.split('\n').at(-1)).toBe(
      '| KEEP _fork, _index_mode, `@timestamp`, `a``b | DROP x`'
    );
    expect(Parser.parse(esql).errors).toEqual([]);
  });

  it('rejects an unsafe index pattern before assembling a query', () => {
    expect(() => buildProbeQuery('metrics-* | DROP x', [])).toThrow(InventoryDefinitionError);
    expect(assertParses).not.toHaveBeenCalled();
  });
});

describe('probeFieldsByPattern', () => {
  it('keeps the identity fields, then the attribute and metric fields of each pattern', () => {
    expect(probeFieldsByPattern(k8sDeploymentFixture)).toEqual(
      new Map([
        [
          'metrics-kubeletstatsreceiver.otel-default',
          ['kubernetes.namespace', 'kubernetes.deployment.name', 'orchestrator.cluster.name'],
        ],
        [
          'metrics-kubernetes.state_deployment-*',
          [
            'kubernetes.namespace',
            'kubernetes.deployment.name',
            'orchestrator.cluster.name',
            'kubernetes.deployment.paused',
          ],
        ],
      ])
    );
  });

  it('merges the fields of every source that names the same pattern, each once', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-*',
            attributes: [{ name: 'os', field: 'host.os.name' }],
            metrics: [{ name: 'cpu', field: 'system.cpu.pct', agg: 'last' }],
          },
          { indexPattern: 'logs-*', attributes: [{ name: 'os', field: 'os.type' }] },
          {
            indexPattern: 'metrics-*',
            filter: 'state == "idle"',
            attributes: [{ name: 'os', field: 'host.os.name' }],
            metrics: [{ name: 'memory', field: 'system.memory.pct', agg: 'last' }],
          },
        ],
      },
    };

    expect(probeFieldsByPattern(definition)).toEqual(
      new Map([
        [
          'metrics-*',
          ['kubernetes.node.name', 'host.os.name', 'system.cpu.pct', 'system.memory.pct'],
        ],
        ['logs-*', ['kubernetes.node.name', 'os.type']],
      ])
    );
  });

  it('never keeps a field the probe keeps on its own', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-*',
            attributes: [
              { name: 'seen', field: '@timestamp' },
              { name: 'mode', field: '_index_mode' },
              { name: 'branch', field: '_fork' },
            ],
          },
        ],
      },
    };

    expect(probeFieldsByPattern(definition).get('metrics-*')).toEqual(['kubernetes.node.name']);
  });
});
