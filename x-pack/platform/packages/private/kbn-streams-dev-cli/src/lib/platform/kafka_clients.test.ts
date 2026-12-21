/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KubeObject } from '../kubernetes/kubectl';
import { findOutdatedKafkaClients, findUnreadableTopics } from './kafka_clients';

const pod = (name: string, startedAt?: string, deletionTimestamp?: string): KubeObject => ({
  metadata: { name, deletionTimestamp },
  status: {
    containerStatuses: [{ state: startedAt ? { running: { startedAt } } : { waiting: {} } }],
  },
});

const CLIENTS = [{ name: 'ingest' }, { name: 'index' }, { name: 'streams-default' }];
const BROKER = [pod('warpstream-1', '2026-12-16T12:08:50Z')];

const findOutdated = (pods: KubeObject[], broker = BROKER): string[] =>
  findOutdatedKafkaClients(CLIENTS, broker, () => pods).map(({ name }) => name);

describe('findOutdatedKafkaClients', () => {
  it('names the clients that started before the broker did', () => {
    expect(
      findOutdated([
        pod('ingest-abc', '2026-12-16T12:06:00Z'),
        pod('index-abc', '2026-12-16T12:09:00Z'),
        pod('streams-default-abc', '2026-12-16T11:00:00Z'),
      ])
    ).toEqual(['ingest', 'streams-default']);
  });

  it('leaves alone clients that are still starting, absent, or someone else', () => {
    expect(
      findOutdated([pod('ingest-abc'), pod('indexer-of-another-kind-abc', '2026-12-16T10:00:00Z')])
    ).toEqual([]);
  });

  it('ignores a pod that is being replaced', () => {
    expect(
      findOutdated([
        pod('ingest-old', '2026-12-16T12:06:00Z', '2026-12-16T12:10:00Z'),
        pod('ingest-new', '2026-12-16T12:10:00Z'),
      ])
    ).toEqual([]);
  });

  it('finds nothing to compare with when the broker is not running', () => {
    const old = [pod('ingest-abc', '2026-12-16T10:00:00Z')];

    expect(findOutdated(old, [])).toEqual([]);
    expect(findOutdated(old, [pod('warpstream-1')])).toEqual([]);
  });
});

describe('findUnreadableTopics', () => {
  const NOW_MS = Date.parse('2026-12-17T11:57:00Z');
  const fetchError = (timestamp: string, topic: string): string =>
    JSON.stringify({
      'log.level': 'error',
      '@timestamp': timestamp,
      message: 'consumer fetch error',
      error: { message: 'UNKNOWN_TOPIC_ID: This server does not host this topic ID.' },
      topic,
    });

  it('names each topic the collector keeps failing to read, once', () => {
    const log = [
      fetchError('2026-12-17T11:56:05Z', 'mi.raw.traces.dev.default'),
      fetchError('2026-12-17T11:56:10Z', 'mi.raw.logs.dev.default'),
      fetchError('2026-12-17T11:56:40Z', 'mi.raw.traces.dev.default'),
      fetchError('2026-12-17T11:56:42Z', 'mi.raw.logs.dev.default'),
      fetchError('2026-12-17T11:56:52Z', 'mi.raw.logs.dev.default'),
    ].join('\n');

    expect(findUnreadableTopics(log, NOW_MS)).toEqual([
      'mi.raw.logs.dev.default',
      'mi.raw.traces.dev.default',
    ]);
  });

  it('ignores a collector that failed briefly after reconnecting', () => {
    const log = [
      fetchError('2026-12-17T11:56:45Z', 'mi.raw.logs.dev.default'),
      fetchError('2026-12-17T11:56:55Z', 'mi.raw.logs.dev.default'),
    ].join('\n');

    expect(findUnreadableTopics(log, NOW_MS)).toEqual([]);
  });

  it('ignores errors the collector has since recovered from, and other log lines', () => {
    const log = [
      fetchError('2026-12-17T11:55:10Z', 'mi.raw.logs.dev.default'),
      fetchError('2026-12-17T11:56:00Z', 'mi.raw.logs.dev.default'),
      '{"log.level":"info","@timestamp":"2026-12-17T11:56:50Z","message":"metadata update triggered"}',
      'not json',
    ].join('\n');

    expect(findUnreadableTopics(log, NOW_MS)).toEqual([]);
  });
});
