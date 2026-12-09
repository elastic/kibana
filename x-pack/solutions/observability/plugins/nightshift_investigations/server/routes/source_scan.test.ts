/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { createScanJobManager } from '../source_scan/scan_jobs';
import { setupScanStatusStore, settle } from '../source_scan/scan_test_utils';
import {
  checkSourceRoute,
  getScanRoute,
  getSourceScanRoute,
  listScansRoute,
  scanFeedRoute,
  startSourceScanRoute,
  stopSourceScanRoute,
} from './source_scan';

const start = startSourceScanRoute['POST /internal/nightshift/sources/{source}/_scan'];
const check = checkSourceRoute['POST /internal/nightshift/sources/{source}/_check'];
const getLatest = getSourceScanRoute['GET /internal/nightshift/sources/{source}/_scan'];
const stop =
  stopSourceScanRoute['POST /internal/nightshift/sources/{source}/_scan/{scan_id}/_stop'];
const list = listScansRoute['GET /internal/nightshift/scans'];
const feed = scanFeedRoute['GET /internal/nightshift/scans/_feed'];
const getOne = getScanRoute['GET /internal/nightshift/scans/{scan_id}'];

const repoSearch = (names: string[]) => ({
  status: 'ok',
  data: [
    {
      type: 'text',
      text: JSON.stringify({
        total_count: names.length,
        items: names.map((name) => ({
          full_name: `elastic/${name}`,
          html_url: `https://github.com/elastic/${name}`,
        })),
      }),
    },
  ],
});

/** Route resources around one GitHub connector whose search answers when `release` is called. */
const setup = () => {
  const { store, objects } = setupScanStatusStore();
  const ownership = setupOwnership();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const scanJobs = createScanJobManager();
  const deps = {
    request: httpServerMock.createKibanaRequest(),
    logger: loggingSystemMock.createLogger(),
    getSpaceId: () => 'default',
    isWikiEnabled: () => true,
    getWikiPageStore: () => ({}),
    ownershipClient: ownership.client,
    listSandboxConnectors: async () => [{ id: 'gh', name: 'GitHub', connector_type_id: '.github' }],
    executeConnector: async (
      _request: unknown,
      _id: string,
      params: { subActionParams: { name: string } }
    ) => {
      if (params.subActionParams.name === 'search_repositories') {
        await gate;
        return repoSearch(['autoops', 'kibana']);
      }
      return { status: 'error', message: '404 Not Found' };
    },
    getConnectorSandboxCredentials: async () => ({ headers: {}, hosts: [] }),
    scanJobs,
    getScanStatusStore: () => store,
  };
  const call = <T>(route: { handler: (resources: never) => Promise<T> }, params: object = {}) =>
    route.handler({ ...deps, params } as never);
  return { deps, call, release, objects, ownership };
};

describe('source scan routes', () => {
  it('starts a scan, shows it running everywhere, and then done with its counts', async () => {
    const { call, release, objects } = setup();

    const started = await call(start, { path: { source: 'github' }, body: { connector_id: 'gh' } });
    expect(started).toMatchObject({
      started: true,
      status: {
        state: 'running',
        connector_name: 'GitHub',
        label: expect.stringMatching(/^GitHub scan · /),
      },
    });
    const scanId = started.status.scan_id;

    const running = await call(list);
    expect(running).toMatchObject({
      any_running: true,
      connectors: [{ connector_id: 'gh', connector_name: 'GitHub', latest: { scan_id: scanId } }],
    });

    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle();

    expect(await call(getOne, { path: { scan_id: scanId } })).toMatchObject({
      status: { state: 'done', counts: { repos: 2, services: 2 } },
    });
    expect(await call(getLatest, { path: { source: 'github' } })).toMatchObject({
      status: { scan_id: scanId, state: 'done' },
    });
    expect(await call(getLatest, { path: { source: 'rootly' } })).toEqual({ status: null });
    expect(objects.get('github:gh')!.scans[0].state).toBe('done');

    const nodes = await call(feed, { query: { scan_ids: scanId } });
    expect(nodes.nodes.map(({ id }: { id: string }) => id)).toEqual([
      'service:autoops',
      'service:kibana',
    ]);
    expect(nodes.scans).toEqual([expect.objectContaining({ scan_id: scanId, state: 'done' })]);
    const after = await call(feed, { query: { scan_ids: scanId, since: nodes.cursor } });
    expect(after.nodes).toEqual([]);
  });

  it('stops a running scan, and answers 404 for a scan it does not know', async () => {
    const { call, release, ownership, deps } = setup();
    const { status } = await call(start, { path: { source: 'github' } });

    const stopped = await call(stop, { path: { source: 'github', scan_id: status.scan_id } });
    expect(stopped).toMatchObject({ status: { state: 'stopped' } });

    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Stopped before it wrote anything, and it stays stopped.
    expect(await ownership.client.listServices(deps.request)).toEqual([]);
    expect(await call(getOne, { path: { scan_id: status.scan_id } })).toMatchObject({
      status: { state: 'stopped' },
    });
    // Stopping again returns it as it is.
    expect(await call(stop, { path: { source: 'github', scan_id: status.scan_id } })).toMatchObject(
      {
        status: { state: 'stopped' },
      }
    );

    await expect(call(stop, { path: { source: 'github', scan_id: 'nope' } })).rejects.toMatchObject(
      {
        output: { statusCode: 404 },
      }
    );
    await expect(
      call(stop, { path: { source: 'rootly', scan_id: status.scan_id } })
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
    await expect(call(getOne, { path: { scan_id: 'nope' } })).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
  });

  it('refuses a feed call without scan ids', async () => {
    const { call } = setup();
    await expect(call(feed, { query: { scan_ids: ' , ' } })).rejects.toMatchObject({
      output: { statusCode: 400 },
    });
  });
});

describe('check source route', () => {
  const call = (
    source: string,
    connectors: Array<{ id: string; name: string; connector_type_id: string }>,
    executeConnector: (...args: unknown[]) => Promise<unknown>,
    connectorId = connectors[0]?.id ?? 'x'
  ) =>
    check.handler({
      request: httpServerMock.createKibanaRequest(),
      params: { path: { source }, body: { connector_id: connectorId } },
      isWikiEnabled: () => true,
      listSandboxConnectors: async () => connectors,
      executeConnector,
      getConnectorSandboxCredentials: async () => ({ headers: {}, hosts: [] }),
    } as never);

  const github = [{ id: 'gh', name: 'GitHub', connector_type_id: '.github' }];
  const rootly = [{ id: 'rl', name: 'Rootly', connector_type_id: '.http' }];

  it('checks GitHub with one repository search and answers ok', async () => {
    const executeConnector = jest.fn(async () => repoSearch(['kibana']));
    expect(await call('github', github, executeConnector)).toEqual({ result: 'ok' });
    expect(executeConnector).toHaveBeenCalledTimes(1);
    expect(executeConnector).toHaveBeenCalledWith(expect.anything(), 'gh', {
      subAction: 'callTool',
      subActionParams: {
        name: 'search_repositories',
        arguments: { query: 'is:public', perPage: 1 },
      },
    });
  });

  it('answers auth_failed with the GitHub hint for a rejected token', async () => {
    const result = await call('github', github, async () => ({
      status: 'error',
      message: '401 Bad credentials',
    }));
    expect(result).toMatchObject({
      result: 'auth_failed',
      hint: 'GitHub rejected this token. Check it has read access to the organisation.',
    });
  });

  it('reads one Rootly team through an HTTP connector and maps 403 to auth_failed', async () => {
    const executeConnector = jest.fn(async () => ({
      status: 'ok',
      data: { status: 403, data: {} },
    }));
    const result = await call('rootly', rootly, executeConnector);
    expect(result).toMatchObject({ result: 'auth_failed', status: 403 });
    expect(executeConnector).toHaveBeenCalledWith(
      expect.anything(),
      'rl',
      expect.objectContaining({ method: 'GET', path: '/teams', query: { 'page[size]': 1 } })
    );
    expect(JSON.stringify(result)).not.toMatch(/authorization/i);
  });

  it('answers unreachable when the connector does not answer in time', async () => {
    jest.useFakeTimers();
    try {
      const pending = call('rootly', rootly, () => new Promise(() => {}));
      await jest.advanceTimersByTimeAsync(10_000);
      expect(await pending).toEqual({ result: 'unreachable' });
    } finally {
      jest.useRealTimers();
    }
  });

  it("rejects a connector that is not the caller's or not of the source", async () => {
    await expect(call('github', github, jest.fn(), 'other')).rejects.toThrow(/not found/);
    await expect(call('pagerduty', rootly, jest.fn(), 'nope')).rejects.toThrow(/not found/);
  });
});
