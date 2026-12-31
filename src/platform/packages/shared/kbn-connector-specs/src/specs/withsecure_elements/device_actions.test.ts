/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { deviceActions } from './device_actions';
import {
  API,
  DEVICE_ID,
  makeCtx,
  OPERATION_ACCEPTED,
  OPERATION_REFUSED,
  ORGANIZATION_ID,
  run,
} from './test_helpers';

const ACTION_ID = 'b74a64f8-6545-4989-aeca-52a86c7c9e1e';

// From the example of GET /devices/v1/operations.
const OPERATION = {
  id: '7243413413490181',
  status: 'pending',
  operationName: 'isolateFromNetwork',
  startedTimestamp: '2023-04-01T15:08:17Z',
  lastUpdatedTimestamp: '2023-04-01T15:08:17Z',
  expirationTimestamp: '2023-04-15T15:08:17Z',
  metadata: {},
};

describe('WithSecure Elements device actions', () => {
  it.each([
    [
      'listDeviceOperations',
      { deviceId: DEVICE_ID },
      `/devices/v1/operations?deviceId=${DEVICE_ID}`,
      { items: [OPERATION] },
    ],
    [
      'listResponseActions',
      { organizationId: ORGANIZATION_ID },
      `/response-actions/v1/responses?organizationId=${ORGANIZATION_ID}&limit=10`,
      { items: [{ id: ACTION_ID, state: 'finished', result: 'failed' }] },
    ],
    [
      'listResponseActions',
      {
        organizationId: ORGANIZATION_ID,
        actionId: ACTION_ID,
        deviceId: DEVICE_ID,
        state: 'finished',
        result: 'failed',
        limit: 100,
        anchor: 'next-page-ref',
      },
      `/response-actions/v1/responses?organizationId=${ORGANIZATION_ID}&actionId=${ACTION_ID}&deviceId=${DEVICE_ID}&state=finished&result=failed&limit=100&anchor=next-page-ref`,
      { items: [] },
    ],
  ])('%s with %j reads one page', async (name, input, path, page) => {
    const { ctx, calls } = makeCtx(() => page);
    await expect(run(deviceActions, name, ctx, input)).resolves.toEqual(page);
    expect(calls.map((config) => [config.method, axios.getUri(config)])).toEqual([
      ['GET', `${API}${path}`],
    ]);
  });

  describe('listDevices', () => {
    it.each([
      [{}, 'limit=20'],
      [
        {
          deviceId: DEVICE_ID,
          organizationId: ORGANIZATION_ID,
          name: 'DESKTOP-1',
          type: 'computer',
          state: 'inactive',
          online: false,
          protectionStatusOverview: 'isolated',
          publicIpAddress: '203.0.113.7',
          serialNumber: 'SN-1',
          label: 'servers',
          limit: 200,
          anchor: 'next-page-ref',
        },
        `deviceId=${DEVICE_ID}&organizationId=${ORGANIZATION_ID}&name=DESKTOP-1&type=computer&state=inactive&online=false&protectionStatusOverview=isolated&publicIpAddress=203.0.113.7&serialNumber=SN-1&label=servers&limit=200&anchor=next-page-ref`,
      ],
    ])('sends the filters %j', async (input, query) => {
      const { ctx, calls } = makeCtx(() => ({ items: [] }));
      await expect(run(deviceActions, 'listDevices', ctx, input)).resolves.toEqual({ items: [] });
      expect(calls.map((config) => [config.method, axios.getUri(config)])).toEqual([
        ['GET', `${API}/devices/v1/devices?${query}`],
      ]);
    });

    it('leaves the license key out of the result, and nothing else', async () => {
      const company = { id: ORGANIZATION_ID, name: 'Example', type: 'company' };
      const product = { name: 'Computer Protection', productVariant: 'computerprotection_edr' };
      const { ctx } = makeCtx(() => ({
        items: [
          { id: DEVICE_ID, company, subscription: { key: 'AAAA-BBBB-CCCC', ...product } },
          { id: DEVICE_ID, company },
        ],
        nextAnchor: 'next-page-ref',
      }));
      await expect(run(deviceActions, 'listDevices', ctx, {})).resolves.toEqual({
        items: [
          { id: DEVICE_ID, company, subscription: product },
          { id: DEVICE_ID, company },
        ],
        nextAnchor: 'next-page-ref',
      });
    });

    it.each([{}, '<html>Sign in</html>'])('fails when the answer is %j', async (answer) => {
      const { ctx } = makeCtx(() => answer);
      await expect(run(deviceActions, 'listDevices', ctx, {})).rejects.toThrow(
        'WithSecure did not return the list of devices.'
      );
    });
  });

  describe.each([
    ['isolateDevice', {}, { operation: 'isolateFromNetwork' }],
    [
      'isolateDevice',
      { message: 'This computer is under investigation.' },
      {
        operation: 'isolateFromNetwork',
        parameters: { message: 'This computer is under investigation.' },
      },
    ],
    ['releaseDevice', {}, { operation: 'releaseFromNetworkIsolation' }],
    ['scanDevice', {}, { operation: 'scanForMalware' }],
  ])('%s with %j', (name, input, body) => {
    it('asks for the operation on one device and returns its entry', async () => {
      const { ctx, calls } = makeCtx(() => OPERATION_ACCEPTED);
      await expect(
        run(deviceActions, name, ctx, { deviceId: DEVICE_ID, ...input })
      ).resolves.toEqual({
        target: DEVICE_ID,
        status: 202,
        operationId: '7243413413490181',
        transactionId: '0000-abcdef-1234',
      });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ method: 'POST', url: `${API}/devices/v1/operations` });
      expect(calls[0].data).toStrictEqual({ targets: [DEVICE_ID], ...body });
      expect(calls[0].validateStatus?.(207)).toBe(true);
    });

    it('fails when WithSecure refuses the operation in an answer with status 207', async () => {
      const { ctx } = makeCtx(() => OPERATION_REFUSED);
      await expect(
        run(deviceActions, name, ctx, { deviceId: DEVICE_ID, ...input })
      ).rejects.toThrow('Requested device is in invalid state. State: inactive');
    });
  });

  it.each([
    ['processPaths', ['C:\\Windows\\Explorer.EXE'], 'Seen in an incident'],
    ['processIds', [48573, 1343], undefined],
    ['processNames', ['notepad', 'calc'], undefined],
  ])('terminateProcess sends the list %s and names it in match', async (list, values, comment) => {
    const { ctx, calls } = makeCtx(() => ({ id: ACTION_ID }));
    await expect(
      run(deviceActions, 'terminateProcess', ctx, {
        organizationId: ORGANIZATION_ID,
        deviceId: DEVICE_ID,
        os: 'windows',
        [list]: values,
        comment,
      })
    ).resolves.toEqual({ id: ACTION_ID });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: `${API}/response-actions/v1/execute/terminateProcess`,
    });
    expect(calls[0].data).toEqual({
      organizationId: ORGANIZATION_ID,
      targets: [DEVICE_ID],
      comment,
      parameters: { os: 'windows', match: list, [list]: values },
    });
    expect(calls[0].validateStatus?.(201)).toBe(true);
  });

  it.each([[''], [{}]])(
    'terminateProcess fails when the answer is %j, without the ID of the response action',
    async (answer) => {
      const { ctx, calls } = makeCtx(() => answer);
      await expect(
        run(deviceActions, 'terminateProcess', ctx, {
          organizationId: ORGANIZATION_ID,
          deviceId: DEVICE_ID,
          os: 'windows',
          processIds: [48573],
        })
      ).rejects.toThrow('WithSecure returned no ID for the response action.');
      expect(calls).toHaveLength(1);
    }
  );
});
