/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Client } from '@elastic/elasticsearch';
import { ToolingLog } from '@kbn/tooling-log';
import { snapshotKnowledge } from '../../scripts/knowledge/snapshot';
import {
  KNOWLEDGE_INDICES,
  LEGACY_WIKI_AI_INDEX_DEST,
  assertKnowledgePredatesCases,
  restoreKnowledge,
  selectedKnowledge,
  snapshotFile,
  toTargetSpace,
} from './restore_knowledge';

const ENV = {
  NIGHTSHIFT_KNOWLEDGE_ES_URL: 'https://c0.example:443',
  NIGHTSHIFT_KNOWLEDGE_ES_API_KEY: 'key',
  NIGHTSHIFT_KNOWLEDGE_SPACE_ID: 'ops',
};

const memoryHit = {
  _id: 'ops:memory_checkout-latency',
  _source: { '@timestamp': '2026-11-01T00:00:00Z', attributes: { space_id: 'ops', slug: 'x' } },
};

const legacyCortexHit = {
  _id: 'ops:cortex_service_autoops-api-gateway',
  _source: {
    '@timestamp': '2026-11-09T18:47:11.893Z',
    type: 'service',
    tags: ['cortex', 'service'],
    attributes: { space_id: 'ops', slug: 'autoops-api-gateway' },
  },
};

const createSource = (hitsByIndex: Record<string, unknown[]>, missingIndices: string[] = []) =>
  ({
    helpers: {
      async *scrollSearch({ index }: { index: string | string[] }) {
        if (Array.isArray(index)) {
          for (const name of index) {
            const hits = (hitsByIndex[name] ?? []).map((hit) =>
              Object.assign({ _index: name }, hit)
            );
            yield { body: { _shards: { failed: 0 }, hits: { hits } } };
          }
          return;
        }
        if (missingIndices.includes(index)) {
          throw Object.assign(new Error(`no such index [${index}]`), { statusCode: 404 });
        }
        yield { body: { hits: { hits: hitsByIndex[index] ?? [] } } };
      },
    },
    close: jest.fn(),
  }) as unknown as Client;

const createTarget = () =>
  ({
    deleteByQuery: jest.fn().mockResolvedValue({}),
    bulk: jest.fn().mockResolvedValue({ items: [{ index: { _id: 'x' } }] }),
    indices: { refresh: jest.fn().mockResolvedValue({}) },
  }) as unknown as jest.Mocked<Client> & { indices: { refresh: jest.Mock } };

const log = new ToolingLog();

describe('selectedKnowledge', () => {
  it('returns the selection in canonical order and rejects unknown systems', () => {
    expect(selectedKnowledge(undefined)).toEqual([]);
    expect(selectedKnowledge(' wiki,memory ')).toEqual(['memory', 'wiki']);
    expect(() => selectedKnowledge('cortex')).toThrow(
      'Unknown NIGHTSHIFT_KNOWLEDGE systems: cortex'
    );
  });
});

describe('toTargetSpace', () => {
  it('rewrites the id prefix and space_id, keeping every other field', () => {
    expect(toTargetSpace(memoryHit, 'ops', 'default')).toEqual({
      id: 'default:memory_checkout-latency',
      source: {
        '@timestamp': '2026-11-01T00:00:00Z',
        attributes: { space_id: 'default', slug: 'x' },
      },
    });
  });

  it('normalizes legacy cortex page ids and tags to wiki', () => {
    expect(toTargetSpace(legacyCortexHit, 'ops', 'default')).toEqual({
      id: 'default:wiki_service_autoops-api-gateway',
      source: {
        '@timestamp': '2026-11-09T18:47:11.893Z',
        type: 'service',
        tags: ['wiki', 'service'],
        attributes: { space_id: 'default', slug: 'autoops-api-gateway' },
      },
    });
  });
});

describe('restoreKnowledge', () => {
  it('touches nothing when every switch is off', async () => {
    const esClient = createTarget();
    const createSourceClient = jest.fn();
    expect(
      await restoreKnowledge({ esClient, log, systems: [], env: ENV, createSourceClient })
    ).toEqual({ knowledge: 'none' });
    expect(createSourceClient).not.toHaveBeenCalled();
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
  });

  it('clears every system in the eval space and writes only the selected ones', async () => {
    const esClient = createTarget();
    const source = createSource({ [KNOWLEDGE_INDICES.memory]: [memoryHit] });

    const metadata = await restoreKnowledge({
      esClient,
      log,
      systems: ['memory'],
      env: ENV,
      createSourceClient: () => source,
    });

    expect(esClient.deleteByQuery.mock.calls.map(([params]) => params.index)).toEqual(
      Object.values(KNOWLEDGE_INDICES)
    );
    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      { index: { _index: KNOWLEDGE_INDICES.memory, _id: 'default:memory_checkout-latency' } },
      toTargetSpace(memoryHit, 'ops', 'default').source,
    ]);
    expect(metadata).toEqual({
      knowledge: 'memory',
      knowledge_source: 'c0.example/ops',
      knowledge_memory_documents: 1,
      knowledge_memory_newest: '2026-11-01T00:00:00Z',
    });
    expect(source.close).toHaveBeenCalled();
  });

  it('falls back to the pre-rename cortex index when the wiki index is missing or empty', async () => {
    const esClient = createTarget();
    const source = createSource({ [LEGACY_WIKI_AI_INDEX_DEST]: [legacyCortexHit] }, [
      KNOWLEDGE_INDICES.wiki,
    ]);

    const metadata = await restoreKnowledge({
      esClient,
      log,
      systems: ['wiki'],
      env: ENV,
      createSourceClient: () => source,
    });

    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
      {
        index: {
          _index: KNOWLEDGE_INDICES.wiki,
          _id: 'default:wiki_service_autoops-api-gateway',
        },
      },
      toTargetSpace(legacyCortexHit, 'ops', 'default').source,
    ]);
    expect(metadata).toEqual({
      knowledge: 'wiki',
      knowledge_source: 'c0.example/ops',
      knowledge_wiki_documents: 1,
      knowledge_wiki_newest: '2026-11-09T18:47:11.893Z',
    });
  });

  it('fails before clearing anything when the source space has no documents', async () => {
    const esClient = createTarget();
    await expect(
      restoreKnowledge({
        esClient,
        log,
        systems: ['wiki'],
        env: ENV,
        createSourceClient: () => createSource({}),
      })
    ).rejects.toThrow('no wiki documents in space ops');
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
  });

  it('fails when a document is rejected on write', async () => {
    const esClient = createTarget();
    esClient.bulk.mockResolvedValue({
      errors: true,
      items: [{ index: { _id: 'default:x', error: { type: 'inference_exception' } } }],
    } as never);
    await expect(
      restoreKnowledge({
        esClient,
        log,
        systems: ['memory'],
        env: ENV,
        createSourceClient: () => createSource({ [KNOWLEDGE_INDICES.memory]: [memoryHit] }),
      })
    ).rejects.toThrow('inference_exception');
  });

  it('fails before clearing anything when the knowledge is newer than a case', async () => {
    const esClient = createTarget();
    await expect(
      restoreKnowledge({
        esClient,
        log,
        systems: ['memory'],
        env: ENV,
        createSourceClient: () => createSource({ [KNOWLEDGE_INDICES.memory]: [memoryHit] }),
        examples: [
          { metadata: { case_id: 'before', alert_time: '2026-10-31T23:00:00Z' } },
          { metadata: { case_id: 'after', alert_time: '2026-11-02T00:00:00Z' } },
          { metadata: { case_id: 'unlabelled' } },
        ],
      })
    ).rejects.toThrow('after the alert of 1 case(s) (before)');
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
  });

  describe('from a snapshot', () => {
    let parent: string;
    let dir: string;
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-10T00:00:00Z'));
      parent = mkdtempSync(join(tmpdir(), 'knowledge-snapshot-'));
      dir = join(parent, 'export');
    });
    afterEach(() => {
      jest.useRealTimers();
      rmSync(parent, { recursive: true, force: true });
    });

    it('restores the snapshot without contacting a source cluster', async () => {
      const source = createSource({
        [KNOWLEDGE_INDICES.memory]: [
          { ...memoryHit, _source: { ...memoryHit._source, _inference_fields: {} } },
        ],
        [LEGACY_WIKI_AI_INDEX_DEST]: [legacyCortexHit],
      });
      await snapshotKnowledge({ source, spaceId: 'ops', dir });
      const esClient = createTarget();
      const createSourceClient = jest.fn();

      const metadata = await restoreKnowledge({
        esClient,
        log,
        systems: ['memory'],
        env: { NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: dir },
        createSourceClient,
        examples: [{ metadata: { case_id: 'later', alert_time: '2026-11-11T00:00:00Z' } }],
      });

      expect(createSourceClient).not.toHaveBeenCalled();
      expect(esClient.bulk.mock.calls[0][0].operations).toEqual([
        { index: { _index: KNOWLEDGE_INDICES.memory, _id: 'default:memory_checkout-latency' } },
        toTargetSpace(memoryHit, 'ops', 'default').source,
      ]);
      expect(metadata).toMatchObject({
        knowledge: 'memory',
        knowledge_source: expect.stringMatching(/^snapshot:[a-f0-9]{64}$/),
        knowledge_captured_at: '2026-11-10T00:00:00.000Z',
        knowledge_memory_documents: 1,
      });
    });

    it('rejects a snapshot that mixes spaces', async () => {
      const source = createSource({
        [KNOWLEDGE_INDICES.wiki]: [
          legacyCortexHit,
          { ...legacyCortexHit, _source: { ...legacyCortexHit._source, attributes: {} } },
        ],
      });
      await snapshotKnowledge({ source, spaceId: 'ops', dir });
      await expect(
        restoreKnowledge({
          esClient: createTarget(),
          log,
          systems: ['wiki'],
          env: { NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: dir },
        })
      ).rejects.toThrow('mixes spaces');
    });

    it('refuses repo output and leaves an interrupted export unrestorable', async () => {
      const source = createSource({});
      await expect(
        snapshotKnowledge({ source, spaceId: 'ops', dir: join(__dirname, 'private') })
      ).rejects.toThrow('outside the repository');
      await expect(snapshotKnowledge({ source, spaceId: 'ops', dir })).rejects.toThrow(
        'No knowledge'
      );
      const esClient = createTarget();
      await expect(
        restoreKnowledge({
          esClient,
          log,
          systems: ['memory'],
          env: { NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: dir },
        })
      ).rejects.toThrow('manifest.json');
      expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    });

    it('does not replace an export or restore a changed file', async () => {
      const source = createSource({ [KNOWLEDGE_INDICES.memory]: [memoryHit] });
      await snapshotKnowledge({ source, spaceId: 'ops', dir });
      await expect(snapshotKnowledge({ source, spaceId: 'ops', dir })).rejects.toThrow('EEXIST');
      writeFileSync(snapshotFile(dir, 'memory'), JSON.stringify({ id: 'x' }));
      const esClient = createTarget();
      await expect(
        restoreKnowledge({
          esClient,
          log,
          systems: ['memory'],
          env: { NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: dir },
        })
      ).rejects.toThrow('Checksum mismatch');
      expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    });

    it.each([
      undefined,
      '2026-11-09T22:00:00Z',
      '2026-11-10T01:00:00+01:00',
      '2026-11-31T00:00:00Z',
      '2026-11-12',
    ])('requires an alert after capture, got %s', async (alertTime) => {
      const source = createSource({ [KNOWLEDGE_INDICES.memory]: [memoryHit] });
      await snapshotKnowledge({ source, spaceId: 'ops', dir });
      const esClient = createTarget();
      await expect(
        restoreKnowledge({
          esClient,
          log,
          systems: ['memory'],
          env: { NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: dir },
          examples: [{ metadata: { case_id: 'test', alert_time: alertTime } }],
        })
      ).rejects.toThrow(/alert/);
      expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    });

    it.each(['not-a-date', '2026-11-11T00:00:00Z'])(
      'rejects invalid or future document timestamps: %s',
      async (time) => {
        const source = createSource({
          [KNOWLEDGE_INDICES.memory]: [
            { ...memoryHit, _source: { ...memoryHit._source, '@timestamp': time } },
          ],
        });
        await snapshotKnowledge({ source, spaceId: 'ops', dir });
        const esClient = createTarget();
        await expect(
          restoreKnowledge({
            esClient,
            log,
            systems: ['memory'],
            env: { NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR: dir },
          })
        ).rejects.toThrow(/knowledge @timestamp|newer than/);
        expect(esClient.deleteByQuery).not.toHaveBeenCalled();
      }
    );
  });
});

describe('assertKnowledgePredatesCases', () => {
  it('rejects an unparseable alert time', () => {
    expect(() =>
      assertKnowledgePredatesCases('2026-11-01T00:00:00Z', [
        { metadata: { case_id: 'bad', alert_time: 'yesterday' } },
      ])
    ).toThrow('Invalid metadata.alert_time for case bad');
  });
});
