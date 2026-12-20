/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Generates EDOT Android native mobile sessions with matching Android B2 (`mp4/h264`) session
 * replay recordings (matching `elastic/apm-agent-android` PR #1017).
 *
 * Data shape:
 * - `logs-generic.otel-default` & `traces-generic.otel-default`: standard EDOT Android telemetry
 *   (`session.start`, `elastic.app.start`, `elastic.app.screen.load`, HTTP CLIENT spans,
 *   `app.widget.click`, `app.crash`, `session.end`)
 * - `logs-rum.replay.otel-default`: `elastic.replay.start` + multi-segment `elastic.replay.event`
 *   records (`elastic.replay.format: "mp4/h264"`, `elastic.replay.event.type: 5`, base64 MP4
 *   envelope in `message`, scope `co.elastic.otel.android.instrumentation.replay`)
 *
 * Scenario options:
 * - serviceName (string, default: trailmap-android)
 * - sessions (number, default: 3): number of Android sessions with replay to generate
 * - trigger (sampled | error | mixed, default: mixed): `mixed` emits sampled healthy sessions plus
 *   a crashing session with an error-triggered replay for MobileCrashFlyout verification
 * - segmentDurationMs (number, default: 15000): MP4 clip length in ms
 * - maxChunkBytes (number, default: 262144): max UTF-8 bytes per `elastic.replay.event` body
 * - seed (string or number, default: the run's `from` in milliseconds)
 *
 * Run:
 *   node scripts/synthtrace digital_experience_android_session_replay --from=now-30m --to=now
 *   node scripts/synthtrace digital_experience_android_session_replay --from=now-30m --to=now --scenarioOpts sessions=5,trigger=sampled
 */

import {
  ATTR_SCREEN_NAME,
  createSeededRandom,
  DEFAULT_ANDROID_MAX_CHUNK_BYTES,
  DEFAULT_ANDROID_SEGMENT_DURATION_MS,
  edotReactNative,
  EVENT_APP_CRASH,
  type AndroidReplayScreenChange,
  type EdotAndroidClient,
  type EdotReactNativeAppModel,
  type EdotReactNativeDocument,
  type EdotReactNativeEvent,
} from '@kbn/synthtrace-client';
import type { Scenario } from '../cli/scenario';
import type { OtelDocument } from '../lib/otel/otel_synthtrace_es_client';
import { getSynthtraceEnvironment } from '../lib/utils/get_synthtrace_environment';
import { withClient } from '../lib/utils/with_client';
import {
  getDefaultSeed,
  getTimestamp,
  parseSeed,
  randomUuid,
  SEED_LOG_HINT,
} from './helpers/digital_experience_apps';

const ENVIRONMENT = getSynthtraceEnvironment(__filename);
const API = 'https://api.trailmap.example';

const MODEL: EdotReactNativeAppModel = {
  screens: [
    {
      name: 'Explore',
      iosTitle: 'Explore',
      requests: [{ method: 'GET', url: `${API}/v1/trails` }],
      widgets: [{ id: 'trail-card', name: 'Alpine Ridge' }],
    },
    {
      name: 'TrailDetail',
      iosTitle: 'Trail',
      requests: [{ method: 'GET', url: `${API}/v1/trails/42` }],
      widgets: [
        {
          id: 'start-track',
          name: 'Start Recording',
          request: {
            method: 'POST',
            url: `${API}/v1/tracks`,
            errorLog: 'Failed to start track recording',
          },
        },
      ],
    },
    {
      name: 'Map',
      iosTitle: 'Map',
      requests: [{ method: 'GET', url: `${API}/v1/tiles/14/8192/5461` }],
      widgets: [{ id: 'locate-me', name: 'Locate Me' }],
    },
  ],
  crashes: {
    android: [
      {
        type: 'java.lang.NullPointerException',
        message: 'TrackRecorder is null when saving waypoint',
      },
    ],
    ios: [],
  },
  errorLogs: ['GPS fix timed out'],
};

type ReplayTriggerMode = 'sampled' | 'error' | 'mixed';

const parsePositiveInteger = (key: string, value: unknown): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${key} must be a positive integer`);
  }
  return parsed;
};

const parseTriggerMode = (value: unknown): ReplayTriggerMode => {
  const normalized = String(value ?? 'mixed')
    .trim()
    .toLowerCase();
  if (normalized === 'sampled' || normalized === 'error' || normalized === 'mixed') {
    return normalized;
  }
  throw new Error('trigger must be one of sampled, error, mixed');
};

/** Extracts screen transitions and time bounds from one generated session's telemetry events. */
const extractSessionBounds = (
  events: readonly EdotReactNativeEvent[]
): { start: number; end: number; crashTime?: number; screens: AndroidReplayScreenChange[] } => {
  let start = Infinity;
  let end = -Infinity;
  let crashTime: number | undefined;
  const screens: AndroidReplayScreenChange[] = [];
  let lastScreen: string | undefined;

  for (const event of events) {
    const time = getTimestamp(event);
    if (time < start) {
      start = time;
    }
    if (time > end) {
      end = time;
    }
    for (const doc of event.serialize()) {
      const screen = doc.attributes?.[ATTR_SCREEN_NAME];
      if (typeof screen === 'string' && screen.length > 0 && screen !== lastScreen) {
        screens.push({ timestamp: time, name: screen });
        lastScreen = screen;
      }
      if ('event_name' in doc && doc.event_name === EVENT_APP_CRASH) {
        crashTime = time;
      }
    }
  }

  return { start, end, crashTime, screens };
};

const scenario: Scenario<OtelDocument> = async ({ scenarioOpts = {}, logger, from, to }) => {
  const opts = {
    serviceName:
      String(scenarioOpts.serviceName ?? 'trailmap-android').trim() || 'trailmap-android',
    sessions: parsePositiveInteger('sessions', scenarioOpts.sessions ?? 3),
    trigger: parseTriggerMode(scenarioOpts.trigger),
    segmentDurationMs: parsePositiveInteger(
      'segmentDurationMs',
      scenarioOpts.segmentDurationMs ?? DEFAULT_ANDROID_SEGMENT_DURATION_MS
    ),
    maxChunkBytes: parsePositiveInteger(
      'maxChunkBytes',
      scenarioOpts.maxChunkBytes ?? DEFAULT_ANDROID_MAX_CHUNK_BYTES
    ),
    seed: parseSeed(scenarioOpts.seed, getDefaultSeed(from)),
  };

  logger.info(
    `Generating Android B2 (mp4/h264) session replay data with ${JSON.stringify(opts)}; ${SEED_LOG_HINT}`
  );

  const random = createSeededRandom(`${opts.seed}:android-b2-replay`);
  const app = edotReactNative.app({
    serviceName: opts.serviceName,
    serviceVersion: '4.2.0',
    appId: 'com.example.trailmap',
    buildNumber: 420,
    environment: ENVIRONMENT,
    native: true,
  });

  const windowMs = Math.max(to - from, 60_000);
  const spacingMs = Math.max(Math.floor(windowMs / (opts.sessions + 1)), 60_000);
  const allEvents: EdotReactNativeEvent[] = [];

  for (let index = 0; index < opts.sessions; index++) {
    const isErrorSession =
      opts.trigger === 'error' || (opts.trigger === 'mixed' && index === opts.sessions - 1);
    const trigger: 'sampled' | 'error' = isErrorSession ? 'error' : 'sampled';
    const sessionStart = Math.min(from + index * spacingMs, Math.max(from, to - 60_000));
    const installationId = randomUuid(random);
    const sessionId = randomUuid(random);
    const client = app.client(edotReactNative.deviceProfiles.pixel8Android15, {
      installationId,
      sessionId,
      network: { type: 'wifi' },
    }) as EdotAndroidClient;

    const baseHealth = isErrorSession
      ? edotReactNative.healthProfiles.critical
      : edotReactNative.healthProfiles.healthy;
    const health = {
      ...baseHealth,
      // Guarantee at least one crash on error-triggered sessions so MobileCrashFlyout has replay.
      crashRate: isErrorSession ? 1 : 0,
    };

    const telemetryEvents = edotReactNative.session({
      client,
      app: MODEL,
      health,
      screenViews: 4,
      visits: 1,
      proposedSignals: true,
      random,
      start: sessionStart,
    });

    const { start, end, crashTime, screens } = extractSessionBounds(telemetryEvents);
    const replayEnd = Math.max(crashTime ?? end, start + opts.segmentDurationMs * 2);

    const replayEvents = edotReactNative.replay({
      client,
      start,
      end: Math.min(replayEnd, to),
      trigger,
      screens,
      segmentDurationMs: opts.segmentDurationMs,
      maxChunkBytes: opts.maxChunkBytes,
      random,
    });

    allEvents.push(...telemetryEvents, ...replayEvents);
  }

  const timedEvents = allEvents.map((event) => ({ event, time: getTimestamp(event) }));

  return {
    generate: ({ range, clients: { otelEsClient } }) =>
      withClient(
        otelEsClient,
        range
          .interval('1m')
          .generator<EdotReactNativeDocument>((timestamp, _index, { stepMilliseconds }) => {
            const end = Math.min(timestamp + stepMilliseconds, range.to.getTime());
            return timedEvents
              .filter(({ time }) => time >= timestamp && time < end)
              .map(({ event }) => event);
          })
      ),
  };
};

export default scenario;
