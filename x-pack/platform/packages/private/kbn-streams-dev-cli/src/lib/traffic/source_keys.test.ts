/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import type { KibanaDevClient } from '../clients/kibana_client';
import { StateStore } from '../state/state_store';
import { getSourceApiKey, pruneSourceKeyCache } from './source_keys';

const WEB = { id: 'web', type: 'otlp' } as const;
const API = { id: 'api', type: 'async_bulk' } as const;

const createDeps = () => {
  const state = new StateStore(Fs.mkdtempSync(Path.join(Os.tmpdir(), 'streams-dev-cli-')));
  let minted = 0;
  const createSourceApiKey = jest.fn(async (sourceId: string, _sourceTypeSlug: string) => ({
    id: 'id',
    name: sourceId,
    createdAt: 'now',
    encodedApiKey: `${sourceId}-key-${++minted}`,
  }));
  const kibana = { createSourceApiKey } as unknown as KibanaDevClient;
  return { deps: { kibana, state }, createSourceApiKey };
};

describe('getSourceApiKey', () => {
  it('mints a key once and then returns the cached one', async () => {
    const { deps, createSourceApiKey } = createDeps();

    const first = await getSourceApiKey(WEB, deps);
    const second = await getSourceApiKey(WEB, deps);

    expect(second).toBe(first);
    expect(createSourceApiKey).toHaveBeenCalledTimes(1);
    expect(createSourceApiKey).toHaveBeenCalledWith('web', 'otlp');
  });

  it("asks for the key with the source type's name in the route", async () => {
    const { deps, createSourceApiKey } = createDeps();

    await getSourceApiKey(API, deps);

    expect(createSourceApiKey).toHaveBeenCalledWith('api', 'async-bulk');
  });

  it('replaces the cached key when asked to renew', async () => {
    const { deps } = createDeps();

    const first = await getSourceApiKey(WEB, deps);
    const renewed = await getSourceApiKey(WEB, deps, { renew: true });

    expect(renewed).not.toBe(first);
    expect(await getSourceApiKey(WEB, deps)).toBe(renewed);
  });

  it('keeps every key when several sources are renewed at the same time', async () => {
    const { deps, createSourceApiKey } = createDeps();
    await Promise.all([WEB, API].map((source) => getSourceApiKey(source, deps)));

    const renewed = await Promise.all(
      [WEB, API].map((source) => getSourceApiKey(source, deps, { renew: true }))
    );

    expect(await Promise.all([WEB, API].map((source) => getSourceApiKey(source, deps)))).toEqual(
      renewed
    );
    expect(createSourceApiKey).toHaveBeenCalledTimes(4);
  });
});

describe('pruneSourceKeyCache', () => {
  it('forgets the keys of sources that are no longer published, and only those', async () => {
    const { deps, createSourceApiKey } = createDeps();
    const [webKey] = await Promise.all([WEB, API].map((source) => getSourceApiKey(source, deps)));

    pruneSourceKeyCache(deps.state, ['web', 'new']);

    expect(await getSourceApiKey(WEB, deps)).toBe(webKey);
    expect(createSourceApiKey).toHaveBeenCalledTimes(2);
    await getSourceApiKey(API, deps);
    expect(createSourceApiKey).toHaveBeenCalledTimes(3);
  });
});
