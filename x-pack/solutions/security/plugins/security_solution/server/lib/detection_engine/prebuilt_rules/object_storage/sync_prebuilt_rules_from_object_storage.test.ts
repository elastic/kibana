/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { gzipSync } from 'zlib';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { savedObjectsRepositoryMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { BucketReader } from './bucket_reader';
import { objectPath, sha256Ref } from './bucket_reader';
import {
  resolveChannel,
  syncPrebuiltRulesFromObjectStorage,
} from './sync_prebuilt_rules_from_object_storage';

const NOW = new Date('2026-11-27T12:00:00Z');
const FUTURE = '2026-12-04T12:00:00Z';

describe('syncPrebuiltRulesFromObjectStorage', () => {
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
    repository.bulkDelete.mockImplementation(async (objects) => ({
      statuses: objects.map(({ type, id }) => ({ type, id, success: true })),
    }));
  });

  const sync = (files: Map<string, Buffer>, overrides = {}) =>
    syncPrebuiltRulesFromObjectStorage({
      reader: createReader(files),
      channel: '9.5',
      stackVersion: '9.5.1',
      lastAppliedSeq: 0,
      savedObjectsRepository: repository,
      logger,
      now: NOW,
      ...overrides,
    });

  it('applies log segments and writes verified objects', async () => {
    const files = new Map<string, Buffer>();
    const first = addRule(files, { seq: 1, ruleId: 'a', version: 1 });
    const second = addRule(files, { seq: 2, ruleId: 'b', version: 3 });
    addSegment(files, [first, second]);

    const result = await sync(files);

    expect(result).toMatchObject({ appliedSeq: 2, written: 2 });
    expect(repository.bulkCreate).toHaveBeenCalledWith(
      [
        expect.objectContaining({ type: 'security-rule', id: 'a_1' }),
        expect.objectContaining({ type: 'security-rule', id: 'b_3' }),
      ],
      { overwrite: true }
    );
  });

  it('only applies events after the last applied seq', async () => {
    const files = new Map<string, Buffer>();
    const first = addRule(files, { seq: 1, ruleId: 'a', version: 1 });
    const second = addRule(files, { seq: 2, ruleId: 'b', version: 3 });
    addSegment(files, [first, second]);

    const result = await sync(files, { lastAppliedSeq: 1 });

    expect(result.written).toBe(1);
    expect(repository.bulkCreate).toHaveBeenCalledWith([expect.objectContaining({ id: 'b_3' })], {
      overwrite: true,
    });
  });

  it('does nothing when already at head seq', async () => {
    const files = new Map<string, Buffer>();
    addSegment(files, [addRule(files, { seq: 1, ruleId: 'a', version: 1 })]);

    await sync(files, { lastAppliedSeq: 1 });

    expect(repository.bulkCreate).not.toHaveBeenCalled();
  });

  it('skips events outside of the stack range', async () => {
    const files = new Map<string, Buffer>();
    const old = addRule(files, {
      seq: 1,
      ruleId: 'a',
      version: 1,
      stack: { min: '8.0.0', max: '9.4.99' },
    });
    const current = addRule(files, {
      seq: 2,
      ruleId: 'a',
      version: 2,
      stack: { min: '9.5.0', max: null },
    });
    addSegment(files, [old, current]);

    const result = await sync(files);

    expect(result).toMatchObject({ written: 1, skipped: 1 });
    expect(repository.bulkCreate).toHaveBeenCalledWith([expect.objectContaining({ id: 'a_2' })], {
      overwrite: true,
    });
  });

  it('deletes revoked versions', async () => {
    const files = new Map<string, Buffer>();
    const revoked = { ...addRule(files, { seq: 1, ruleId: 'a', version: 1 }), op: 'revoke' };
    addSegment(files, [revoked]);

    const result = await sync(files);

    expect(result.revoked).toBe(1);
    expect(repository.bulkDelete).toHaveBeenCalledWith([{ type: 'security-rule', id: 'a_1' }]);
  });

  it('rejects an object whose bytes do not match the event hash', async () => {
    const files = new Map<string, Buffer>();
    const event = addRule(files, { seq: 1, ruleId: 'a', version: 1 });
    files.set(objectPath(event.hash), Buffer.from(JSON.stringify({ tampered: true })));
    addSegment(files, [event]);

    await expect(sync(files)).rejects.toThrow(/Size mismatch|Hash mismatch/);
    expect(repository.bulkCreate).not.toHaveBeenCalled();
  });

  it('throws when Elasticsearch rejects an asset and counts only the written ones', async () => {
    const files = new Map<string, Buffer>();
    addSegment(files, [
      addRule(files, { seq: 1, ruleId: 'a', version: 1 }),
      addRule(files, { seq: 2, ruleId: 'b', version: 1 }),
    ]);
    repository.bulkCreate.mockResolvedValue({
      saved_objects: [
        { type: 'security-rule', id: 'a_1', attributes: {}, references: [] },
        {
          type: 'security-rule',
          id: 'b_1',
          attributes: {},
          references: [],
          error: { error: 'Bad Request', message: 'nope', statusCode: 400 },
        },
      ],
    });

    await expect(sync(files)).rejects.toThrow(/Failed to write 1 prebuilt rule asset/);
  });

  it('rejects a head that rolled back', async () => {
    const files = new Map<string, Buffer>();
    addSegment(files, [addRule(files, { seq: 1, ruleId: 'a', version: 1 })]);

    await expect(sync(files, { lastAppliedSeq: 5 })).rejects.toThrow(/lower than last applied/);
  });

  it('rejects an expired head', async () => {
    const files = new Map<string, Buffer>();
    addSegment(files, [addRule(files, { seq: 1, ruleId: 'a', version: 1 })], {
      expiresAt: '2026-11-01T00:00:00Z',
    });

    await expect(sync(files)).rejects.toThrow(/expired/);
  });

  it('rejects a log gap', async () => {
    const files = new Map<string, Buffer>();
    addSegment(files, [addRule(files, { seq: 5, ruleId: 'a', version: 1 })]);

    await expect(sync(files, { lastAppliedSeq: 1 })).rejects.toThrow(/gap/);
  });

  it('bootstraps from the snapshot and replays segments after it', async () => {
    const files = new Map<string, Buffer>();
    const snapshotted = addRule(files, { seq: 1, ruleId: 'a', version: 1 });
    const next = addRule(files, { seq: 2, ruleId: 'b', version: 1 });
    addSnapshot(files, [snapshotted], 1);
    addSegment(files, [next]);

    const result = await sync(files);

    expect(result).toMatchObject({ appliedSeq: 2, written: 2 });
  });
});

describe('resolveChannel', () => {
  it.each([
    [{ stackVersion: '9.5.1', isServerless: false }, '9.5'],
    [{ stackVersion: '9.6.0-SNAPSHOT', isServerless: false }, '9.6'],
    [{ stackVersion: '9.5.1', isServerless: true }, 'main'],
    [{ stackVersion: '9.5.1', isServerless: false, configuredChannel: 'rapid' }, 'rapid'],
  ])('%j -> %s', (input, expected) => {
    expect(resolveChannel(input)).toBe(expected);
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
}

function createReader(files: Map<string, Buffer>): BucketReader {
  return { source: 'test-bucket', read: async (path) => files.get(path) ?? null };
}

function addRule(
  files: Map<string, Buffer>,
  {
    seq,
    ruleId,
    version,
    stack = { min: '9.0.0', max: null },
  }: { seq: number; ruleId: string; version: number; stack?: TestEvent['stack'] }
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

function addSegment(
  files: Map<string, Buffer>,
  events: TestEvent[],
  { expiresAt = FUTURE }: { expiresAt?: string } = {}
): void {
  const raw = Buffer.from(JSON.stringify({ spec: 1, channel: '9.5', prev: null, events }));
  const firstSeq = events[0].seq;
  const lastSeq = events[events.length - 1].seq;

  files.set(`v1/channels/9.5/log/${firstSeq}-${lastSeq}.json`, raw);

  const existing = files.get('v1/channels/9.5/head.json');
  const head = existing ? JSON.parse(existing.toString()) : null;

  files.set(
    'v1/channels/9.5/head.json',
    Buffer.from(
      JSON.stringify({
        spec: 1,
        channel: '9.5',
        seq: lastSeq,
        published_at: '2026-11-27T00:00:00Z',
        expires_at: expiresAt,
        snapshot: head?.snapshot ?? null,
        log: [{ first_seq: firstSeq, last_seq: lastSeq, hash: sha256Ref(raw), size: raw.length }],
      })
    )
  );
}

function addSnapshot(files: Map<string, Buffer>, events: TestEvent[], seq: number): void {
  const lines = events.map((event) => {
    const body = JSON.parse(String(files.get(objectPath(event.hash))));

    return JSON.stringify({ event, body });
  });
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
  files.set(
    'v1/channels/9.5/head.json',
    Buffer.from(
      JSON.stringify({
        spec: 1,
        channel: '9.5',
        seq,
        published_at: '2026-11-27T00:00:00Z',
        expires_at: FUTURE,
        snapshot: { seq, manifest: sha256Ref(manifest), size: pack.length },
        log: [],
      })
    )
  );
}
