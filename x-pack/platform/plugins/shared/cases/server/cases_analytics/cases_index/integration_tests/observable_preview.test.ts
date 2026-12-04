/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createEsClientForTesting, createTestEsCluster } from '@kbn/test';
import { ToolingLog } from '@kbn/tooling-log';
import { loggerMock } from '@kbn/logging-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { MAX_OBSERVABLES_PER_CASE } from '../../../../common/constants';
import { createCasesAnalyticsIndex } from '..';
import { getCasesDestinationIndexName } from '../constants';
import { CAI_CASES_INDEX_SCRIPT_ID } from '../painless_scripts';

describe('legacy case observable projection', () => {
  const cluster = createTestEsCluster({
    clusterName: 'legacy-case-observable-preview',
    log: new ToolingLog({ writeTo: process.stdout, level: 'error' }),
  });
  const es = createEsClientForTesting({ esUrl: cluster.getUrl() });
  beforeAll(() => cluster.start(), cluster.getStartTimeout());
  afterAll(async () => {
    await es.close();
    await cluster.stop();
  });

  it('upgrades a legacy index, schedules its backfill, and preserves historical embedded entries', async () => {
    const src = 'case-source';
    const owner = 'securitySolution';
    const spaceId = 'default';
    const dest = getCasesDestinationIndexName(spaceId, owner);
    const taskManager = taskManagerMock.createStart();
    await es.indices.create({ index: src, mappings: { dynamic: false } });
    await es.indices.create({
      index: dest,
      mappings: {
        dynamic: false,
        _meta: { mapping_version: 1, painless_script_id: 'cai_cases_script_1' },
        properties: {
          observables: { properties: { type: { type: 'keyword' }, value: { type: 'keyword' } } },
        },
      },
    });
    await createCasesAnalyticsIndex({
      esClient: es,
      logger: loggerMock.create(),
      taskManager,
      spaceId,
      owner,
      isServerless: false,
    }).upsertIndex();
    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ destIndex: dest }) })
    );
    const embedded = Array.from({ length: MAX_OBSERVABLES_PER_CASE + 1 }, (_, index) => ({
      typeKey: 'ip',
      value: String(index),
      label: 'legacy',
    }));
    const longValue = '界'.repeat(12_000);
    const children = [
      { typeKey: 'url', value: longValue },
      { typeKey: 'url', value: 'later' },
    ];
    for (const [id, observables] of [
      ['room', embedded.slice(0, MAX_OBSERVABLES_PER_CASE - 1)],
      ['full', embedded],
    ] as const) {
      await es.index({
        index: src,
        id: `cases:${id}`,
        document: {
          namespaces: ['default'],
          cases: { status: 0, severity: 10, created_at: '2026-01-01T00:00:00Z', observables },
        },
        refresh: true,
      });
    }
    const result = await es.reindex({
      source: { index: src },
      dest: { index: dest },
      script: {
        id: CAI_CASES_INDEX_SCRIPT_ID,
        params: { standaloneById: { 'cases:room': children, 'cases:full': children } },
      },
      refresh: true,
    });
    expect(result.failures).toEqual([]);
    const asLegacy = ({ typeKey: type, value, label }: (typeof embedded)[number]) => ({
      type,
      value,
      label,
    });
    const room = await es.get({ index: dest, id: 'cases:room' });
    expect(room._source).toMatchObject({
      observable_case_id: 'room',
      observables: [
        ...embedded.slice(0, MAX_OBSERVABLES_PER_CASE - 1).map(asLegacy),
        { type: 'url', value: longValue, label: null },
      ],
    });
    const full = await es.get({ index: dest, id: 'cases:full' });
    expect(full._source).toMatchObject({ observables: embedded.map(asLegacy) });
    expect(full._source).not.toHaveProperty('observable_case_id');
    expect(full._source).not.toHaveProperty('total_observables');
  });
});
