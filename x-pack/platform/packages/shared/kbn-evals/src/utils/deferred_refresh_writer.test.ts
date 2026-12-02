/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDeferredRefreshWriter } from './deferred_refresh_writer';

describe('createDeferredRefreshWriter', () => {
  it('writes nothing until a second item arrives or the writer is flushed', async () => {
    const writeItem = jest.fn().mockResolvedValue(undefined);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await writer.write('a');

    expect(writeItem).not.toHaveBeenCalled();
  });

  it('writes earlier items without a refresh wait and only the last one with it', async () => {
    const writeItem = jest.fn().mockResolvedValue(undefined);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await writer.write('a');
    await writer.write('b');
    await writer.write('c');
    await writer.flush();

    expect(writeItem.mock.calls).toEqual([
      ['a', { waitForRefresh: false }],
      ['b', { waitForRefresh: false }],
      ['c', { waitForRefresh: true }],
    ]);
  });

  it('writes every item exactly once when writes overlap', async () => {
    const writeItem = jest.fn().mockResolvedValue(undefined);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await Promise.all(['a', 'b', 'c', 'd'].map((item) => writer.write(item)));
    await writer.flush();

    const writtenItems = writeItem.mock.calls.map(([item]) => item).sort();
    expect(writtenItems).toEqual(['a', 'b', 'c', 'd']);
    expect(writeItem.mock.calls.filter(([, { waitForRefresh }]) => waitForRefresh)).toHaveLength(1);
  });

  it('does nothing on flush when nothing was written', async () => {
    const writeItem = jest.fn().mockResolvedValue(undefined);
    const writer = createDeferredRefreshWriter<string>(writeItem);

    await writer.flush();
    await writer.write('a');
    await writer.flush();
    await writer.flush();

    expect(writeItem.mock.calls).toEqual([['a', { waitForRefresh: true }]]);
  });
});
