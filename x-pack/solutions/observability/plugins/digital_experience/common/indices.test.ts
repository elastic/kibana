/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CROSS_PROJECT_INDICES,
  LOCAL_INDICES,
  REMOTE_CLUSTER_NAME_PATTERN,
  addRemoteClusters,
  getRemoteClusterAliases,
  indicesOfSession,
  resolveClusterIndices,
  resolveIndices,
  searchesCluster,
} from './indices';
import {
  OTEL_LOGS_INDEX,
  OTEL_REPLAY_LOGS_INDEX,
  OTEL_TELEMETRY_LOGS_INDEX,
  OTEL_TRACES_INDEX,
} from './otel_data';
import {
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  MOBILE_SESSIONS_READ_PATTERN,
  SESSIONS_INDEX_PATTERN,
} from './sessions';

describe('getRemoteClusterAliases', () => {
  const clusters = [
    { name: 'eu-west', isConnected: true },
    { name: 'us-east', isConnected: false },
    { name: 'ap-south', isConnected: true },
  ];

  it('searches no remote cluster by default', () => {
    expect(
      getRemoteClusterAliases({ useAllRemoteClusters: false, selectedRemoteClusters: [] }, clusters)
    ).toEqual([]);
  });

  it('searches every remote cluster with a wildcard when all are used', () => {
    expect(
      getRemoteClusterAliases(
        { useAllRemoteClusters: true, selectedRemoteClusters: ['eu-west'] },
        clusters
      )
    ).toEqual(['*']);
  });

  it('searches the selected clusters this cluster has, one that is not connected too', () => {
    expect(
      getRemoteClusterAliases(
        { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west', 'us-east', 'gone'] },
        clusters
      )
    ).toEqual(['eu-west', 'us-east']);
  });

  it('searches every selected cluster when their connection is unknown', () => {
    expect(
      getRemoteClusterAliases({
        useAllRemoteClusters: false,
        selectedRemoteClusters: ['eu-west', 'us-east'],
      })
    ).toEqual(['eu-west', 'us-east']);
  });
});

describe('resolveIndices', () => {
  it('names this cluster alone by default, as the constants do', () => {
    expect(LOCAL_INDICES).toEqual({
      logs: OTEL_LOGS_INDEX,
      traces: OTEL_TRACES_INDEX,
      replay: OTEL_REPLAY_LOGS_INDEX,
      telemetryLogs: OTEL_TELEMETRY_LOGS_INDEX,
      browserSessions: SESSIONS_INDEX_PATTERN,
      mobileSessions: MOBILE_SESSIONS_READ_PATTERN,
      mobileCrashGroups: MOBILE_CRASH_GROUPS_READ_PATTERN,
      remoteClusters: [],
    });
  });

  it('adds every pattern on every remote cluster, after this cluster', () => {
    const indices = resolveIndices(['*', 'eu-west']);

    expect(indices.logs).toBe('logs-*.otel-*,*:logs-*.otel-*,eu-west:logs-*.otel-*');
    expect(indices.traces).toBe('traces-*.otel-*,*:traces-*.otel-*,eu-west:traces-*.otel-*');
    expect(indices.browserSessions).toBe(
      `${SESSIONS_INDEX_PATTERN},*:${SESSIONS_INDEX_PATTERN},eu-west:${SESSIONS_INDEX_PATTERN}`
    );
    expect(indices.mobileSessions).toBe(
      `${MOBILE_SESSIONS_READ_PATTERN},*:${MOBILE_SESSIONS_READ_PATTERN},eu-west:${MOBILE_SESSIONS_READ_PATTERN}`
    );
    expect(indices.mobileCrashGroups).toBe(
      `${MOBILE_CRASH_GROUPS_READ_PATTERN},*:${MOBILE_CRASH_GROUPS_READ_PATTERN},eu-west:${MOBILE_CRASH_GROUPS_READ_PATTERN}`
    );
  });

  it('leaves the replay records out of the telemetry logs of every cluster', () => {
    expect(resolveIndices(['eu-west']).telemetryLogs).toBe(
      'logs-*.otel-*,eu-west:logs-*.otel-*,-logs-rum.replay.otel-*,-eu-west:logs-rum.replay.otel-*'
    );
  });
});

describe('CROSS_PROJECT_INDICES', () => {
  it("names this project's indices alone, with no cluster prefix, and says it is cross-project", () => {
    expect(CROSS_PROJECT_INDICES).toEqual({ ...LOCAL_INDICES, isCrossProjectSearch: true });
    expect(CROSS_PROJECT_INDICES.logs).not.toContain(':');
  });
});

describe('searchesCluster', () => {
  it('is true for a cluster the indices name, and false for one they do not', () => {
    const indices = resolveIndices(['eu-west']);

    expect(searchesCluster(indices, 'eu-west')).toBe(true);
    expect(searchesCluster(indices, 'us-east')).toBe(false);
  });

  it('is true for any cluster when all of them are searched', () => {
    expect(searchesCluster(resolveIndices(['*']), 'us-east')).toBe(true);
  });

  it('is false for every cluster when only this cluster is searched', () => {
    expect(searchesCluster(LOCAL_INDICES, 'eu-west')).toBe(false);
  });
});

describe('indicesOfSession', () => {
  const selection = resolveIndices(['eu-west', 'us-east']);

  it("is the cluster the session lives on's alone, whatever else the space searches", () => {
    expect(indicesOfSession(selection, 'eu-west')).toEqual(resolveClusterIndices('eu-west'));
  });

  it("is this cluster's alone for a session of its own, so a remote cluster being down does not fail it", () => {
    expect(indicesOfSession(selection, undefined)).toBe(LOCAL_INDICES);
    expect(indicesOfSession(selection, null)).toBe(LOCAL_INDICES);
  });

  it("is the space's indices under cross-project search, which routes by itself", () => {
    expect(indicesOfSession(CROSS_PROJECT_INDICES, undefined)).toBe(CROSS_PROJECT_INDICES);
  });
});

describe('REMOTE_CLUSTER_NAME_PATTERN', () => {
  it.each(['eu-west', 'eu_west', 'eu.west', 'EU1', 'a'])('takes %s', (name) => {
    expect(REMOTE_CLUSTER_NAME_PATTERN.test(name)).toBe(true);
  });

  it.each(['foo,logs-*', 'eu-*', 'eu:west', '-eu-west', 'eu west', '', '*'])(
    'does not take %j, which would search more than the cluster',
    (name) => {
      expect(REMOTE_CLUSTER_NAME_PATTERN.test(name)).toBe(false);
    }
  );
});

describe('addRemoteClusters', () => {
  it('adds the same patterns on every remote cluster after the cluster own', () => {
    expect(addRemoteClusters('traces-apm*,traces-*.otel-*', ['eu-west', '*'])).toBe(
      'traces-apm*,traces-*.otel-*,eu-west:traces-apm*,eu-west:traces-*.otel-*,*:traces-apm*,*:traces-*.otel-*'
    );
  });

  it('puts an exclusion on the remote clusters too, after the cluster alias', () => {
    expect(addRemoteClusters('traces-*,-traces-private*', ['eu-west'])).toBe(
      'traces-*,-traces-private*,eu-west:traces-*,-eu-west:traces-private*'
    );
  });

  it('leaves the expression as it is, trimmed, without remote clusters', () => {
    expect(addRemoteClusters(' traces-apm* , traces-*.otel-* ', [])).toBe(
      'traces-apm*,traces-*.otel-*'
    );
  });
});

describe('addRemoteClusters with patterns that name a cluster already', () => {
  it('keeps them as they are, and does not name a cluster again or list one twice', () => {
    expect(
      addRemoteClusters('traces-apm*,eu-west:traces-apm*,-us-east:traces-old*', ['eu-west'])
    ).toBe('traces-apm*,eu-west:traces-apm*,-us-east:traces-old*');
  });
});
