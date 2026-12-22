/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import {
  createSeededRandom,
  edotBrowser,
  edotReactNative,
  evaluateFeatureFlag,
  MOBILE_PLATFORM,
  MOBILE_PLATFORMS,
  type DeviceProfile,
  type DeviceProfileId,
  type EdotReactNativeAppModel,
  type EdotReactNativeDocument,
  type EdotReactNativeRequest,
  type EdotReactNativeScreen,
  type FeatureFlag,
  type FeatureFlagEvaluation,
  type GeoFieldNames,
  type HealthProfileName,
  type MobileHealthProfile,
  type MobilePlatform,
  type NetworkConnection,
  type Serializable,
  type SynthtraceGenerator,
  type Timerange,
} from '@kbn/synthtrace-client';
import {
  generateOngoingPerMinute,
  generatePerMinute,
  getDefaultSeed,
  getTimestamp,
  parseBooleanOption,
  parseGeoFieldNames,
  parseScale,
  parseSeed,
  PEAK_TRAFFIC_FACTOR,
  randomUuid,
  incidentOutagesBetween,
  sessionTimeOf,
  trafficShareAt,
  type DigitalExperienceIncident,
  type OngoingSessionStore,
} from './digital_experience_apps';

type CrashTemplate = NonNullable<
  NonNullable<EdotReactNativeAppModel['crashes']>[MobilePlatform]
>[number];

/** What a variant of a flag changes in the app, for the installations that get it. */
export interface DigitalExperienceMobileFlagEffect {
  /** Overrides of the requests to these URLs, wherever the app sends them. */
  requests?: Readonly<Record<string, Partial<Omit<EdotReactNativeRequest, 'method' | 'url'>>>>;
  /** Overrides of the screens with these names, e.g. how often they freeze. */
  screens?: Readonly<
    Record<string, Partial<Pick<EdotReactNativeScreen, 'freezeFactor' | 'jankFactor'>>>
  >;
  /** Overrides of the health profile, e.g. its crash rate. */
  health?: Partial<Omit<MobileHealthProfile, 'name'>>;
}

/** A flag the app evaluates at every launch, with what each of its variants changes, if anything. */
export interface DigitalExperienceMobileFeatureFlag extends FeatureFlag {
  effects?: Readonly<Record<string, DigitalExperienceMobileFlagEffect>>;
}

/**
 * A crash that only one device has, like a bug of its OS or its memory: on that device, the app
 * crashes `factor` times as often, and the extra crashes are these.
 */
export interface DigitalExperienceDeviceCrash {
  factor: number;
  crashes: readonly CrashTemplate[];
}

export interface DigitalExperienceMobileAppVersion {
  serviceVersion: string;
  buildNumber: number;
  /** Share of the installations that run this version. */
  share: number;
  /** Crashes only this version has, on top of the app's. */
  crashes?: EdotReactNativeAppModel['crashes'];
  /** Where only this version blocks its main thread, on top of the app's. */
  freezes?: EdotReactNativeAppModel['freezes'];
  /** Overrides the app's health profile for this version, e.g. its crash rate or launch time. */
  health?: Partial<Omit<MobileHealthProfile, 'name'>>;
  /**
   * Rolls the version out from the start of the run, or `startsAfterHours` into it (none run it
   * before): `initialAdoption` of all the installations run it from then, and `targetAdoption` of
   * them (all by default) `hours` later, which replaces its `share`. The others run the older
   * versions by their shares, so a target below 1 leaves them a long tail, as real rollouts do.
   * Only the newest version can roll out.
   */
  rollout?: {
    initialAdoption: number;
    hours: number;
    startsAfterHours?: number;
    targetAdoption?: number;
  };
}

export interface DigitalExperienceMobileApp {
  serviceName: string;
  /** The versions the installations run, newest first. */
  versions: readonly DigitalExperienceMobileAppVersion[];
  /** Android application ID and iOS bundle ID. */
  appId: string;
  health: HealthProfileName;
  sessionsPerMinute: number;
  /** Overrides the number of installations the sessions take turns among. */
  installations?: number;
  /** Omits the environment, which EDOT iOS then reports as `default`. */
  withoutEnvironment?: boolean;
  /** Overrides the default weights of the listed devices only; a weight of 0 leaves one out. */
  deviceWeights?: Partial<Record<DeviceProfileId, number>>;
  /** Overrides how often the app freezes on the listed devices, as a multiple of its rates. */
  freezeFactors?: Partial<Record<DeviceProfileId, number>>;
  model: EdotReactNativeAppModel;
  /** Whether the app creates its own `app.launch` and screen spans. */
  manualSpans?: { launch?: boolean; screens?: boolean };
  /** Built with EDOT Android or EDOT iOS directly, without React Native. */
  native?: boolean;
  /**
   * An outage of one backend endpoint, which happens once in every period of `everyHours`, at a
   * time drawn from the seed: the requests to `url` sent during it fail at its rate.
   */
  incident?: DigitalExperienceIncident;
  /** The flags the app evaluates, each installation getting the same variant at every launch. */
  featureFlags?: readonly DigitalExperienceMobileFeatureFlag[];
  /** Crashes that only the listed devices have. */
  deviceCrashes?: Partial<Record<DeviceProfileId, DigitalExperienceDeviceCrash>>;
}

/** The `platform` option that generates sessions of every platform. */
export const ALL_MOBILE_PLATFORMS = 'both';

export type MobilePlatformOpt = MobilePlatform | typeof ALL_MOBILE_PLATFORMS;

const MOBILE_PLATFORM_OPTS: readonly MobilePlatformOpt[] = [
  ...MOBILE_PLATFORMS,
  ALL_MOBILE_PLATFORMS,
];

export interface DigitalExperienceMobileScenarioOpts {
  /**
   * Multiplies the number of sessions per minute of every app. Fractions of a session add up over
   * time, so a scale below 1 thins out every app in proportion.
   */
  scale: number;
  /** Makes the data reproducible. The parser defaults it to {@link getDefaultSeed}. */
  seed: string;
  /** Generates sessions of one platform only. Apps without devices of that platform write nothing. */
  platform: MobilePlatformOpt;
  /** Write the `app.launch` and screen spans that some apps create themselves. */
  withManualSpans: boolean;
  /**
   * Write where GeoIP locates each installation from its client address. The SDKs send no
   * location: it is added at ingest, so leave it off for data from an endpoint without GeoIP.
   */
  geo?: boolean;
  /**
   * The names `geo` is written under: `ecs`, as an Elasticsearch ingest pipeline with GeoIP does
   * (`attributes.client.geo.*`), or `otel`, as the `geoip` processor of an OTel Collector does
   * (`resource.attributes.geo.*`). Defaults to `ecs`.
   */
  geoFieldNames?: GeoFieldNames;
  /**
   * Make traffic follow the day, like the browser apps: fewer sessions at night, the most in the
   * afternoon (UTC). On when unset. Apps with a fixed number of installations keep their schedule.
   */
  trafficCurve?: boolean;
  /** Take the backend endpoints of the apps' incidents down now and then. On when unset. */
  incidents?: boolean;
  /**
   * Evaluate the apps' feature flags at every launch, and give the installations the effects of
   * their variants. On when unset; off, there are no evaluations and no effects.
   */
  featureFlags?: boolean;
}

const DEFAULT_MOBILE_SCENARIO_OPTS: Omit<DigitalExperienceMobileScenarioOpts, 'seed'> = {
  scale: 1,
  platform: ALL_MOBILE_PLATFORMS,
  withManualSpans: true,
  geo: false,
  geoFieldNames: 'ecs',
  trafficCurve: true,
  incidents: true,
  featureFlags: true,
};

const WEATHER_API = 'https://weather-api.example.com';
const SHOP_API = 'https://api.example-store.com';
const BANK_API = 'https://api.example-bank.com';
const NEWS_API = 'https://api.example-news.com';
const NEWS_CDN = 'https://media.example-news.com';
const FIELD_API = 'https://field.example-utilities.com';

/** Device weights that leave out every device of the other platforms. */
const onlyOn = (platform: MobilePlatform): Partial<Record<DeviceProfileId, number>> =>
  Object.fromEntries(
    Object.values(edotReactNative.deviceProfiles)
      .filter((profile) => profile.platform !== platform)
      .map(({ id }) => [id, 0])
  );

const ANDROID_ONLY = onlyOn(MOBILE_PLATFORM.ANDROID);
const IOS_ONLY = onlyOn(MOBILE_PLATFORM.IOS);

const forecastWidget = (city: string, failing = false) => ({
  id: 'show-forecast',
  name: 'Show forecast',
  request: {
    method: 'GET',
    url: `${WEATHER_API}/v1/forecast?city=${encodeURIComponent(city)}`,
    // Like the weather demo backend, which fails for New York
    ...(failing ? { failureRate: 1, failureStatusCodes: [500] } : {}),
    errorLog: 'Error while fetching forecast',
  },
});

export const DIGITAL_EXPERIENCE_MOBILE_APPS: readonly DigitalExperienceMobileApp[] = [
  {
    // Modelled on the EDOT weather demos, with the same backend endpoints
    serviceName: 'weather-demo-react-native',
    versions: [
      { serviceVersion: '1.0.0', buildNumber: 12, share: 0.7 },
      { serviceVersion: '0.9.1', buildNumber: 11, share: 0.25 },
      { serviceVersion: '0.9.0', buildNumber: 10, share: 0.05 },
    ],
    appId: 'co.elastic.otel.demo.weather',
    health: 'healthy',
    sessionsPerMinute: 3,
    manualSpans: { launch: true },
    model: {
      screens: [
        {
          name: 'Cities',
          iosTitle: 'Weather',
          requests: [{ method: 'GET', url: `${WEATHER_API}/v1/health` }],
          widgets: [
            forecastWidget('Berlin'),
            forecastWidget('London'),
            forecastWidget('Paris'),
            forecastWidget('New York', true),
          ],
        },
        {
          name: 'Forecast',
          iosTitle: 'Forecast',
          widgets: [{ id: 'back', name: 'Back' }],
        },
      ],
    },
  },
  {
    serviceName: 'shop-mobile',
    versions: [
      { serviceVersion: '5.3.1', buildNumber: 5031, share: 0.7 },
      { serviceVersion: '5.3.0', buildNumber: 5030, share: 0.25 },
      { serviceVersion: '5.2.4', buildNumber: 5024, share: 0.05 },
    ],
    appId: 'com.example.store',
    health: 'healthy',
    sessionsPerMinute: 6,
    incident: {
      url: `${SHOP_API}/api/orders`,
      failureRate: 0.85,
      failureStatusCodes: [502, 503],
      everyHours: 6,
      minutes: [10, 25],
    },
    featureFlags: [
      {
        key: 'one-tap-checkout',
        provider: 'flagd',
        variants: [
          { name: 'off', weight: 70, value: false },
          { name: 'on', weight: 30, value: true },
        ],
        // The one-tap flow sends the order without the payment details the backend checks first
        effects: {
          on: { requests: { [`${SHOP_API}/api/orders`]: { failureRate: 0.12 } } },
        },
      },
    ],
    deviceWeights: { galaxyS23Android14: 30, galaxyA14Android13: 25, iphone12Ios17: 8 },
    manualSpans: { launch: true, screens: true },
    model: {
      screens: [
        {
          name: 'Home',
          requests: [
            { method: 'GET', url: `${SHOP_API}/api/products?featured=true` },
            { method: 'GET', url: `${SHOP_API}/api/promotions` },
          ],
          widgets: [{ id: 'search-button', name: 'Search' }, { id: 'banner-sale' }],
        },
        {
          name: 'ProductDetail',
          iosTitle: 'Product',
          requests: [{ method: 'GET', url: `${SHOP_API}/api/products/8812` }],
          widgets: [
            {
              id: 'add-to-cart',
              name: 'Add to cart',
              request: { method: 'POST', url: `${SHOP_API}/api/cart/items`, bodySizeBytes: 96 },
            },
          ],
        },
        {
          name: 'Cart',
          iosTitle: 'Cart',
          requests: [{ method: 'GET', url: `${SHOP_API}/api/cart` }],
          widgets: [
            {
              id: 'checkout',
              name: 'Checkout',
              request: {
                method: 'POST',
                url: `${SHOP_API}/api/orders`,
                errorLog: 'Order submission failed',
              },
            },
          ],
        },
        {
          name: 'Search',
          requests: [{ method: 'GET', url: `${SHOP_API}/api/search?q=sneakers` }],
        },
      ],
    },
  },
  {
    serviceName: 'banking-mobile',
    versions: [
      {
        serviceVersion: '3.8.0',
        buildNumber: 380,
        share: 0.7,
        // A regression of the newest version
        crashes: {
          android: [
            {
              type: 'com.facebook.react.common.JavascriptException',
              message: "TypeError: undefined is not an object (evaluating 'payee.iban')",
            },
          ],
        },
      },
      { serviceVersion: '3.7.2', buildNumber: 372, share: 0.25 },
      { serviceVersion: '3.7.0', buildNumber: 370, share: 0.05 },
    ],
    appId: 'com.example.bank',
    health: 'erroring',
    sessionsPerMinute: 3,
    incident: {
      url: `${BANK_API}/api/transfers`,
      failureRate: 0.9,
      failureStatusCodes: [503],
      everyHours: 4,
      minutes: [10, 20],
    },
    // A flag whose variants change nothing the telemetry shows, like most flags
    featureFlags: [
      {
        key: 'quick-balance-widget',
        provider: 'flagd',
        variants: [
          { name: 'off', weight: 80, value: false },
          { name: 'on', weight: 20, value: true },
        ],
      },
    ],
    // About 15% Android
    deviceWeights: {
      pixel8Android15: 5,
      galaxyS23Android14: 5,
      galaxyA14Android13: 5,
      iphone15ProIos18: 40,
      iphone12Ios17: 25,
    },
    model: {
      screens: [
        {
          name: 'Accounts',
          iosTitle: 'Accounts',
          requests: [{ method: 'GET', url: `${BANK_API}/api/accounts` }],
          widgets: [{ id: 'account-row', name: 'Checking' }],
        },
        {
          name: 'Transfer',
          iosTitle: 'Transfer',
          requests: [{ method: 'GET', url: `${BANK_API}/api/payees` }],
          widgets: [
            {
              id: 'transfer-submit',
              name: 'Send money',
              request: {
                method: 'POST',
                url: `${BANK_API}/api/transfers`,
                failureRate: 0.25,
                failureStatusCodes: [500, 502, 503],
                errorLog: 'Transfer failed',
              },
            },
          ],
        },
        {
          name: 'Transactions',
          requests: [{ method: 'GET', url: `${BANK_API}/api/transactions?limit=50` }],
        },
      ],
      errorLogs: ['Biometric authentication failed', 'Session token refresh failed'],
      crashes: {
        ios: [{ type: 'SIGTRAP', message: 'TRAP_BRKPT' }],
      },
    },
  },
  {
    serviceName: 'news-mobile',
    versions: [
      { serviceVersion: '2.14.2', buildNumber: 2142, share: 0.7 },
      { serviceVersion: '2.14.1', buildNumber: 2141, share: 0.25 },
      { serviceVersion: '2.13.0', buildNumber: 2130, share: 0.05 },
    ],
    appId: 'com.example.news',
    health: 'slow',
    sessionsPerMinute: 4,
    featureFlags: [
      {
        key: 'video-autoplay',
        provider: 'flagd',
        variants: [
          { name: 'off', weight: 50, value: false },
          { name: 'on', weight: 50, value: true },
        ],
        // Autoplay fetches the stream before the user asks for it, on the same connection
        effects: {
          on: {
            requests: { [`${NEWS_CDN}/videos/9921/manifest.m3u8`]: { latencyFactor: 5 } },
            screens: { Video: { freezeFactor: 4 } },
          },
        },
      },
    ],
    // Decoding the full-size hero images runs the Galaxy A14 out of memory
    deviceCrashes: {
      galaxyA14Android13: {
        factor: 6,
        crashes: [
          {
            type: 'java.lang.OutOfMemoryError',
            message:
              'Failed to allocate a 63438860 byte allocation with 16777216 free bytes and 47MB until OOM, target footprint 201326592, growth limit 201326592',
          },
        ],
      },
    },
    model: {
      screens: [
        {
          name: 'Feed',
          iosTitle: 'Top Stories',
          requests: [{ method: 'GET', url: `${NEWS_API}/api/feed?page=1` }],
          widgets: [
            {
              id: 'load-more',
              name: 'Load more',
              request: { method: 'GET', url: `${NEWS_API}/api/feed?page=2` },
            },
          ],
        },
        {
          name: 'Article',
          requests: [
            { method: 'GET', url: `${NEWS_API}/api/articles/48213` },
            { method: 'GET', url: `${NEWS_CDN}/images/48213/hero.jpg`, latencyFactor: 2 },
          ],
          widgets: [{ id: 'share', name: 'Share' }, { id: 'bookmark' }],
        },
        {
          name: 'Video',
          requests: [
            {
              method: 'GET',
              url: `${NEWS_CDN}/videos/9921/manifest.m3u8`,
              latencyFactor: 3,
              errorLog: 'Video playback failed',
            },
          ],
        },
      ],
    },
  },
  {
    serviceName: 'field-service-mobile',
    versions: [
      { serviceVersion: '0.9.4', buildNumber: 94, share: 0.7 },
      { serviceVersion: '0.9.3', buildNumber: 93, share: 0.25 },
      { serviceVersion: '0.9.0', buildNumber: 90, share: 0.05 },
    ],
    appId: 'com.example.fieldservice',
    health: 'critical',
    sessionsPerMinute: 1,
    withoutEnvironment: true,
    deviceWeights: ANDROID_ONLY,
    model: {
      screens: [
        {
          name: 'Jobs',
          requests: [{ method: 'GET', url: `${FIELD_API}/api/jobs?assigned=me` }],
          widgets: [{ id: 'job-row' }],
        },
        {
          name: 'JobDetail',
          requests: [{ method: 'GET', url: `${FIELD_API}/api/jobs/5521` }],
          widgets: [
            {
              id: 'upload-photo',
              name: 'Upload photo',
              request: {
                method: 'POST',
                url: `${FIELD_API}/api/jobs/5521/photos`,
                bodySizeBytes: 2_400_000,
                latencyFactor: 4,
                errorLog: 'Photo upload failed',
              },
            },
          ],
        },
        {
          name: 'Sync',
          requests: [
            { method: 'POST', url: `${FIELD_API}/api/sync`, errorLog: 'Offline sync failed' },
          ],
        },
      ],
      errorLogs: ['Offline sync queue overflow', 'GPS fix not available'],
    },
  },
];

const RELEASE_TRAIN_BASE_APP = 'shop-mobile';

const releaseTrainBaseApp = DIGITAL_EXPERIENCE_MOBILE_APPS.find(
  ({ serviceName }) => serviceName === RELEASE_TRAIN_BASE_APP
);
if (!releaseTrainBaseApp) {
  throw new Error(
    `The mobile app catalog has no ${RELEASE_TRAIN_BASE_APP} to build the release app from`
  );
}

/**
 * The shop-mobile app on seven releases, for the release health of the mobile page: five show by
 * name and the rest as "Other". The newest, 6.0.0, rolls out 12 hours into the run, to 75% of the
 * installations, so it first appears inside the time range while the older releases keep a tail,
 * and more of its HTTP requests fail, on both platforms.
 */
export const DIGITAL_EXPERIENCE_RELEASE_TRAIN_APP: DigitalExperienceMobileApp = {
  ...releaseTrainBaseApp,
  serviceName: 'release-train-mobile',
  appId: 'com.example.releasetrain',
  sessionsPerMinute: 8,
  versions: [
    {
      serviceVersion: '6.0.0',
      buildNumber: 600,
      share: 0.3,
      rollout: { initialAdoption: 0.1, hours: 6, startsAfterHours: 12, targetAdoption: 0.75 },
      // A regression: many more failed requests. iOS reports a 4xx/5xx as an exception, Android
      // only a transport failure, so both rise for the error rate to rise on every platform.
      health: { httpFailureRate: 0.15, networkErrorRate: 0.15 },
    },
    { serviceVersion: '5.4.0', buildNumber: 540, share: 0.35 },
    { serviceVersion: '5.3.2', buildNumber: 532, share: 0.25 },
    { serviceVersion: '5.3.1', buildNumber: 531, share: 0.18 },
    { serviceVersion: '5.3.0', buildNumber: 530, share: 0.12 },
    { serviceVersion: '5.2.0', buildNumber: 520, share: 0.06 },
    { serviceVersion: '5.1.0', buildNumber: 510, share: 0.04 },
  ],
};

// The newest native versions reach a third of their installations at the start of the run, and
// most of them, not all, 6 hours later
const NEWEST_ROLLOUT = { initialAdoption: 0.35, hours: 6, targetAdoption: 0.8 };

const TRAILS_API = 'https://api.trailmap.example.com';
const RIDES_API = 'https://api.example-rides.com';
const TRANSIT_API = 'https://api.example-transit.com';

// At the native apps' low ANR rates, the Galaxy A14 crosses Google Play's 8% threshold for a device
const NATIVE_FREEZE_FACTORS: Partial<Record<DeviceProfileId, number>> = { galaxyA14Android13: 50 };

/**
 * Apps built with the native SDKs, for the proposed signals: no JavaScript runtime, so their
 * crashes are native and every iOS screen has its own title. The newest version of each app crashes
 * and freezes more, in a new place, and starts slower than the one before it. Their ANR rates are per
 * screen view, so that a fraction of a percent of the daily users has one, as Google Play expects.
 */
export const DIGITAL_EXPERIENCE_NATIVE_APPS: readonly DigitalExperienceMobileApp[] = [
  {
    serviceName: 'trailmap-android',
    versions: [
      {
        serviceVersion: '4.2.0',
        buildNumber: 420,
        share: 0.4,
        rollout: NEWEST_ROLLOUT,
        health: { crashRate: 0.14, anrRate: 0.00006, coldLaunch: { median: 2600, sigma: 0.35 } },
        crashes: {
          android: [
            {
              type: 'java.lang.NullPointerException',
              message: 'Attempt to invoke virtual method on a null object reference: TrackRecorder',
            },
          ],
        },
        freezes: {
          android: [
            {
              frames: [
                'com.example.trailmap.recording.TrackRecorder.flush(TrackRecorder.kt:88)',
                'com.example.trailmap.recording.RecordingViewModel.stop(RecordingViewModel.kt:54)',
              ],
              screen: 'TrailDetail',
            },
          ],
        },
      },
      {
        serviceVersion: '4.1.2',
        buildNumber: 412,
        share: 0.4,
        health: { crashRate: 0.05, anrRate: 0.000015, coldLaunch: { median: 1400, sigma: 0.3 } },
      },
      {
        serviceVersion: '4.1.0',
        buildNumber: 410,
        share: 0.2,
        health: { crashRate: 0.06, anrRate: 0.000015, coldLaunch: { median: 1500, sigma: 0.3 } },
      },
    ],
    appId: 'com.example.trailmap',
    health: 'healthy',
    sessionsPerMinute: 4,
    deviceWeights: ANDROID_ONLY,
    freezeFactors: NATIVE_FREEZE_FACTORS,
    native: true,
    model: {
      screens: [
        {
          name: 'Map',
          iosTitle: 'Map',
          // Draws hundreds of trail polylines on the map
          jankFactor: 3,
          requests: [
            { method: 'GET', url: `${TRAILS_API}/v2/trails?near=me`, backend: 'trails-api' },
          ],
          widgets: [{ id: 'locate-me', name: 'Locate me' }, { id: 'filter-trails' }],
        },
        {
          name: 'TrailDetail',
          iosTitle: 'Trail',
          requests: [{ method: 'GET', url: `${TRAILS_API}/v2/trails/731`, backend: 'trails-api' }],
          widgets: [
            {
              id: 'start-recording',
              name: 'Start recording',
              request: {
                method: 'POST',
                url: `${TRAILS_API}/v2/recordings`,
                backend: 'recordings-service',
                errorLog: 'Could not start recording',
              },
            },
          ],
        },
        {
          name: 'Recordings',
          iosTitle: 'Recordings',
          requests: [
            {
              method: 'GET',
              url: `${TRAILS_API}/v2/recordings?limit=20`,
              backend: 'recordings-service',
            },
          ],
        },
      ],
      errorLogs: ['GPS signal lost', 'Offline map tile missing'],
      crashes: {
        android: [
          {
            type: 'android.database.sqlite.SQLiteException',
            message: 'database is locked (code 5 SQLITE_BUSY)',
          },
        ],
      },
      freezes: {
        android: [
          {
            frames: [
              'com.example.trailmap.map.TileCache.readTile(TileCache.kt:120)',
              'com.example.trailmap.map.MapFragment.onResume(MapFragment.kt:73)',
            ],
            screen: 'Map',
          },
        ],
      },
    },
  },
  {
    serviceName: 'ride-ios',
    versions: [
      {
        serviceVersion: '8.5.0',
        buildNumber: 850,
        share: 0.4,
        rollout: NEWEST_ROLLOUT,
        health: { crashRate: 0.14, hangRate: 0.02, coldLaunch: { median: 2800, sigma: 0.35 } },
        crashes: { ios: [{ type: 'SIGTRAP', message: 'TRAP_BRKPT' }] },
        freezes: {
          ios: [
            {
              frames: ['PricingCache.recompute()', 'QuoteViewController.viewWillAppear(_:)'],
              screen: 'Quote',
            },
          ],
        },
      },
      {
        serviceVersion: '8.4.1',
        buildNumber: 841,
        share: 0.4,
        health: { crashRate: 0.05, hangRate: 0.006, coldLaunch: { median: 1300, sigma: 0.3 } },
      },
      {
        serviceVersion: '8.4.0',
        buildNumber: 840,
        share: 0.2,
        health: { crashRate: 0.06, hangRate: 0.006, coldLaunch: { median: 1400, sigma: 0.3 } },
      },
    ],
    appId: 'com.example.rides',
    health: 'healthy',
    sessionsPerMinute: 4,
    incident: {
      url: `${RIDES_API}/v1/rides`,
      failureRate: 0.8,
      failureStatusCodes: [500, 503],
      everyHours: 6,
      minutes: [15, 30],
    },
    deviceWeights: IOS_ONLY,
    native: true,
    model: {
      screens: [
        {
          name: 'Home',
          iosTitle: 'Where to?',
          requests: [
            { method: 'GET', url: `${RIDES_API}/v1/nearby-drivers`, backend: 'dispatch-api' },
          ],
          widgets: [{ id: 'destination-field', name: 'Destination' }],
        },
        {
          name: 'Quote',
          iosTitle: 'Choose a ride',
          requests: [{ method: 'GET', url: `${RIDES_API}/v1/quotes`, backend: 'pricing-service' }],
          widgets: [
            {
              id: 'request-ride',
              name: 'Request ride',
              request: {
                method: 'POST',
                url: `${RIDES_API}/v1/rides`,
                backend: 'dispatch-api',
                errorLog: 'Ride request failed',
              },
            },
          ],
        },
        {
          name: 'Trip',
          iosTitle: 'Your trip',
          requests: [
            { method: 'GET', url: `${RIDES_API}/v1/rides/current`, backend: 'dispatch-api' },
          ],
        },
      ],
      errorLogs: ['Location permission revoked', 'Payment method declined'],
      freezes: {
        ios: [
          {
            frames: [
              'RouteRenderer.drawPolyline(_:)',
              'TripViewController.viewDidLayoutSubviews()',
            ],
            screen: 'Trip',
          },
        ],
      },
      // Reports any main thread block a user can notice, as Apple's hang detection does
      hangThresholdMs: 250,
    },
  },
  {
    serviceName: 'transit-companion',
    versions: [
      {
        serviceVersion: '2.3.0',
        buildNumber: 230,
        share: 0.4,
        rollout: NEWEST_ROLLOUT,
        health: {
          crashRate: 0.12,
          anrRate: 0.00005,
          hangRate: 0.008,
          coldLaunch: { median: 2400, sigma: 0.35 },
        },
        crashes: {
          android: [
            { type: 'java.lang.IllegalArgumentException', message: 'Invalid route id: null' },
          ],
          ios: [{ type: 'SIGTRAP', message: 'TRAP_BRKPT' }],
        },
        freezes: {
          android: [
            {
              frames: [
                'com.example.transit.departures.DeparturesAdapter.onBindViewHolder(DeparturesAdapter.kt:61)',
              ],
              screen: 'Departures',
            },
          ],
          ios: [
            {
              frames: ['DateFormatter.string(from:)', 'DeparturesCell.configure(with:)'],
              screen: 'Departures',
            },
          ],
        },
      },
      {
        serviceVersion: '2.2.1',
        buildNumber: 221,
        share: 0.4,
        health: {
          crashRate: 0.04,
          anrRate: 0.000015,
          hangRate: 0.002,
          coldLaunch: { median: 1200, sigma: 0.3 },
        },
      },
      {
        serviceVersion: '2.2.0',
        buildNumber: 220,
        share: 0.2,
        health: {
          crashRate: 0.05,
          anrRate: 0.000015,
          hangRate: 0.002,
          coldLaunch: { median: 1300, sigma: 0.3 },
        },
      },
    ],
    appId: 'com.example.transit',
    health: 'healthy',
    sessionsPerMinute: 6,
    featureFlags: [
      {
        key: 'new-departures-board',
        provider: 'flagd',
        variants: [
          { name: 'control', weight: 60, value: 'control' },
          { name: 'live-board', weight: 40, value: 'live-board' },
        ],
        // The live board formats every departure time on the main thread at each refresh
        effects: { 'live-board': { screens: { Departures: { freezeFactor: 4, jankFactor: 4 } } } },
      },
    ],
    freezeFactors: NATIVE_FREEZE_FACTORS,
    native: true,
    model: {
      screens: [
        {
          name: 'Departures',
          iosTitle: 'Departures',
          // A long list of departures that updates every few seconds
          jankFactor: 2,
          requests: [
            {
              method: 'GET',
              url: `${TRANSIT_API}/v1/departures?stop=2201`,
              backend: 'journeys-api',
            },
          ],
          widgets: [{ id: 'favorite-stop', name: 'Favorite' }],
        },
        {
          name: 'Journey',
          iosTitle: 'Journey',
          requests: [
            {
              method: 'GET',
              url: `${TRANSIT_API}/v1/journeys?from=2201&to=3310`,
              backend: 'journeys-api',
            },
          ],
          widgets: [{ id: 'swap-stops', name: 'Swap' }],
        },
        {
          name: 'Tickets',
          iosTitle: 'Tickets',
          requests: [{ method: 'GET', url: `${TRANSIT_API}/v1/tickets`, backend: 'tickets-api' }],
          widgets: [
            {
              id: 'buy-ticket',
              name: 'Buy ticket',
              request: {
                method: 'POST',
                url: `${TRANSIT_API}/v1/tickets`,
                backend: 'tickets-api',
                errorLog: 'Ticket purchase failed',
              },
            },
          ],
        },
      ],
      errorLogs: ['Timetable cache is stale'],
    },
  },
];

const parsePlatform = (value: unknown): MobilePlatformOpt => {
  if (value === undefined) {
    return DEFAULT_MOBILE_SCENARIO_OPTS.platform;
  }
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : value;
  const platform = MOBILE_PLATFORM_OPTS.find((option) => option === normalized);
  if (platform === undefined) {
    throw new Error(`platform must be ${MOBILE_PLATFORMS.join(', ')} or ${ALL_MOBILE_PLATFORMS}`);
  }
  return platform;
};

/**
 * Parses `--scenarioOpts` for `digital_experience_mobile`, rejecting unknown keys and values and
 * defaulting the seed to the run's `from`.
 */
export const parseDigitalExperienceMobileScenarioOpts = (
  opts: Record<string, unknown> | undefined,
  from: number
): DigitalExperienceMobileScenarioOpts => {
  const unknownKeys = Object.keys(opts ?? {}).filter(
    (key) => key !== 'seed' && !Object.hasOwn(DEFAULT_MOBILE_SCENARIO_OPTS, key)
  );
  if (unknownKeys.length) {
    throw new Error(`Unknown scenarioOpts: ${unknownKeys.join(', ')}`);
  }

  return {
    scale: parseScale(opts?.scale, DEFAULT_MOBILE_SCENARIO_OPTS.scale),
    seed: parseSeed(opts?.seed, getDefaultSeed(from)),
    platform: parsePlatform(opts?.platform),
    withManualSpans: parseBooleanOption(
      'withManualSpans',
      opts?.withManualSpans,
      DEFAULT_MOBILE_SCENARIO_OPTS.withManualSpans
    ),
    ...(opts?.geo === undefined ? {} : { geo: parseBooleanOption('geo', opts.geo, false) }),
    ...(opts?.geoFieldNames === undefined
      ? {}
      : { geoFieldNames: parseGeoFieldNames(opts.geoFieldNames) }),
    trafficCurve: parseBooleanOption('trafficCurve', opts?.trafficCurve, true),
    incidents: parseBooleanOption('incidents', opts?.incidents, true),
    featureFlags: parseBooleanOption('featureFlags', opts?.featureFlags, true),
  };
};

const NATIVE_SCENARIO_OPT_KEYS: ReadonlyArray<keyof DigitalExperienceMobileScenarioOpts> = [
  'scale',
  'seed',
  'platform',
  'geo',
  'geoFieldNames',
  'trafficCurve',
  'incidents',
  'featureFlags',
];

/**
 * Parses `--scenarioOpts` for `digital_experience_mobile_native`, which takes the options of
 * `digital_experience_mobile` but `withManualSpans`, and defaults the seed to the run's `from`.
 */
/** The options of the native scenario, which writes no manual spans. */
export type DigitalExperienceNativeScenarioOpts = Omit<
  DigitalExperienceMobileScenarioOpts,
  'withManualSpans'
>;

export const parseDigitalExperienceNativeScenarioOpts = (
  opts: Record<string, unknown> | undefined,
  from: number
): DigitalExperienceNativeScenarioOpts => {
  const unknownKeys = Object.keys(opts ?? {}).filter(
    (key) => !NATIVE_SCENARIO_OPT_KEYS.some((allowed) => allowed === key)
  );
  if (unknownKeys.length) {
    throw new Error(`Unknown scenarioOpts: ${unknownKeys.join(', ')}`);
  }
  const { withManualSpans, ...nativeOpts } = parseDigitalExperienceMobileScenarioOpts(opts, from);
  return nativeOpts;
};

/**
 * How often an installation opens the app. Both SDKs keep a session until it has been idle for 30
 * minutes, so this leaves more than 30 minutes between the sessions of an installation.
 */
export const MINUTES_BETWEEN_SESSIONS_OF_AN_INSTALLATION = 90;
const NEWEST_RELEASE_JANK_FACTOR = 1.5;
const MIN_SCREEN_VIEWS = 2;
const MAX_SCREEN_VIEWS = 6;
// Share of sessions in which the user leaves the app and comes back within 30 minutes
const MULTI_VISIT_RATE = 0.2;
const CELLULAR_NETWORKS: Readonly<Record<MobilePlatform, readonly NetworkConnection[]>> = {
  android: [
    {
      type: 'cell',
      subtype: 'LTE',
      carrier: { name: 'T-Mobile', icc: 'us', mcc: '310', mnc: '260' },
    },
    {
      type: 'cell',
      subtype: 'NR',
      carrier: { name: 'Vodafone', icc: 'de', mcc: '262', mnc: '02' },
    },
  ],
  ios: [
    {
      type: 'cell',
      subtype: 'LTE',
      carrier: { name: 'AT&T', icc: 'us', mcc: '310', mnc: '410' },
    },
    {
      type: 'cell',
      subtype: 'NR',
      carrier: { name: 'Orange', icc: 'fr', mcc: '208', mnc: '01' },
    },
  ],
};

const withVersionTemplates = (
  model: EdotReactNativeAppModel,
  { crashes = {}, freezes = {} }: Pick<DigitalExperienceMobileAppVersion, 'crashes' | 'freezes'>
): EdotReactNativeAppModel => ({
  ...model,
  crashes: {
    android: [...(model.crashes?.android ?? []), ...(crashes.android ?? [])],
    ios: [...(model.crashes?.ios ?? []), ...(crashes.ios ?? [])],
  },
  freezes: {
    android: [...(model.freezes?.android ?? []), ...(freezes.android ?? [])],
    ios: [...(model.freezes?.ios ?? []), ...(freezes.ios ?? [])],
  },
});

/** The model with every request changed by `change`, the screens' own and those of their widgets. */
const mapRequests = (
  model: EdotReactNativeAppModel,
  change: (request: EdotReactNativeRequest) => EdotReactNativeRequest
): EdotReactNativeAppModel => ({
  ...model,
  screens: model.screens.map(({ requests, widgets, ...screen }) => ({
    ...screen,
    ...(requests ? { requests: requests.map(change) } : {}),
    ...(widgets
      ? {
          widgets: widgets.map(({ request, ...widget }) => ({
            ...widget,
            ...(request ? { request: change(request) } : {}),
          })),
        }
      : {}),
  })),
});

/** The model as the variants an installation got make it, and the health they leave it. */
const withFlagEffects = (
  model: EdotReactNativeAppModel,
  health: MobileHealthProfile,
  effects: readonly DigitalExperienceMobileFlagEffect[]
): { model: EdotReactNativeAppModel; health: MobileHealthProfile } =>
  effects.reduce<{ model: EdotReactNativeAppModel; health: MobileHealthProfile }>(
    (current, { requests = {}, screens = {}, health: healthOverrides = {} }) => {
      const withRequests = mapRequests(current.model, (request) =>
        Object.hasOwn(requests, request.url) ? { ...request, ...requests[request.url] } : request
      );
      return {
        model: {
          ...withRequests,
          screens: withRequests.screens.map((screen) =>
            Object.hasOwn(screens, screen.name) ? { ...screen, ...screens[screen.name] } : screen
          ),
        },
        health: { ...current.health, ...healthOverrides },
      };
    },
    { model, health }
  );

/**
 * The model and health of an installation on a device with a crash of its own: the app crashes
 * `factor` times as often, and the crashes it has on top of the usual ones are the device's.
 */
const withDeviceCrash = (
  model: EdotReactNativeAppModel,
  health: MobileHealthProfile,
  platform: MobilePlatform,
  { factor, crashes }: DigitalExperienceDeviceCrash
): { model: EdotReactNativeAppModel; health: MobileHealthProfile } => {
  const usual = [...(model.crashes?.[platform] ?? []), ...edotReactNative.commonCrashes[platform]];
  const usualWeight = usual.reduce((sum, { weight = 1 }) => sum + weight, 0);
  // The device's crashes weigh `factor - 1` times all the usual ones together
  const deviceWeight = ((factor - 1) * usualWeight) / Math.max(crashes.length, 1);
  return {
    model: {
      ...model,
      crashes: {
        ...model.crashes,
        [platform]: [
          ...(model.crashes?.[platform] ?? []),
          ...crashes.map((crash) => ({ ...crash, weight: deviceWeight })),
        ],
      },
    },
    health: { ...health, crashRate: Math.min(health.crashRate * factor, 1) },
  };
};

/** The index of an app version, picked by the shares of the installations that run it. */
const pickVersion = (
  random: () => number,
  versions: readonly DigitalExperienceMobileAppVersion[]
): number => {
  const total = versions.reduce((sum, { share }) => sum + share, 0);
  let threshold = random() * total;
  const index = versions.findIndex(({ share }) => {
    threshold -= share;
    return threshold < 0;
  });
  return index === -1 ? versions.length - 1 : index;
};

const HOUR_MS = 60 * 60_000;

/**
 * The index of the version an installation runs `elapsed` milliseconds into the run. When the
 * newest version rolls out, it takes every installation whose turn has come, and the others pick
 * among the older versions by their shares. An installation draws the same turn and pick on every
 * session, so it only ever upgrades.
 */
const pickInstalledVersion = (
  random: () => number,
  versions: readonly DigitalExperienceMobileAppVersion[],
  elapsed: number
): number => {
  const [{ rollout }, ...older] = versions;
  if (!rollout || older.length === 0) {
    return pickVersion(random, versions);
  }
  const { initialAdoption, hours, startsAfterHours = 0, targetAdoption = 1 } = rollout;
  // The turn is drawn before the rollout starts too, so an installation picks the same older
  // version before and after it, and only ever moves to the newest
  const turn = random();
  const sinceStart = elapsed - startsAfterHours * HOUR_MS;
  if (sinceStart < 0) {
    return 1 + pickVersion(random, older);
  }
  const progress =
    hours <= 0
      ? targetAdoption
      : Math.min(
          initialAdoption + ((targetAdoption - initialAdoption) * sinceStart) / (hours * HOUR_MS),
          targetAdoption
        );
  return turn < progress ? 0 : 1 + pickVersion(random, older);
};

type GenerateSessionsOpts = DigitalExperienceMobileScenarioOpts & {
  environment: string;
  from: number;
  /** Overrides the catalog of apps. */
  apps?: readonly DigitalExperienceMobileApp[];
};

// Native sessions are written from their start, so their launches and screen views are capped, which
// bounds how long a session lasts
const NATIVE_MAX_LAUNCH_MS = 30_000;
const NATIVE_MAX_VIEW_APPEAR_MS = 10_000;
const NATIVE_MAX_DWELL_MS = 5 * 60_000;
// Both SDKs start a new session after 30 minutes without activity
const SESSION_IDLE_TIMEOUT_MS = 30 * 60_000;
const MAX_SLOWDOWN = Math.max(
  ...Object.values(edotReactNative.deviceProfiles).map(({ slowdown }) => slowdown)
);

/**
 * The longest a native session can last: up to two visits and the relaunch that reports a crash,
 * each idle gap shorter than the SDKs' idle timeout, and the screen views of the visits plus the
 * relaunch's, with a minute to spare for rounding.
 */
const MAX_NATIVE_SESSION_MS =
  3 * NATIVE_MAX_LAUNCH_MS * MAX_SLOWDOWN +
  (MAX_SCREEN_VIEWS + 1) * (NATIVE_MAX_VIEW_APPEAR_MS * MAX_SLOWDOWN + NATIVE_MAX_DWELL_MS) +
  2 * SESSION_IDLE_TIMEOUT_MS +
  60_000;

const NATIVE_DWELL = { ...edotReactNative.defaultDwell, max: NATIVE_MAX_DWELL_MS };

const withNativeCaps = (health: MobileHealthProfile): MobileHealthProfile => ({
  ...health,
  coldLaunch: { ...health.coldLaunch, max: NATIVE_MAX_LAUNCH_MS },
  viewAppear: { ...health.viewAppear, max: NATIVE_MAX_VIEW_APPEAR_MS },
});

/** When the SDK sends a document: a span once it has ended, a crash once the next launch reports it. */
const sentAt = (event: Serializable<EdotReactNativeDocument>): number => {
  const [doc] = event.serialize();
  const time = Number(doc['@timestamp']);
  if ('kind' in doc) {
    return time + (doc.duration ?? 0) / 1_000_000;
  }
  return Math.max(time, doc.observed_timestamp ?? time);
};

const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

const ongoingNativeSessions: OngoingSessionStore<EdotReactNativeDocument> = new Map();

/** One generator of EDOT React Native sessions per app, ending at their tick and cut off at `from`. */
export const generateEdotReactNativeSessions = (
  range: Timerange,
  opts: GenerateSessionsOpts
): Array<SynthtraceGenerator<EdotReactNativeDocument>> =>
  generateSessions(range, {
    ...opts,
    apps: opts.apps ?? DIGITAL_EXPERIENCE_MOBILE_APPS,
    proposedSignals: false,
    // EDOT React Native gets the app starts from the native SDKs it runs on
    appStartEvents: true,
  });

/**
 * Like {@link generateEdotReactNativeSessions} for the native apps, with every session written
 * with the proposed signals. Sessions start at their tick, from `from` on, and are written as they
 * go, so every session has its `session.start` and those still running at the end are cut off.
 * Apps passed in `apps` are generated as native apps too.
 */
export const generateEdotNativeSessions = (
  range: Timerange,
  opts: Omit<GenerateSessionsOpts, 'withManualSpans'>
): Array<SynthtraceGenerator<EdotReactNativeDocument>> =>
  generateSessions(range, {
    ...opts,
    apps: (opts.apps ?? DIGITAL_EXPERIENCE_NATIVE_APPS).map((app) => ({ ...app, native: true })),
    withManualSpans: false,
    proposedSignals: true,
    appStartEvents: true,
  });

// Outages are computed for the sessions that may reach into the run: native ones start up to this
// long before it ends, and React Native ones end up to this long after it starts
const OUTAGE_MARGIN_MS = 3 * HOUR_MS;

const generateSessions = (
  range: Timerange,
  {
    environment,
    from,
    scale,
    seed,
    platform,
    withManualSpans,
    geo,
    geoFieldNames,
    trafficCurve = true,
    incidents = true,
    featureFlags = true,
    apps,
    proposedSignals,
    appStartEvents,
  }: GenerateSessionsOpts & {
    apps: readonly DigitalExperienceMobileApp[];
    proposedSignals: boolean;
    appStartEvents: boolean;
  }
): Array<SynthtraceGenerator<EdotReactNativeDocument>> => {
  const platforms: readonly MobilePlatform[] =
    platform === ALL_MOBILE_PLATFORMS ? MOBILE_PLATFORMS : [platform];
  const runKey = JSON.stringify({
    environment,
    from,
    scale,
    seed,
    platform,
    withManualSpans,
    geo,
    geoFieldNames,
    trafficCurve,
    incidents,
    featureFlags,
  });
  const appDigests = apps.map(digestOf);

  return apps.map(
    (
      {
        serviceName,
        versions,
        appId,
        health,
        sessionsPerMinute,
        installations: installationCount,
        withoutEnvironment,
        deviceWeights,
        freezeFactors = {},
        model,
        manualSpans = {},
        native,
        incident,
        featureFlags: appFlags = [],
        deviceCrashes = {},
      },
      appIndex
    ) => {
      if (versions.slice(1).some(({ rollout }) => rollout)) {
        throw new Error(`${serviceName}: only the newest version can roll out`);
      }
      const healthProfile = edotReactNative.healthProfiles[health];
      // Requests sent during an outage of the incident's endpoint fail at its rate
      const outages =
        incidents && incident
          ? incidentOutagesBetween(
              seed,
              serviceName,
              incident,
              range.from.getTime() - OUTAGE_MARGIN_MS,
              range.to.getTime() + OUTAGE_MARGIN_MS
            )
          : [];
      const versionApps = versions.map(
        ({ serviceVersion, buildNumber, crashes, freezes, health: versionHealth }) => {
          const versionModel = withVersionTemplates(model, { crashes, freezes });
          return {
            app: edotReactNative.app({
              serviceName,
              serviceVersion,
              appId,
              buildNumber,
              environment: withoutEnvironment ? undefined : environment,
              native,
            }),
            model: outages.length
              ? mapRequests(versionModel, (request) =>
                  request.url === incident?.url ? { ...request, outages } : request
                )
              : versionModel,
            health: { ...healthProfile, ...versionHealth },
          };
        }
      );
      // The model and health of an installation: its version's, changed by its device and the
      // variants of its flags. Built once for every combination that occurs.
      const installedApps = new Map<
        string,
        { model: EdotReactNativeAppModel; health: MobileHealthProfile }
      >();
      const installedAppOf = (
        versionIndex: number,
        profile: DeviceProfile,
        evaluations: readonly FeatureFlagEvaluation[]
      ) => {
        const key = [versionIndex, profile.id, ...evaluations.map(({ variant }) => variant)].join(
          ':'
        );
        const cached = installedApps.get(key);
        if (cached) {
          return cached;
        }
        const { model: versionModel, health: versionHealth } = versionApps[versionIndex];
        const effects = evaluations.flatMap(({ key: flagKey, variant }) => {
          const effect = appFlags.find((flag) => flag.key === flagKey)?.effects?.[variant];
          return effect ? [effect] : [];
        });
        const flagged = withFlagEffects(versionModel, versionHealth, effects);
        const deviceCrash = deviceCrashes[profile.id];
        const installed = deviceCrash
          ? withDeviceCrash(flagged.model, flagged.health, profile.platform, deviceCrash)
          : flagged;
        const result = {
          model: installed.model,
          health: proposedSignals ? withNativeCaps(installed.health) : installed.health,
        };
        installedApps.set(key, result);
        return result;
      };

      const perMinute = sessionsPerMinute * scale;
      // An app with a fixed number of installations keeps their schedule
      const followsTheDay = trafficCurve && installationCount === undefined;
      const ratePerMinute = followsTheDay ? perMinute * PEAK_TRAFFIC_FACTOR : perMinute;
      // Sessions take turns among the installations, so that each opens the app at a fixed interval
      // of the generated rate: thinning leaves longer gaps, never shorter ones
      const installations =
        installationCount ??
        Math.max(Math.ceil(ratePerMinute * MINUTES_BETWEEN_SESSIONS_OF_AN_INSTALLATION), 1);
      // Drawn apart from the session, like everything that doesn't depend on what it does
      const isInTraffic = (index: number): boolean =>
        !followsTheDay ||
        createSeededRandom(`${seed}:${serviceName}:${index}:traffic`)() <
          trafficShareAt(seed, serviceName, sessionTimeOf(index, ratePerMinute));

      // An installation keeps its device and app version across sessions: the same draws each time
      const installationOf = (index: number) => {
        const installationRandom = createSeededRandom(
          `${seed}:${serviceName}:installation:${index % installations}`
        );
        const profile = edotReactNative.pickDeviceProfile(
          installationRandom,
          deviceWeights,
          platforms
        );
        const [installationId, deviceId] = Array.from({ length: 2 }, () =>
          randomUuid(installationRandom)
        );
        // The country of an installation, drawn apart from its other draws so that the option
        // doesn't change them
        const location = geo
          ? edotBrowser.pickGeoProfile(
              createSeededRandom(`${seed}:${serviceName}:installation:${index % installations}:geo`)
            ).geo
          : undefined;
        return { installationRandom, profile, installationId, deviceId, location };
      };
      const versionAt = (index: number, elapsed: number) =>
        pickInstalledVersion(installationOf(index).installationRandom, versions, elapsed);
      // When the newest version starts rolling out inside the run, if it does
      const { startsAfterHours } = versions[0].rollout ?? {};
      const rolloutStart = startsAfterHours ? from + startsAfterHours * HOUR_MS : undefined;

      // The installation's session before this one, if the run has it: native sessions start at
      // their time, and those that started before `from`, or that traffic left out, aren't written
      const previousSessionOf = (index: number): string | undefined => {
        for (
          let previous = index - installations;
          previous >= 0 && sessionTimeOf(previous, ratePerMinute) >= from;
          previous -= installations
        ) {
          if (isInTraffic(previous)) {
            return randomUuid(createSeededRandom(`${seed}:${serviceName}:${previous}`));
          }
        }
        return undefined;
      };

      // The session at `time` on version `versionIndex`: it starts there with proposed signals, and
      // ends there without
      const createSessionOn = (index: number, time: number, versionIndex: number) => {
        const { profile, installationId, deviceId, location } = installationOf(index);
        const { app } = versionApps[versionIndex];

        const random = createSeededRandom(`${seed}:${serviceName}:${index}`);
        // Everything below is drawn even when it isn't used, so that options don't change the
        // rest of the draws of the session
        const sessionId = randomUuid(random);
        const screenViews =
          MIN_SCREEN_VIEWS + Math.floor(random() * (MAX_SCREEN_VIEWS - MIN_SCREEN_VIEWS + 1));
        const visits = random() < MULTI_VISIT_RATE ? 2 : 1;
        const cellularDraw = random();
        const networkPick = random();
        if (!profile) {
          return [];
        }

        const networks = CELLULAR_NETWORKS[profile.platform];
        const network: NetworkConnection =
          cellularDraw < versionApps[versionIndex].health.cellularRate
            ? networks[Math.floor(networkPick * networks.length)]
            : { type: 'wifi' };
        const client = app.client(profile, {
          installationId,
          sessionId,
          deviceId,
          network,
          freezeFactor: freezeFactors[profile.id],
          ...(location ? { geo: location, geoFieldNames } : {}),
          // The newest release is the janky one
          jankFactor: versionIndex === 0 ? NEWEST_RELEASE_JANK_FACTOR : 1,
        });
        // The flags are evaluated for the installation, which gets the same variants every time
        const evaluations = featureFlags
          ? appFlags.map((flag) => evaluateFeatureFlag(seed, flag, client.installationId))
          : [];
        const { model: installedModel, health: installedHealth } = installedAppOf(
          versionIndex,
          profile,
          evaluations
        );
        const previousSessionId = proposedSignals ? previousSessionOf(index) : undefined;
        return edotReactNative.session({
          client,
          app: installedModel,
          health: installedHealth,
          screenViews,
          visits,
          manualSpans: withManualSpans ? manualSpans : {},
          proposedSignals,
          appStartEvents,
          previousSessionId,
          featureFlags: evaluations,
          // Dropped frames have a source of their own, so that they leave the session as it is
          ...(proposedSignals
            ? { jankRandom: createSeededRandom(`${seed}:${serviceName}:${index}:jank`) }
            : {}),
          random,
          ...(proposedSignals ? { start: time, dwell: NATIVE_DWELL } : { end: time }),
        });
      };

      const createSession = (index: number, time: number) => {
        const versionIndex = versionAt(index, time - from);
        const session = createSessionOn(index, time, versionIndex);
        if (proposedSignals || versionIndex !== 0 || rolloutStart === undefined) {
          return session;
        }
        // A React Native session ends at `time`, so it started earlier: one that started before
        // the rollout runs the version the installation had then, so no event of the newest
        // version comes before its rollout
        const start = Math.min(...session.map(getTimestamp));
        return start >= rolloutStart
          ? session
          : createSessionOn(index, time, versionAt(index, start - from));
      };

      if (proposedSignals) {
        return generateOngoingPerMinute(range, ratePerMinute, {
          store: ongoingNativeSessions,
          // Each app keeps its own sessions in progress, even apps that share a service name. A
          // run's apps don't change between its batches: a changed app starts over.
          key: `${runKey}:${serviceName}:${appDigests[appIndex]}`,
          maxDuration: MAX_NATIVE_SESSION_MS,
          releaseTime: sentAt,
          // A session that started before the run is left out whole
          create: ({ time, index }) =>
            time < from || !isInTraffic(index) ? [] : createSession(index, time),
        });
      }
      return generatePerMinute<EdotReactNativeDocument>(range, ratePerMinute, ({ time, index }) =>
        isInTraffic(index)
          ? createSession(index, time).filter((event) => getTimestamp(event) >= from)
          : []
      );
    }
  );
};
