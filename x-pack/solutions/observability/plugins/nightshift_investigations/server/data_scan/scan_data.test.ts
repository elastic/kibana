/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { dataScanRunner } from '../source_scan/run_scan';
import { createScanJobManager } from '../source_scan/scan_jobs';
import { setupScanStatusStore, settle } from '../source_scan/scan_test_utils';
import {
  DATA_SCAN_INDEX_PATTERNS,
  DATA_SCAN_MAX_SERVICES,
  buildDependenciesSearch,
  buildLocationsSearch,
  buildServicesSearch,
} from './queries';
import { NO_TELEMETRY_NOTE, describeLocation, dependsOnIds } from './scan_data';

const request = httpServerMock.createKibanaRequest();
const NOW = new Date('2026-12-09T12:00:00Z');
// Relative to the real clock: the scan says "last seen 2m ago" from it.
const minutesAgo = (m: number) => Date.now() - m * 60 * 1000;

const terms = (keys: Array<string | [string, Record<string, unknown>]>, other = 0) => ({
  sum_other_doc_count: other,
  buckets: keys.map((key) =>
    typeof key === 'string' ? { key, doc_count: 10 } : { key: key[0], doc_count: 10, ...key[1] }
  ),
});

/** What Elasticsearch answers to the three searches, for a small shop. */
const answers = {
  services: (other = 0) => ({
    timed_out: false,
    _shards: { failed: 0 },
    aggregations: {
      services: terms(
        [
          [
            'checkout',
            {
              last_seen: { value: minutesAgo(2) },
              environments: terms(['production', 'staging']),
              versions: terms(['1.4.2']),
              sdk_language: terms(['java']),
              apm_language: terms([]),
              signals: terms([
                ['traces', { datasets: terms(['apm']) }],
                ['logs', { datasets: terms(['apm.app.checkout']) }],
              ]),
            },
          ],
          [
            'Payments-API',
            {
              last_seen: { value: minutesAgo(90) },
              environments: terms(['production']),
              versions: terms([]),
              sdk_language: terms([]),
              apm_language: terms(['go']),
              signals: terms([['traces', { datasets: terms(['apm']) }]]),
            },
          ],
        ],
        other
      ),
    },
  }),
  locations: {
    aggregations: {
      services: terms([
        [
          'checkout',
          {
            hosts: { value: 3 },
            ecs_clusters: terms([]),
            otel_clusters: terms([
              [
                'prod-eu',
                {
                  namespaces: terms([
                    [
                      'payments-team',
                      {
                        region: terms(['eu-west-1']),
                        provider: terms(['aws']),
                        hosts: { value: 3 },
                      },
                    ],
                  ]),
                },
              ],
            ]),
            ecs_namespaces: terms([]),
            otel_namespaces: terms(['payments-team']),
            regions: terms(['eu-west-1']),
            owner_0: terms(['payments']),
          },
        ],
        [
          'payments-api',
          {
            hosts: { value: 2 },
            regions: terms([['us-east-1', { provider: terms(['gcp']), hosts: { value: 2 } }]]),
          },
        ],
      ]),
    },
  },
  dependencies: {
    aggregations: {
      services: terms([
        [
          'checkout',
          {
            dest_0: terms([
              [
                'postgresql/payments-db',
                { span_type: terms(['db']), span_subtype: terms(['postgresql']) },
              ],
              [
                'kafka/checkout-queue',
                { span_type: terms(['messaging']), span_subtype: terms(['kafka']) },
              ],
              [
                'api.stripe.com:443',
                { span_type: terms(['external']), span_subtype: terms(['http']) },
              ],
            ]),
            dest_1: terms([['payments-api', { span_type: terms(['external']) }]]),
          },
        ],
      ]),
    },
  },
};

const fakeEs = (
  answer: (index: string, aggs: string[]) => unknown | Promise<unknown> = (index, aggs) =>
    index === 'traces-*'
      ? answers.dependencies
      : aggs.includes('environments')
        ? answers.services()
        : answers.locations
) => {
  const search = jest.fn(
    async (
      body: { index: string; aggs: { services: { aggs: object } } },
      _options?: { requestTimeout: number; maxRetries: number; signal: AbortSignal }
    ) => answer(body.index, Object.keys(body.aggs.services.aggs))
  );
  return { search };
};

const setup = (esClient: ReturnType<typeof fakeEs>, options: { seen?: string[] } = {}) => {
  const ownership = setupOwnership();
  const { store } = setupScanStatusStore();
  const scanJobs = createScanJobManager({ now: () => NOW });
  const start = () =>
    scanJobs.start({
      spaceId: 'default',
      source: 'elasticsearch',
      connectorId: 'data',
      connectorName: 'Elasticsearch data',
      store,
      run: dataScanRunner({
        ownership: ownership.client,
        request,
        logger: loggingSystemMock.createLogger(),
        esClient: esClient as never,
        getObservedNames: async () => options.seen ?? [],
      }),
    });
  const finished = async (scanId: string) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    await settle(10);
    return scanJobs.getScan('default', store, scanId);
  };
  return { ownership, scanJobs, store, start, finished };
};

describe('data scan queries', () => {
  it('reads the local data patterns over the last 24 hours with bounded sizes and a per-query timeout', () => {
    const search = buildServicesSearch();
    expect(search.index).toBe(DATA_SCAN_INDEX_PATTERNS.join(','));
    expect(search).toMatchObject({
      size: 0,
      timeout: '20s',
      ignore_unavailable: true,
      query: { range: { '@timestamp': { gte: 'now-24h' } } },
    });
    expect(search.aggs.services.terms.size).toBe(DATA_SCAN_MAX_SERVICES);
    expect(buildDependenciesSearch().index).toBe('traces-*');
    expect(JSON.stringify(buildLocationsSearch())).toContain('k8s.namespace.name');
  });

  it('describes a location and the map ids of what a service calls', () => {
    expect(
      describeLocation({
        namespace: 'payments',
        cluster: 'prod-eu',
        provider: 'aws',
        region: 'us-east-1',
        host_count: 1,
      })
    ).toBe('namespace payments, cluster prod-eu, aws us-east-1 (1 host)');
    expect(
      dependsOnIds(
        [
          { destination: 'Payments-API', kind: 'external', calls: 1 },
          { destination: 'postgresql/db', kind: 'database', calls: 1 },
        ],
        new Set(['payments-api'])
      )
    ).toEqual(['service:payments-api', 'dependency:postgresql/db']);
  });
});

describe('data scan', () => {
  it('writes services with environments, where they run and what they call, then weaves', async () => {
    const es = fakeEs();
    const { ownership, start, finished, scanJobs, store } = setup(es);
    const weave = jest.spyOn(ownership.client, 'weave');

    const { status } = await start();
    expect(status.label).toMatch(/^Data scan · /);
    const done = await finished(status.scan_id);

    expect(es.search).toHaveBeenCalledTimes(3);
    expect(es.search.mock.calls[0][1]).toMatchObject({ requestTimeout: 20000, maxRetries: 0 });
    expect(done).toMatchObject({
      state: 'done',
      truncated: false,
      connector_name: 'Elasticsearch data',
      counts: { services: 2, environments: 2, hosts: 5, dependencies: 4, owner_hints: 1 },
    });
    expect(weave).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ learnedIn: expect.objectContaining({ source: 'elasticsearch' }) })
    );

    const checkout = await ownership.client.getService(request, 'checkout');
    expect(checkout.status).toBe('suggested');
    expect(checkout.learned_in).toMatchObject({
      kind: 'scan',
      label: expect.stringMatching(/^Data scan/),
    });
    expect(checkout.locations).toEqual([
      {
        cluster: 'prod-eu',
        namespace: 'payments-team',
        region: 'eu-west-1',
        provider: 'aws',
        host_count: 3,
      },
    ]);
    const observed = (field: string) => checkout.meta?.[field]?.observation;
    expect(observed('seen_in')).toMatchObject({
      evidence_source: 'elasticsearch',
      summary: 'Seen in traces-apm*, logs-apm.app.checkout* · last seen 2m ago',
    });
    expect(observed('environments')?.value).toBe('production, staging');
    expect(observed('version')?.value).toBe('1.4.2');
    expect(observed('language')?.value).toBe('java');
    expect(observed('runs_in')?.summary).toBe(
      'Runs in: namespace payments-team, cluster prod-eu, aws eu-west-1 (3 hosts)'
    );
    expect(observed('calls')?.value).toBe(
      'postgresql/payments-db (postgresql), kafka/checkout-queue (kafka), api.stripe.com:443 (http), payments-api (service)'
    );
    // The owner hint from the team label: a suggestion, nothing more.
    expect(checkout.owner).toMatchObject({ team: 'payments', status: 'suggested' });

    const payments = await ownership.client.getService(request, 'payments-api');
    expect(payments.locations).toEqual([{ region: 'us-east-1', provider: 'gcp', host_count: 2 }]);
    expect(payments.meta?.language?.observation?.value).toBe('go');

    const feed = await scanJobs.readFeed({ spaceId: 'default', store, scanIds: [status.scan_id] });
    const node = feed.nodes.find(({ id }) => id === 'service:checkout');
    expect(node).toMatchObject({ source: 'elasticsearch', owner_team_id: 'team:payments' });
    expect(node?.depends_on).toEqual([
      'dependency:postgresql/payments-db',
      'dependency:kafka/checkout-queue',
      'dependency:api.stripe.com:443',
      'service:payments-api',
    ]);
    expect(feed.nodes.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['service:payments-api', 'team:payments'])
    );
  });

  it('merges with a record another source found by the same name', async () => {
    const { ownership, start, finished } = setup(fakeEs());
    await ownership.client.observe(request, {
      entity: 'service',
      name: 'Checkout',
      source: 'PagerDuty',
      evidence_source: 'pagerduty',
    });
    const { status } = await start();
    await finished(status.scan_id);
    const services = await ownership.client.listServices(request);
    expect(services.map(({ name }) => name).sort()).toEqual(['checkout', 'payments-api']);
    expect(services.find(({ name }) => name === 'checkout')!.locations).toHaveLength(1);
  });

  it('finishes with zero counts and a note when there is no telemetry', async () => {
    const { start, finished } = setup(
      fakeEs(() => ({ aggregations: { services: { buckets: [] } } }))
    );
    const { status } = await start();
    const done = await finished(status.scan_id);
    expect(done).toMatchObject({
      state: 'done',
      counts: { services: 0, environments: 0, hosts: 0, dependencies: 0, owner_hints: 0 },
      notes: [NO_TELEMETRY_NOTE],
    });
  });

  it('writes what it could read and says it is partial', async () => {
    const { ownership, start, finished } = setup(
      fakeEs((index, aggs) => {
        if (index === 'traces-*') {
          throw new Error('search_phase_execution_exception https://elastic:secret@es.local:9200');
        }
        return aggs.includes('environments') ? answers.services(120) : answers.locations;
      })
    );
    const { status } = await start();
    const done = await finished(status.scan_id);
    expect(done?.state).toBe('done');
    expect(done?.truncated).toBe(true);
    expect(done?.counts).toMatchObject({ services: 2, dependencies: 0 });
    expect(done?.notes?.join(' ')).toMatch(/Could not read dependencies/);
    expect(done?.notes?.join(' ')).not.toContain('secret');
    expect(done?.notes).toContain('Only the busiest services, places and calls were read.');
    const checkout = await ownership.client.getService(request, 'checkout');
    expect(checkout.meta?.calls).toBeUndefined();
  });

  it('fails, scrubbed, when the services cannot be read at all', async () => {
    const { start, finished } = setup(
      fakeEs(() => {
        throw new Error('security_exception: unable to authenticate ApiKey abc123');
      })
    );
    const { status } = await start();
    const done = await finished(status.scan_id);
    expect(done?.state).toBe('failed');
    expect(done?.error).toMatch(/Could not read services/);
    expect(done?.error).not.toContain('abc123');
  });

  it('gives up on slow searches after its overall limit and keeps what came back', async () => {
    const ownership = setupOwnership();
    const { store } = setupScanStatusStore();
    const scanJobs = createScanJobManager({ now: () => NOW });
    const { scanData } = await import('./scan_data');
    const { scanOwnership } = await import('../source_scan/scan_writes');
    const es = {
      search: jest.fn(
        (
          body: { index: string; aggs: { services: { aggs: object } } },
          options: { signal: AbortSignal }
        ) =>
          Object.keys(body.aggs.services.aggs).includes('environments')
            ? Promise.resolve(answers.services())
            : new Promise((_, reject) =>
                options.signal.addEventListener('abort', () => reject(new Error('aborted')))
              )
      ),
    };
    const { status } = await scanJobs.start({
      spaceId: 'default',
      source: 'elasticsearch',
      connectorId: 'data',
      store,
      run: (progress) =>
        scanData({
          esClient: es as never,
          ownership: scanOwnership(ownership.client, progress),
          request,
          progress,
          totalTimeoutMs: 20,
        }),
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    await settle(10);
    const done = await scanJobs.getScan('default', store, status.scan_id);
    expect(done).toMatchObject({ state: 'done', truncated: true, counts: { services: 2 } });
    expect(done?.notes?.join(' ')).toMatch(/it took too long/);
  });

  it('stops between writes when a person stops it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const es = fakeEs(async (index, aggs) => {
      await gate;
      return index === 'traces-*'
        ? answers.dependencies
        : aggs.includes('environments')
          ? answers.services()
          : answers.locations;
    });
    const { ownership, start, finished, scanJobs } = setup(es);
    const { status } = await start();
    scanJobs.stop('default', status.scan_id);
    release();
    const done = await finished(status.scan_id);
    expect(done?.state).toBe('stopped');
    expect(await ownership.client.listServices(request)).toEqual([]);
  });
});
