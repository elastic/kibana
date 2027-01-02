/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import { acquireStackLock, STALE_LOCK_MS } from './stack_lock';

const log = new ToolingLog();

/** One lock document with optimistic concurrency, like the lock index. */
const fakeEs = () => {
  let doc: { source: Record<string, unknown>; seqNo: number } | undefined;
  let seq = 0;
  const conflict = () => Object.assign(new Error('conflict'), { meta: { statusCode: 409 } });
  return {
    held: () => doc?.source,
    client: {
      index: jest.fn(async ({ document }: { document: Record<string, unknown> }) => {
        if (doc) throw conflict();
        doc = { source: document, seqNo: ++seq };
        return {};
      }),
      get: jest.fn(async () => {
        if (!doc) throw Object.assign(new Error('missing'), { meta: { statusCode: 404 } });
        return { _source: doc.source, _seq_no: doc.seqNo, _primary_term: 1 };
      }),
      delete: jest.fn(async ({ if_seq_no: seqNo }: { if_seq_no: number }) => {
        if (doc?.seqNo !== seqNo) throw conflict();
        doc = undefined;
        return {};
      }),
    },
  };
};

describe('acquireStackLock', () => {
  it('holds the stack until released', async () => {
    const es = fakeEs();
    const release = await acquireStackLock({ esClient: es.client as never, log, owner: 'a' });
    expect(es.held()).toMatchObject({ owner: 'a' });

    await release();

    expect(es.held()).toBeUndefined();
  });

  it('refuses a second run while the first holds the stack', async () => {
    const es = fakeEs();
    await acquireStackLock({ esClient: es.client as never, log, owner: 'a' });

    await expect(
      acquireStackLock({ esClient: es.client as never, log, owner: 'b' })
    ).rejects.toThrow('Another rule creation eval run (a');
    expect(es.held()).toMatchObject({ owner: 'a' });
  });

  it('takes over a lock left by a killed run', async () => {
    const es = fakeEs();
    const start = Date.now();
    await acquireStackLock({ esClient: es.client as never, log, owner: 'a', now: () => start });

    await acquireStackLock({
      esClient: es.client as never,
      log,
      owner: 'b',
      now: () => start + STALE_LOCK_MS + 1,
    });

    expect(es.held()).toMatchObject({ owner: 'b' });
  });

  it("does not release another run's lock", async () => {
    const es = fakeEs();
    const start = Date.now();
    const release = await acquireStackLock({
      esClient: es.client as never,
      log,
      owner: 'a',
      now: () => start,
    });
    await acquireStackLock({
      esClient: es.client as never,
      log,
      owner: 'b',
      now: () => start + STALE_LOCK_MS + 1,
    });

    await release();

    expect(es.held()).toMatchObject({ owner: 'b' });
  });
});
