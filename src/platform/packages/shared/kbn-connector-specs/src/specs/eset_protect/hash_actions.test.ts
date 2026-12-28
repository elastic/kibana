/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { hashActions } from './hash_actions';
import {
  APPLICATION_CONTROL_API,
  DEVICE_UUID,
  EXECUTABLE_UUID,
  GROUP_UUID,
  HASH_BLOCKED,
  HASH_BLOCKED_ON_GROUP,
  makeCtx,
  makeRawCtx,
  PENDING_RESPONSE,
  RESPONSE_ID,
  run,
  SHA1,
  SHA256,
  SIGN_IN_PAGE,
} from './test_helpers';

describe('ESET PROTECT hash actions', () => {
  it.each([
    [
      { hash: SHA1, deviceUuid: DEVICE_UUID },
      { hashSha1: SHA1, blockingScope: { deviceUuid: DEVICE_UUID } },
      HASH_BLOCKED,
    ],
    [
      { hash: SHA256, deviceGroupUuid: GROUP_UUID },
      { hashSha256: SHA256, blockingScope: { deviceGroupUuid: GROUP_UUID } },
      HASH_BLOCKED_ON_GROUP,
    ],
  ])('blocks %j', async (input, body, answer) => {
    const { ctx, calls } = makeCtx(() => answer);
    await expect(run(hashActions, 'blockHash', ctx, input)).resolves.toEqual(answer);
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: `${APPLICATION_CONTROL_API}/v1/blocked-executables:blockHash`,
      }),
    ]);
    // The body as JSON, the way ESET receives it.
    expect(JSON.parse(JSON.stringify(calls[0].data))).toEqual(body);
  });

  it.each([
    ['blockHash', { hash: SHA1, deviceUuid: DEVICE_UUID }, 'executable.uuid'],
    ['unblockHash', { executableUuid: EXECUTABLE_UUID }, 'a JSON object'],
  ])('%s fails when a page answers in place of ESET', async (name, input, missing) => {
    const { ctx } = makeCtx(() => SIGN_IN_PAGE);
    await expect(run(hashActions, name, ctx, input)).rejects.toThrow(
      `ESET answered without ${missing}, so the change is not confirmed.`
    );
  });

  it('lists the blocked hashes', async () => {
    const answer = { executables: [HASH_BLOCKED.executable], nextPageToken: 'next' };
    const { ctx, calls } = makeCtx(() => answer);
    await expect(
      run(hashActions, 'listBlockedHashes', ctx, { pageToken: 'next' })
    ).resolves.toEqual(answer);
    expect(calls.map((call) => [call.method, axios.getUri(call)])).toEqual([
      ['GET', `${APPLICATION_CONTROL_API}/v1/blocked-executables?pageSize=20&pageToken=next`],
    ]);
  });

  it('unblocks a hash and returns the empty object that ESET sends', async () => {
    const { ctx, calls } = makeCtx(() => ({}));
    await expect(
      run(hashActions, 'unblockHash', ctx, { executableUuid: EXECUTABLE_UUID })
    ).resolves.toEqual({});
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'DELETE',
        url: `${APPLICATION_CONTROL_API}/v1/blocked-executables/${EXECUTABLE_UUID}:unblock`,
        data: undefined,
      }),
    ]);
  });

  it('returns the response ID of a pending unblock', async () => {
    const { ctx } = makeRawCtx(() => PENDING_RESPONSE);
    await expect(
      run(hashActions, 'unblockHash', ctx, { executableUuid: EXECUTABLE_UUID })
    ).resolves.toEqual({ pending: true, responseId: RESPONSE_ID });
  });

  it.each([
    ['blockHash', { hash: SHA1, deviceUuid: DEVICE_UUID }, HASH_BLOCKED],
    ['listBlockedHashes', {}, {}],
    ['unblockHash', { executableUuid: EXECUTABLE_UUID }, {}],
  ])('reads the pending result of %s', async (name, input, answer) => {
    const { ctx, calls } = makeCtx(() => answer);
    await run(hashActions, name, ctx, { ...input, responseId: RESPONSE_ID });
    expect(calls[0].headers).toEqual({ 'response-id': RESPONSE_ID });
    expect(JSON.stringify([calls[0].params, calls[0].data])).not.toContain('responseId');
  });
});
