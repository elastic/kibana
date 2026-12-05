/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { gzipSync } from 'zlib';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { savedObjectsRepositoryMock } from '@kbn/core-saved-objects-api-server-mocks';
import { historyPath, objectPath, sha256Ref } from './bucket_reader';
import { syncMissingBaseVersionsFromObjectStorage } from './sync_missing_base_versions_from_object_storage';

const NOW = new Date('2026-11-27T12:00:00Z');
const FUTURE = '2026-12-04T12:00:00Z';

describe('syncMissingBaseVersionsFromObjectStorage', () => {
  const logger = loggingSystemMock.createLogger();
  let repository: ReturnType<typeof savedObjectsRepositoryMock.create>;

  beforeEach(() => {
    repository = savedObjectsRepositoryMock.create();
    repository.bulkCreate.mockImplementation(async (objects) => ({
      saved_objects: objects.map(({ type, id, attributes }) => ({
        type,
        id: id ?? '',
        attributes,
        references: [],
      })),
    }));
  });

  const sync = (
    files: Map<string, Buffer>,
    missing: Array<{ ruleId: string; version: number }>,
    overrides = {}
  ) =>
    syncMissingBaseVersionsFromObjectStorage({
      reader: { source: 'test-bucket', read: async (path) => files.get(path) ?? null },
      channel: '9.5',
      missing,
      limit: 100,
      savedObjectsRepository: repository,
      logger,
      now: NOW,
      ...overrides,
    });

  it('writes missing versions regardless of the stack range', async () => {
    const files = new Map<string, Buffer>();
    const old = addRule(files, 1, 'a', 1, { min: '8.0.0', max: '8.9.99' });
    const other = addRule(files, 2, 'b', 1);
    addSegment(files, [old, other]);

    const result = await sync(files, [{ ruleId: 'a', version: 1 }]);

    expect(result).toMatchObject({ written: 1, deferred: 0, unresolvable: 0 });
    expect(repository.bulkCreate).toHaveBeenCalledWith([expect.objectContaining({ id: 'a_1' })], {
      overwrite: true,
    });
  });

  it('limits the number of fetched versions per run', async () => {
    const files = new Map<string, Buffer>();
    addSegment(files, [
      addRule(files, 1, 'a', 1),
      addRule(files, 2, 'b', 1),
      addRule(files, 3, 'c', 1),
    ]);

    const result = await sync(
      files,
      [
        { ruleId: 'a', version: 1 },
        { ruleId: 'b', version: 1 },
        { ruleId: 'c', version: 1 },
      ],
      { limit: 2 }
    );

    expect(result).toMatchObject({ written: 2, deferred: 1, unresolvable: 0 });
  });

  it('reports versions which are absent or revoked as unresolvable', async () => {
    const files = new Map<string, Buffer>();
    const revoked = { ...addRule(files, 1, 'a', 1), op: 'revoke' };
    addSegment(files, [revoked]);

    const result = await sync(files, [
      { ruleId: 'a', version: 1 },
      { ruleId: 'z', version: 9 },
    ]);

    expect(result).toMatchObject({ written: 0, unresolvable: 2 });
    expect(repository.bulkCreate).not.toHaveBeenCalled();
  });

  it('falls back to the snapshot for versions missing in the log', async () => {
    const files = new Map<string, Buffer>();
    const snapshotted = addRule(files, 1, 'a', 1, { min: '8.0.0', max: '8.9.99' });
    addSnapshot(files, [snapshotted], 1);
    addSegment(files, [addRule(files, 2, 'b', 1)]);

    const result = await sync(files, [{ ruleId: 'a', version: 1 }]);

    expect(result).toMatchObject({ written: 1, unresolvable: 0 });
  });

  it('resolves older versions through the rule history file', async () => {
    const files = new Map<string, Buffer>();
    const v1 = addRule(files, 1, 'a', 1, { min: '8.0.0', max: null });
    const v2 = addRule(files, 2, 'a', 2, { min: '8.0.0', max: null });
    const v3 = addRule(files, 3, 'a', 3);
    const v4 = addRule(files, 4, 'a', 4);
    const current = addHistory(files, v4, [
      { ...v4, status: 'active' },
      { ...v3, status: 'active' },
      { ...v2, status: 'revoked' },
      { ...v1, status: 'active' },
    ]);
    addSegment(files, [current]);

    const result = await sync(files, [
      { ruleId: 'a', version: 1 },
      { ruleId: 'a', version: 2 },
      { ruleId: 'a', version: 3 },
      { ruleId: 'a', version: 99 },
    ]);

    expect(result).toMatchObject({ written: 2, deferred: 0, unresolvable: 2 });
    expect(repository.bulkCreate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'a_1' }),
        expect.objectContaining({ id: 'a_3' }),
      ]),
      { overwrite: true }
    );
  });

  it('does not scan the channel again when nothing changed since the last scan', async () => {
    const files = new Map<string, Buffer>();
    addSegment(files, [addRule(files, 1, 'a', 1)]);
    const read = jest.fn(async (path: string) => files.get(path) ?? null);

    const result = await syncMissingBaseVersionsFromObjectStorage({
      reader: { source: 'test-bucket', read },
      channel: '9.5',
      missing: [{ ruleId: 'z', version: 1 }],
      limit: 100,
      savedObjectsRepository: repository,
      logger,
      now: NOW,
      previousScan: { headSeq: 1, unresolvableCount: 1 },
    });

    expect(result).toMatchObject({ written: 0, unresolvable: 1 });
    expect(read).toHaveBeenCalledTimes(1);
  });
});

interface TestEvent {
  seq: number;
  op: string;
  content_type: string;
  item_id: string;
  version: number;
  stack: { min: string | null; max: string | null };
  hash: string;
  size: number;
  history?: { hash: string; count: number };
}

function addRule(
  files: Map<string, Buffer>,
  seq: number,
  ruleId: string,
  version: number,
  stack: TestEvent['stack'] = { min: '9.0.0', max: null }
): TestEvent {
  const body = Buffer.from(
    JSON.stringify({
      id: `${ruleId}_${version}`,
      type: 'security-rule',
      attributes: { rule_id: ruleId, version, name: ruleId },
    })
  );
  const hash = sha256Ref(body);

  files.set(objectPath(hash), body);

  return {
    seq,
    op: 'publish',
    content_type: 'security-rule',
    item_id: ruleId,
    version,
    stack,
    hash,
    size: body.length,
  };
}

function addHistory(
  files: Map<string, Buffer>,
  current: TestEvent,
  versions: Array<TestEvent & { status: string }>
): TestEvent {
  const raw = Buffer.from(
    JSON.stringify({
      content_type: 'security-rule',
      item_id: current.item_id,
      versions: versions.map(({ version, hash, status, stack }) => ({
        version,
        hash,
        status,
        stack,
      })),
    })
  );
  const hash = sha256Ref(raw);

  files.set(historyPath(hash), raw);

  return { ...current, history: { hash, count: versions.length } } as TestEvent;
}

function writeHead(files: Map<string, Buffer>, head: Record<string, unknown>): void {
  files.set(
    'v1/channels/9.5/head.json',
    Buffer.from(
      JSON.stringify({
        spec: 1,
        channel: '9.5',
        published_at: '2026-11-27T00:00:00Z',
        expires_at: FUTURE,
        snapshot: null,
        log: [],
        ...head,
      })
    )
  );
}

function addSegment(files: Map<string, Buffer>, events: TestEvent[]): void {
  const raw = Buffer.from(JSON.stringify({ spec: 1, channel: '9.5', prev: null, events }));
  const firstSeq = events[0].seq;
  const lastSeq = events[events.length - 1].seq;
  const existing = files.get('v1/channels/9.5/head.json');
  const snapshot = existing ? JSON.parse(existing.toString()).snapshot : null;

  files.set(`v1/channels/9.5/log/${firstSeq}-${lastSeq}.json`, raw);
  writeHead(files, {
    seq: lastSeq,
    snapshot,
    log: [{ first_seq: firstSeq, last_seq: lastSeq, hash: sha256Ref(raw), size: raw.length }],
  });
}

function addSnapshot(files: Map<string, Buffer>, events: TestEvent[], seq: number): void {
  const lines = events.map((event) =>
    JSON.stringify({ event, body: JSON.parse(String(files.get(objectPath(event.hash)))) })
  );
  const pack = gzipSync(Buffer.from(`${lines.join('\n')}\n`));
  const manifest = Buffer.from(
    JSON.stringify({
      spec: 1,
      channel: '9.5',
      seq,
      packs: [
        {
          name: 'pack-0000.ndjson.gz',
          hash: sha256Ref(pack),
          size: pack.length,
          count: lines.length,
        },
      ],
    })
  );

  files.set(`v1/channels/9.5/snapshots/${seq}/pack-0000.ndjson.gz`, pack);
  files.set(`v1/channels/9.5/snapshots/${seq}/manifest.json`, manifest);
  writeHead(files, { seq, snapshot: { seq, manifest: sha256Ref(manifest), size: pack.length } });
}
