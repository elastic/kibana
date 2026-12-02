/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDeferredRefreshWriter } from './deferred_refresh_writer';

const createDeferred = () => {
  let resolve: (value: boolean) => void = () => {};
  const promise = new Promise<boolean>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

describe('createDeferredRefreshWriter', () => {
  it('writes nothing until a second item arrives or the writer is flushed', async () => {
    const writeItem = jest.fn().mockResolvedValue(true);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await writer.write('a');

    expect(writeItem).not.toHaveBeenCalled();
  });

  it('writes earlier items without a refresh wait and only the last one with it', async () => {
    const writeItem = jest.fn().mockResolvedValue(true);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await writer.write('a');
    await writer.write('b');
    await writer.write('c');

    await expect(writer.flush()).resolves.toBe(true);
    expect(writeItem.mock.calls).toEqual([
      ['a', { waitForRefresh: false }],
      ['b', { waitForRefresh: false }],
      ['c', { waitForRefresh: true }],
    ]);
  });

  it('writes every item exactly once when writes overlap', async () => {
    const writeItem = jest.fn().mockResolvedValue(true);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await Promise.all(['a', 'b', 'c', 'd'].map((item) => writer.write(item)));
    await writer.flush();

    const writtenItems = writeItem.mock.calls.map(([item]) => item).sort();
    expect(writtenItems).toEqual(['a', 'b', 'c', 'd']);
    expect(writeItem.mock.calls.filter(([, { waitForRefresh }]) => waitForRefresh)).toHaveLength(1);
  });

  it('keeps holding writes after a flush, so the writer can be flushed again', async () => {
    const writeItem = jest.fn().mockResolvedValue(true);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await writer.write('a');
    await writer.flush();
    await writer.write('b');
    await writer.write('c');
    await writer.flush();

    expect(writeItem.mock.calls).toEqual([
      ['a', { waitForRefresh: true }],
      ['b', { waitForRefresh: false }],
      ['c', { waitForRefresh: true }],
    ]);
  });

  it('does nothing on flush when nothing is held', async () => {
    const writeItem = jest.fn().mockResolvedValue(true);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await expect(writer.flush()).resolves.toBe(true);
    expect(writeItem).not.toHaveBeenCalled();
  });

  it('waits for writes still in flight before sending the refresh-waiting write', async () => {
    const inFlightWrite = createDeferred();
    const writeItem = jest
      .fn()
      .mockImplementationOnce(() => inFlightWrite.promise)
      .mockResolvedValue(true);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await writer.write('a');
    const writingA = writer.write('b');
    const flushing = writer.flush();
    await Promise.resolve();

    expect(writeItem.mock.calls).toEqual([['a', { waitForRefresh: false }]]);

    inFlightWrite.resolve(true);
    await Promise.all([writingA, flushing]);

    expect(writeItem.mock.calls).toEqual([
      ['a', { waitForRefresh: false }],
      ['b', { waitForRefresh: true }],
    ]);
  });

  it('does not resolve a flush before an overlapping flush has finished its refresh wait', async () => {
    const refreshWait = createDeferred();
    const writeItem = jest.fn().mockImplementationOnce(() => refreshWait.promise);
    const writer = createDeferredRefreshWriter<string>(writeItem);
    const events: string[] = [];

    await writer.write('a');
    const firstFlush = writer.flush().then(() => events.push('first'));
    const secondFlush = writer.flush().then(() => events.push('second'));
    await Promise.resolve();
    await Promise.resolve();

    expect(events).toEqual([]);

    refreshWait.resolve(true);
    await Promise.all([firstFlush, secondFlush]);

    expect(events).toEqual(['first', 'second']);
  });

  it('resolves the flush to false when the refresh-waiting write indexed nothing', async () => {
    const writeItem = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await writer.write('a');
    await writer.write('b');

    await expect(writer.flush()).resolves.toBe(false);
  });
});
