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

// The wrapper spaces real calls out in time; the tests drive the scan with ticks, not a clock.
jest.mock('../github/rate_limit', () => ({
  ...jest.requireActual('../github/rate_limit'),
  withRateLimitRetry: (callTool: unknown) => callTool,
}));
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
    getSeenServices: async () => [] as Array<{ name: string }>,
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

  it('links what the scan found with what other sources found once it is done', async () => {
    const { call, release, ownership, deps } = setup();
    await ownership.client.observe(deps.request, {
      entity: 'service',
      name: 'AutoOps (prod)',
      source: 'PagerDuty',
    });
    deps.getSeenServices = async () => [{ name: 'prod-kibana' }];

    const started = await call(start, { path: { source: 'github' }, body: { connector_id: 'gh' } });
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle();

    const done = await call(getOne, { path: { scan_id: started.status.scan_id } });
    expect(done).toMatchObject({
      status: {
        state: 'done',
        counts: { linked: 2, same_as_suggested: 0, owners_filled: 0, multi_source: 2 },
        notes: [
          'Linked 2 records found by more than one source.',
          'Owners found for 0 of 2 services.',
        ],
      },
    });
    const services = await ownership.client.listServices(deps.request);
    expect(services.map(({ name }) => name).sort()).toEqual(['autoops', 'kibana']);
    expect(services.find(({ name }) => name === 'kibana')!.telemetry_names).toEqual([
      'prod-kibana',
    ]);
  });

  it('finishes the scan when the weave after it fails', async () => {
    const { call, release, ownership, deps } = setup();
    deps.ownershipClient = {
      ...ownership.client,
      weave: jest.fn().mockRejectedValue(new Error('weave broke')),
    };

    const started = await call(start, { path: { source: 'github' }, body: { connector_id: 'gh' } });
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle();

    const done = await call(getOne, { path: { scan_id: started.status.scan_id } });
    expect(done.status.state).toBe('done');
    expect(done.status.counts.linked).toBeUndefined();
    expect(deps.logger.get('source_scan').warn).toHaveBeenCalledWith(
      expect.stringContaining('weave broke')
    );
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

describe('data scan routes (source elasticsearch)', () => {
  const answer = (body: { index: string; aggs: { services: { aggs: object } } }) => {
    const aggs = Object.keys(body.aggs.services.aggs);
    if (body.index === 'traces-*') {
      return {
        aggregations: {
          services: {
            buckets: [
              {
                key: 'checkout',
                dest_0: {
                  buckets: [
                    { key: 'postgresql/db', doc_count: 4, span_type: { buckets: [{ key: 'db' }] } },
                  ],
                },
              },
            ],
          },
        },
      };
    }
    return aggs.includes('environments')
      ? {
          aggregations: {
            services: {
              buckets: [{ key: 'checkout', environments: { buckets: [{ key: 'production' }] } }],
            },
          },
        }
      : { aggregations: { services: { buckets: [] } } };
  };

  const setupData = () => {
    const base = setup();
    const es = {
      search: jest.fn(async (body: never, _options?: { signal: AbortSignal }) => answer(body)),
    };
    Object.assign(base.deps, {
      context: { core: Promise.resolve({ elasticsearch: { client: { asCurrentUser: es } } }) },
      // The scan reads no connector; only the owner lookup after it asks which exist (none here).
      listSandboxConnectors: jest.fn(async () => []),
    });
    return { ...base, es };
  };

  it('treats connector_id "data" (the local scan\'s own id, sent back by the client) as the local scan', async () => {
    const { call, deps, es } = setupData();
    const started = await call(start, {
      path: { source: 'elasticsearch' },
      body: { connector_id: 'data' },
    });
    expect(started).toMatchObject({
      started: true,
      status: { connector_id: 'data', connector_name: 'Elasticsearch data' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle(10);
    expect(deps.listSandboxConnectors).toHaveBeenCalledTimes(1);
    expect(es.search).toHaveBeenCalledTimes(3);
  });

  it('starts once per space with no connector, lists it as Elasticsearch data, and feeds the map', async () => {
    const { call, deps, es, objects, ownership } = setupData();
    const weave = jest.spyOn(ownership.client, 'weave');

    const started = await call(start, { path: { source: 'elasticsearch' } });
    expect(started).toMatchObject({
      started: true,
      status: {
        source: 'elasticsearch',
        connector_id: 'data',
        connector_name: 'Elasticsearch data',
        label: expect.stringMatching(/^Data scan · /),
      },
    });
    // A second start while it runs returns the same scan.
    const again = await call(start, { path: { source: 'elasticsearch' } });
    expect(again).toMatchObject({ started: false, status: { scan_id: started.status.scan_id } });

    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle(10);

    expect(deps.listSandboxConnectors).toHaveBeenCalledTimes(1);
    expect(es.search).toHaveBeenCalledTimes(3);
    expect(weave).toHaveBeenCalledTimes(1);
    expect(objects.get('elasticsearch:data')!.scans[0]).toMatchObject({
      state: 'done',
      counts: { services: 1, environments: 1, dependencies: 1 },
    });
    expect(await call(getLatest, { path: { source: 'elasticsearch' } })).toMatchObject({
      status: { scan_id: started.status.scan_id, state: 'done' },
    });
    expect(await call(list)).toMatchObject({
      connectors: [
        { source: 'elasticsearch', connector_id: 'data', connector_name: 'Elasticsearch data' },
      ],
    });
    const nodes = await call(feed, { query: { scan_ids: started.status.scan_id } });
    expect(nodes.nodes).toEqual([
      expect.objectContaining({
        id: 'service:checkout',
        source: 'elasticsearch',
        depends_on: ['dependency:postgresql/db'],
      }),
    ]);
  });

  it('stops a data scan', async () => {
    const { call, es } = setupData();
    es.search.mockImplementation(
      (_body: never, options?: { signal: AbortSignal }) =>
        new Promise((_, reject) =>
          options!.signal.addEventListener('abort', () => reject(new Error('aborted')))
        ) as never
    );
    const { status } = await call(start, { path: { source: 'elasticsearch' } });
    const stopped = await call(stop, {
      path: { source: 'elasticsearch', scan_id: status.scan_id },
    });
    expect(stopped).toMatchObject({ status: { state: 'stopped', source: 'elasticsearch' } });
  });

  it('answers the credentials check with ok without reading anything', async () => {
    const executeConnector = jest.fn();
    expect(
      await check.handler({
        request: httpServerMock.createKibanaRequest(),
        params: { path: { source: 'elasticsearch' }, body: { connector_id: 'data' } },
        isWikiEnabled: () => true,
        executeConnector,
      } as never)
    ).toEqual({ result: 'ok' });
    expect(executeConnector).not.toHaveBeenCalled();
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

describe('Elasticsearch connector scans (source elasticsearch with connector_id)', () => {
  const services = {
    aggregations: {
      services: {
        buckets: [{ key: 'checkout', environments: { buckets: [{ key: 'production' }] } }],
      },
    },
  };
  const empty = { aggregations: { services: { buckets: [] } } };
  const connectors = [
    { id: 'es-eu', name: 'EU cluster', connector_type_id: '.elasticsearch' },
    { id: 'es-us', name: 'US cluster', connector_type_id: '.elasticsearch' },
    { id: 'gh', name: 'GitHub', connector_type_id: '.github' },
  ];

  /** Local client and connector both answer; `answerConnector` decides what the connector says. */
  const setupConnectors = (
    answerConnector: (id: string, params: { subActionParams: { index: string } }) => unknown = (
      _id,
      { subActionParams }
    ) => ({ status: 'ok', data: subActionParams.index === 'traces-*' ? empty : services })
  ) => {
    const base = setup();
    const local = { search: jest.fn(async () => services) };
    const executeConnector = jest.fn(async (_request: unknown, id: string, params: never) =>
      answerConnector(id, params)
    );
    Object.assign(base.deps, {
      context: { core: Promise.resolve({ elasticsearch: { client: { asCurrentUser: local } } }) },
      listSandboxConnectors: async () => connectors,
      executeConnector,
    });
    return { ...base, local, executeConnector };
  };
  const finish = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle(10);
  };

  it('runs the three searches through the connector and never the local client', async () => {
    const { call, local, executeConnector, objects, ownership, deps } = setupConnectors();
    const weave = jest.spyOn(ownership.client, 'weave');

    const started = await call(start, {
      path: { source: 'elasticsearch' },
      body: { connector_id: 'es-eu' },
    });
    expect(started).toMatchObject({
      started: true,
      status: { source: 'elasticsearch', connector_id: 'es-eu', connector_name: 'EU cluster' },
    });
    await finish();

    expect(local.search).not.toHaveBeenCalled();
    // The owner lookup after the scan may also use the GitHub connector; only the cluster's count.
    const clusterCalls = () => executeConnector.mock.calls.filter(([, id]) => id !== 'gh');
    expect(clusterCalls()).toHaveLength(3);
    for (const [, id, params] of clusterCalls() as Array<
      [unknown, string, { subAction: string; subActionParams: Record<string, unknown> }]
    >) {
      expect(id).toBe('es-eu');
      expect(params.subAction).toBe('search');
      expect(params.subActionParams).toMatchObject({
        size: 0,
        timeout: '20s',
        query: { range: { '@timestamp': { gte: 'now-24h' } } },
      });
    }
    expect(
      (
        executeConnector.mock.calls.filter(([, id]) => id !== 'gh') as unknown as Array<
          [unknown, string, never]
        >
      )
        .map(
          ([, , params]) => (params as { subActionParams: { index: string } }).subActionParams.index
        )
        .sort()
    ).toEqual(['traces-*', 'traces-*,logs-*,metrics-*', 'traces-*,logs-*,metrics-*']);
    expect(weave).toHaveBeenCalledTimes(1);
    expect(objects.get('elasticsearch:es-eu')!.scans[0]).toMatchObject({
      state: 'done',
      connector_name: 'EU cluster',
      counts: { services: 1, environments: 1 },
    });
    const services = await ownership.client.listServices(deps.request);
    expect(services.map(({ name }) => name)).toEqual(['checkout']);
    // Per-connector Source: finds are tagged with this connector's name, not a shared
    // "Elasticsearch data" label that would collide with sibling External ES connectors.
    expect(services[0].source).toBe('EU cluster');
    expect(services[0].meta?.seen_in?.observation).toMatchObject({
      source: 'EU cluster',
      evidence_source: 'elasticsearch',
    });
  });

  it('keeps the local scan and each connector scan apart', async () => {
    const { call, objects, executeConnector, local } = setupConnectors();
    const localStart = await call(start, { path: { source: 'elasticsearch' } });
    const eu = await call(start, {
      path: { source: 'elasticsearch' },
      body: { connector_id: 'es-eu' },
    });
    const us = await call(start, {
      path: { source: 'elasticsearch' },
      body: { connector_id: 'es-us' },
    });
    const ids = [localStart, eu, us].map(({ started, status }) => [started, status.connector_id]);
    expect(ids).toEqual([
      [true, 'data'],
      [true, 'es-eu'],
      [true, 'es-us'],
    ]);
    // Starting one again while it runs returns it, per key.
    expect(
      await call(start, { path: { source: 'elasticsearch' }, body: { connector_id: 'es-us' } })
    ).toMatchObject({ started: false, status: { scan_id: us.status.scan_id } });
    await finish();

    expect([...objects.keys()].sort()).toEqual([
      'elasticsearch:data',
      'elasticsearch:es-eu',
      'elasticsearch:es-us',
    ]);
    expect(local.search).toHaveBeenCalledTimes(3);
    expect(executeConnector.mock.calls.filter(([, id]) => id !== 'gh')).toHaveLength(6);
    const listed = await call(list);
    expect(
      listed.connectors.map(({ connector_id: id, connector_name: name }) => [id, name])
    ).toEqual(
      expect.arrayContaining([
        ['data', 'Elasticsearch data'],
        ['es-eu', 'EU cluster'],
        ['es-us', 'US cluster'],
      ])
    );
  });

  it('fails the scan with a friendly message and no secret when the connector cannot read', async () => {
    const { call, objects } = setupConnectors(() => ({
      status: 'error',
      message: 'Elasticsearch error (security_exception): 403 forbidden for ApiKey abc123secret',
    }));
    await call(start, { path: { source: 'elasticsearch' }, body: { connector_id: 'es-eu' } });
    await finish();
    const scan = objects.get('elasticsearch:es-eu')!.scans[0];
    expect(scan.state).toBe('failed');
    expect(scan.error).toBe('The API key cannot read this source. Check its permissions.');
    expect(JSON.stringify(scan)).not.toContain('abc123secret');
  });

  it('is partial, with a note, when only a later search fails', async () => {
    const { call, objects } = setupConnectors((_id, { subActionParams }) =>
      subActionParams.index === 'traces-*'
        ? { status: 'error', message: 'Elasticsearch request failed: https://u:pw@es.example:9243' }
        : { status: 'ok', data: services }
    );
    await call(start, { path: { source: 'elasticsearch' }, body: { connector_id: 'es-eu' } });
    await finish();
    const scan = objects.get('elasticsearch:es-eu')!.scans[0];
    expect(scan).toMatchObject({ state: 'done', truncated: true, counts: { services: 1 } });
    expect(scan.notes?.join(' ')).toMatch(/Could not read dependencies/);
    expect(JSON.stringify(scan)).not.toContain('u:pw');
  });

  it('refuses a connector that is missing or not an Elasticsearch connector', async () => {
    const { call, executeConnector } = setupConnectors();
    for (const id of ['nope', 'gh']) {
      await expect(
        call(start, { path: { source: 'elasticsearch' }, body: { connector_id: id } })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      await expect(
        call(check, { path: { source: 'elasticsearch' }, body: { connector_id: id } })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
    }
    expect(executeConnector).not.toHaveBeenCalled();
  });

  it('checks the connector with a size 0 search and answers ok or auth_failed', async () => {
    const ok = setupConnectors(() => ({ status: 'ok', data: { took: 1, hits: { hits: [] } } }));
    expect(
      await ok.call(check, { path: { source: 'elasticsearch' }, body: { connector_id: 'es-eu' } })
    ).toEqual({ result: 'ok' });
    expect(ok.executeConnector).toHaveBeenCalledWith(
      expect.anything(),
      'es-eu',
      expect.objectContaining({
        subAction: 'search',
        subActionParams: expect.objectContaining({ size: 0 }),
      })
    );

    const denied = setupConnectors(() => ({
      status: 'error',
      message: 'Elasticsearch authentication failed. Check your API key or username/password.',
    }));
    expect(
      await denied.call(check, {
        path: { source: 'elasticsearch' },
        body: { connector_id: 'es-eu' },
      })
    ).toMatchObject({ result: 'auth_failed', hint: expect.stringMatching(/Elasticsearch/) });
    expect(JSON.stringify(denied.executeConnector.mock.results)).not.toMatch(/ApiKey/);
  });
});
