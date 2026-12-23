/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, mockClient, parse, run, sentGetUrl } from './test_helpers';

describe('Proofpoint TAP people actions', () => {
  it('listVeryAttackedPeople sends the window and one page and returns the body unchanged', async () => {
    const vap = { users: [], totalVapUsers: 0, interval: 'P30D', averageAttackIndex: 0 };
    mockClient.get.mockResolvedValue({ data: vap });

    const result = await run('listVeryAttackedPeople', { window: 30, size: 500, page: 3 });

    expect(sentGetUrl()).toBe(`${API}/v2/people/vap?window=30&size=500&page=3`);
    expect(result).toEqual(vap);
  });

  it('listVeryAttackedPeople sends size 100 when size is omitted and keeps an explicit 1000', async () => {
    mockClient.get.mockResolvedValue({ data: {} });

    await run('listVeryAttackedPeople', { window: 30 });
    expect(sentGetUrl()).toBe(`${API}/v2/people/vap?window=30&size=100`);

    mockClient.get.mockClear();
    await run('listVeryAttackedPeople', { window: 30, size: 1000 });
    expect(sentGetUrl()).toBe(`${API}/v2/people/vap?window=30&size=1000`);
  });

  it('listTopClickers returns threatStatistics as the vendor sends it', async () => {
    const clickers = {
      users: [{ identity: {}, threatStatistics: { clickCount: 4 } }],
      totalTopClickers: 1,
    };
    mockClient.get.mockResolvedValue({ data: clickers });

    const result = await run('listTopClickers', { window: 14 });

    expect(sentGetUrl()).toBe(`${API}/v2/people/top-clickers?window=14`);
    expect(result).toEqual(clickers);
  });

  it.each(['listVeryAttackedPeople', 'listTopClickers'])(
    '%s accepts only windows 14, 30 and 90',
    (name) => {
      expect(parse(name, { window: 14 }).success).toBe(true);
      expect(parse(name, { window: 30 }).success).toBe(true);
      expect(parse(name, { window: 90 }).success).toBe(true);
      expect(parse(name, { window: 7 }).success).toBe(false);
      expect(parse(name, {}).success).toBe(false);
      expect(parse(name, { window: 30, page: 0 }).success).toBe(false);
    }
  );

  it('listTopClickers caps size at 200', () => {
    expect(parse('listTopClickers', { window: 30, size: 200 }).success).toBe(true);
    expect(parse('listTopClickers', { window: 30, size: 201 }).success).toBe(false);
  });

  it('listTopClickers needs a size of at least 1', () => {
    expect(parse('listTopClickers', { window: 30, size: 1 }).success).toBe(true);
    expect(parse('listTopClickers', { window: 30, size: 0 }).success).toBe(false);
  });

  it('listVeryAttackedPeople caps size at 1000', () => {
    expect(parse('listVeryAttackedPeople', { window: 30, size: 1000 }).success).toBe(true);
    expect(parse('listVeryAttackedPeople', { window: 30, size: 1001 }).success).toBe(false);
  });

  it.each(['listVeryAttackedPeople', 'listTopClickers'])('%s caps page at 1000', (name) => {
    expect(parse(name, { window: 30, page: 1000 }).success).toBe(true);
    expect(parse(name, { window: 30, page: 1001 }).success).toBe(false);
  });

  it('throws a 429 with its status after one request', async () => {
    mockClient.get.mockRejectedValue(httpError(429));

    await expect(run('listVeryAttackedPeople', { window: 90 })).rejects.toMatchObject({
      response: { status: 429 },
    });
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });
});
