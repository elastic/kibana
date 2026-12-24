/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Generates mobile sessions (Android native, iOS native, and React Native on Android & iOS) with
 * matching B2 (`mp4/h264`) session replay recordings.
 *
 * Data shape:
 * - `logs-generic.otel-default` & `traces-generic.otel-default`: standard EDOT Android, EDOT iOS,
 *   and `@elastic/otel-react-native` telemetry (`session.start`, `elastic.app.start`,
 *   `elastic.app.screen.load`, HTTP CLIENT spans, `app.widget.click`, `app.crash`, `session.end`)
 * - `logs-rum.replay.otel-default`: `elastic.replay.start` + multi-segment `elastic.replay.event`
 *   records (`elastic.replay.format: "mp4/h264"`, `elastic.replay.event.type: 5`, base64 MP4
 *   envelope in `message`, per-platform replay scope)
 *
 * Default apps (`service.name`):
 * - `trailmap-android` (Android native)
 * - `ride-ios` (iOS native, next-launch PLCrashReporter crash & uppercase `session.id`)
 * - `shop-mobile` (React Native across Android & iOS devices)
 *
 * Scenario options:
 * - platform (android | ios | both, default: both)
 * - framework (native | react-native | all, default: all)
 * - serviceName (string, optional): overrides the app name when targeting a single app
 * - sessions (number, default: 2): number of sessions with replay per app/platform target
 * - trigger (sampled | error | mixed, default: mixed): `mixed` emits sampled healthy sessions plus
 *   a crashing session with an error-triggered replay for MobileCrashFlyout verification
 * - segmentDurationMs (number, default: 15000): MP4 clip length in ms
 * - maxChunkBytes (number, default: 262144): max UTF-8 bytes per `elastic.replay.event` body
 * - seed (string or number, default: the run's `from` in milliseconds)
 *
 * Run:
 *   node scripts/synthtrace digital_experience_mobile_session_replay --from=now-30m --to=now
 *   node scripts/synthtrace digital_experience_mobile_session_replay --from=now-30m --to=now --scenarioOpts platform=ios,framework=native
 *   node scripts/synthtrace digital_experience_mobile_session_replay --from=now-30m --to=now --scenarioOpts framework=react-native
 */

import {
  ATTR_SCREEN_NAME,
  createSeededRandom,
  DEFAULT_MOBILE_MAX_CHUNK_BYTES,
  DEFAULT_MOBILE_SEGMENT_DURATION_MS,
  edotReactNative,
  EVENT_APP_CRASH,
  type DeviceProfile,
  type EdotReactNativeAppModel,
  type EdotReactNativeDocument,
  type EdotReactNativeEvent,
  type MobilePlatform,
  type MobileReplayScreenChange,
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

type ReplayTriggerMode = 'sampled' | 'error' | 'mixed';
type PlatformFilter = 'android' | 'ios' | 'both';
type FrameworkFilter = 'native' | 'react-native' | 'all';

interface TargetAppSpec {
  readonly serviceName: string;
  readonly serviceVersion: string;
  readonly appId: string;
  readonly buildNumber: number;
  readonly native: boolean;
  readonly platform: MobilePlatform;
  readonly deviceProfile: DeviceProfile;
  readonly model: EdotReactNativeAppModel;
}

const TRAILMAP_MODEL: EdotReactNativeAppModel = {
  screens: [
    {
      name: 'Explore',
      iosTitle: 'Explore',
      requests: [{ method: 'GET', url: 'https://api.trailmap.example/v1/trails' }],
      widgets: [{ id: 'trail-card', name: 'Alpine Ridge' }],
    },
    {
      name: 'TrailDetail',
      iosTitle: 'Trail',
      requests: [{ method: 'GET', url: 'https://api.trailmap.example/v1/trails/42' }],
      widgets: [
        {
          id: 'start-track',
          name: 'Start Recording',
          request: {
            method: 'POST',
            url: 'https://api.trailmap.example/v1/tracks',
            errorLog: 'Failed to start track recording',
          },
        },
      ],
    },
    {
      name: 'Map',
      iosTitle: 'Map',
      requests: [{ method: 'GET', url: 'https://api.trailmap.example/v1/tiles/14/8192/5461' }],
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

const RIDE_IOS_MODEL: EdotReactNativeAppModel = {
  screens: [
    {
      name: 'HomeMap',
      iosTitle: 'Home',
      requests: [{ method: 'GET', url: 'https://api.ride.example/v1/nearby' }],
      widgets: [{ id: 'request-ride', name: 'Request Ride' }],
    },
    {
      name: 'RideCheckout',
      iosTitle: 'Confirm Ride',
      requests: [{ method: 'POST', url: 'https://api.ride.example/v1/rides' }],
      widgets: [{ id: 'confirm-pickup', name: 'Confirm Pickup' }],
    },
    {
      name: 'TripStatus',
      iosTitle: 'Trip',
      requests: [{ method: 'GET', url: 'https://api.ride.example/v1/rides/current' }],
      widgets: [{ id: 'share-eta', name: 'Share ETA' }],
    },
  ],
  crashes: {
    android: [],
    ios: [{ type: 'SIGSEGV', message: 'SEGV_ACCERR' }],
  },
  errorLogs: ['Driver location stream reconnecting'],
};

const SHOP_RN_MODEL: EdotReactNativeAppModel = {
  screens: [
    {
      name: 'Catalog',
      iosTitle: 'Shop',
      requests: [{ method: 'GET', url: 'https://api.shop.example/v1/products' }],
      widgets: [{ id: 'product-card', name: 'Trail Shoes' }],
    },
    {
      name: 'Cart',
      iosTitle: 'Cart',
      requests: [{ method: 'GET', url: 'https://api.shop.example/v1/cart' }],
      widgets: [
        {
          id: 'checkout-btn',
          name: 'Checkout',
          request: {
            method: 'POST',
            url: 'https://api.shop.example/v1/orders',
            errorLog: 'Order submission failed',
          },
        },
      ],
    },
    {
      name: 'OrderSummary',
      iosTitle: 'Order',
      requests: [{ method: 'GET', url: 'https://api.shop.example/v1/orders/latest' }],
      widgets: [{ id: 'track-order', name: 'Track Order' }],
    },
  ],
  crashes: {
    android: [
      {
        type: 'java.lang.IllegalStateException',
        message: 'Native checkout sheet dismissed before callback completed',
      },
    ],
    ios: [{ type: 'SIGABRT', message: '#0' }],
  },
  errorLogs: ['Cart sync retried'],
};

const TARGET_SPECS: readonly TargetAppSpec[] = [
  {
    serviceName: 'trailmap-android',
    serviceVersion: '4.2.0',
    appId: 'com.example.trailmap',
    buildNumber: 420,
    native: true,
    platform: 'android',
    deviceProfile: edotReactNative.deviceProfiles.pixel8Android15,
    model: TRAILMAP_MODEL,
  },
  {
    serviceName: 'ride-ios',
    serviceVersion: '3.1.0',
    appId: 'com.example.ride',
    buildNumber: 310,
    native: true,
    platform: 'ios',
    deviceProfile: edotReactNative.deviceProfiles.iphone15ProIos18,
    model: RIDE_IOS_MODEL,
  },
  {
    serviceName: 'shop-mobile',
    serviceVersion: '2.4.0',
    appId: 'com.example.shop',
    buildNumber: 240,
    native: false,
    platform: 'android',
    deviceProfile: edotReactNative.deviceProfiles.galaxyS23Android14,
    model: SHOP_RN_MODEL,
  },
  {
    serviceName: 'shop-mobile',
    serviceVersion: '2.4.0',
    appId: 'com.example.shop',
    buildNumber: 240,
    native: false,
    platform: 'ios',
    deviceProfile: edotReactNative.deviceProfiles.iphone15ProIos18,
    model: SHOP_RN_MODEL,
  },
];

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

const parsePlatformFilter = (value: unknown): PlatformFilter => {
  const normalized = String(value ?? 'both')
    .trim()
    .toLowerCase();
  if (normalized === 'android' || normalized === 'ios' || normalized === 'both') {
    return normalized;
  }
  throw new Error('platform must be one of android, ios, both');
};

const parseFrameworkFilter = (value: unknown): FrameworkFilter => {
  const normalized = String(value ?? 'all')
    .trim()
    .toLowerCase();
  if (normalized === 'native' || normalized === 'react-native' || normalized === 'all') {
    return normalized;
  }
  throw new Error('framework must be one of native, react-native, all');
};

/** Extracts screen transitions and time bounds from one generated session's telemetry events. */
const extractSessionBounds = (
  events: readonly EdotReactNativeEvent[]
): { start: number; end: number; crashTime?: number; screens: MobileReplayScreenChange[] } => {
  let start = Infinity;
  let end = -Infinity;
  let crashTime: number | undefined;
  const screens: MobileReplayScreenChange[] = [];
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
  const serviceNameOverride =
    typeof scenarioOpts.serviceName === 'string' && scenarioOpts.serviceName.trim().length > 0
      ? scenarioOpts.serviceName.trim()
      : undefined;
  const opts = {
    platform: parsePlatformFilter(scenarioOpts.platform),
    framework: parseFrameworkFilter(scenarioOpts.framework),
    ...(serviceNameOverride ? { serviceName: serviceNameOverride } : {}),
    sessions: parsePositiveInteger('sessions', scenarioOpts.sessions ?? 2),
    trigger: parseTriggerMode(scenarioOpts.trigger),
    segmentDurationMs: parsePositiveInteger(
      'segmentDurationMs',
      scenarioOpts.segmentDurationMs ?? DEFAULT_MOBILE_SEGMENT_DURATION_MS
    ),
    maxChunkBytes: parsePositiveInteger(
      'maxChunkBytes',
      scenarioOpts.maxChunkBytes ?? DEFAULT_MOBILE_MAX_CHUNK_BYTES
    ),
    seed: parseSeed(scenarioOpts.seed, getDefaultSeed(from)),
  };

  logger.info(
    `Generating mobile B2 (mp4/h264) session replay data with ${JSON.stringify(opts)}; ${SEED_LOG_HINT}`
  );

  const selectedSpecs = TARGET_SPECS.filter(
    (spec) =>
      (opts.platform === 'both' || spec.platform === opts.platform) &&
      (opts.framework === 'all' ||
        (opts.framework === 'native' && spec.native) ||
        (opts.framework === 'react-native' && !spec.native))
  );

  const random = createSeededRandom(`${opts.seed}:mobile-b2-replay`);
  const windowMs = Math.max(to - from, 60_000);
  const spacingMs = Math.max(Math.floor(windowMs / (opts.sessions + 1)), 60_000);
  const allEvents: EdotReactNativeEvent[] = [];

  for (const spec of selectedSpecs) {
    const app = edotReactNative.app({
      serviceName: serviceNameOverride ?? spec.serviceName,
      serviceVersion: spec.serviceVersion,
      appId: spec.appId,
      buildNumber: spec.buildNumber,
      environment: ENVIRONMENT,
      native: spec.native,
    });

    for (let index = 0; index < opts.sessions; index++) {
      const isErrorSession =
        opts.trigger === 'error' || (opts.trigger === 'mixed' && index === opts.sessions - 1);
      const trigger: 'sampled' | 'error' = isErrorSession ? 'error' : 'sampled';
      const sessionStart = Math.min(from + index * spacingMs, Math.max(from, to - 60_000));
      const installationId = randomUuid(random);
      const sessionId = randomUuid(random);
      const client = app.client(spec.deviceProfile, {
        installationId,
        sessionId,
        ...(spec.platform === 'ios' ? { deviceId: randomUuid(random) } : {}),
        network: { type: 'wifi' },
      });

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
        app: spec.model,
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
