/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  API,
  BIG_ID,
  httpError,
  inputError,
  mockClient,
  ok,
  parse,
  run,
  sent,
  SHA256,
} from './test_helpers';

describe('createRuleset', () => {
  it('posts name, yara and description and returns the new id as a string', async () => {
    const ruleset = { id: BIG_ID, name: 'polyswarm-e2e-1', yara: 'rule a { condition: true }' };
    mockClient.request.mockResolvedValueOnce(ok(ruleset));
    await expect(
      run('createRuleset', { name: 'polyswarm-e2e-1', yara: ruleset.yara, description: 'd' })
    ).resolves.toEqual({ rulesetId: BIG_ID, result: ruleset });
    expect(sent()).toEqual([
      {
        method: 'POST',
        url: `${API}/hunt/rule`,
        data: { name: 'polyswarm-e2e-1', yara: ruleset.yara, description: 'd' },
      },
    ]);
  });

  it('requires a name and YARA text and rejects unknown inputs', () => {
    expect(parse('createRuleset', { name: 'n' }).success).toBe(false);
    expect(parse('createRuleset', { name: ' ', yara: 'rule' }).success).toBe(false);
    expect(parse('createRuleset', { name: 'n', yara: 'rule', rules: 'x' }).success).toBe(false);
  });
});

describe('getRuleset', () => {
  it('reads the ruleset by id', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: BIG_ID, livescan_id: null }));
    await expect(run('getRuleset', { rulesetId: BIG_ID })).resolves.toEqual({
      id: BIG_ID,
      livescan_id: null,
    });
    expect(sent()).toEqual([{ method: 'GET', url: `${API}/hunt/rule`, params: { id: BIG_ID } }]);
  });
});

describe('listRulesets', () => {
  it('sends the filters, favorites_only only when true, and returns one page', async () => {
    mockClient.request.mockResolvedValue(ok([{ id: BIG_ID }], { has_more: true, offset: 'o2' }));
    await expect(
      run('listRulesets', { name: 'e2e', status: 'active', favoritesOnly: true, limit: 1 })
    ).resolves.toEqual({ rulesets: [{ id: BIG_ID }], hasMore: true, offset: 'o2' });
    await run('listRulesets', { favoritesOnly: false, offset: 'o2' });
    expect(sent().map(({ params }) => params)).toEqual([
      { name: 'e2e', status: 'active', favorites_only: 1, limit: 1 },
      { offset: 'o2', limit: 25 },
    ]);
    expect(sent()[1].params).not.toHaveProperty('favorites_only', 0);
    expect(parse('listRulesets', { status: 'inactive' }).success).toBe(false);
  });
});

describe('updateRuleset', () => {
  it('sends only the fields given, with the id in the query', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: BIG_ID, description: 'new' }));
    await expect(run('updateRuleset', { rulesetId: BIG_ID, description: 'new' })).resolves.toEqual({
      rulesetId: BIG_ID,
      result: { id: BIG_ID, description: 'new' },
    });
    expect(sent()[0]).toMatchObject({
      method: 'PUT',
      url: `${API}/hunt/rule`,
      params: { id: BIG_ID },
    });
    expect(JSON.stringify(sent()[0].data)).toBe('{"description":"new"}');
  });

  it('fails on a 200 answer that carries an error, so no ruleset is reported as updated', async () => {
    mockClient.request.mockResolvedValueOnce({
      data: { status: 'error', errors: 'The rule was rejected' },
    });
    await expect(run('updateRuleset', { rulesetId: BIG_ID, description: 'new' })).rejects.toThrow(
      'updateRuleset: PolySwarm answered with an error: The rule was rejected'
    );
  });

  it('needs at least one field to change', () => {
    expect(inputError('updateRuleset', { rulesetId: '1' })).toBe(
      'Give at least one of name, yara or description'
    );
  });
});

describe('deleteRuleset', () => {
  it('deletes by id and throws a 404 unchanged', async () => {
    const error = httpError(404);
    mockClient.request.mockResolvedValueOnce(ok({ id: BIG_ID })).mockRejectedValueOnce(error);
    await expect(run('deleteRuleset', { rulesetId: BIG_ID })).resolves.toEqual({
      rulesetId: BIG_ID,
      result: { id: BIG_ID },
    });
    await expect(run('deleteRuleset', { rulesetId: BIG_ID })).rejects.toBe(error);
    expect(sent()[0]).toEqual({
      method: 'DELETE',
      url: `${API}/hunt/rule`,
      params: { id: BIG_ID },
    });
  });
});

describe('startLiveHunt and stopLiveHunt', () => {
  it('sends rule_id as a string and returns the livescan_id', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: BIG_ID, livescan_id: '99' }));
    await expect(run('startLiveHunt', { rulesetId: BIG_ID })).resolves.toEqual({
      rulesetId: BIG_ID,
      liveHuntId: '99',
      result: { id: BIG_ID, livescan_id: '99' },
    });
    expect(sent()).toEqual([
      {
        method: 'POST',
        url: `${API}/hunt/rule/live`,
        data: { rule_id: BIG_ID },
      },
    ]);
  });

  it('stops with a DELETE that carries rule_id as a string', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: BIG_ID, livescan_id: null }));
    await expect(run('stopLiveHunt', { rulesetId: '007' })).resolves.toEqual({
      rulesetId: '007',
      result: { id: BIG_ID, livescan_id: null },
    });
    expect(sent()).toEqual([
      {
        method: 'DELETE',
        url: `${API}/hunt/rule/live`,
        data: { rule_id: '007' },
      },
    ]);
  });
});

describe('getLiveHuntResults', () => {
  it('maps the filters to the PolySwarm query names', async () => {
    mockClient.request.mockResolvedValueOnce(
      ok([{ id: '5', sha256: SHA256 }], { has_more: false })
    );
    await expect(
      run('getLiveHuntResults', {
        liveHuntId: '99',
        since: 0,
        family: 'Emotet',
        limit: 10,
      })
    ).resolves.toEqual({ results: [{ id: '5', sha256: SHA256 }], hasMore: false, offset: null });
    expect(sent()[0]).toEqual({
      method: 'GET',
      url: `${API}/hunt/live/list`,
      params: {
        livescan_id: '99',
        since: 0,
        family: 'Emotet',
        limit: 10,
      },
    });
    expect(parse('getLiveHuntResults', { since: -1 }).success).toBe(false);
  });

  it('has no PolyScore bounds (PolySwarm ignores them) and asks for 25 rows when no limit is set', async () => {
    mockClient.request.mockResolvedValueOnce(ok([]));
    expect(parse('getLiveHuntResults', { polyscoreLower: 0.5, polyscoreUpper: 0.9 }).data).toEqual(
      {}
    );
    await run('getLiveHuntResults', {});
    expect(sent()[0].params).toEqual({ limit: 25 });
  });
});

describe('deleteLiveFeed', () => {
  it('sends the result ids as strings in a DELETE body', async () => {
    mockClient.request.mockResolvedValueOnce(ok(null));
    await expect(run('deleteLiveFeed', { resultIds: ['5', BIG_ID] })).resolves.toEqual({
      resultIds: ['5', BIG_ID],
      result: null,
    });
    expect(sent()).toEqual([
      { method: 'DELETE', url: `${API}/hunt/live/list`, data: { result_ids: ['5', BIG_ID] } },
    ]);
    expect(parse('deleteLiveFeed', { resultIds: [] }).success).toBe(false);
    expect(parse('deleteLiveFeed', { resultIds: ['x'] }).success).toBe(false);
  });
});

describe('historical hunts', () => {
  it('starts a hunt with a string rule_id and a numeric window_days only when set', async () => {
    mockClient.request.mockResolvedValue(ok({ id: '123', status: 'PENDING' }));
    await expect(
      run('startHistoricalHunt', { rulesetId: BIG_ID, windowDays: '30' })
    ).resolves.toEqual({ huntId: '123', result: { id: '123', status: 'PENDING' } });
    await run('startHistoricalHunt', { rulesetId: '1' });
    expect(sent().map(({ data }) => JSON.stringify(data))).toEqual([
      `{"rule_id":"${BIG_ID}","window_days":30}`,
      '{"rule_id":"1"}',
    ]);
    expect(sent()[0]).toMatchObject({ method: 'POST', url: `${API}/hunt/historical` });
    expect(parse('startHistoricalHunt', { rulesetId: '1', windowDays: '45' }).success).toBe(false);
  });

  it.each([30, 60, 90, 180])('sends the %i day window as a number', async (days) => {
    mockClient.request.mockResolvedValue(ok({ id: '1', status: 'PENDING' }));
    await run('startHistoricalHunt', { rulesetId: '1', windowDays: String(days) });
    expect(sent()[0].data).toEqual({ rule_id: '1', window_days: days });
  });

  it('reads a hunt and its results', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok({ id: '123', status: 'SUCCESS', window_days: null }))
      .mockResolvedValueOnce(ok([{ id: '1', sha256: SHA256 }], { has_more: true, offset: 'n' }));
    await expect(run('getHistoricalHunt', { huntId: '123' })).resolves.toEqual({
      id: '123',
      status: 'SUCCESS',
      window_days: null,
    });
    await expect(
      run('getHistoricalHuntResults', { huntId: '123', ruleName: 'r1', polyscoreLower: 0 })
    ).resolves.toEqual({ results: [{ id: '1', sha256: SHA256 }], hasMore: true, offset: 'n' });
    expect(sent()).toEqual([
      { method: 'GET', url: `${API}/hunt/historical`, params: { id: '123' } },
      {
        method: 'GET',
        url: `${API}/hunt/historical/results/list`,
        params: { id: '123', 'rule-name': 'r1', 'polyscore-lower': 0, limit: 25 },
      },
    ]);
  });
});

describe('repeat and already-in-state calls', () => {
  it('updateRuleset with the values the ruleset already has returns the ruleset unchanged', async () => {
    const ruleset = { id: BIG_ID, name: 'n', description: 'd' };
    mockClient.request.mockResolvedValue(ok(ruleset));
    for (let i = 0; i < 2; i++) {
      await expect(
        run('updateRuleset', { rulesetId: BIG_ID, name: 'n', description: 'd' })
      ).resolves.toEqual({
        rulesetId: BIG_ID,
        result: ruleset,
      });
    }
    expect(mockClient.request).toHaveBeenCalledTimes(2);
  });

  it('startLiveHunt on a ruleset that already runs live returns the PolySwarm answer again', async () => {
    mockClient.request.mockResolvedValue(ok({ id: BIG_ID, livescan_id: '99' }));
    const first = await run('startLiveHunt', { rulesetId: BIG_ID });
    await expect(run('startLiveHunt', { rulesetId: BIG_ID })).resolves.toEqual(first);
  });

  it('stopLiveHunt on a ruleset with no running hunt returns the PolySwarm answer, and its refusal unchanged', async () => {
    const refusal = httpError(400, { status: 'error', errors: 'no live hunt' });
    mockClient.request
      .mockResolvedValueOnce(ok({ id: BIG_ID, livescan_id: null }))
      .mockRejectedValueOnce(refusal);
    await expect(run('stopLiveHunt', { rulesetId: BIG_ID })).resolves.toEqual({
      rulesetId: BIG_ID,
      result: { id: BIG_ID, livescan_id: null },
    });
    await expect(run('stopLiveHunt', { rulesetId: BIG_ID })).rejects.toBe(refusal);
  });

  it('deleteLiveFeed returns the PolySwarm answer for ids already deleted, and its 404 for unknown ids unchanged', async () => {
    const unknown = httpError(404);
    mockClient.request.mockResolvedValueOnce(ok([])).mockRejectedValueOnce(unknown);
    await expect(run('deleteLiveFeed', { resultIds: ['5'] })).resolves.toEqual({
      resultIds: ['5'],
      result: [],
    });
    await expect(run('deleteLiveFeed', { resultIds: ['404404'] })).rejects.toBe(unknown);
    expect(mockClient.request).toHaveBeenCalledTimes(2);
  });

  it('deleteLiveFeed passes a partial answer of PolySwarm through in result', async () => {
    const partial = { deleted: ['5'], errors: [{ id: '6', error: 'not found' }] };
    mockClient.request.mockResolvedValueOnce(ok(partial));
    await expect(run('deleteLiveFeed', { resultIds: ['5', '6'] })).resolves.toEqual({
      resultIds: ['5', '6'],
      result: partial,
    });
  });

  it('startHistoricalHunt called twice starts two hunts with their own ids', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok({ id: '1' }))
      .mockResolvedValueOnce(ok({ id: '2' }));
    const first = await run('startHistoricalHunt', { rulesetId: '1' });
    const second = await run('startHistoricalHunt', { rulesetId: '1' });
    expect([first, second]).toMatchObject([{ huntId: '1' }, { huntId: '2' }]);
  });
});

describe('answers without the started id or the list', () => {
  it.each([
    ['createRuleset', { name: 'n', yara: 'rule a { condition: true }' }, 'ruleset id'],
    ['startLiveHunt', { rulesetId: '1' }, 'live hunt id (livescan_id)'],
    ['startHistoricalHunt', { rulesetId: '1' }, 'historical hunt id'],
  ])('%s fails instead of returning a null id', async (name, input, id) => {
    mockClient.request
      .mockResolvedValueOnce(ok(null))
      .mockResolvedValueOnce(ok({ id: 'abc', livescan_id: null }));
    for (let i = 0; i < 2; i++) {
      await expect(run(name, input)).rejects.toThrow(`${name}: PolySwarm did not return the ${id}`);
    }
  });

  it.each([
    ['listRulesets', {}],
    ['getLiveHuntResults', {}],
    ['getHistoricalHuntResults', { huntId: '1' }],
  ])('%s keeps an empty list and fails on an answer without the list', async (name, input) => {
    mockClient.request
      .mockResolvedValueOnce(ok([]))
      .mockResolvedValueOnce(ok({ id: '1' }))
      .mockResolvedValueOnce({ data: '<html>' });
    await expect(run(name, input)).resolves.toMatchObject({ hasMore: false, offset: null });
    for (let i = 0; i < 2; i++) {
      await expect(run(name, input)).rejects.toThrow(
        `${name}: PolySwarm answered without the list of results`
      );
    }
  });

  it.each([
    ['listRulesets', {}, 'rulesets'],
    ['getLiveHuntResults', {}, 'results'],
    ['getHistoricalHuntResults', { huntId: '1' }, 'results'],
  ])('%s treats an empty answer as the empty list', async (name, input, key) => {
    for (const data of [undefined, null, '', {}, []]) {
      mockClient.request.mockResolvedValueOnce({ data });
      await expect(run(name, input)).resolves.toEqual({ [key]: [], hasMore: false, offset: null });
    }
  });
});
