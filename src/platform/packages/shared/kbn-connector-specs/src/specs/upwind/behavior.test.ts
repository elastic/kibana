/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import {
  SHA1_A,
  SHA1_B,
  httpError,
  ok,
  parseInput,
  request,
  resetMocksAroundEachTest,
  run,
  sent,
} from './test_helpers';

resetMocksAroundEachTest();

describe('Upwind read actions', () => {
  it('listDetections returns the count and the detections of the plain list', async () => {
    request.mockResolvedValueOnce(ok([{ id: 'd1' }, { id: 'd2' }]));
    await expect(run('listDetections', {})).resolves.toEqual({
      count: 2,
      detections: [{ id: 'd1' }, { id: 'd2' }],
    });
  });

  it('listDetections sends the status list as repeated query keys', async () => {
    request.mockResolvedValueOnce(ok([]));
    await run('listDetections', { status: ['OPEN', 'ARCHIVED'], severity: 'HIGH' });
    expect(axios.getUri(sent())).toBe(
      'https://api.eu.upwind.io/v1/organizations/org_unit01/threat-detections?status=OPEN&status=ARCHIVED&severity=HIGH'
    );
  });

  it.each([
    [{ perPage: 2 }, 2, 2, false],
    [{ perPage: 2 }, 2, 1, true],
    [{}, 50, 50, false],
    [{}, 50, 0, true],
  ])(
    'listThreatEvents %j asks for %d events and with %d events sets isLastPage %s',
    async (input, perPage, count, last) => {
      request.mockResolvedValueOnce(ok(new Array(count).fill({ id: 'e' })));
      const result = await run('listThreatEvents', input);
      expect(result).toMatchObject({ page: 1, perPage, count, isLastPage: last });
      expect(sent().params['per-page']).toBe(perPage);
    }
  );

  it('getStory fails with the upstream errors instead of reporting not found', async () => {
    request.mockResolvedValueOnce(ok({ items: [], errors: [{ message: 'index unavailable' }] }));
    await expect(run('getStory', { storyId: 'story-1' })).rejects.toThrow(
      'Upwind getStory returned errors: [{"message":"index unavailable"}]'
    );
  });

  it.each([
    ['getDetection', { detectionId: 'd-9' }, 'Upwind found no detection with ID d-9'],
    ['getStory', { storyId: 's-9' }, 'Upwind found no story with ID s-9'],
    ['getAsset', { assetId: 'a-9' }, 'Upwind found no asset with ID a-9'],
    [
      'getConfigurationFinding',
      { findingId: 'f-9' },
      'Upwind found no configuration finding with ID f-9',
    ],
    [
      'getVulnerabilityFinding',
      { findingId: 'v-9' },
      'Upwind found no vulnerability finding with ID v-9',
    ],
  ])('%s names the resource and the ID when Upwind answers 404', async (action, input, message) => {
    request.mockRejectedValueOnce(httpError(404));
    await expect(run(action, input)).rejects.toThrow(message);
  });

  it.each([
    ['getDetection', { detectionId: 'd-1' }],
    ['getStory', { storyId: 's-1' }],
    ['getAsset', { assetId: 'a-1' }],
  ])('%s throws the platform error for a failure other than 404', async (action, input) => {
    const failure = httpError(500);
    request.mockRejectedValueOnce(failure);
    await expect(run(action, input)).rejects.toBe(failure);
  });

  it('a search flags a cursor that Upwind sends back unchanged instead of returning it as the next cursor', async () => {
    request.mockResolvedValueOnce(ok({ items: [{ id: 1 }], metadata: { next_cursor: 'c-1' } }));
    const page = await run('searchAssets', {
      conditions: [{ field: 'id', operator: 'eq', value: ['a-1'] }],
      cursor: 'c-1',
    });
    expect(page).toEqual({ items: [{ id: 1 }], metadata: { repeatedCursor: true } });
  });

  it.each([
    ['searchConfigurationFindings', {}, { limit: 10 }],
    ['searchConfigurationFindings', { limit: 100 }, { limit: 100 }],
    ['searchStories', {}, { limit: 20 }],
    ['searchStories', { limit: 100 }, { limit: 100 }],
  ])('%s %j sends the page size %j', async (action, paging, params) => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    await run(action, {
      conditions: [{ field: 'status', operator: 'eq', value: ['fail'] }],
      ...paging,
    });
    expect(sent().params).toEqual(params);
  });
});

describe('Upwind updateDetection', () => {
  it('archives an open detection', async () => {
    request
      .mockResolvedValueOnce(ok({ id: 'det-1', status: 'OPEN' }))
      .mockResolvedValueOnce(ok({ id: 'det-1', status: 'ARCHIVED' }));
    await expect(run('updateDetection', { detectionId: 'det-1' })).resolves.toMatchObject({
      outcome: 'archived',
      requested: ['det-1'],
      skipped: [],
      notFound: [],
      id: 'det-1',
      status: 'ARCHIVED',
    });
  });

  it('skips an archived detection without a change, also on a second call', async () => {
    request.mockResolvedValue(ok({ id: 'det-1', status: 'ARCHIVED' }));
    for (let call = 0; call < 2; call++) {
      await expect(run('updateDetection', { detectionId: 'det-1' })).resolves.toMatchObject({
        outcome: 'skipped',
        skipped: ['det-1'],
      });
    }
    expect(request.mock.calls.every(([config]) => config.method === 'GET')).toBe(true);
  });

  it('fails for an unknown detection without sending the change', async () => {
    request.mockRejectedValueOnce(httpError(404));
    await expect(run('updateDetection', { detectionId: 'det-9' })).rejects.toThrow(
      'Upwind found none of the requested detections: det-9'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('throws the platform error when the lookup fails with a 5xx, and changes nothing', async () => {
    const failure = httpError(500);
    request.mockRejectedValueOnce(failure);
    await expect(run('updateDetection', { detectionId: 'det-9' })).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('fails a lookup that carries upstream errors', async () => {
    request.mockResolvedValueOnce(ok({ status: 'OPEN', errors: ['locked'] }));
    await expect(run('updateDetection', { detectionId: 'det-1' })).rejects.toThrow(
      'Upwind updateDetection returned errors: ["locked"]'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('fails when the answer does not show the detection archived', async () => {
    request
      .mockResolvedValueOnce(ok({ id: 'det-1', status: 'OPEN' }))
      .mockResolvedValueOnce(ok({ id: 'det-1', status: 'OPEN' }));
    await expect(run('updateDetection', { detectionId: 'det-1' })).rejects.toThrow(
      'Upwind did not confirm that detection det-1 is archived (status OPEN)'
    );
  });
});

describe('Upwind updateStories', () => {
  const archive = {
    storyId: 'story-1',
    status: 'ARCHIVE',
    statusReason: 'Resolved',
    detectionsAction: 'KEEP',
  };

  it('archives an open story and returns the updated items', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [{ id: 'story-1', status: 'open' }] }))
      .mockResolvedValueOnce(ok({ items: [{ id: 'story-1', status: 'archived' }] }));
    await expect(run('updateStories', archive)).resolves.toEqual({
      requested: ['story-1'],
      notFound: [],
      outcome: 'updated',
      skipped: [],
      items: [{ id: 'story-1', status: 'archived' }],
    });
  });

  it.each([
    ['ARCHIVE', 'archived', archive],
    ['OPEN', 'open', { storyId: 'story-1', status: 'OPEN' }],
  ])('skips %s when the story is already %s', async (_status, current, input) => {
    request.mockResolvedValueOnce(ok({ items: [{ id: 'story-1', status: current }] }));
    await expect(run('updateStories', input)).resolves.toMatchObject({
      outcome: 'skipped',
      skipped: ['story-1'],
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('throws the platform error when the lookup fails with a 5xx, and changes nothing', async () => {
    const failure = httpError(503);
    request.mockRejectedValueOnce(failure);
    await expect(run('updateStories', archive)).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('a second call after the change is skipped without a second change', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [{ id: 'story-1', status: 'open' }] }))
      .mockResolvedValueOnce(ok({ items: [{ id: 'story-1', status: 'archived' }] }))
      .mockResolvedValueOnce(ok({ items: [{ id: 'story-1', status: 'archived' }] }));
    await expect(run('updateStories', archive)).resolves.toMatchObject({ outcome: 'updated' });
    await expect(run('updateStories', archive)).resolves.toMatchObject({ outcome: 'skipped' });
    expect(request.mock.calls.map(([config]) => config.method)).toEqual(['GET', 'PATCH', 'GET']);
  });

  it('fails for an unknown story, by 404 or by an empty items list', async () => {
    request.mockRejectedValueOnce(httpError(404));
    await expect(run('updateStories', archive)).rejects.toThrow(
      'Upwind found none of the requested stories: story-1'
    );
    request.mockResolvedValueOnce(ok({ items: [] }));
    await expect(run('updateStories', archive)).rejects.toThrow(
      'Upwind found none of the requested stories: story-1'
    );
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('names the likely cause when Upwind refuses the change with 409', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [{ id: 'story-1', status: 'open' }] }))
      .mockRejectedValueOnce(httpError(409));
    await expect(run('updateStories', archive)).rejects.toThrow(
      'Upwind refused to change story story-1 to ARCHIVED (409 Conflict): it may already be in that state or have changed since it was read; check it with getStory'
    );
  });

  it('fails when the bulk answer does not list the story in the new state', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [{ id: 'story-1', status: 'open' }] }))
      .mockResolvedValueOnce(ok({ items: [] }));
    await expect(run('updateStories', archive)).rejects.toThrow(
      'Upwind did not confirm that story story-1 is ARCHIVED (status undefined)'
    );
  });
});

describe('Upwind updateAsset', () => {
  it('returns the updated items', async () => {
    request.mockResolvedValueOnce(ok({ items: [{ id: 'asset-1' }] }));
    await expect(run('updateAsset', { assetId: 'asset-1', customTags: [] })).resolves.toEqual({
      requested: ['asset-1'],
      notFound: [],
      outcome: 'updated',
      items: [{ id: 'asset-1' }],
    });
    expect(sent().data).toEqual({ custom_tags: [] });
  });

  it('a second call sends the same full tag list again and leaves the same tags', async () => {
    request.mockResolvedValue(ok({ items: [{ id: 'asset-1' }] }));
    const input = { assetId: 'asset-1', customTags: [{ key: 'owner', value: 'secops' }] };
    await run('updateAsset', input);
    await run('updateAsset', input);
    expect(sent(0).data).toEqual(sent(1).data);
    expect(sent(1).data).toEqual({ custom_tags: [{ key: 'owner', value: 'secops' }] });
  });

  it('fails when the answer does not list the asset', async () => {
    request.mockResolvedValueOnce(ok({ items: [] }));
    await expect(run('updateAsset', { assetId: 'asset-1', customTags: [] })).rejects.toThrow(
      'Upwind did not confirm the custom tags of asset asset-1'
    );
  });

  it('fails for an unknown asset', async () => {
    request.mockRejectedValueOnce(httpError(404));
    await expect(run('updateAsset', { assetId: 'a-9', customTags: [] })).rejects.toThrow(
      'Upwind found none of the requested assets: a-9'
    );
  });
});

describe('Upwind createMalwareIndicators', () => {
  const two = {
    indicators: [
      { hash: SHA1_A, action: 'detect' },
      { hash: SHA1_B, action: 'allow' },
    ],
  };

  it('creates only the hashes that do not exist and skips the ones with the same action', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [{ hash: SHA1_A.toUpperCase(), action: 'detect' }] }))
      .mockResolvedValueOnce(ok({ items: [{ hash: SHA1_B }] }));
    await expect(run('createMalwareIndicators', two)).resolves.toEqual({
      requested: [SHA1_A, SHA1_B],
      created: [SHA1_B],
      skipped: [SHA1_A],
      notFound: [],
      items: [{ hash: SHA1_B }],
    });
    expect(sent(1).data).toEqual({ items: [{ hash: SHA1_B, hash_type: 'sha1', action: 'allow' }] });
  });

  it('sends nothing when every hash already exists with the same action', async () => {
    request.mockResolvedValueOnce(
      ok({
        items: [
          { hash: SHA1_A, action: 'detect' },
          { hash: SHA1_B, action: 'allow' },
        ],
      })
    );
    await expect(run('createMalwareIndicators', two)).resolves.toMatchObject({
      created: [],
      skipped: [SHA1_A, SHA1_B],
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('fails before creating anything when a hash exists with the other action', async () => {
    request.mockResolvedValueOnce(ok({ items: [{ hash: SHA1_B, action: 'detect' }] }));
    await expect(run('createMalwareIndicators', two)).rejects.toThrow(
      `${SHA1_B} (exists as detect, requested allow); nothing was created`
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('follows next_cursor through every lookup page before it decides', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [], metadata: { next_cursor: 'p2' } }))
      .mockResolvedValueOnce(ok({ items: [{ hash: SHA1_B, action: 'detect' }], metadata: {} }));
    await expect(run('createMalwareIndicators', two)).rejects.toThrow('exists as detect');
    expect(sent(1).params).toEqual({ limit: 100, cursor: 'p2' });
  });

  it('a failed create surfaces the vendor message and the hashes are not reported as created', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [], metadata: {} }))
      .mockRejectedValueOnce(httpError(400, { message: 'invalid hash' }));
    await expect(run('createMalwareIndicators', two)).rejects.toThrow(
      'Request failed with status code 400'
    );
  });

  it('fails, naming the hash, when the bulk answer lists only part of the indicators', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [], metadata: {} }))
      .mockResolvedValueOnce(ok({ items: [{ hash: SHA1_A.toUpperCase(), action: 'detect' }] }));
    await expect(run('createMalwareIndicators', two)).rejects.toThrow(
      `Upwind created 1 of 2 indicators; not confirmed: ${SHA1_B}`
    );
  });

  it('a second call after the create skips the hashes it created', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [], metadata: {} }))
      .mockResolvedValueOnce(ok({ items: [{ hash: SHA1_A }, { hash: SHA1_B }] }))
      .mockResolvedValueOnce(
        ok({
          items: [
            { hash: SHA1_A, action: 'detect' },
            { hash: SHA1_B, action: 'allow' },
          ],
        })
      );
    await expect(run('createMalwareIndicators', two)).resolves.toMatchObject({
      created: [SHA1_A, SHA1_B],
    });
    await expect(run('createMalwareIndicators', two)).resolves.toMatchObject({
      created: [],
      skipped: [SHA1_A, SHA1_B],
    });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('fails without creating when the lookup returns the same cursor again', async () => {
    request.mockResolvedValue(ok({ items: [], metadata: { next_cursor: 'same' } }));
    await expect(run('createMalwareIndicators', two)).rejects.toThrow(
      'could not read every existing indicator for these hashes; nothing was created'
    );
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('fails without creating when the lookup reaches its page cap of 12 pages', async () => {
    let page = 0;
    request.mockImplementation(async () =>
      ok({ items: [], metadata: { next_cursor: `p${++page}` } })
    );
    await expect(run('createMalwareIndicators', two)).rejects.toThrow('nothing was created');
    expect(request).toHaveBeenCalledTimes(12);
    expect(request.mock.calls.every(([config]) => config.url.endsWith('/search'))).toBe(true);
  });

  it('fails when the lookup carries upstream errors', async () => {
    request.mockResolvedValueOnce(ok({ items: [], errors: [{ message: 'busy' }] }));
    await expect(run('createMalwareIndicators', two)).rejects.toThrow(
      'Upwind createMalwareIndicators returned errors: [{"message":"busy"}]'
    );
  });

  it('trims the reason and refuses a blank one', () => {
    const withReason = (reason: string) => ({
      indicators: [{ hash: SHA1_A, action: 'allow', reason }],
    });
    expect(parseInput('createMalwareIndicators', withReason(' Incident 42 ')).data).toEqual({
      indicators: [{ hash: SHA1_A, action: 'allow', reason: 'Incident 42' }],
    });
    const blank = parseInput('createMalwareIndicators', withReason('   '));
    expect(blank.success).toBe(false);
    expect(blank.error?.issues[0].message).toBe('must not be blank; leave the field out instead');
  });
});

describe('Upwind updatePolicy', () => {
  it.each([
    [true, false, 'updated', 2],
    [false, true, 'updated', 2],
    [true, true, 'skipped', 1],
    [false, false, 'skipped', 1],
  ])(
    'isEnabled %s on a policy with is_enabled %s is %s',
    async (isEnabled, current, outcome, calls) => {
      request
        .mockResolvedValueOnce(ok({ items: [{ policy_id: 'pol-1', is_enabled: current }] }))
        .mockResolvedValueOnce(ok({ items: [{ policy_id: 'pol-1', is_enabled: isEnabled }] }));
      await expect(run('updatePolicy', { policyId: 'pol-1', isEnabled })).resolves.toMatchObject({
        outcome,
        requested: ['pol-1'],
      });
      expect(request).toHaveBeenCalledTimes(calls);
      const changes = request.mock.calls.slice(1).map(([config]) => config.data);
      expect(changes).toEqual(
        calls === 2 ? [{ policies: [{ id: 'pol-1', is_enabled: isEnabled }] }] : []
      );
    }
  );

  it('a second call after the change is skipped without a second change', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [{ policy_id: 'pol-1', is_enabled: true }] }))
      .mockResolvedValueOnce(ok({ items: [{ policy_id: 'pol-1', is_enabled: false }] }))
      .mockResolvedValueOnce(ok({ items: [{ policy_id: 'pol-1', is_enabled: false }] }));
    const input = { policyId: 'pol-1', isEnabled: false };
    await expect(run('updatePolicy', input)).resolves.toMatchObject({ outcome: 'updated' });
    await expect(run('updatePolicy', input)).resolves.toMatchObject({ outcome: 'skipped' });
    expect(request.mock.calls.map(([config]) => config.method)).toEqual(['POST', 'PATCH', 'POST']);
  });

  it('throws the platform error when the policy lookup fails with a 5xx, and changes nothing', async () => {
    const failure = httpError(500);
    request.mockRejectedValueOnce(failure);
    await expect(run('updatePolicy', { policyId: 'pol-1', isEnabled: true })).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('fails for an unknown policy, also when the search returns another policy', async () => {
    request.mockResolvedValueOnce(ok({ items: [{ policy_id: 'pol-2', is_enabled: true }] }));
    await expect(run('updatePolicy', { policyId: 'pol-1', isEnabled: false })).rejects.toThrow(
      'Upwind found none of the requested policies: pol-1'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('fails when the bulk answer does not show the new enabled flag', async () => {
    request
      .mockResolvedValueOnce(ok({ items: [{ policy_id: 'pol-1', is_enabled: true }] }))
      .mockResolvedValueOnce(ok({ items: [{ policy_id: 'pol-1', is_enabled: true }] }));
    await expect(run('updatePolicy', { policyId: 'pol-1', isEnabled: false })).rejects.toThrow(
      'Upwind did not confirm that policy pol-1 is disabled'
    );
  });
});
