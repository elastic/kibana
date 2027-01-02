/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import { ensureAlertZeroEnabled, restoreAlertZeroSetting } from './alertzero_setting';
import { HUNT_WATCH_SPACE_ENV } from './space';

const SETTING = 'securitySolution:enableAlertZero';

interface Req {
  path: string;
  method: string;
  body?: { changes: Record<string, boolean | null> };
}

const log = { info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog;

/** Like the settings route: a `null` change removes the user value. */
const makeServer = (initial?: boolean, { failWrites = false } = {}) => {
  const stored: Record<string, { userValue: boolean }> = {
    unrelated: { userValue: true },
    ...(initial === undefined ? {} : { [SETTING]: { userValue: initial } }),
  };
  const requests: Req[] = [];
  const request = jest.fn(async (req: Req) => {
    requests.push(req);
    if (req.method === 'POST') {
      if (failWrites) throw new Error('boom');
      for (const [key, value] of Object.entries(req.body?.changes ?? {})) {
        if (value === null) delete stored[key];
        else stored[key] = { userValue: value };
      }
    }
    return { data: { settings: { ...stored } } };
  });
  return { kbnClient: { request } as unknown as KbnClient, requests, stored };
};

beforeEach(() => jest.clearAllMocks());

describe('ensureAlertZeroEnabled', () => {
  it('turns the setting on when it has no user value, and restore removes it again', async () => {
    const { kbnClient, stored } = makeServer();
    const prior = await ensureAlertZeroEnabled(kbnClient, log);
    expect(stored[SETTING]).toEqual({ userValue: true });

    await restoreAlertZeroSetting(kbnClient, log, prior);
    expect(stored).toEqual({ unrelated: { userValue: true } });
  });

  it('puts back an explicit false', async () => {
    const { kbnClient, stored } = makeServer(false);
    const prior = await ensureAlertZeroEnabled(kbnClient, log);
    expect(stored[SETTING]).toEqual({ userValue: true });

    await restoreAlertZeroSetting(kbnClient, log, prior);
    expect(stored[SETTING]).toEqual({ userValue: false });
  });

  it('writes nothing, before or after, when the setting is already on', async () => {
    const { kbnClient, requests } = makeServer(true);
    const prior = await ensureAlertZeroEnabled(kbnClient, log);
    await restoreAlertZeroSetting(kbnClient, log, prior);
    expect(requests.map(({ method }) => method)).toEqual(['GET']);
  });

  it('reads and writes in the suite space', async () => {
    process.env[HUNT_WATCH_SPACE_ENV] = 'hunt-watch-eis';
    try {
      const { kbnClient, requests } = makeServer();
      await ensureAlertZeroEnabled(kbnClient, log);
      expect(requests.map(({ path }) => path)).toEqual([
        '/s/hunt-watch-eis/internal/kibana/settings',
        '/s/hunt-watch-eis/internal/kibana/settings',
      ]);
    } finally {
      delete process.env[HUNT_WATCH_SPACE_ENV];
    }
  });
});

describe('restoreAlertZeroSetting', () => {
  it('logs instead of throwing when the restore fails', async () => {
    const { kbnClient } = makeServer(undefined, { failWrites: true });
    await expect(
      restoreAlertZeroSetting(kbnClient, log, { previous: null })
    ).resolves.toBeUndefined();
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining(SETTING));
  });
});
