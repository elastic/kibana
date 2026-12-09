/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createScanJobManager, describeScanError } from './scan_jobs';

const deferred = () => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('createScanJobManager', () => {
  let ids = 0;
  const newId = () => `scan-${(ids += 1)}`;
  beforeEach(() => {
    ids = 0;
  });

  it('returns a running status with an id at once, then done with the counts it found', async () => {
    const manager = createScanJobManager({ newId });
    const gate = deferred();

    const { status, started } = manager.start({
      spaceId: 'default',
      source: 'github',
      connectorId: 'gh',
      run: async (progress) => {
        progress.update({ repos: 2, services: 2 });
        await gate.promise;
        progress.update({ services_needing_owner: 1 });
      },
    });

    expect(started).toBe(true);
    expect(status).toMatchObject({ scan_id: 'scan-1', state: 'running', connector_id: 'gh' });
    expect(status.finished_at).toBeUndefined();
    expect(manager.get('default', 'github')).toMatchObject({
      state: 'running',
      counts: { repos: 2, services: 2, services_needing_owner: 0 },
    });

    gate.resolve();
    await flush();

    expect(manager.get('default', 'github')).toMatchObject({
      scan_id: 'scan-1',
      state: 'done',
      counts: { repos: 2, services: 2, services_needing_owner: 1 },
      truncated: false,
    });
    expect(manager.get('default', 'github')!.finished_at).toBeDefined();
  });

  it('runs one scan per source and space: a second start returns the running one', async () => {
    const manager = createScanJobManager({ newId });
    const gate = deferred();
    const run = jest.fn(() => gate.promise);

    const first = manager.start({ spaceId: 's1', source: 'rootly', connectorId: 'r', run });
    const second = manager.start({ spaceId: 's1', source: 'rootly', connectorId: 'r', run });
    const otherSpace = manager.start({ spaceId: 's2', source: 'rootly', connectorId: 'r', run });
    const otherSource = manager.start({ spaceId: 's1', source: 'github', connectorId: 'g', run });

    expect(second).toMatchObject({ started: false, status: { scan_id: first.status.scan_id } });
    expect(otherSpace.started).toBe(true);
    expect(otherSource.started).toBe(true);
    expect(run).toHaveBeenCalledTimes(3);

    gate.resolve();
    await flush();
    // Once finished, a new scan may start.
    expect(
      manager.start({ spaceId: 's1', source: 'rootly', connectorId: 'r', run: async () => {} })
        .started
    ).toBe(true);
  });

  it('reports a failure with a plain reason, and never the credential in an error', async () => {
    const manager = createScanJobManager({ newId });
    manager.start({
      spaceId: 'default',
      source: 'pagerduty',
      connectorId: 'pd',
      run: async () => {
        throw new Error('PagerDuty answered with HTTP 401');
      },
    });
    await flush();
    expect(manager.get('default', 'pagerduty')).toMatchObject({
      state: 'failed',
      error: 'Check the API key: the source did not accept it.',
    });

    expect(describeScanError(new Error('boom Bearer abc123secret and ghp_abcdef123456'))).toBe(
      'boom Bearer [hidden] and [hidden]'
    );
  });

  it('marks truncation and notes', async () => {
    const manager = createScanJobManager({ newId });
    manager.start({
      spaceId: 'default',
      source: 'github',
      connectorId: 'gh',
      run: async (progress) => {
        progress.markTruncated();
        progress.note('Only 300 repositories were read.');
      },
    });
    await flush();
    expect(manager.get('default', 'github')).toMatchObject({
      state: 'done',
      truncated: true,
      notes: ['Only 300 repositories were read.'],
    });
  });

  it('stops a scan that takes too long and fails it', async () => {
    const manager = createScanJobManager({ newId, timeoutMs: 10 });
    let aborted = false;
    manager.start({
      spaceId: 'default',
      source: 'github',
      connectorId: 'gh',
      run: (progress) =>
        new Promise<void>(() => {
          progress.signal.addEventListener('abort', () => {
            aborted = true;
          });
        }),
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(aborted).toBe(true);
    expect(manager.get('default', 'github')).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('took too long'),
    });
  });

  it('drops a finished status after the retention time', async () => {
    let time = new Date('2026-01-01T00:00:00Z');
    const manager = createScanJobManager({ newId, now: () => time, retentionMs: 1000 });
    manager.start({ spaceId: 'default', source: 'github', connectorId: 'gh', run: async () => {} });
    await flush();
    expect(manager.get('default', 'github')).toBeDefined();
    time = new Date('2026-01-01T00:00:05Z');
    expect(manager.get('default', 'github')).toBeUndefined();
  });
});
