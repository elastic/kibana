/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Readable } from 'stream';
import {
  ANDROID_REPLAY_SCOPE_NAME,
  EVENT_APP_CRASH,
  IOS_REPLAY_SCOPE_NAME,
  MOBILE_REPLAY_FORMAT_MP4_H264,
  MOBILE_REPLAY_INDEX,
  MOBILE_REPLAY_VIDEO_EVENT_TYPE,
  timerange,
} from '@kbn/synthtrace-client';
import type { ScenarioInitOptions } from '../../cli/scenario';
import type { SynthtraceClients } from '../../cli/utils/clients_manager';
import type { OtelDocument } from '../../lib/otel/otel_synthtrace_es_client';
import { createLogger, LogLevel } from '../../lib/utils/create_logger';
import type { SynthGenerator } from '../../lib/utils/with_client';
import mobileReplayScenario from '../../scenarios/digital_experience_mobile_session_replay';

const logger = createLogger(LogLevel.error);
const clients = { otelEsClient: {}, apmEsClient: {} } as SynthtraceClients;

const runScenario = async (scenarioOpts: Record<string, unknown> = {}): Promise<OtelDocument[]> => {
  const from = Date.parse('2026-10-16T12:00:00.000Z');
  const to = Date.parse('2026-10-16T12:30:00.000Z');
  const range = timerange(from, to, logger);
  const { generate } = await mobileReplayScenario({
    scenarioOpts,
    logger,
    from,
    to,
  } as ScenarioInitOptions);
  const generatorsOf = (generator: SynthGenerator<OtelDocument>) => {
    if (generator instanceof Readable) {
      throw new Error('Expected synthtrace generators');
    }
    return Array.isArray(generator) ? generator : [generator];
  };
  return [generate({ range, clients })]
    .flat()
    .flatMap(({ generator }) => generatorsOf(generator))
    .flatMap((generator) => Array.from(generator).flatMap((event) => event.serialize()));
};

describe('digital_experience_mobile_session_replay scenario', () => {
  it('emits matching telemetry and mp4/h264 replay for Android native, iOS native, and React Native', async () => {
    const docs = await runScenario({ sessions: 2, seed: 'mobile-b2-all' });

    const telemetryDocs = docs.filter((doc) => doc._index !== MOBILE_REPLAY_INDEX);
    const replayDocs = docs.filter((doc) => doc._index === MOBILE_REPLAY_INDEX);
    const replayStarts = replayDocs.filter(
      (doc) => 'event_name' in doc && doc.event_name === 'elastic.replay.start'
    );
    const replayEvents = replayDocs.filter(
      (doc) => 'event_name' in doc && doc.event_name === 'elastic.replay.event'
    );

    // 4 target specs (Android native, iOS native, RN Android, RN iOS) * 2 sessions each
    expect(replayStarts).toHaveLength(8);
    expect(replayEvents.length).toBeGreaterThanOrEqual(16);

    const services = new Set(replayStarts.map((d) => d.resource?.attributes?.['service.name']));
    expect(services).toEqual(new Set(['trailmap-android', 'ride-ios', 'shop-mobile']));

    const scopes = new Set(replayStarts.map((d) => d.scope?.name));
    expect(scopes).toEqual(new Set([ANDROID_REPLAY_SCOPE_NAME, IOS_REPLAY_SCOPE_NAME]));

    const telemetrySessionIds = new Set(
      telemetryDocs.map((doc) => doc.attributes?.['session.id']).filter(Boolean)
    );
    const triggers = new Set<unknown>();
    for (const startDoc of replayStarts) {
      expect(telemetrySessionIds.has(startDoc.attributes?.['session.id'])).toBe(true);
      expect(startDoc.attributes?.['elastic.replay.format']).toBe(MOBILE_REPLAY_FORMAT_MP4_H264);
      expect(startDoc.attributes?.['browser.tab.id']).toBeUndefined();
      triggers.add(startDoc.attributes?.['elastic.replay.trigger']);
    }
    expect(triggers).toEqual(new Set(['sampled', 'error']));

    // Every app has at least one crashed session with a matching replay recording.
    const crashSessionIdsByService = new Map<string, Set<string>>();
    for (const doc of telemetryDocs) {
      if ('event_name' in doc && doc.event_name === EVENT_APP_CRASH) {
        const svc = String(doc.resource?.attributes?.['service.name']);
        const sid = String(doc.attributes?.['session.id']);
        const set = crashSessionIdsByService.get(svc) ?? new Set<string>();
        set.add(sid);
        crashSessionIdsByService.set(svc, set);
      }
    }
    for (const svc of ['trailmap-android', 'ride-ios', 'shop-mobile']) {
      const crashedIds = crashSessionIdsByService.get(svc);
      expect(crashedIds?.size).toBeGreaterThanOrEqual(1);
      expect(
        replayStarts.some(
          (doc) =>
            doc.resource?.attributes?.['service.name'] === svc &&
            crashedIds?.has(String(doc.attributes?.['session.id']))
        )
      ).toBe(true);
    }

    // React Native app emits @elastic/otel-react-native bridge telemetry alongside native replay.
    expect(
      telemetryDocs.some(
        (doc) =>
          doc.resource?.attributes?.['service.name'] === 'shop-mobile' &&
          String(doc.scope?.name).startsWith('@elastic/otel-react-native')
      )
    ).toBe(true);

    // Every replay event carries a valid base64 MP4 envelope with type 5 and ftyp box.
    for (const eventDoc of replayEvents) {
      expect(eventDoc.attributes?.['elastic.replay.event.type']).toBe(
        MOBILE_REPLAY_VIDEO_EVENT_TYPE
      );
      expect(eventDoc.attributes?.['elastic.replay.format']).toBe(MOBILE_REPLAY_FORMAT_MP4_H264);
      const envelope = JSON.parse(String('body' in eventDoc ? eventDoc.body?.text : ''));
      expect(envelope.type).toBe(5);
      expect(envelope.data.tag).toBe('video');
      expect(envelope.data.payload.mime).toBe('video/mp4');
      expect(envelope.data.payload.width).toBe(540);
      expect(envelope.data.payload.height).toBe(1200);
      expect(envelope.data.payload.endTimestamp).toBeGreaterThan(
        envelope.data.payload.startTimestamp
      );
      const bytes = Buffer.from(envelope.data.payload.data, 'base64');
      expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
    }
  });

  it('filters by platform=ios and framework=native with uppercase iOS session IDs', async () => {
    const docs = await runScenario({
      platform: 'ios',
      framework: 'native',
      sessions: 1,
      trigger: 'error',
      seed: 'ios-native-only',
    });
    const replayStarts = docs.filter(
      (doc) =>
        doc._index === MOBILE_REPLAY_INDEX &&
        'event_name' in doc &&
        doc.event_name === 'elastic.replay.start'
    );
    expect(replayStarts).toHaveLength(1);
    expect(replayStarts[0].resource?.attributes?.['service.name']).toBe('ride-ios');
    expect(replayStarts[0].resource?.attributes?.['os.name']).toBe('iOS');
    expect(replayStarts[0].scope?.name).toBe(IOS_REPLAY_SCOPE_NAME);
    const sid = String(replayStarts[0].attributes?.['session.id']);
    expect(sid).toBe(sid.toUpperCase());
  });

  it('supports chunking large envelopes when maxChunkBytes is lowered', async () => {
    const docs = await runScenario({
      platform: 'android',
      framework: 'react-native',
      sessions: 1,
      trigger: 'sampled',
      maxChunkBytes: 40_000,
      seed: 'rn-chunked',
    });
    const replayEvents = docs.filter(
      (doc) =>
        doc._index === MOBILE_REPLAY_INDEX &&
        'event_name' in doc &&
        doc.event_name === 'elastic.replay.event'
    );

    expect(replayEvents.length).toBeGreaterThan(2);
    expect(
      replayEvents.some((doc) => typeof doc.attributes?.['elastic.replay.chunk.count'] === 'number')
    ).toBe(true);
  });
});
