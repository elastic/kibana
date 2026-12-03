/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MOBILE_FIELDS } from '../../../../common/mobile/fields';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getCrashFilterOptions, getCrashGroups, getCrashReleases } from './get_crash_groups';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2021-01-18T12:00:00.000Z');
const END = Date.parse('2021-01-18T13:00:00.000Z');

const groupRow = (fingerprint: string, overrides: Record<string, unknown> = {}) => ({
  fingerprint,
  users: 3,
  events: 3,
  sessions: 3,
  first_seen: '2021-01-18T12:05:00.000Z',
  last_seen: '2021-01-18T12:55:00.000Z',
  exception_type: 'java.lang.NullPointerException',
  message: 'TrackRecorder is null',
  first_release: '4.2.0',
  last_release: '4.2.0',
  ...overrides,
});

const historyRow = (fingerprint: string, overrides: Record<string, unknown> = {}) => ({
  fingerprint,
  releases: '4.2.0',
  first_seen: '2021-01-18T12:05:00.000Z',
  first_release: '4.2.0',
  ...overrides,
});

describe('getCrashGroups', () => {
  it('has no groups, and runs no other query, without crashes', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));

    const groups = await getCrashGroups({
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(groups).toEqual([]);
    expect(client.esql.query).toHaveBeenCalledTimes(1);
  });

  it('reads no freeze past the range, as freezes are sent as they happen, but the crashes that tell the newest release', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('anr', { exception_type: 'anr' })]))
      .mockResolvedValueOnce(esqlResponse([historyRow('anr')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    await getCrashGroups({
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
      kind: 'freezes',
    });

    const ends = client.esql.query.mock.calls.map(
      ([request]) => JSON.stringify(request.filter).match(/"lt":(\d+)/)?.[1]
    );
    // A crash sent the next day can be the first sighting of a newer release
    expect(ends).toEqual([String(END), String(END), String(END + 24 * 60 * 60 * 1000)]);
  });

  it('reads the top frame of freeze groups only, none for a freeze without frames', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          groupRow('hang', {
            exception_type: 'AppHang',
            top_frame: 'RideIos PricingCache.recompute()',
          }),
          groupRow('bare', { exception_type: 'AppHang', top_frame: '' }),
        ])
      )
      .mockResolvedValueOnce(esqlResponse([]));

    const freezeGroups = await getCrashGroups({
      esClient,
      filters: { serviceName: 'ride-ios' },
      start: START,
      end: END,
      kind: 'freezes',
    });
    await getCrashGroups({
      esClient,
      filters: { serviceName: 'ride-ios' },
      start: START,
      end: END,
    });

    expect(freezeGroups.map(({ topFrame }) => topFrame)).toEqual([
      'RideIos PricingCache.recompute()',
      null,
    ]);
    const [[freezesRequest], , [crashesRequest]] = client.esql.query.mock.calls;
    expect(freezesRequest.query).toContain('top_frame = LAST(REPLACE(CASE(');
    expect(crashesRequest.query).not.toContain('top_frame');
  });

  it('marks new the groups only the newest release crashed on, in their order', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          groupRow('npe'),
          groupRow('oom', {
            users: 2,
            events: 10,
            exception_type: 'java.lang.OutOfMemoryError',
            first_release: '4.1.0',
          }),
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([
          {
            fingerprint: 'npe',
            releases: '4.2.0',
            first_seen: '2021-01-18T12:05:00.000Z',
            first_release: '4.2.0',
          },
          {
            fingerprint: 'oom',
            releases: ['4.1.0', '4.2.0'],
            first_seen: '2021-01-02T09:00:00.000Z',
            first_release: '4.1.0',
          },
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([{ 'service.name': 'trailmap-android', latest_release: '4.2.0' }])
      );

    const groups = await getCrashGroups({
      esClient,
      filters: {
        serviceName: 'trailmap-android',
        filters: { release: [{ value: '4.2.0', exclude: false }] },
      },
      start: START,
      end: END,
      environment: 'production',
    });

    expect(groups).toEqual([
      {
        fingerprint: 'npe',
        type: 'java.lang.NullPointerException',
        message: 'TrackRecorder is null',
        topFrame: null,
        users: 3,
        events: 3,
        sessions: 3,
        firstSeen: { time: '2021-01-18T12:05:00.000Z', release: '4.2.0' },
        lastSeen: { time: '2021-01-18T12:55:00.000Z', release: '4.2.0' },
        newInRelease: '4.2.0',
      },
      expect.objectContaining({
        fingerprint: 'oom',
        users: 2,
        events: 10,
        // Its first crash in the lookback, before the range.
        firstSeen: { time: '2021-01-02T09:00:00.000Z', release: '4.1.0' },
        newInRelease: null,
      }),
    ]);

    const [[groupsRequest], [historyRequest], [latestRequest]] = client.esql.query.mock.calls;
    // Crashes sent on the next launch are in the timestamp filter, a day past the range.
    expect(groupsRequest.filter).toEqual({
      bool: {
        filter: [
          { range: { '@timestamp': { gte: START, lt: END + DAY, format: 'epoch_millis' } } },
          expect.anything(),
        ],
      },
    });
    expect(groupsRequest.query).toContain('WHERE crash_release IN ("4.2.0")');
    // The first crash and the new check look 30 days back on every release, whatever the filter,
    // fingerprinting only the crashes of the groups' types.
    expect(historyRequest.query).toContain('WHERE fingerprint IN ("npe", "oom")');
    expect(historyRequest.query).toContain(
      '`attributes.exception.type` IN ("java.lang.NullPointerException", "java.lang.OutOfMemoryError")'
    );
    expect(historyRequest.query).not.toContain('crash_release IN ("4.2.0")');
    expect(historyRequest.params).toEqual(
      expect.arrayContaining([{ crash_start: new Date(END - 30 * DAY).toISOString() }])
    );
    // A crash sent late is in no count, but still shows its group was on its release.
    expect(groupsRequest.query).toContain('AND NOT COALESCE(');
    expect(historyRequest.query).not.toContain('NOT COALESCE(');
    expect(historyRequest.query).toContain(
      'TO_DATETIME(observed_timestamp) + 30 days >= @timestamp'
    );
    // As late as a crash sent late is still dated when it happened.
    expect(historyRequest.filter).toEqual({
      bool: {
        filter: [
          {
            range: {
              '@timestamp': { gte: END - 30 * DAY, lt: END + 30 * DAY, format: 'epoch_millis' },
            },
          },
          expect.anything(),
        ],
      },
    });
    expect(latestRequest.params).toEqual([
      { service_name: 'trailmap-android' },
      { release_end: new Date(END).toISOString() },
    ]);
    // As far as the crashes, so a release a late crash first shows can be the newest, but past the
    // range only from crashes that happened in it, dated when they happened.
    expect(latestRequest.query).toContain(
      '| FORK (WHERE @timestamp < release_end | EVAL release_seen_at = @timestamp) (WHERE @timestamp >= release_end AND (event_name IN ("app.crash", "crash"))'
    );
    expect(latestRequest.query).toContain('| WHERE crash_time < release_end |');
    expect(latestRequest.query).toContain('STATS first_seen = MIN(release_seen_at)');
    expect(latestRequest.filter).toEqual({
      bool: {
        filter: [
          {
            range: {
              '@timestamp': { gte: END - 30 * DAY, lt: END + DAY, format: 'epoch_millis' },
            },
          },
          expect.anything(),
        ],
      },
    });
  });

  it('marks nothing new without a newest release', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe', { first_release: null })]))
      .mockResolvedValueOnce(
        esqlResponse([
          {
            fingerprint: 'npe',
            releases: null,
            first_seen: '2021-01-18T12:05:00.000Z',
            first_release: null,
          },
        ])
      )
      .mockResolvedValueOnce(esqlResponse([]));

    const [group] = await getCrashGroups({
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    expect(group.firstSeen.release).toBeNull();
  });

  it('looks for older releases over the whole range when it is longer than the lookback', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));
    const start = END - 90 * DAY;

    await getCrashGroups({
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start,
      end: END,
    });

    const [, [historyRequest]] = client.esql.query.mock.calls;
    expect(historyRequest.params).toEqual(
      expect.arrayContaining([{ crash_start: new Date(start).toISOString() }])
    );
  });

  it('looks for the first crash and the newest release on every OS version and connection, on the OS filtered', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    await getCrashGroups({
      esClient,
      filters: {
        serviceName: 'trailmap-android',
        filters: {
          os: [{ value: 'Android', exclude: false }],
          osVersion: [{ value: 'Android 12', exclude: false }],
          network: [{ value: 'wifi', exclude: false }],
        },
      },
      start: START,
      end: END,
    });

    const [[groupsRequest], [historyRequest], [latestRequest]] = client.esql.query.mock.calls;
    expect(groupsRequest.query).toContain(') IN ("Android 12")');
    expect(groupsRequest.query).toContain('`attributes.network.connection.type` IN ("wifi")');
    [historyRequest, latestRequest].forEach(({ query }) => {
      expect(query).toContain('`resource.attributes.os.name` IN ("Android")');
      expect(query).not.toContain('IN ("Android 12")');
      expect(query).not.toContain('`attributes.network.connection.type` IN');
    });
  });

  it('never marks new a group of EDOT iOS reports, whose fingerprint changes with every build', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          groupRow('sigsegv', { exception_type: 'SIGSEGV', ios_reports: 2 }),
          groupRow('npe'),
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([
          historyRow('sigsegv', { first_seen: '2021-01-10T08:00:00.000Z' }),
          historyRow('npe'),
        ])
      )
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    const groups = await getCrashGroups({
      esClient,
      filters: { serviceName: 'transit-companion' },
      start: START,
      end: END,
    });

    // Both only on the newest release, but the iOS one's fingerprint can't tell an older build's.
    // Its first crash still comes from the lookback.
    expect(
      groups.map(({ fingerprint, firstSeen, newInRelease }) => ({
        fingerprint,
        firstSeen: firstSeen.time,
        newInRelease,
      }))
    ).toEqual([
      { fingerprint: 'sigsegv', firstSeen: '2021-01-10T08:00:00.000Z', newInRelease: null },
      { fingerprint: 'npe', firstSeen: '2021-01-18T12:05:00.000Z', newInRelease: '4.2.0' },
    ]);
    const [, [historyRequest]] = client.esql.query.mock.calls;
    expect(historyRequest.query).toContain('WHERE fingerprint IN ("sigsegv", "npe")');
  });

  it("keeps the range's first crash of a group the lookback misses", async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    const [group] = await getCrashGroups({
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.firstSeen).toEqual({ time: '2021-01-18T12:05:00.000Z', release: '4.2.0' });
    expect(group.newInRelease).toBeNull();
  });
});

describe('getCrashGroups, the lookback', () => {
  it('fingerprints the crashes of every type when a group has a stored fingerprint', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe', { stored_fingerprints: 1 })]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    await getCrashGroups({
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    // Its computed crashes can have another type than the stored one the group shows.
    const [, [historyRequest]] = client.esql.query.mock.calls;
    expect(historyRequest.query).not.toContain('`attributes.exception.type` IN');
  });
});

describe('getCrashGroups, the newest release', () => {
  it('never marks new a group with crashes without a release, which could be older', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe', { unversioned: 2 })]));

    const [group] = await getCrashGroups({
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    // No group can be new, so the newest release, which reads every document, isn't looked for.
    expect(client.esql.query).toHaveBeenCalledTimes(2);
  });

  it('never marks new a group whose EDOT iOS reports are only in the lookback', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('sigkill', { exception_type: 'SIGKILL' })]))
      .mockResolvedValueOnce(esqlResponse([historyRow('sigkill', { ios_reports: 1 })]));

    const [group] = await getCrashGroups({
      esClient,
      filters: { serviceName: 'transit-companion' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    expect(client.esql.query).toHaveBeenCalledTimes(2);
  });

  it('looks for the newest release only once a group crashed on one release alone', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe'), groupRow('oom')]))
      .mockResolvedValueOnce(
        esqlResponse([
          historyRow('npe', { releases: ['4.1.0', '4.2.0'] }),
          historyRow('oom', { releases: '4.2.0' }),
        ])
      )
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    const groups = await getCrashGroups({
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(groups.map(({ newInRelease }) => newInRelease)).toEqual([null, '4.2.0']);
    const [, , [latestRequest]] = client.esql.query.mock.calls;
    expect(latestRequest.query).toContain('latest_release');
  });
});

describe('getCrashReleases', () => {
  it('counts the crashes per release that crashed, whatever the release filter', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(
      esqlResponse([
        { release: '8.5.0', events: 2 },
        { release: '8.4.0', events: 1 },
        { release: null, events: 4 },
      ])
    );

    const releases = await getCrashReleases({
      esClient,
      filters: {
        serviceName: 'ride-ios',
        filters: {
          os: [{ value: 'iOS', exclude: false }],
          release: [{ value: '8.4.0', exclude: false }],
        },
      },
      start: START,
      end: END,
    });

    expect(releases).toEqual([
      { key: '8.5.0', count: 2 },
      { key: '8.4.0', count: 1 },
    ]);
    const [[request]] = client.esql.query.mock.calls;
    expect(request.query).toContain('STATS events = COUNT(*) BY release = crash_release');
    expect(request.query).not.toContain('crash_release IN');
    expect(request.query).toContain('`resource.attributes.os.name` IN ("iOS")');
    // Newest first, as the KPIs' release picker lists them.
    expect(request.query).toContain('SORT numeric_release DESC NULLS LAST, release DESC');
    // Crashes sent on the next launch are in the timestamp filter, a day past the range.
    expect(request.filter).toEqual({
      bool: {
        filter: [
          { range: { '@timestamp': { gte: START, lt: END + DAY, format: 'epoch_millis' } } },
          expect.anything(),
        ],
      },
    });
  });
});

describe('getCrashFilterOptions', () => {
  it('lists the OS names, OS versions and connections that crashed in the other filters, and every environment that did', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockImplementation(async ({ query }) => {
      if (query.includes('BY os_name')) {
        return esqlResponse([
          { os_name: 'iOS', events: 3 },
          { os_name: null, events: 1 },
        ]);
      }
      if (query.includes('BY os_version')) {
        return esqlResponse([
          { os_version: 'iOS 16', events: 2 },
          { os_version: 'x'.repeat(1000), events: 1 },
        ]);
      }
      if (query.includes('BY network_type')) {
        return esqlResponse([{ network_type: 'cell', events: 3 }]);
      }
      return esqlResponse([
        {
          docs: 3,
          [MOBILE_FIELDS.environment]: 'production',
          [MOBILE_FIELDS.environmentName]: null,
        },
      ]);
    });

    const options = await getCrashFilterOptions({
      esClient,
      filters: {
        serviceName: 'ride-ios',
        filters: {
          os: [{ value: 'iPadOS', exclude: false }],
          osVersion: [{ value: 'iPadOS 17', exclude: false }],
          release: [{ value: '8.4.0', exclude: false }],
          network: [{ value: 'wifi', exclude: false }],
        },
      },
      start: START,
      end: END,
      environment: 'staging',
    });

    // None the routes would reject as a filter.
    expect(options).toEqual({
      osNames: [{ key: 'iOS', count: 3 }],
      osVersions: [{ key: 'iOS 16', count: 2 }],
      networkTypes: [{ key: 'cell', count: 3 }],
      environments: ['production'],
    });
    const [[osRequest], [osVersionsRequest], [networkRequest], [environmentsRequest]] =
      client.esql.query.mock.calls;
    // The OS that crashed, as the filter reads it, and the connection of the launch that sent it.
    expect(osVersionsRequest.query).toContain(
      '| STATS events = COUNT(*) BY os_version = CASE(crash_os_version IS NULL OR crash_os_version == ""'
    );
    expect(osVersionsRequest.query).toContain('| WHERE os_version IS NOT NULL');
    expect(osVersionsRequest.query).not.toContain('IN ("iPadOS 17")');
    expect(osVersionsRequest.query).toContain('IN ("wifi")');
    expect(networkRequest.query).toContain(
      '| STATS events = COUNT(*) BY network_type = `attributes.network.connection.type`'
    );
    expect(networkRequest.query).not.toContain('IN ("wifi")');
    expect(networkRequest.query).toContain('IN ("iPadOS 17")');
    [osVersionsRequest, networkRequest].forEach(({ query, filter }) => {
      expect(query).toContain('IN ("iPadOS")');
      expect(query).toContain('WHERE crash_release IN ("8.4.0")');
      expect(filter).toEqual(osRequest.filter);
    });
    expect(osRequest.query).toContain('IN ("iPadOS 17")');
    expect(osRequest.query).toContain('IN ("wifi")');
    // Crashes, as the release picker beside it counts them, so sessionless ones count too.
    expect(osRequest.query).toContain(
      '| STATS events = COUNT(*) BY os_name = `resource.attributes.os.name` | SORT events DESC, os_name'
    );
    // The crashes of the range, sent late ones included, on any OS; the OS names in the release.
    [osRequest, environmentsRequest].forEach(({ query }) => {
      expect(query).toContain('crash_time >= TO_DATETIME(?crash_start)');
      expect(query).not.toContain('IN ("iPadOS")');
    });
    expect(osRequest.query).toContain('WHERE crash_release IN ("8.4.0")');
    expect(environmentsRequest.query).not.toContain('crash_release IN');
    const timestampRange = { gte: START, lt: END + DAY, format: 'epoch_millis' };
    expect(osRequest.filter).toEqual({
      bool: { filter: [{ range: { '@timestamp': timestampRange } }, expect.anything()] },
    });
    expect(osRequest.filter).not.toEqual(environmentsRequest.filter);
    // Every environment, so the picker lists the others too.
    expect(environmentsRequest.filter).toEqual({
      bool: { filter: [{ range: { '@timestamp': timestampRange } }, { match_all: {} }] },
    });
  });
});
