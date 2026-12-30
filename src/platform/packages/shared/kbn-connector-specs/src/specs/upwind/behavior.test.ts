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
  V1,
  V2,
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
    const failure = httpError(404);
    request.mockRejectedValueOnce(failure);
    await expect(run(action, input)).rejects.toBe(failure);
    expect(failure.message).toBe(message);
    expect(failure.response.status).toBe(404);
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
  it('archives with one PATCH and returns the vendor answer', async () => {
    const detection = { id: 'det-1', status: 'ARCHIVED', severity: 'HIGH' };
    request.mockResolvedValueOnce(ok(detection));
    await expect(run('updateDetection', { detectionId: 'det-1' })).resolves.toEqual(detection);
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({
      method: 'PATCH',
      url: `${V1}/threat-detections/det-1`,
      data: { status: 'ARCHIVED' },
    });
  });
});

describe('Upwind updateStories', () => {
  it.each([
    [
      {
        storyId: 'story-1',
        status: 'ARCHIVE',
        statusReason: 'Resolved',
        detectionsAction: 'KEEP',
      },
      { id: 'story-1', status: 'ARCHIVE', status_reason: 'Resolved', detections_action: 'KEEP' },
    ],
    [
      { storyId: 'story-1', status: 'OPEN' },
      { id: 'story-1', status: 'OPEN' },
    ],
  ])('sends %j as one PATCH and returns the vendor answer', async (input, item) => {
    const answer = { items: [{ id: 'story-1', status: 'archived' }] };
    request.mockResolvedValueOnce(ok(answer));
    await expect(run('updateStories', input)).resolves.toEqual(answer);
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ method: 'PATCH', url: `${V2}/threats/stories/bulk` });
    expect(sent().data).toStrictEqual({ items: [item] });
  });
});

describe('Upwind updateAsset', () => {
  it.each([[[]], [[{ key: 'owner', value: 'secops' }]]])(
    'sends the tag list %j as one PATCH and returns the vendor answer',
    async (customTags) => {
      const answer = { items: [{ id: 'asset-1', name: 'web-01' }] };
      request.mockResolvedValueOnce(ok(answer));
      await expect(run('updateAsset', { assetId: 'asset-1', customTags })).resolves.toEqual(answer);
      expect(request).toHaveBeenCalledTimes(1);
      expect(sent()).toMatchObject({ method: 'PATCH', url: `${V2}/inventory/assets/asset-1` });
      expect(sent().data).toStrictEqual({ custom_tags: customTags });
    }
  );
});

describe('Upwind createMalwareIndicators', () => {
  const two = {
    indicators: [
      { hash: SHA1_A, action: 'detect', reason: 'Incident 42' },
      { hash: SHA1_B, action: 'allow' },
    ],
  };

  it('creates with one POST and returns the vendor answer', async () => {
    const answer = { items: [{ id: 'ind-1', hash: SHA1_A }] };
    request.mockResolvedValueOnce(ok(answer));
    await expect(run('createMalwareIndicators', two)).resolves.toEqual(answer);
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${V2}/threats/management/indicators/malware/bulk`,
    });
    expect(sent().data).toStrictEqual({
      items: [
        { hash: SHA1_A, hash_type: 'sha1', action: 'detect', reason: 'Incident 42' },
        { hash: SHA1_B, hash_type: 'sha1', action: 'allow' },
      ],
    });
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
  it.each([true, false])(
    'sends isEnabled %s as one PATCH and returns the vendor answer',
    async (isEnabled) => {
      const answer = { items: [{ policy_id: 'pol-1', is_enabled: isEnabled }] };
      request.mockResolvedValueOnce(ok(answer));
      await expect(run('updatePolicy', { policyId: 'pol-1', isEnabled })).resolves.toEqual(answer);
      expect(request).toHaveBeenCalledTimes(1);
      expect(sent()).toMatchObject({ method: 'PATCH', url: `${V2}/threats/policies/bulk` });
      expect(sent().data).toEqual({ policies: [{ id: 'pol-1', is_enabled: isEnabled }] });
    }
  );
});

describe('Upwind write failures', () => {
  it.each([
    ['updateDetection', { detectionId: 'det-9' }, 404],
    ['updateStories', { storyId: 'story-1', status: 'OPEN' }, 409],
    ['updateAsset', { assetId: 'a-9', customTags: [] }, 404],
    ['createMalwareIndicators', { indicators: [{ hash: SHA1_A, action: 'allow' }] }, 409],
    ['updatePolicy', { policyId: 'pol-1', isEnabled: true }, 500],
  ])('%s %j throws the platform error of a %d after one request', async (action, input, status) => {
    const failure = httpError(status);
    request.mockRejectedValueOnce(failure);
    await expect(run(action, input)).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
