/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ATTR_ERROR_DURATION,
  ATTR_ERROR_KIND,
  ATTR_ERROR_THRESHOLD,
  ATTR_SCREEN_NAME,
  ATTR_START_TYPE,
  ERROR_KIND_ANR,
  ERROR_KIND_HANG,
  EVENT_APP_START,
  START_TYPE_COLD,
  START_TYPE_WARM,
  EVENT_SESSION_START,
  SPAN_SCREEN_LOAD,
  edotReactNative,
  timerange,
  type DeviceProfileId,
  type EdotReactNativeDocument,
  type EdotReactNativeSpanDocument,
  type OtelLogDocument,
  type Timerange,
} from '@kbn/synthtrace-client';
import { getDefaultSeed, incidentWindowAt, sessionTimeOf } from './digital_experience_apps';
import {
  DIGITAL_EXPERIENCE_MOBILE_APPS,
  DIGITAL_EXPERIENCE_NATIVE_APPS,
  MINUTES_BETWEEN_SESSIONS_OF_AN_INSTALLATION,
  generateEdotNativeSessions,
  generateEdotReactNativeSessions,
  parseDigitalExperienceMobileScenarioOpts,
  parseDigitalExperienceNativeScenarioOpts,
  type DigitalExperienceMobileApp,
  type DigitalExperienceMobileScenarioOpts,
} from './digital_experience_mobile_apps';

const range = timerange(new Date('2026-10-16T12:00:00.000Z'), new Date('2026-10-16T12:30:00.000Z'));

const FROM = range.from.getTime();

const collect = (
  opts: Partial<
    DigitalExperienceMobileScenarioOpts & {
      from: number;
      apps: readonly DigitalExperienceMobileApp[];
    }
  > = {},
  timeRange: Timerange = range
): EdotReactNativeDocument[] =>
  generateEdotReactNativeSessions(timeRange, {
    environment: 'test',
    from: timeRange.from.getTime(),
    scale: 1,
    platform: 'both',
    withManualSpans: true,
    // Pin the seed so the minimums the tests rely on don't depend on the range's start
    seed: 'digital-experience-mobile-test',
    ...opts,
  }).flatMap((generator) =>
    Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
  );

const isSpan = (doc: EdotReactNativeDocument): doc is EdotReactNativeSpanDocument =>
  'span_id' in doc && 'kind' in doc;

const logsOf = (docs: EdotReactNativeDocument[]): OtelLogDocument[] =>
  docs.filter((doc): doc is OtelLogDocument => !isSpan(doc));

const serviceOf = (doc: EdotReactNativeDocument) =>
  (isSpan(doc) ? doc.resource.attributes : doc.resource?.attributes)?.['service.name'];

const PLATFORM_BY_OS_NAME: Readonly<Record<string, string>> = {
  Android: 'android',
  iOS: 'ios',
  iPadOS: 'ios',
};

const platformOf = (doc: EdotReactNativeDocument) =>
  PLATFORM_BY_OS_NAME[
    String((isSpan(doc) ? doc.resource.attributes : doc.resource?.attributes)?.['os.name'])
  ];

describe('digital experience mobile apps', () => {
  // A 30-minute run is enough for every app to show every signal, and shared by the tests
  let docs: EdotReactNativeDocument[];
  beforeAll(() => {
    docs = collect();
  });

  describe('parseDigitalExperienceMobileScenarioOpts', () => {
    it('defaults to both platforms, manual spans and scale 1', () => {
      expect(parseDigitalExperienceMobileScenarioOpts(undefined, FROM)).toEqual({
        scale: 1,
        seed: getDefaultSeed(FROM),
        platform: 'both',
        withManualSpans: true,
        trafficCurve: true,
        incidents: true,
        featureFlags: true,
      });
    });

    it('parses string options from the CLI', () => {
      expect(
        parseDigitalExperienceMobileScenarioOpts(
          {
            platform: 'iOS',
            withManualSpans: 'false',
            scale: '0.5',
            seed: 42,
            trafficCurve: 'false',
            incidents: 'false',
            featureFlags: 'false',
          },
          FROM
        )
      ).toEqual({
        platform: 'ios',
        withManualSpans: false,
        scale: 0.5,
        seed: '42',
        trafficCurve: false,
        incidents: false,
        featureFlags: false,
      });
    });

    it('rejects unknown keys and invalid values', () => {
      expect(() => parseDigitalExperienceMobileScenarioOpts({ withSessionId: true }, FROM)).toThrow(
        'Unknown scenarioOpts: withSessionId'
      );
      expect(() => parseDigitalExperienceMobileScenarioOpts({ platform: 'web' }, FROM)).toThrow(
        'platform must be android, ios or both'
      );
      expect(() =>
        parseDigitalExperienceMobileScenarioOpts({ withManualSpans: 'yes' }, FROM)
      ).toThrow('withManualSpans must be true or false');
    });
  });

  describe('geo', () => {
    const attributesOf = (doc: EdotReactNativeDocument): Record<string, unknown> =>
      isSpan(doc) ? (doc.attributes ?? {}) : (doc.attributes ?? {});
    const resourceOf = (doc: EdotReactNativeDocument): Record<string, unknown> =>
      (isSpan(doc) ? doc.resource.attributes : doc.resource?.attributes) ?? {};

    it('writes no location by default, as the SDKs send none', () => {
      expect(
        docs.some(
          (doc) =>
            'client.geo.country_iso_code' in attributesOf(doc) ||
            'geo.country.iso_code' in resourceOf(doc)
        )
      ).toBe(false);
    });

    it('writes the ECS names on the events when asked, and keeps an installation in its country', () => {
      const located = collect({ geo: true });

      expect(located.some((doc) => 'client.geo.country_iso_code' in attributesOf(doc))).toBe(true);
      expect(located.some((doc) => 'geo.country.iso_code' in resourceOf(doc))).toBe(false);
      const countryByInstallation = new Map<unknown, Set<unknown>>();
      located
        .filter((doc) => 'client.geo.country_iso_code' in attributesOf(doc))
        .forEach((doc) => {
          const installation = resourceOf(doc)['app.installation.id'];
          const countries = countryByInstallation.get(installation) ?? new Set();
          countries.add(attributesOf(doc)['client.geo.country_iso_code']);
          countryByInstallation.set(installation, countries);
        });
      expect(Array.from(countryByInstallation.values()).every(({ size }) => size === 1)).toBe(true);
    });

    it('writes the OTel names on the resource, as a collector geoip processor does', () => {
      const located = collect({ geo: true, geoFieldNames: 'otel' });

      expect(
        located.every((doc) => typeof resourceOf(doc)['geo.country.iso_code'] === 'string')
      ).toBe(true);
      expect(located.some((doc) => 'client.geo.country_iso_code' in attributesOf(doc))).toBe(false);
    });

    it('does not change the rest of the data', () => {
      const withoutGeo = collect({});
      const withGeo = collect({ geo: true, geoFieldNames: 'otel' });

      expect(withGeo.map((doc) => serviceOf(doc))).toEqual(withoutGeo.map((doc) => serviceOf(doc)));
    });
  });

  describe('generateEdotReactNativeSessions', () => {
    it('writes every signal for the apps over half an hour', () => {
      const eventNames = new Set(logsOf(docs).map(({ event_name: eventName }) => eventName));
      expect([...eventNames].sort()).toEqual(
        expect.arrayContaining([
          'app.crash',
          'app.widget.click',
          'device.app.lifecycle',
          'exception',
        ])
      );
      expect(logsOf(docs).some(({ severity_text: severity }) => severity === 'ERROR')).toBe(true);

      const spanNames = new Set(docs.filter(isSpan).map(({ name }) => name));
      expect(spanNames).toContain('app.launch');
      expect(spanNames).toContain('Weather - view appearing');
      expect(spanNames).toContain('GET weather-api.example.com');

      const services = new Set(docs.map(serviceOf));
      expect([...services].sort()).toEqual(
        DIGITAL_EXPERIENCE_MOBILE_APPS.map(({ serviceName }) => serviceName).sort()
      );
    });

    it('writes data of both platforms, and never as EDOT Browser', () => {
      const platforms = new Set(docs.map(platformOf));
      expect([...platforms].sort()).toEqual(['android', 'ios']);
      docs.forEach((doc) => {
        const resource = isSpan(doc) ? doc.resource.attributes : doc.resource?.attributes;
        expect(resource?.['telemetry.sdk.name']).toBe('opentelemetry');
        expect(resource?.['telemetry.distro.name']).toBe('elastic');
        expect(resource?.['telemetry.sdk.language']).not.toBe('webjs');
      });
    });

    it('logs an error for every failed New York forecast of the weather demo', () => {
      const newYork = docs
        .filter(isSpan)
        .filter(({ attributes }) => String(attributes['url.full']).includes('city=New%20York'));
      expect(newYork.length).toBeGreaterThan(0);
      newYork.forEach(({ status }) => expect(status.code).toBe('Error'));
      const errorLogs = logsOf(docs).filter(
        ({ body, severity_text: severity }) =>
          severity === 'ERROR' && body?.text?.startsWith('Error while fetching forecast')
      );
      expect(errorLogs.length).toBeGreaterThanOrEqual(newYork.length);
    });

    it('skews the audience of apps that override device weights', () => {
      const androidShare = (serviceName: string) => {
        // Span events have no session.id, but every session has other documents
        const platformBySession = new Map(
          docs
            .filter((doc) => serviceOf(doc) === serviceName && doc.attributes?.['session.id'])
            .map((doc) => [doc.attributes?.['session.id'], platformOf(doc)])
        );
        const platforms = [...platformBySession.values()];
        return platforms.filter((platform) => platform === 'android').length / platforms.length;
      };
      // banking-mobile is mostly iOS, shop-mobile mostly Android
      expect(androidShare('banking-mobile')).toBeLessThan(0.3);
      expect(androidShare('shop-mobile')).toBeGreaterThan(0.5);
    });

    it('generates only one platform when asked to', () => {
      const iosDocs = collect({ platform: 'ios' });
      expect(new Set(iosDocs.map(platformOf))).toEqual(new Set(['ios']));
      // field-service-mobile is Android only
      expect(iosDocs.some((doc) => serviceOf(doc) === 'field-service-mobile')).toBe(false);
    });

    it('only drops the spans the apps create themselves without manual spans', () => {
      const sdkOnly = collect({ withManualSpans: false });
      expect(sdkOnly.filter(isSpan).some(({ kind }) => kind === 'Internal')).toBe(false);
      // Everything the SDKs record stays the same for the same seed
      const withoutManualSpans = docs.filter((doc) => !isSpan(doc) || doc.kind !== 'Internal');
      expect(sdkOnly).toEqual(withoutManualSpans);
    });

    describe('installations and versions', () => {
      // Each installation opens the app every 90 minutes, so they come back over a longer range
      const longRange = timerange(range.from, new Date(range.from.getTime() + 6 * 60 * 60_000));
      let longDocs: EdotReactNativeDocument[];
      beforeAll(() => {
        longDocs = collect({ scale: 0.2 }, longRange);
      });

      const resourceOf = (doc: EdotReactNativeDocument) =>
        (isSpan(doc) ? doc.resource.attributes : doc.resource?.attributes) ?? {};

      const sessionsByInstallation = (serviceName: string, runDocs = longDocs) => {
        const sessions = new Map<string, Map<string, { start: number; end: number }>>();
        runDocs
          .filter((doc) => serviceOf(doc) === serviceName && doc.attributes?.['session.id'])
          .forEach((doc) => {
            const installationId = String(resourceOf(doc)['app.installation.id']);
            const sessionId = String(doc.attributes?.['session.id']);
            const time = Number(doc['@timestamp']);
            const end = time + (isSpan(doc) ? (doc.duration ?? 0) / 1_000_000 : 0);
            const byId = sessions.get(installationId) ?? new Map();
            const session = byId.get(sessionId) ?? { start: time, end };
            byId.set(sessionId, {
              start: Math.min(session.start, time),
              end: Math.max(session.end, end),
            });
            sessions.set(installationId, byId);
          });
        return sessions;
      };

      it('brings installations back for more sessions, at least 30 minutes after the last', () => {
        DIGITAL_EXPERIENCE_MOBILE_APPS.forEach(({ serviceName }) => {
          const sessions = sessionsByInstallation(serviceName);
          const sessionCount = [...sessions.values()].reduce((sum, { size }) => sum + size, 0);
          expect(sessions.size).toBeLessThan(sessionCount / 2);
          sessions.forEach((byId) => {
            const sorted = [...byId.values()].sort((a, b) => a.start - b.start);
            sorted.slice(1).forEach(({ start }, i) => {
              expect(start - sorted[i].end).toBeGreaterThan(30 * 60_000);
            });
          });
        });
      });

      it('brings installations back across the workers of a run without a seed', () => {
        // Synthtrace evaluates the scenario again in each worker, one per hour of a long run
        const from = longRange.from.getTime();
        // Like the scenario, without a seed option the parser defaults it to the run's start
        const opts = { ...parseDigitalExperienceMobileScenarioOpts({ scale: 0.2 }, from), from };
        const hours = [0, 1, 2, 3].map((hour) => new Date(from + hour * 60 * 60_000));
        const workerDocs = hours
          .slice(1)
          .flatMap((end, i) => collect(opts, timerange(hours[i], end)));
        const unsplit = collect(opts, timerange(hours[0], hours[3]));
        const sortKey = (doc: EdotReactNativeDocument) => JSON.stringify(doc);
        expect(workerDocs.map(sortKey).sort()).toEqual(unsplit.map(sortKey).sort());
        DIGITAL_EXPERIENCE_MOBILE_APPS.forEach(({ serviceName }) => {
          const sessions = sessionsByInstallation(serviceName, workerDocs);
          const sessionCount = [...sessions.values()].reduce((sum, { size }) => sum + size, 0);
          expect(sessions.size).toBeLessThan(sessionCount * 0.75);
        });
      });

      it('keeps the device and the app version of an installation', () => {
        const byInstallation = new Map<string, Set<string>>();
        longDocs.forEach((doc) => {
          const resource = resourceOf(doc);
          const key = String(resource['app.installation.id']);
          const values = byInstallation.get(key) ?? new Set();
          values.add(
            [
              resource['device.id'],
              resource['device.model.identifier'],
              resource['service.version'],
            ]
              .map(String)
              .join('|')
          );
          byInstallation.set(key, values);
        });
        byInstallation.forEach((values) => expect(values.size).toBe(1));
      });

      it('spreads the installations over the app versions, newest first', () => {
        DIGITAL_EXPERIENCE_MOBILE_APPS.forEach(({ serviceName, versions }) => {
          const versionByInstallation = new Map(
            longDocs
              .filter((doc) => serviceOf(doc) === serviceName)
              .map((doc) => [
                resourceOf(doc)['app.installation.id'],
                resourceOf(doc)['service.version'],
              ])
          );
          const counts = versions.map(
            ({ serviceVersion }) =>
              [...versionByInstallation.values()].filter((version) => version === serviceVersion)
                .length
          );
          expect(counts[0]).toBeGreaterThan(counts[1]);
          expect(counts[1]).toBeGreaterThan(0);
          expect(counts.reduce((sum, count) => sum + count, 0)).toBe(versionByInstallation.size);
        });
      });

      it('only crashes the newest banking-mobile version with its regression', () => {
        const regression = logsOf(collect({ scale: 3 }, longRange)).filter(
          (doc) =>
            serviceOf(doc) === 'banking-mobile' &&
            String(doc.attributes?.['exception.message']).includes('payee.iban')
        );
        expect(regression.length).toBeGreaterThan(0);
        regression.forEach((doc) => expect(resourceOf(doc)['service.version']).toBe('3.8.0'));
      });
    });

    it('generates only the given apps, over their fixed number of installations', () => {
      const weatherDemo = DIGITAL_EXPERIENCE_MOBILE_APPS.find(
        ({ serviceName }) => serviceName === 'weather-demo-react-native'
      );
      if (!weatherDemo) {
        throw new Error('weather-demo-react-native is missing');
      }
      const appDocs = collect({ apps: [{ ...weatherDemo, installations: 1 }] });
      expect(new Set(appDocs.map(serviceOf))).toEqual(new Set([weatherDemo.serviceName]));
      const installationIds = new Set(
        appDocs
          .map((doc) => (isSpan(doc) ? doc.resource.attributes : doc.resource?.attributes))
          .flatMap((attributes) => attributes?.['app.installation.id'] ?? [])
      );
      expect(installationIds.size).toBe(1);
    });

    it("takes the cellular rate of the installation's version", () => {
      const weatherDemo = DIGITAL_EXPERIENCE_MOBILE_APPS.find(
        ({ serviceName }) => serviceName === 'weather-demo-react-native'
      );
      if (!weatherDemo) {
        throw new Error('weather-demo-react-native is missing');
      }
      const allCellular = {
        ...weatherDemo,
        versions: weatherDemo.versions.map((version) => ({
          ...version,
          health: { ...version.health, cellularRate: 1 },
        })),
      };
      // Every log has the network type, except the `exception` span events
      const networkTypes = new Set(
        logsOf(collect({ apps: [allCellular] }))
          .filter(({ event_name: eventName }) => eventName !== 'exception')
          .map(({ attributes }) => attributes?.['network.connection.type'])
      );
      expect(networkTypes).toEqual(new Set(['cell']));
    });

    it('keeps everything within the range', () => {
      const from = range.from.getTime();
      const to = range.to.getTime();
      docs.forEach((doc) => {
        expect(doc['@timestamp']).toBeGreaterThanOrEqual(from);
        expect(doc['@timestamp']).toBeLessThan(to);
      });
    });

    it('generates the same data for the same seed, however the range is split', () => {
      const shortRange = timerange(range.from, new Date(range.from.getTime() + 5 * 60_000));
      const whole = collect({}, shortRange);
      const first = timerange(shortRange.from, new Date(shortRange.from.getTime() + 2 * 60_000));
      const second = timerange(first.to, shortRange.to);
      const split = [
        ...collect({}, first),
        // A later batch doesn't cut sessions off at its own start
        ...generateEdotReactNativeSessions(second, {
          environment: 'test',
          from: shortRange.from.getTime(),
          scale: 1,
          platform: 'both',
          withManualSpans: true,
          seed: 'digital-experience-mobile-test',
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
        ),
      ];
      const sortKey = (doc: EdotReactNativeDocument) => JSON.stringify(doc);
      expect(split.map(sortKey).sort()).toEqual(whole.map(sortKey).sort());
    });
  });

  describe('native apps', () => {
    const collectNative = (
      timeRange: Timerange = range,
      scale = 1,
      from?: number,
      opts: Partial<DigitalExperienceMobileScenarioOpts> = {}
    ) =>
      generateEdotNativeSessions(timeRange, {
        environment: 'test',
        from: from ?? timeRange.from.getTime(),
        scale,
        platform: 'both',
        seed: 'digital-experience-native-test',
        ...opts,
      }).flatMap((generator) =>
        Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
      );

    it('has an Android app, an iOS app and an app on both platforms, with three versions each', () => {
      const platformsOf = ({ deviceWeights = {} }: DigitalExperienceMobileApp) => {
        const left = Object.entries(deviceWeights)
          .filter(([, weight]) => weight === 0)
          .map(([id]) => edotReactNative.deviceProfiles[id as DeviceProfileId].platform);
        return { android: !left.includes('android'), ios: !left.includes('ios') };
      };
      const platforms = DIGITAL_EXPERIENCE_NATIVE_APPS.map(platformsOf);
      expect(platforms).toContainEqual({ android: true, ios: false });
      expect(platforms).toContainEqual({ android: false, ios: true });
      expect(platforms).toContainEqual({ android: true, ios: true });

      DIGITAL_EXPERIENCE_NATIVE_APPS.forEach(({ versions, native }) => {
        expect(native).toBe(true);
        expect(versions.length).toBeGreaterThanOrEqual(3);
        const [newest, previous] = versions;
        expect(Number(newest.health?.crashRate)).toBeGreaterThan(
          Number(previous.health?.crashRate)
        );
        expect(Number(newest.health?.coldLaunch?.median)).toBeGreaterThan(
          Number(previous.health?.coldLaunch?.median)
        );
      });
    });

    it('names a backend for the requests of every app', () => {
      DIGITAL_EXPERIENCE_NATIVE_APPS.forEach(({ model }) => {
        const requests = model.screens.flatMap(
          ({ requests: screenRequests = [], widgets = [] }) => [
            ...screenRequests,
            ...widgets.flatMap(({ request }) => (request ? [request] : [])),
          ]
        );
        expect(requests.length).toBeGreaterThan(0);
        requests.forEach(({ backend }) => expect(backend).toEqual(expect.any(String)));
      });
    });

    it('only writes the proposed signals for the native apps, but the app starts for all', () => {
      const nativeDocs = collectNative();
      const eventNames = new Set(logsOf(nativeDocs).map(({ event_name: eventName }) => eventName));
      expect(eventNames).toContain(EVENT_SESSION_START);
      expect(eventNames).toContain(EVENT_APP_START);

      const json = JSON.stringify(docs);
      expect(json).not.toContain(EVENT_SESSION_START);
      expect(json).not.toContain(SPAN_SCREEN_LOAD);
      // EDOT React Native gets the app starts from the native SDKs it runs on
      const startTypes = new Set(
        logsOf(docs)
          .filter(({ event_name: eventName }) => eventName === EVENT_APP_START)
          .map(({ attributes }) => attributes?.[ATTR_START_TYPE])
      );
      expect([...startTypes].sort()).toEqual([START_TYPE_COLD, START_TYPE_WARM]);
    });

    it('writes every session that starts in the run, from its start, the long ones included', () => {
      // Without the traffic curve, which would leave some of them out
      const nativeDocs = collectNative(range, 1, undefined, { trafficCurve: false });
      const starts = logsOf(nativeDocs).filter(
        ({ event_name: eventName }) => eventName === EVENT_SESSION_START
      );
      const minutes = (range.to.getTime() - FROM) / 60_000;
      DIGITAL_EXPERIENCE_NATIVE_APPS.forEach(({ serviceName, sessionsPerMinute }) => {
        const ofApp = starts.filter((doc) => serviceOf(doc) === serviceName);
        expect(ofApp).toHaveLength(sessionsPerMinute * minutes);
      });
      nativeDocs.forEach((doc) => {
        expect(Number(doc['@timestamp'])).toBeGreaterThanOrEqual(FROM);
        expect(Number(doc['@timestamp'])).toBeLessThan(range.to.getTime());
      });
    });

    it('writes every document in live mode once the SDK sends it, crashes on the next launch', () => {
      const start = range.from.getTime();
      const end = start + 20 * 60_000;
      const batchMs = 60_000;
      const sentAt = (doc: EdotReactNativeDocument) =>
        isSpan(doc)
          ? Number(doc['@timestamp']) + (doc.duration ?? 0) / 1_000_000
          : Math.max(Number(doc['@timestamp']), Number(doc.observed_timestamp ?? 0));
      const batches = Array.from({ length: (end - start) / batchMs }, (_, i) => {
        const batch = timerange(new Date(start + i * batchMs), new Date(start + (i + 1) * batchMs));
        return { from: start + i * batchMs, docs: collectNative(batch, 1, start) };
      });

      const crashes = batches.flatMap(({ docs: batchDocs }) =>
        logsOf(batchDocs).filter(({ event_name: eventName }) => eventName === 'app.crash')
      );
      expect(crashes.length).toBeGreaterThan(0);
      batches.forEach(({ from, docs: batchDocs }) =>
        batchDocs.forEach((doc) => {
          expect(sentAt(doc)).toBeGreaterThanOrEqual(from);
          expect(sentAt(doc)).toBeLessThan(from + batchMs);
        })
      );
    });

    it('keeps the end of every native session that has time to end within the run', () => {
      // Native sessions last less than 2 hours, so the ones of the first 15 minutes of a
      // 2-hour run end in it
      const twoHours = timerange(range.from, new Date(FROM + 2 * 60 * 60_000));
      const nativeLogs = logsOf(collectNative(twoHours, 0.5));
      const sessionsWith = (name: string) =>
        nativeLogs
          .filter(({ event_name: eventName }) => eventName === name)
          .map(({ attributes, '@timestamp': time }) => ({
            sessionId: attributes?.['session.id'],
            time: Number(time),
          }));
      const ended = new Set(sessionsWith('session.end').map(({ sessionId }) => sessionId));
      const early = sessionsWith(EVENT_SESSION_START).filter(
        ({ time }) => time < FROM + 15 * 60_000
      );

      expect(early.length).toBeGreaterThan(0);
      early.forEach(({ sessionId }) => expect(ended).toContain(sessionId));
    });

    describe('freezes', () => {
      let freezes: OtelLogDocument[];
      beforeAll(() => {
        // Real freeze rates are too low for half an hour to show every template
        const apps = DIGITAL_EXPERIENCE_NATIVE_APPS.map((nativeApp) => ({
          ...nativeApp,
          versions: nativeApp.versions.map((version) => ({
            ...version,
            health: { ...version.health, anrRate: 0.05, hangRate: 0.05 },
          })),
        }));
        freezes = logsOf(
          generateEdotNativeSessions(range, {
            environment: 'test',
            from: FROM,
            scale: 1,
            platform: 'both',
            seed: 'digital-experience-native-test',
            apps,
          }).flatMap((generator) =>
            Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
          )
        ).filter(({ attributes }) =>
          [ERROR_KIND_ANR, ERROR_KIND_HANG].includes(String(attributes?.[ATTR_ERROR_KIND]))
        );
      });
      const ofApp = (serviceName: string) =>
        freezes.filter((doc) => serviceOf(doc) === serviceName);

      it("freezes past each app's threshold", () => {
        const thresholds = (serviceName: string) =>
          new Set(ofApp(serviceName).map(({ attributes }) => attributes?.[ATTR_ERROR_THRESHOLD]));
        expect([...thresholds('trailmap-android')]).toEqual([5_000]);
        expect([...thresholds('ride-ios')]).toEqual([250]);
        freezes.forEach(({ attributes }) => {
          expect(Number(attributes?.[ATTR_ERROR_DURATION])).toBeGreaterThan(
            Number(attributes?.[ATTR_ERROR_THRESHOLD])
          );
        });
      });

      it("freezes in the newest version's new place only there, on its screen", () => {
        const inNewPlace = (serviceName: string, frame: string) =>
          ofApp(serviceName).filter(({ attributes }) =>
            String(attributes?.['exception.stacktrace']).includes(frame)
          );
        const versionOf = (doc: OtelLogDocument) => doc.resource?.attributes?.['service.version'];
        const trackRecorder = inNewPlace('trailmap-android', 'TrackRecorder.flush');
        const pricingCache = inNewPlace('ride-ios', 'PricingCache.recompute');
        expect(trackRecorder.length).toBeGreaterThan(0);
        expect(pricingCache.length).toBeGreaterThan(0);
        trackRecorder.forEach((doc) => {
          expect(versionOf(doc)).toBe('4.2.0');
          expect(doc.attributes?.[ATTR_SCREEN_NAME]).toBe('TrailDetail');
        });
        pricingCache.forEach((doc) => {
          expect(versionOf(doc)).toBe('8.5.0');
          expect(doc.attributes?.[ATTR_SCREEN_NAME]).toBe('Quote');
        });
      });
    });

    it('generates the apps it is given as native apps', () => {
      const [reactNativeApp] = DIGITAL_EXPERIENCE_MOBILE_APPS;
      expect(reactNativeApp.native).toBeUndefined();
      const appDocs = generateEdotNativeSessions(range, {
        environment: 'test',
        from: FROM,
        scale: 1,
        platform: 'both',
        seed: 'digital-experience-native-test',
        apps: [reactNativeApp],
      }).flatMap((generator) =>
        Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
      );

      expect(appDocs.length).toBeGreaterThan(0);
      appDocs.forEach(({ scope }) => expect(scope?.name ?? '').not.toContain('react-native'));
      expect(
        appDocs.filter((doc) => isSpan(doc) && doc.name.startsWith('UIViewController'))
      ).toEqual([]);
    });

    it('rolls the newest version of every app out over the run, without downgrades', () => {
      const hours = 6;
      // One full cycle of the installations after the rollout's deadline, so every one opens the app
      const cycleHours = MINUTES_BETWEEN_SESSIONS_OF_AN_INSTALLATION / 60;
      const run = timerange(range.from, new Date(FROM + (hours + cycleHours) * 60 * 60_000));
      const starts = logsOf(collectNative(run, 0.25)).filter(
        ({ event_name: eventName }) => eventName === EVENT_SESSION_START
      );
      DIGITAL_EXPERIENCE_NATIVE_APPS.forEach(({ serviceName, versions }) => {
        const [newest] = versions;
        const ofApp = starts.filter((doc) => serviceOf(doc) === serviceName);
        const newestShare = (fromHour: number, toHour: number) => {
          const inWindow = ofApp.filter((doc) => {
            const hour = (Number(doc['@timestamp']) - FROM) / (60 * 60_000);
            return hour >= fromHour && hour < toHour;
          });
          const onNewest = inWindow.filter(
            ({ resource }) => resource?.attributes?.['service.version'] === newest.serviceVersion
          );
          return onNewest.length / inWindow.length;
        };
        // The rollout goes from its initial adoption to its target, and older versions keep the rest
        const initialAdoption = newest.rollout?.initialAdoption ?? 0;
        const targetAdoption = newest.rollout?.targetAdoption ?? 1;
        expect(newestShare(0, 0.5)).toBeGreaterThan(initialAdoption - 0.15);
        expect(newestShare(0, 0.5)).toBeLessThan(initialAdoption + 0.2);
        expect(newestShare(5.5, hours)).toBeGreaterThan(targetAdoption - 0.15);
        expect(newestShare(hours, hours + cycleHours)).toBeGreaterThan(targetAdoption - 0.1);
        expect(newestShare(hours, hours + cycleHours)).toBeLessThan(targetAdoption + 0.1);

        // An installation never goes back to an older version
        const versionsByInstallation = new Map<unknown, string[]>();
        [...ofApp]
          .sort((a, b) => Number(a['@timestamp']) - Number(b['@timestamp']))
          .forEach(({ resource }) => {
            const installationId = resource?.attributes?.['app.installation.id'];
            const seen = versionsByInstallation.get(installationId) ?? [];
            versionsByInstallation.set(installationId, [
              ...seen,
              String(resource?.attributes?.['service.version']),
            ]);
          });
        const order = versions.map(({ serviceVersion }) => serviceVersion);
        versionsByInstallation.forEach((installed) => {
          const indexes = installed.map((version) => order.indexOf(version));
          indexes.slice(1).forEach((index, i) => expect(index).toBeLessThanOrEqual(indexes[i]));
        });
      });
    });

    it("points session.previous_id to the installation's previous session in the run", () => {
      // Longer than an installation cycle, so that the installations come back
      const run = timerange(range.from, new Date(FROM + 2 * 60 * 60_000));
      const starts = logsOf(collectNative(run, 0.25))
        .filter(({ event_name: eventName }) => eventName === EVENT_SESSION_START)
        .sort((a, b) => Number(a['@timestamp']) - Number(b['@timestamp']));
      const startsByInstallation = new Map<unknown, OtelLogDocument[]>();
      starts.forEach((start) => {
        const installationId = start.resource?.attributes?.['app.installation.id'];
        startsByInstallation.set(installationId, [
          ...(startsByInstallation.get(installationId) ?? []),
          start,
        ]);
      });

      const returning = [...startsByInstallation.values()].filter(({ length }) => length > 1);
      expect(returning.length).toBeGreaterThan(0);
      startsByInstallation.forEach(([first, ...later]) => {
        // The run doesn't have the session before an installation's first one
        expect(first.attributes).not.toHaveProperty('session.previous_id');
        later.forEach((start, i) => {
          const previousSessionId = (i === 0 ? first : later[i - 1]).attributes?.['session.id'];
          expect(previousSessionId).toEqual(expect.stringMatching(/.+/));
          expect(start.attributes?.['session.previous_id']).toBe(previousSessionId);
        });
      });
    });

    it('runs the newest version everywhere for a rollout without hours', () => {
      const [app] = DIGITAL_EXPERIENCE_NATIVE_APPS;
      const [newest, ...older] = app.versions;
      const immediate = {
        ...app,
        versions: [{ ...newest, rollout: { initialAdoption: 0, hours: 0 } }, ...older],
      };
      // The run starts on the tick of a session, which therefore starts with the rollout
      const perMinute = app.sessionsPerMinute;
      const from = sessionTimeOf(Math.ceil((perMinute * FROM) / 60_000), perMinute);
      const immediateLogs = logsOf(
        generateEdotNativeSessions(timerange(new Date(from), range.to), {
          environment: 'test',
          from,
          scale: 1,
          platform: 'both',
          seed: 'digital-experience-native-test',
          apps: [immediate],
          // The session on the run's first tick must not be left out by the traffic curve
          trafficCurve: false,
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
        )
      );

      const timesOfStarts = immediateLogs
        .filter(({ event_name: eventName }) => eventName === EVENT_SESSION_START)
        .map((doc) => Number(doc['@timestamp']));
      expect(timesOfStarts).toContain(from);
      expect(
        new Set(immediateLogs.map(({ resource }) => resource?.attributes?.['service.version']))
      ).toEqual(new Set([newest.serviceVersion]));
    });

    it('leaves older versions the installations above the target adoption', () => {
      const [app] = DIGITAL_EXPERIENCE_NATIVE_APPS;
      const [newest, ...older] = app.versions;
      const halfway = {
        ...app,
        versions: [
          { ...newest, rollout: { initialAdoption: 0.5, hours: 0, targetAdoption: 0.5 } },
          ...older,
        ],
      };
      const versions = logsOf(
        generateEdotNativeSessions(range, {
          environment: 'test',
          from: FROM,
          scale: 1,
          platform: 'both',
          seed: 'digital-experience-native-target-adoption',
          apps: [halfway],
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
        )
      )
        .filter((doc) => doc.event_name === EVENT_SESSION_START)
        .map((doc) => doc.resource?.attributes?.['service.version']);
      const newestShare =
        versions.filter((version) => version === newest.serviceVersion).length / versions.length;

      expect(newestShare).toBeGreaterThan(0.35);
      expect(newestShare).toBeLessThan(0.65);
    });

    it('runs no installation on the newest version before its rollout starts', () => {
      const [app] = DIGITAL_EXPERIENCE_NATIVE_APPS;
      const [newest, ...older] = app.versions;
      // Starts halfway into the 30 minutes of the run, everywhere at once
      const delayed = {
        ...app,
        versions: [
          { ...newest, rollout: { initialAdoption: 1, hours: 0, startsAfterHours: 0.25 } },
          ...older,
        ],
      };
      const delayedLogs = logsOf(
        generateEdotNativeSessions(range, {
          environment: 'test',
          from: FROM,
          scale: 1,
          platform: 'both',
          seed: 'digital-experience-native-delayed-rollout',
          apps: [delayed],
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
        )
      );
      const startsOn = (serviceVersion: string) =>
        delayedLogs
          .filter(
            (doc) =>
              doc.event_name === EVENT_SESSION_START &&
              doc.resource?.attributes?.['service.version'] === serviceVersion
          )
          .map((doc) => Number(doc['@timestamp']));
      const rolloutStart = FROM + 15 * 60_000;

      expect(startsOn(newest.serviceVersion).length).toBeGreaterThan(0);
      expect(Math.min(...startsOn(newest.serviceVersion))).toBeGreaterThanOrEqual(rolloutStart);
      expect(startsOn(older[0].serviceVersion).some((time) => time < rolloutStart)).toBe(true);
    });

    it('keeps each installation on its older version until it upgrades, across a delayed start', () => {
      const [app] = DIGITAL_EXPERIENCE_NATIVE_APPS;
      const [newest, ...older] = app.versions;
      const delayed = {
        ...app,
        versions: [
          {
            ...newest,
            rollout: { initialAdoption: 0.6, hours: 0, startsAfterHours: 1.5, targetAdoption: 0.6 },
          },
          ...older,
        ],
      };
      // Longer than a cycle of the installations on both sides of the start
      const run = timerange(range.from, new Date(FROM + 4 * 60 * 60_000));
      const starts = logsOf(
        generateEdotNativeSessions(run, {
          environment: 'test',
          from: FROM,
          scale: 0.25,
          platform: 'both',
          seed: 'digital-experience-native-delayed-no-downgrade',
          apps: [delayed],
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
        )
      ).filter((doc) => doc.event_name === EVENT_SESSION_START);
      const versionsByInstallation = new Map<unknown, string[]>();
      [...starts]
        .sort((a, b) => Number(a['@timestamp']) - Number(b['@timestamp']))
        .forEach(({ resource }) => {
          const installationId = resource?.attributes?.['app.installation.id'];
          versionsByInstallation.set(installationId, [
            ...(versionsByInstallation.get(installationId) ?? []),
            String(resource?.attributes?.['service.version']),
          ]);
        });

      const repeated = [...versionsByInstallation.values()].filter(({ length }) => length > 1);
      expect(repeated.length).toBeGreaterThan(0);
      repeated.forEach((installed) => {
        const upgradedAt = installed.indexOf(newest.serviceVersion);
        const beforeUpgrade = upgradedAt === -1 ? installed : installed.slice(0, upgradedAt);
        // One older version until the upgrade, and the newest from then on
        expect(new Set(beforeUpgrade).size).toBeLessThanOrEqual(1);
        if (upgradedAt !== -1) {
          expect(new Set(installed.slice(upgradedAt))).toEqual(new Set([newest.serviceVersion]));
        }
      });
    });

    it('keeps the sessions in progress of apps that share a service name apart', () => {
      const [app] = DIGITAL_EXPERIENCE_NATIVE_APPS;
      const withVersion = (serviceVersion: string, appId: string) => ({
        ...app,
        appId,
        versions: [{ ...app.versions[0], serviceVersion, rollout: undefined }],
      });
      const first = withVersion('9.1.0', 'com.example.first');
      const second = withVersion('9.2.0', 'com.example.second');
      // Two batches that follow each other, as in live mode
      const run = (environment: string, apps: DigitalExperienceMobileApp[]) =>
        [FROM, FROM + 5 * 60_000].flatMap((batchFrom) =>
          logsOf(
            generateEdotNativeSessions(
              timerange(new Date(batchFrom), new Date(batchFrom + 5 * 60_000)),
              {
                environment,
                from: FROM,
                scale: 1,
                platform: 'both',
                seed: 'digital-experience-native-shared-name',
                apps,
              }
            ).flatMap((generator) =>
              Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
            )
          )
        );
      const describeLogs = (runLogs: OtelLogDocument[], serviceVersion: string) =>
        runLogs
          .filter(({ resource }) => resource?.attributes?.['service.version'] === serviceVersion)
          .map((doc) => `${doc['@timestamp']}:${doc.event_name}`)
          .sort();

      const together = run('together', [first, second]);
      expect(describeLogs(together, '9.1.0')).toEqual(describeLogs(run('first', [first]), '9.1.0'));
      expect(describeLogs(together, '9.2.0')).toEqual(
        describeLogs(run('second', [second]), '9.2.0')
      );
    });

    it('rejects a rollout of a version other than the newest', () => {
      const [app] = DIGITAL_EXPERIENCE_NATIVE_APPS;
      const [newest, previous, ...older] = app.versions;
      const olderRollout = {
        ...app,
        versions: [
          { ...newest, rollout: undefined },
          { ...previous, rollout: { initialAdoption: 0.5, hours: 1 } },
          ...older,
        ],
      };
      expect(() =>
        generateEdotNativeSessions(range, {
          environment: 'test',
          from: FROM,
          scale: 1,
          platform: 'both',
          seed: 'digital-experience-native-test',
          apps: [olderRollout],
        })
      ).toThrow(`${app.serviceName}: only the newest version can roll out`);
    });

    it('parses platform, scale and seed only', () => {
      expect(
        parseDigitalExperienceNativeScenarioOpts({ platform: 'ios', scale: '2', seed: 7 }, FROM)
      ).toMatchObject({ platform: 'ios', scale: 2, seed: '7' });
      expect(() =>
        parseDigitalExperienceNativeScenarioOpts({ withManualSpans: true }, FROM)
      ).toThrow('Unknown scenarioOpts: withManualSpans');
    });
  });
});

describe('digital experience mobile realism', () => {
  const SEED = 'digital-experience-mobile-realism';
  const appNamed = (serviceName: string) => {
    const app = [...DIGITAL_EXPERIENCE_MOBILE_APPS, ...DIGITAL_EXPERIENCE_NATIVE_APPS].find(
      (candidate) => candidate.serviceName === serviceName
    );
    if (!app) {
      throw new Error(`No app ${serviceName}`);
    }
    return app;
  };
  const generate = (
    timeRange: Timerange,
    opts: Partial<
      DigitalExperienceMobileScenarioOpts & { apps: readonly DigitalExperienceMobileApp[] }
    > = {}
  ): EdotReactNativeDocument[] =>
    generateEdotReactNativeSessions(timeRange, {
      environment: 'test',
      from: timeRange.from.getTime(),
      scale: 1,
      platform: 'both',
      withManualSpans: true,
      seed: SEED,
      ...opts,
    }).flatMap((generator) =>
      Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
    );
  const attributesOf = (doc: EdotReactNativeDocument) => doc.attributes ?? {};
  const resourceOf = (doc: EdotReactNativeDocument) =>
    (isSpan(doc) ? doc.resource.attributes : doc.resource?.attributes) ?? {};
  const sessionsIn = (docs: EdotReactNativeDocument[]) =>
    new Set(docs.map((doc) => attributesOf(doc)['session.id']).filter(Boolean)).size;
  const hour = (iso: string) =>
    timerange(new Date(iso), new Date(new Date(iso).getTime() + 3_600_000));

  describe('traffic curve', () => {
    const [weather] = DIGITAL_EXPERIENCE_MOBILE_APPS;
    const night = hour('2026-10-16T04:00:00.000Z');
    const afternoon = hour('2026-10-16T16:00:00.000Z');

    it('has fewer sessions at night than in the afternoon', () => {
      const atNight = sessionsIn(generate(night, { apps: [weather] }));
      const inTheAfternoon = sessionsIn(generate(afternoon, { apps: [weather] }));
      expect(atNight).toBeLessThan(inTheAfternoon * 0.6);
      // Generated at the peak rate, the afternoon has about the app's average rate or more
      expect(inTheAfternoon).toBeGreaterThan(weather.sessionsPerMinute * 60 * 0.9);
    });

    it('keeps a flat rate when turned off', () => {
      const atNight = sessionsIn(generate(night, { apps: [weather], trafficCurve: false }));
      const inTheAfternoon = sessionsIn(
        generate(afternoon, { apps: [weather], trafficCurve: false })
      );
      expect(Math.abs(atNight - inTheAfternoon)).toBeLessThanOrEqual(2);
    });
  });

  describe('incidents', () => {
    const banking = appNamed('banking-mobile');
    const incident = banking.incident;
    if (!incident) {
      throw new Error('banking-mobile has no incident');
    }
    const window = incidentWindowAt(
      SEED,
      banking.serviceName,
      incident,
      new Date('2026-10-16T08:00:00.000Z').getTime()
    );
    const around = timerange(
      new Date(window.start - 30 * 60_000),
      new Date(window.end + 30 * 60_000)
    );
    const transfers = (docs: EdotReactNativeDocument[]) =>
      docs.filter(
        (doc): doc is EdotReactNativeSpanDocument =>
          isSpan(doc) && attributesOf(doc)['url.full'] === incident.url
      );
    const failedShare = (spans: EdotReactNativeSpanDocument[]) =>
      spans.filter(({ attributes = {} }) => {
        const status = attributes['http.response.status_code'];
        return status === undefined || Number(status) >= 400;
      }).length / Math.max(spans.length, 1);
    const inWindow = ({ '@timestamp': time }: EdotReactNativeSpanDocument) =>
      Number(time) >= window.start && Number(time) < window.end;

    it('fails most requests to the endpoint during its outage, and as usual around it', () => {
      const spans = transfers(generate(around, { apps: [banking], scale: 3, trafficCurve: false }));
      const during = spans.filter(inWindow);
      const outside = spans.filter((span) => !inWindow(span));
      expect(during.length).toBeGreaterThan(20);
      expect(failedShare(during)).toBeGreaterThan(0.75);
      expect(failedShare(outside)).toBeLessThan(0.45);
    });

    it('has no outage when incidents are turned off', () => {
      const spans = transfers(
        generate(around, { apps: [banking], scale: 3, trafficCurve: false, incidents: false })
      );
      expect(failedShare(spans.filter(inWindow))).toBeLessThan(0.45);
    });
  });

  describe('feature flags', () => {
    const shop = appNamed('shop-mobile');
    const twoHours = timerange(
      new Date('2026-10-16T12:00:00.000Z'),
      new Date('2026-10-16T14:00:00.000Z')
    );
    let docs: EdotReactNativeDocument[];
    beforeAll(() => {
      docs = generate(twoHours, { apps: [shop], scale: 2, incidents: false });
    });
    const evaluationsOf = (all: EdotReactNativeDocument[]) =>
      logsOf(all).filter(({ event_name: eventName }) => eventName === 'feature_flag.evaluation');

    it('evaluates the flags at every launch, with the same variant for an installation', () => {
      const evaluations = evaluationsOf(docs);
      expect(evaluations.length).toBeGreaterThan(100);
      const variantsByInstallation = new Map<unknown, Set<unknown>>();
      evaluations.forEach((doc) => {
        const attributes = attributesOf(doc);
        expect(attributes['feature_flag.key']).toBe('one-tap-checkout');
        expect(attributes['feature_flag.provider.name']).toBe('flagd');
        expect(attributes['feature_flag.result.reason']).toBe('split');
        expect(attributes['session.id']).toBeDefined();
        const installation = resourceOf(doc)['app.installation.id'];
        expect(attributes['feature_flag.context.id']).toBe(installation);
        variantsByInstallation.set(
          installation,
          new Set([
            ...(variantsByInstallation.get(installation) ?? []),
            attributes['feature_flag.result.variant'],
          ])
        );
      });
      variantsByInstallation.forEach((variants) => expect(variants.size).toBe(1));
      const variants = new Set(
        evaluations.map((doc) => attributesOf(doc)['feature_flag.result.variant'])
      );
      expect([...variants].sort()).toEqual(['off', 'on']);
    });

    it('fails more orders for the installations that get the one-tap checkout', () => {
      const variantOf = new Map(
        evaluationsOf(docs).map((doc) => [
          resourceOf(doc)['app.installation.id'],
          attributesOf(doc)['feature_flag.result.variant'],
        ])
      );
      const orders = docs.filter(
        (doc): doc is EdotReactNativeSpanDocument =>
          isSpan(doc) &&
          attributesOf(doc)['url.full'] ===
            `${new URL(String(shop.incident?.url)).origin}/api/orders`
      );
      const failureRate = (variant: string) => {
        const ofVariant = orders.filter(
          (span) => variantOf.get(span.resource.attributes['app.installation.id']) === variant
        );
        return (
          ofVariant.filter(
            ({ attributes = {} }) => Number(attributes['http.response.status_code'] ?? 0) >= 400
          ).length / Math.max(ofVariant.length, 1)
        );
      };
      expect(failureRate('on')).toBeGreaterThan(0.06);
      expect(failureRate('off')).toBeLessThan(0.03);
    });

    it('writes no evaluations when turned off', () => {
      const thirtyMinutes = timerange(twoHours.from, new Date(twoHours.from.getTime() + 1_800_000));
      expect(evaluationsOf(generate(thirtyMinutes, { apps: [shop], featureFlags: false }))).toEqual(
        []
      );
    });
  });

  it('crashes news-mobile with its out-of-memory error on the Galaxy A14 only', () => {
    const news = appNamed('news-mobile');
    const docs = generate(
      timerange(new Date('2026-10-16T12:00:00.000Z'), new Date('2026-10-16T14:00:00.000Z')),
      { apps: [news], scale: 2, platform: 'android', trafficCurve: false }
    );
    const crashes = logsOf(docs).filter(({ event_name: eventName }) => eventName === 'app.crash');
    const isDeviceCrash = (doc: OtelLogDocument) =>
      String(attributesOf(doc)['exception.message']).includes('63438860');
    const modelOf = (doc: EdotReactNativeDocument) => resourceOf(doc)['device.model.identifier'];
    const deviceCrashes = crashes.filter(isDeviceCrash);
    expect(deviceCrashes.length).toBeGreaterThan(3);
    expect(new Set(deviceCrashes.map(modelOf))).toEqual(new Set(['SM-A145R']));

    const crashRateOn = (onA14: boolean) => {
      const sessions = new Set(
        docs
          .filter((doc) => (modelOf(doc) === 'SM-A145R') === onA14)
          .map((doc) => attributesOf(doc)['session.id'])
      );
      return (
        crashes.filter((doc) => (modelOf(doc) === 'SM-A145R') === onA14).length / sessions.size
      );
    };
    expect(crashRateOn(true)).toBeGreaterThan(3 * crashRateOn(false));
  });

  describe('dropped frames', () => {
    it('reports app.jank on native Android only, with the thresholds of slow and frozen frames', () => {
      const nativeDocs = generateEdotNativeSessions(range, {
        environment: 'test',
        from: FROM,
        scale: 1,
        platform: 'both',
        seed: SEED,
      }).flatMap((generator) =>
        Array.from(generator).flatMap((event): EdotReactNativeDocument[] => event.serialize())
      );
      const janks = logsOf(nativeDocs).filter(
        ({ event_name: eventName }) => eventName === 'app.jank'
      );
      expect(janks.length).toBeGreaterThan(20);
      janks.forEach((doc) => {
        const attributes = attributesOf(doc);
        expect(resourceOf(doc)['os.name']).toBe('Android');
        expect(Number.isInteger(attributes['app.jank.frame_count'])).toBe(true);
        expect(Number(attributes['app.jank.frame_count'])).toBeGreaterThanOrEqual(1);
        expect(Math.round(Number(attributes['app.jank.period']))).toBe(1);
        expect([0.016, 0.7]).toContain(
          Math.round(Number(attributes['app.jank.threshold']) * 1000) / 1000
        );
        expect(attributes[ATTR_SCREEN_NAME]).toBeDefined();
      });
      const frozen = janks.filter(
        ({ attributes = {} }) => Number(attributes['app.jank.threshold']) > 0.5
      );
      expect(frozen.length).toBeLessThan((janks.length - frozen.length) / 3);
    });

    it('reports none for React Native apps', () => {
      const docs = generate(range);
      expect(logsOf(docs).some(({ event_name: eventName }) => eventName === 'app.jank')).toBe(
        false
      );
    });
  });
});
