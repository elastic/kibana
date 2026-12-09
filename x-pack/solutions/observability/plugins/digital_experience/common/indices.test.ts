/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, getRemoteClusterAliases, resolveIndices } from './indices';
import {
  OTEL_LOGS_INDEX,
  OTEL_REPLAY_LOGS_INDEX,
  OTEL_TELEMETRY_LOGS_INDEX,
  OTEL_TRACES_INDEX,
} from './otel_data';
import { MOBILE_SESSIONS_INDEX_PATTERN, SESSIONS_INDEX_PATTERN } from './sessions';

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
      mobileSessions: MOBILE_SESSIONS_INDEX_PATTERN,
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
      `${MOBILE_SESSIONS_INDEX_PATTERN},*:${MOBILE_SESSIONS_INDEX_PATTERN},eu-west:${MOBILE_SESSIONS_INDEX_PATTERN}`
    );
  });

  it('leaves the replay records out of the telemetry logs of every cluster', () => {
    expect(resolveIndices(['eu-west']).telemetryLogs).toBe(
      'logs-*.otel-*,eu-west:logs-*.otel-*,-logs-rum.replay.otel-*,-eu-west:logs-rum.replay.otel-*'
    );
  });
});
