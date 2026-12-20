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
  ANDROID_REPLAY_FORMAT_MP4_H264,
  ANDROID_REPLAY_INDEX,
  ANDROID_REPLAY_SCOPE_NAME,
  ANDROID_REPLAY_VIDEO_EVENT_TYPE,
  EVENT_APP_CRASH,
  timerange,
} from '@kbn/synthtrace-client';
import type { ScenarioInitOptions } from '../../cli/scenario';
import type { SynthtraceClients } from '../../cli/utils/clients_manager';
import type { OtelDocument } from '../../lib/otel/otel_synthtrace_es_client';
import { createLogger, LogLevel } from '../../lib/utils/create_logger';
import type { SynthGenerator } from '../../lib/utils/with_client';
import androidReplayScenario from '../../scenarios/digital_experience_android_session_replay';

const logger = createLogger(LogLevel.error);
const clients = { otelEsClient: {}, apmEsClient: {} } as SynthtraceClients;

const runScenario = async (scenarioOpts: Record<string, unknown> = {}): Promise<OtelDocument[]> => {
  const from = Date.parse('2026-10-16T12:00:00.000Z');
  const to = Date.parse('2026-10-16T12:30:00.000Z');
  const range = timerange(from, to, logger);
  const { generate } = await androidReplayScenario({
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

describe('digital_experience_android_session_replay scenario', () => {
  it('emits matching Android mobile telemetry and PR #1017 mp4/h264 replay documents', async () => {
    const docs = await runScenario({ sessions: 3, seed: 'android-b2-scenario' });

    const telemetryDocs = docs.filter((doc) => doc._index !== ANDROID_REPLAY_INDEX);
    const replayDocs = docs.filter((doc) => doc._index === ANDROID_REPLAY_INDEX);
    const replayStarts = replayDocs.filter(
      (doc) => 'event_name' in doc && doc.event_name === 'elastic.replay.start'
    );
    const replayEvents = replayDocs.filter(
      (doc) => 'event_name' in doc && doc.event_name === 'elastic.replay.event'
    );

    expect(telemetryDocs.length).toBeGreaterThan(0);
    expect(replayStarts).toHaveLength(3);
    expect(replayEvents.length).toBeGreaterThanOrEqual(6);

    // Every replay session ID matches an Android telemetry session ID.
    const telemetrySessionIds = new Set(
      telemetryDocs.map((doc) => doc.attributes?.['session.id']).filter(Boolean)
    );
    const triggers = new Set<unknown>();
    for (const startDoc of replayStarts) {
      expect(telemetrySessionIds.has(startDoc.attributes?.['session.id'])).toBe(true);
      expect(startDoc.attributes?.['elastic.replay.format']).toBe(ANDROID_REPLAY_FORMAT_MP4_H264);
      expect(startDoc.attributes?.['browser.tab.id']).toBeUndefined();
      expect(startDoc.scope?.name).toBe(ANDROID_REPLAY_SCOPE_NAME);
      triggers.add(startDoc.attributes?.['elastic.replay.trigger']);
    }
    // Mixed trigger mode produces both sampled and error-triggered sessions.
    expect(triggers).toEqual(new Set(['sampled', 'error']));

    // At least one crashed Android session has a matching replay recording.
    const crashSessionIds = new Set(
      telemetryDocs
        .filter((doc) => 'event_name' in doc && doc.event_name === EVENT_APP_CRASH)
        .map((doc) => doc.attributes?.['session.id'])
    );
    expect(crashSessionIds.size).toBeGreaterThanOrEqual(1);
    expect(replayStarts.some((doc) => crashSessionIds.has(doc.attributes?.['session.id']))).toBe(
      true
    );

    // Every replay event carries a valid base64 MP4 envelope with type 5 and ftyp box.
    for (const eventDoc of replayEvents) {
      expect(eventDoc.attributes?.['elastic.replay.event.type']).toBe(
        ANDROID_REPLAY_VIDEO_EVENT_TYPE
      );
      expect(eventDoc.attributes?.['elastic.replay.format']).toBe(ANDROID_REPLAY_FORMAT_MP4_H264);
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

  it('supports chunking large envelopes when maxChunkBytes is lowered', async () => {
    const docs = await runScenario({
      sessions: 1,
      trigger: 'sampled',
      maxChunkBytes: 40_000,
      seed: 'android-b2-chunked',
    });
    const replayEvents = docs.filter(
      (doc) =>
        doc._index === ANDROID_REPLAY_INDEX &&
        'event_name' in doc &&
        doc.event_name === 'elastic.replay.event'
    );

    expect(replayEvents.length).toBeGreaterThan(2);
    expect(
      replayEvents.some((doc) => typeof doc.attributes?.['elastic.replay.chunk.count'] === 'number')
    ).toBe(true);
  });
});
