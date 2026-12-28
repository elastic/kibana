/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { confirmed, esetRequest } from './client';
import {
  DEVICES_API,
  httpError,
  makeCtx,
  makeRawCtx,
  PENDING_RESPONSE,
  REQUEST_ID,
  RESPONSE_ID,
  SIGN_IN_PAGE,
  TASK_CREATED,
  TOKEN_URL,
} from './test_helpers';

const read = { method: 'GET', service: 'device-management', path: '/v1/devices' } as const;

const tokenUrlOf = (region: string) =>
  `https://${region}.business-account.iam.eset.systems/oauth/token`;

describe('ESET PROTECT client', () => {
  it('sends one request and returns the body of the answer', async () => {
    const { ctx, calls } = makeCtx(() => ({ devices: [] }));
    await expect(
      esetRequest(ctx, { ...read, params: { pageSize: 1 }, data: { a: 1 } })
    ).resolves.toEqual({ devices: [] });
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${DEVICES_API}/v1/devices`,
        params: { pageSize: 1 },
        data: { a: 1 },
      }),
    ]);
  });

  it('repeats the name of a parameter that has several values', async () => {
    const { ctx, calls } = makeCtx();
    const params = { displayNames: ['John', 'Boss'], pageSize: 20, pageToken: undefined };
    await esetRequest(ctx, { ...read, params });
    expect(axios.getUri(calls[0])).toBe(
      `${DEVICES_API}/v1/devices?displayNames=John&displayNames=Boss&pageSize=20`
    );
  });

  it.each([
    ['GET', undefined],
    ['POST', 0],
    ['DELETE', 0],
  ] as const)('sends a %s with maxRedirects %s', async (method, maxRedirects) => {
    const { ctx, calls } = makeCtx();
    await esetRequest(ctx, { ...read, method });
    expect(calls[0].maxRedirects).toBe(maxRedirects);
  });

  describe('region', () => {
    it.each(['eu', 'de', 'us', 'jpn', 'ca'])('calls the hosts of %s', async (region) => {
      const { ctx, calls } = makeCtx(undefined, { region, tokenUrl: tokenUrlOf(region) });
      for (const service of [
        'device-management',
        'automation',
        'application-control',
        'incident-management',
      ] as const) {
        await esetRequest(ctx, { method: 'GET', service, path: '/x' });
        expect(calls.at(-1)?.url).toBe(`https://${region}.${service}.eset.systems/x`);
      }
    });

    it.each([
      ['us', TOKEN_URL],
      ['eu', tokenUrlOf('us')],
    ])('refuses the region %s with the token URL %s before the call', async (region, tokenUrl) => {
      const { ctx, calls } = makeCtx(undefined, { region, tokenUrl });
      await expect(esetRequest(ctx, read)).rejects.toThrow(
        `The token URL ${tokenUrl} does not match the region ${region}. Use ${tokenUrlOf(region)}.`
      );
      expect(calls).toHaveLength(0);
    });
  });

  describe('pending answer', () => {
    it('returns the response ID and not an empty result', async () => {
      const { ctx } = makeRawCtx(() => PENDING_RESPONSE);
      const toResult = jest.fn();
      await expect(esetRequest(ctx, read, toResult)).resolves.toEqual({
        pending: true,
        responseId: RESPONSE_ID,
      });
      expect(toResult).not.toHaveBeenCalled();
    });

    // Without the ID, nobody can read the result.
    it('fails when the answer has no response ID', async () => {
      const { ctx } = makeRawCtx(() => ({ ...PENDING_RESPONSE, headers: {} }));
      await expect(esetRequest(ctx, read)).rejects.toThrow(
        'ESET is not ready and gave no response-id, so the result cannot be read. If it was a change, check it in ESET PROTECT before you try again.'
      );
    });

    it('keeps the response ID of the call when ESET does not repeat it', async () => {
      const { ctx } = makeRawCtx(() => ({ ...PENDING_RESPONSE, headers: {} }));
      await expect(esetRequest(ctx, { ...read, responseId: RESPONSE_ID })).resolves.toEqual({
        pending: true,
        responseId: RESPONSE_ID,
      });
    });

    it('sends the response ID to read the result', async () => {
      const { ctx, calls } = makeCtx(() => ({ devices: [] }));
      await esetRequest(ctx, { ...read, responseId: RESPONSE_ID });
      await esetRequest(ctx, read);
      expect(calls.map(({ headers }) => headers?.['response-id'])).toEqual([
        RESPONSE_ID,
        undefined,
      ]);
    });
  });

  describe('errors', () => {
    it.each([
      [
        400,
        { code: 3, message: 'invalid page token', details: [] },
        `: invalid page token (request-id ${REQUEST_ID})`,
      ],
      [400, { message: 'x'.repeat(600) }, `: ${'x'.repeat(500)} (request-id ${REQUEST_ID})`],
      [403, '', ` (request-id ${REQUEST_ID})`],
      [503, null, ` (request-id ${REQUEST_ID})`],
    ])('keeps the HTTP %s error and adds what ESET says', async (status, data, suffix) => {
      const error = httpError(status, data, { 'request-id': REQUEST_ID });
      const { ctx, calls } = makeCtx(() => {
        throw error;
      });
      await expect(esetRequest(ctx, read)).rejects.toBe(error);
      expect(error.message).toBe(`Request failed with status code ${status}${suffix}`);
      expect(calls).toHaveLength(1);
    });

    it.each([httpError(502, SIGN_IN_PAGE), new Error('socket hang up')])(
      'leaves an error without a reason from ESET as it is',
      async (error) => {
        const { message } = error;
        const { ctx } = makeCtx(() => {
          throw error;
        });
        await expect(esetRequest(ctx, read)).rejects.toBe(error);
        expect(error.message).toBe(message);
      }
    );
  });

  describe('confirmed', () => {
    it('returns the answer that holds the UUID of the field', () => {
      expect(confirmed('task')(TASK_CREATED)).toBe(TASK_CREATED);
    });

    it.each([[SIGN_IN_PAGE], [''], [null], [{}], [{ task: {} }], [{ task: { uuid: '' } }]])(
      'fails when the answer is %j',
      (answer) => {
        expect(() => confirmed('task')(answer)).toThrow(
          'ESET answered without task.uuid, so the change is not confirmed. Check it in ESET PROTECT before you try again.'
        );
      }
    );
  });
});
