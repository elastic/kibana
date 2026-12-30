/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  edotBrowser,
  Serializable,
  timerange,
  type EdotBrowserDocument,
  type EdotBrowserSpanDocument,
  type OtelLogDocument,
  type SynthtraceGenerator,
  type Timerange,
} from '@kbn/synthtrace-client';
import {
  deployTimeOf,
  DIGITAL_EXPERIENCE_APPS,
  errorSpikeAt,
  generateEdotBrowserSessions,
  generateOngoingPerMinute,
  generatePerMinute,
  getDefaultSeed,
  getTimestamp,
  incidentOutagesBetween,
  incidentWindowAt,
  parseDigitalExperienceScenarioOpts,
  trafficDropAt,
  trafficShareAt,
  type OngoingSessionStore,
} from './digital_experience_apps';
import { DIGITAL_EXPERIENCE_EDGE_CASES } from './digital_experience_edge_cases';

const range = timerange(new Date('2026-10-16T12:00:00.000Z'), new Date('2026-10-16T12:02:00.000Z'));

const FROM = range.from.getTime();

const at = (offsetSeconds: number) => new Date(range.from.getTime() + offsetSeconds * 1000);

const collect = (
  withSessionId: boolean,
  includeRawAttribution: boolean = false,
  {
    scale = 1,
    timeRange = range,
    backendSpans = false,
  }: { scale?: number; timeRange?: Timerange; backendSpans?: boolean } = {}
) =>
  generateEdotBrowserSessions(timeRange, {
    environment: 'test',
    from: timeRange.from.getTime(),
    withSessionId,
    withPageRoute: true,
    includeRawAttribution,
    environments: false,
    geo: false,
    edgeCases: false,
    backendSpans,
    replayRate: 0,
    errorReplayRate: 0,
    replaySize: 'typical',
    sessionLength: 'typical',
    ongoingSessions: false,
    scale,
    // Pin the seed so the minimums the tests rely on don't depend on the range's start
    seed: 'digital-experience-test',
    frustration: true,
    idleRequests: true,
  }).flatMap((generator) =>
    Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
  );

describe('digital experience apps', () => {
  describe('backend spans', () => {
    const isBackend = (doc: EdotBrowserDocument) => 'kind' in doc && doc.kind === 'Server';

    it('continues requests of each app in the server spans of its API, and changes nothing else', () => {
      const without = collect(true);
      const withBackend = collect(true, false, { backendSpans: true });
      const backend = withBackend.filter(isBackend);

      expect(without.filter(isBackend)).toEqual([]);
      expect(backend.length).toBeGreaterThan(0);
      for (const doc of backend) {
        const { attributes } = (doc as { resource: { attributes: Record<string, unknown> } })
          .resource;
        expect(String(attributes['service.name'])).toMatch(/-web-api$/);
      }
      // The data of the browser is the same: the backend spans come on top of it
      expect(withBackend.filter((doc) => !isBackend(doc))).toEqual(without);
    });
  });

  describe('parseDigitalExperienceScenarioOpts', () => {
    it('defaults to session.id, no raw attribution, one environment, no edge cases and scale 1', () => {
      expect(parseDigitalExperienceScenarioOpts(undefined, FROM)).toEqual({
        withSessionId: true,
        withPageRoute: true,
        includeRawAttribution: false,
        customActions: false,
        environments: false,
        geo: true,
        edgeCases: false,
        backendSpans: false,
        replayRate: 0,
        errorReplayRate: 0,
        replaySize: 'typical',
        sessionLength: 'typical',
        ongoingSessions: false,
        scale: 1,
        seed: getDefaultSeed(FROM),
        frustration: true,
        idleRequests: true,
        featureFlags: true,
        bots: true,
        deploys: true,
        sessionSampleRate: 1,
      });
    });

    it('accepts the day-long session length, and names it among the lengths it rejects others for', () => {
      expect(parseDigitalExperienceScenarioOpts({ sessionLength: 'day' }, FROM).sessionLength).toBe(
        'day'
      );
      expect(() => parseDigitalExperienceScenarioOpts({ sessionLength: 'week' }, FROM)).toThrow(
        /typical, long, marathon, day/
      );
    });

    it('accepts typed values', () => {
      expect(
        parseDigitalExperienceScenarioOpts(
          {
            withSessionId: false,
            withPageRoute: false,
            includeRawAttribution: true,
            customActions: true,
            environments: true,
            geo: false,
            edgeCases: true,
            replayRate: 0,
            errorReplayRate: 0,
            replaySize: 'typical',
            sessionLength: 'typical',
            ongoingSessions: false,
            scale: 3,
            frustration: false,
            idleRequests: false,
            featureFlags: false,
            bots: false,
            deploys: false,
            sessionSampleRate: 0.25,
          },
          FROM
        )
      ).toEqual({
        withSessionId: false,
        withPageRoute: false,
        includeRawAttribution: true,
        customActions: true,
        environments: true,
        geo: false,
        edgeCases: true,
        backendSpans: false,
        replayRate: 0,
        errorReplayRate: 0,
        replaySize: 'typical',
        sessionLength: 'typical',
        ongoingSessions: false,
        scale: 3,
        seed: getDefaultSeed(FROM),
        frustration: false,
        idleRequests: false,
        featureFlags: false,
        bots: false,
        deploys: false,
        sessionSampleRate: 0.25,
      });
    });

    it('parses string options from the CLI', () => {
      expect(
        parseDigitalExperienceScenarioOpts(
          {
            withSessionId: 'true',
            withPageRoute: 'true',
            includeRawAttribution: 'true',
            customActions: 'true',
            environments: 'true',
            geo: 'false',
            edgeCases: 'true',
            scale: '2.5',
            frustration: 'false',
            idleRequests: 'false',
            bots: 'false',
            sessionSampleRate: '0.5',
          },
          FROM
        )
      ).toEqual({
        withSessionId: true,
        withPageRoute: true,
        includeRawAttribution: true,
        customActions: true,
        environments: true,
        geo: false,
        edgeCases: true,
        backendSpans: false,
        replayRate: 0,
        errorReplayRate: 0,
        replaySize: 'typical',
        sessionLength: 'typical',
        ongoingSessions: false,
        scale: 2.5,
        seed: getDefaultSeed(FROM),
        frustration: false,
        idleRequests: false,
        featureFlags: true,
        bots: false,
        deploys: true,
        sessionSampleRate: 0.5,
      });
    });

    it('gives the apps a backend only when asked to', () => {
      expect(parseDigitalExperienceScenarioOpts(undefined, FROM).backendSpans).toBe(false);
      expect(parseDigitalExperienceScenarioOpts({ backendSpans: true }, FROM).backendSpans).toBe(
        true
      );
      expect(parseDigitalExperienceScenarioOpts({ backendSpans: 'true' }, FROM).backendSpans).toBe(
        true
      );
      expect(() => parseDigitalExperienceScenarioOpts({ backendSpans: 'some' }, FROM)).toThrow(
        'backendSpans must be true or false'
      );
    });

    it('accepts a seed as a string or a number', () => {
      expect(parseDigitalExperienceScenarioOpts({ seed: 'abc' }, FROM).seed).toBe('abc');
      expect(parseDigitalExperienceScenarioOpts({ seed: 42 }, FROM).seed).toBe('42');
      expect(parseDigitalExperienceScenarioOpts(undefined, FROM).seed).toBe(String(FROM));
      ['', '  ', true, {}, NaN, Infinity].forEach((seed) => {
        expect(() => parseDigitalExperienceScenarioOpts({ seed }, FROM)).toThrow(
          'seed must be a non-empty string or a finite number'
        );
      });
    });

    it('rejects unknown and invalid options', () => {
      expect(() => parseDigitalExperienceScenarioOpts({ sessionId: true }, FROM)).toThrow(
        'Unknown scenarioOpts: sessionId'
      );
      expect(() => parseDigitalExperienceScenarioOpts({ toString: 'x' }, FROM)).toThrow(
        'Unknown scenarioOpts: toString'
      );
      ['0', 0, -1, 'abc', '2x', '', Infinity].forEach((scale) => {
        expect(() => parseDigitalExperienceScenarioOpts({ scale }, FROM)).toThrow(
          'scale must be a positive number'
        );
      });
      [0, '0', 1.5, 'half'].forEach((sessionSampleRate) => {
        expect(() => parseDigitalExperienceScenarioOpts({ sessionSampleRate }, FROM)).toThrow(
          /sessionSampleRate must be/
        );
      });
      ['yes', '1', 1, ''].forEach((withSessionId) => {
        expect(() => parseDigitalExperienceScenarioOpts({ withSessionId }, FROM)).toThrow(
          'withSessionId must be true or false'
        );
      });
      expect(() =>
        parseDigitalExperienceScenarioOpts({ includeRawAttribution: 'on' }, FROM)
      ).toThrow('includeRawAttribution must be true or false');
      expect(() => parseDigitalExperienceScenarioOpts({ environments: 'all' }, FROM)).toThrow(
        'environments must be true or false'
      );
      expect(() => parseDigitalExperienceScenarioOpts({ edgeCases: 'many' }, FROM)).toThrow(
        'edgeCases must be true or false'
      );
      expect(() => parseDigitalExperienceScenarioOpts({ geo: 'some' }, FROM)).toThrow(
        'geo must be true or false'
      );
    });

    it('writes geo under ECS names unless the OTel names are asked for', () => {
      expect(parseDigitalExperienceScenarioOpts(undefined, FROM).geoFieldNames).toBeUndefined();
      expect(parseDigitalExperienceScenarioOpts({ geoFieldNames: 'otel' }, FROM)).toEqual(
        expect.objectContaining({ geoFieldNames: 'otel' })
      );
      expect(() => parseDigitalExperienceScenarioOpts({ geoFieldNames: 'maxmind' }, FROM)).toThrow(
        'geoFieldNames must be one of: ecs, otel'
      );
    });

    it('keeps the share of signed-in sessions of each app unless set', () => {
      expect(parseDigitalExperienceScenarioOpts(undefined, FROM).signedInRate).toBeUndefined();
      expect(parseDigitalExperienceScenarioOpts({ signedInRate: '0.5' }, FROM).signedInRate).toBe(
        0.5
      );
      expect(parseDigitalExperienceScenarioOpts({ signedInRate: 0 }, FROM).signedInRate).toBe(0);
      expect(() => parseDigitalExperienceScenarioOpts({ signedInRate: 2 }, FROM)).toThrow(
        'signedInRate must be a number from 0 to 1'
      );
    });
  });

  describe('generateEdotBrowserSessions', () => {
    it('generates data for every app in the catalogue', () => {
      const serviceNames = new Set(
        collect(false).map((doc) => doc.resource?.attributes?.['service.name'])
      );

      expect([...serviceNames].sort()).toEqual(
        DIGITAL_EXPERIENCE_APPS.map(({ serviceName }) => serviceName).sort()
      );
    });

    it('only writes web vital attribution bodies when enabled', () => {
      const webVitals = (docs: EdotBrowserDocument[]) =>
        docs.filter(
          (doc): doc is OtelLogDocument =>
            'event_name' in doc && doc.event_name === 'browser.web_vital'
        );

      const withoutAttribution = webVitals(collect(false));
      expect(withoutAttribution.length).toBeGreaterThan(0);
      withoutAttribution.forEach((doc) => {
        expect(doc).not.toHaveProperty('body');
      });
      const withAttribution = webVitals(collect(false, true));
      expect(withAttribution.length).toBeGreaterThan(0);
      withAttribution.forEach((doc) => {
        expect(JSON.parse(String(doc.body?.text))).toEqual(expect.any(Object));
      });
    });

    it('keeps sessions between the start of the run and the last generated timestamp', () => {
      const lastTimestamp = range.to.getTime() - 1;
      const timestamps = collect(false).map((doc) => Number(doc['@timestamp']));

      expect(Math.min(...timestamps)).toBeGreaterThanOrEqual(range.from.getTime());
      expect(Math.max(...timestamps)).toBeLessThanOrEqual(lastTimestamp);
    });

    it('generates data for runs of one minute or less', () => {
      [60, 30].forEach((seconds) => {
        const shortRange = timerange(range.from, at(seconds));
        const docs = collect(false, false, { timeRange: shortRange });

        expect(docs.length).toBeGreaterThan(0);
        docs.forEach((doc) => {
          expect(Number(doc['@timestamp'])).toBeGreaterThanOrEqual(shortRange.from.getTime());
          expect(Number(doc['@timestamp'])).toBeLessThan(shortRange.to.getTime());
        });
      });
    });

    describe('users', () => {
      const generate = (
        opts: { withSessionId?: boolean; signedInRate?: number } = {},
        to = at(1800)
      ) =>
        generateEdotBrowserSessions(timerange(at(0), to), {
          // Bots never sign in
          ...parseDigitalExperienceScenarioOpts({ seed: 'users', bots: false, ...opts }, FROM),
          environment: 'test',
          from: FROM,
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
        );
      const userOf = (doc: EdotBrowserDocument) => doc.attributes?.['user.id'];
      const docs = generate();
      // The users of each session, from its records that have one
      const sessionUsers = (all: EdotBrowserDocument[], serviceName: string) => {
        const users = new Map<unknown, Set<unknown>>();
        all
          .filter((doc) => doc.resource?.attributes?.['service.name'] === serviceName)
          .forEach((doc) => {
            const sessionId = doc.attributes?.['session.id'];
            if (sessionId === undefined) {
              return;
            }
            const sessionUserIds = users.get(sessionId) ?? new Set();
            if (userOf(doc) !== undefined) {
              sessionUserIds.add(userOf(doc));
            }
            users.set(sessionId, sessionUserIds);
          });
        return [...users.values()];
      };

      it('signs in about the share of sessions of each app, with a single user per session', () => {
        DIGITAL_EXPERIENCE_APPS.forEach(({ serviceName, signedInRate }) => {
          const sessions = sessionUsers(docs, serviceName);
          const signedIn = sessions.filter((users) => users.size > 0).length / sessions.length;

          expect(Math.abs(signedIn - signedInRate)).toBeLessThan(0.2);
          sessions.forEach((users) => expect(users.size).toBeLessThanOrEqual(1));
        });
      });

      it('brings users back to several sessions', () => {
        const sessions = sessionUsers(docs, 'checkout-web').filter((users) => users.size > 0);
        const users = new Set(sessions.flatMap((sessionUserIds) => [...sessionUserIds]));

        expect(users.size).toBeLessThan(sessions.length);
      });

      it('signs some users in during the session, after the first page load', () => {
        const checkout = docs.filter(
          (doc) => doc.resource?.attributes?.['service.name'] === 'checkout-web'
        );
        const signedInSessions = new Set(
          checkout.filter(userOf).map((doc) => doc.attributes?.['session.id'])
        );
        const signingIn = new Set(
          checkout
            .filter((doc) => !userOf(doc) && signedInSessions.has(doc.attributes?.['session.id']))
            .map((doc) => doc.attributes?.['session.id'])
        );

        expect(signingIn.size).toBeGreaterThan(0);
        expect(signingIn.size).toBeLessThan(signedInSessions.size);
      });

      it('writes the account of the users of B2B apps only', () => {
        const accountOf = (doc: EdotBrowserDocument) => doc.attributes?.['elastic.user.account'];
        DIGITAL_EXPERIENCE_APPS.forEach(({ serviceName, accounts }) => {
          const signedIn = docs.filter(
            (doc) => doc.resource?.attributes?.['service.name'] === serviceName && userOf(doc)
          );

          expect(signedIn.length).toBeGreaterThan(0);
          signedIn.forEach((doc) =>
            accounts
              ? expect(accounts).toContain(accountOf(doc))
              : expect(accountOf(doc)).toBeUndefined()
          );
        });
      });

      it('gives the same user the same details in every session', () => {
        const details = new Map<unknown, string>();
        docs.filter(userOf).forEach(({ resource, attributes = {} }) => {
          const key = `${resource?.attributes?.['service.name']}:${attributes['user.id']}`;
          const userDetails = JSON.stringify([
            attributes['user.email'],
            attributes['user.full_name'],
            attributes['elastic.user.account'],
          ]);
          expect(details.get(key) ?? userDetails).toBe(userDetails);
          details.set(key, userDetails);
        });

        const withName = docs.filter((doc) => doc.attributes?.['user.full_name']);
        expect(withName.length).toBeGreaterThan(0);
        expect(withName.length).toBeLessThan(docs.filter(userOf).length);
      });

      it('signs in the share of sessions of every app that signedInRate sets', () => {
        expect(generate({ signedInRate: 0 }).some(userOf)).toBe(false);
        // Long enough for the sessions that expired before a return to be in range too
        const allSignedIn = generate({ signedInRate: 1 }, at(5400));
        const sessionIds = new Set<unknown>(
          allSignedIn.flatMap((doc) => doc.attributes?.['session.id'] ?? [])
        );
        const userBySession = new Map(
          allSignedIn.filter(userOf).map((doc) => [doc.attributes?.['session.id'], userOf(doc)])
        );
        // Only an expiry points to a session that was generated: a follow-up's previous ID is random
        const expiries = allSignedIn.flatMap(({ attributes = {} }) =>
          sessionIds.has(attributes['session.previous_id'])
            ? [[attributes['session.previous_id'], attributes['session.id']]]
            : []
        );
        expect(expiries.length).toBeGreaterThan(0);
        expiries.forEach(([expired, returning]) =>
          expect(userBySession.get(expired)).toBe(userBySession.get(returning))
        );
        // A user who leaves the site before the page where they would sign in stays anonymous
        DIGITAL_EXPERIENCE_APPS.forEach(({ serviceName }) => {
          const users = Array.from(sessionUsers(allSignedIn, serviceName).values());
          users.forEach((sessionUserIds) => expect(sessionUserIds.size).toBeLessThanOrEqual(1));
          expect(
            users.filter((sessionUserIds) => sessionUserIds.size === 1).length
          ).toBeGreaterThan(users.length * 0.9);
        });
      });

      it('keeps every session anonymous without session IDs', () => {
        expect(generate({ withSessionId: false }).some(userOf)).toBe(false);
      });
    });

    describe('frustration', () => {
      const generate = (opts: { withSessionId?: boolean; frustration?: boolean } = {}) =>
        generateEdotBrowserSessions(timerange(at(0), at(1800)), {
          ...parseDigitalExperienceScenarioOpts({ seed: 'frustration', ...opts }, FROM),
          environment: 'test',
          from: FROM,
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
        );
      const eventNameOf = (doc: EdotBrowserDocument) =>
        'event_name' in doc ? doc.event_name : undefined;
      const isFrustration = (doc: EdotBrowserDocument) =>
        String(eventNameOf(doc)).startsWith('elastic.frustration.');
      const docs = generate();
      const signals = docs.filter(isFrustration);
      const ofKind = (kind: string) =>
        signals.filter((doc) => eventNameOf(doc) === `elastic.frustration.${kind}`);

      it('reports rage, dead and error clicks on the clicked element', () => {
        ['rage_click', 'dead_click', 'error_click'].forEach((kind) =>
          expect(ofKind(kind).length).toBeGreaterThan(0)
        );
        signals.forEach((doc) => {
          expect(doc.attributes).toEqual(
            expect.objectContaining({
              'browser.tag_name': expect.any(String),
              'browser.page.x': expect.any(Number),
              'browser.page.y': expect.any(Number),
              'url.full': expect.stringMatching(/^https:\/\//),
              'session.id': expect.any(String),
            })
          );
          const click = docs.find(
            (other) =>
              eventNameOf(other) === 'browser.user_action.click' &&
              other['@timestamp'] === doc['@timestamp'] &&
              other.attributes?.['session.id'] === doc.attributes?.['session.id']
          );
          expect(click?.attributes?.['browser.css_selector']).toBe(
            doc.attributes?.['browser.css_selector']
          );
        });
      });

      it('repeats the click of a rage click, and counts the clicks', () => {
        ofKind('rage_click').forEach(({ attributes = {}, ...doc }) => {
          const count = attributes['elastic.frustration.click_count'] as number;
          const burst = docs.filter(
            (other) =>
              eventNameOf(other) === 'browser.user_action.click' &&
              other.attributes?.['session.id'] === attributes['session.id'] &&
              other.attributes?.['browser.page.x'] === attributes['browser.page.x'] &&
              Number(other['@timestamp']) >= Number(doc['@timestamp']) &&
              Number(other['@timestamp']) < Number(doc['@timestamp']) + count * 300
          );
          expect(count).toBeGreaterThanOrEqual(3);
          // Each click at a time of its own, even right before the user navigates away
          expect(new Set(burst.map((click) => click['@timestamp'])).size).toBeGreaterThanOrEqual(
            count
          );
        });
      });

      it('carries the exception of an error click', () => {
        ofKind('error_click').forEach(({ attributes = {} }) =>
          expect(attributes['exception.message']).toEqual(expect.any(String))
        );
      });

      it('keeps the same sessions, and those without frustration signals as they were', () => {
        const bySession = (all: EdotBrowserDocument[]) => {
          const sessions = new Map<unknown, EdotBrowserDocument[]>();
          all.forEach((doc) => {
            const sessionId = doc.attributes?.['session.id'];
            sessions.set(sessionId, [...(sessions.get(sessionId) ?? []), doc]);
          });
          return sessions;
        };
        const withSignals = new Set(signals.map((doc) => doc.attributes?.['session.id']));
        const without = bySession(generate({ frustration: false }));
        const sessions = bySession(docs);
        const withoutSignals = [...sessions].filter(
          ([sessionId]) => sessionId !== undefined && !withSignals.has(sessionId)
        );

        expect([...sessions.keys()].sort()).toEqual([...without.keys()].sort());
        expect(withoutSignals.length).toBeGreaterThan(0);
        withoutSignals.forEach(([sessionId, sessionDocs]) =>
          expect(sessionDocs).toEqual(without.get(sessionId))
        );
        expect([...without.values()].flat().some(isFrustration)).toBe(false);
      });

      it('reports none without session IDs', () => {
        expect(generate({ withSessionId: false }).some(isFrustration)).toBe(false);
      });
    });

    describe('traffic and incidents', () => {
      const HOUR_MS = 60 * 60 * 1000;
      const DAY = new Date('2026-10-16T00:00:00.000Z').getTime();
      const checkout = DIGITAL_EXPERIENCE_APPS.find(
        ({ serviceName }) => serviceName === 'checkout-web'
      );
      const incident = checkout?.incident;
      if (!incident) {
        throw new Error('checkout-web is expected to have an incident');
      }

      it('has more traffic in the afternoon than at night, the same with the same seed', () => {
        const dayAverage = (hour: number) =>
          Array.from({ length: 6 }, (_, tenMinutes) =>
            trafficShareAt('seed', 'storefront-web', DAY + hour * HOUR_MS + tenMinutes * 600_000)
          ).reduce((sum, share) => sum + share, 0) / 6;

        expect(dayAverage(16)).toBeGreaterThan(2 * dayAverage(4));
        expect(trafficShareAt('seed', 'storefront-web', DAY + 1_000)).toBe(
          trafficShareAt('seed', 'storefront-web', DAY + 1_000)
        );
        Array.from({ length: 48 }, (_, halfHours) =>
          trafficShareAt('seed', 'storefront-web', DAY + halfHours * 1_800_000)
        ).forEach((share) => {
          expect(share).toBeGreaterThan(0);
          expect(share).toBeLessThanOrEqual(1);
        });
      });

      it('has one incident of the configured length in each period, at a seeded time', () => {
        const period = incident.everyHours * HOUR_MS;
        const windows = Array.from({ length: 8 }, (_, index) =>
          incidentWindowAt('seed', 'checkout-web', incident, DAY + index * period + 1)
        );

        windows.forEach(({ start, end }, index) => {
          expect(start).toBeGreaterThanOrEqual(DAY + index * period);
          expect(end).toBeLessThanOrEqual(DAY + (index + 1) * period);
          expect(end - start).toBeGreaterThanOrEqual(incident.minutes[0] * 60_000);
          expect(end - start).toBeLessThanOrEqual(incident.minutes[1] * 60_000);
          expect(incidentWindowAt('seed', 'checkout-web', incident, end - 1)).toEqual({
            start,
            end,
          });
        });
        expect(new Set(windows.map(({ start }) => start % period)).size).toBeGreaterThan(1);
      });

      it('lists the incident of every period that overlaps the range, as outages', () => {
        const period = incident.everyHours * HOUR_MS;
        const outages = incidentOutagesBetween(
          'seed',
          'checkout-web',
          incident,
          DAY + period / 2,
          DAY + 2 * period + 1
        );

        expect(outages).toEqual(
          [0, 1, 2].map((index) => ({
            ...incidentWindowAt('seed', 'checkout-web', incident, DAY + index * period),
            failureRate: incident.failureRate,
            failureStatusCodes: incident.failureStatusCodes,
          }))
        );
      });

      // Backfill sessions end at their rate tick, live ones start there: either way, only the
      // requests sent during the incident get its failures.
      it.each([
        ['backfill', false],
        ['live', true],
      ])('fails the endpoint only during an incident, in %s', (_, ongoingSessions) => {
        const seed = 'incident-test';
        const { start, end } = incidentWindowAt(seed, 'checkout-web', incident, DAY);
        const margin = 30 * 60_000;
        const docs = generateEdotBrowserSessions(
          timerange(new Date(start - margin), new Date(end + margin)),
          {
            ...parseDigitalExperienceScenarioOpts({ seed, ongoingSessions }, start - margin),
            environment: 'test',
            from: start - margin,
          }
        ).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
        );
        const payments = docs.filter(
          (doc): doc is EdotBrowserSpanDocument =>
            'kind' in doc && doc.attributes['url.full'] === incident.url
        );
        const failureShare = (from: number, to: number) => {
          const ofWindow = payments.filter(
            (span) => Number(span['@timestamp']) >= from && Number(span['@timestamp']) < to
          );
          expect(ofWindow.length).toBeGreaterThan(5);
          return (
            ofWindow.filter((span) => Number(span.attributes['http.response.status_code']) >= 500)
              .length / ofWindow.length
          );
        };

        // The endpoint fails 15% of the time outside of incidents, and users retry failed payments
        const edge = 10 * 60_000;
        expect(failureShare(start, end)).toBeGreaterThan(0.75);
        expect(failureShare(start - edge, start)).toBeLessThan(0.35);
        expect(failureShare(end, end + edge)).toBeLessThan(0.35);
      });
    });

    describe('seed', () => {
      const generate = (
        seed?: string,
        {
          timeRange = range,
          from = timeRange.from.getTime(),
          withSessionId = true,
          scale = 1,
          frustration = true,
          idleRequests = true,
        }: {
          timeRange?: Timerange;
          from?: number;
          withSessionId?: boolean;
          scale?: number;
          frustration?: boolean;
          idleRequests?: boolean;
        } = {}
      ) =>
        generateEdotBrowserSessions(timeRange, {
          environment: 'test',
          from,
          withSessionId,
          withPageRoute: true,
          includeRawAttribution: false,
          customActions: false,
          environments: false,
          geo: false,
          edgeCases: false,
          backendSpans: false,
          replayRate: 0,
          errorReplayRate: 0,
          replaySize: 'typical',
          sessionLength: 'typical',
          ongoingSessions: false,
          scale,
          // Like the scenarios, without a seed option the parser defaults it to the run's start
          seed: parseDigitalExperienceScenarioOpts(seed === undefined ? {} : { seed }, from).seed,
          frustration,
          idleRequests,
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
        );
      // Key order isn't part of the data
      const sorted = (docs: EdotBrowserDocument[]) =>
        docs
          .map((doc) =>
            JSON.stringify(doc, (_key, value) =>
              value && typeof value === 'object' && !Array.isArray(value)
                ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
                : value
            )
          )
          .sort();

      it('generates the same data for the same seed and different data otherwise', () => {
        const docs = generate('seed-a');

        expect(docs.length).toBeGreaterThan(0);
        expect(generate('seed-a')).toEqual(docs);
        expect(generate('seed-b')).not.toEqual(docs);
      });

      it('derives the default seed from the start of the run, which all its batches share', () => {
        const from = range.from.getTime();
        // Synthtrace evaluates the scenario again in every worker and for every live batch
        const batches = [0, 61.5, 120].map((seconds) => at(seconds));
        const batched = batches
          .slice(1)
          .flatMap((end, i) =>
            generate(undefined, { timeRange: timerange(batches[i], end), from })
          );

        expect(sorted(batched)).toEqual(sorted(generate(undefined)));
        expect(generate(undefined)).toEqual(generate(getDefaultSeed(from)));
        // A run that starts a millisecond earlier cuts off almost nothing else, but has other sessions
        const earlier = generate(undefined, { from: from - 1 });
        const sessionIds = (docs: EdotBrowserDocument[]) =>
          new Set(docs.map(({ attributes }) => attributes?.['session.id']).filter(Boolean));
        const earlierSessionIds = sessionIds(earlier);
        expect(earlier).toEqual(generate(getDefaultSeed(from - 1), { from: from - 1 }));
        expect(earlierSessionIds.size).toBeGreaterThan(0);
        sessionIds(generate(undefined)).forEach((sessionId) =>
          expect(earlierSessionIds.has(sessionId)).toBe(false)
        );
      });

      it('generates the same data when the run is split into batches', () => {
        const from = range.from.getTime();
        // Batches of live mode, and of workers, don't start on whole seconds
        const batches = [0, 13.37, 61.5, 119.25, 120].map((seconds) => at(seconds));
        const batched = batches
          .slice(1)
          .flatMap((end, i) => generate('seed-a', { timeRange: timerange(batches[i], end), from }));

        expect(sorted(batched)).toEqual(sorted(generate('seed-a')));
      });

      it('does not change the sessions themselves without session IDs', () => {
        const withoutSessionIds = generate('seed-a', { withSessionId: false });
        // The distro version is the only resource attribute that tells the two apart
        const asWithoutSessions = ({ attributes, resource, ...doc }: EdotBrowserDocument) => ({
          ...doc,
          resource: {
            ...resource,
            attributes: { ...resource?.attributes, 'telemetry.distro.version': '0.3.0' },
          },
          attributes: Object.fromEntries(
            Object.entries(attributes ?? {}).filter(
              ([key]) =>
                ![
                  'session.id',
                  'session.previous_id',
                  'browser.tab.id',
                  'user.id',
                  'user.email',
                  'user.full_name',
                  'elastic.user.account',
                ].includes(key) &&
                // Custom attributes, like the user's, are what the SDK keeps for a session
                !key.startsWith('elastic.attributes.') &&
                !key.startsWith('elastic.user.attributes.')
            )
          ),
        });
        // Without session IDs a session is a single visit. With them, some get more visits, an idle
        // tab and a session.start log, all get session attributes and some get a user. Rage clicks,
        // which need sessions, add clicks that INP can be reported for.
        const withSessionIds = new Set(
          sorted(generate('seed-a', { frustration: false }).map(asWithoutSessions))
        );

        expect(withoutSessionIds.length).toBeGreaterThan(0);
        sorted(withoutSessionIds).forEach((doc) => expect(withSessionIds.has(doc)).toBe(true));
        withoutSessionIds.forEach(({ attributes }) => {
          expect(attributes).not.toHaveProperty(['browser.tab.id']);
          expect(attributes).not.toHaveProperty(['session.previous_id']);
        });
      });

      describe('visits', () => {
        const hour = timerange(at(0), at(3600));
        // From the epoch on, so that sessions that started before the run are kept whole
        const docs = generate('seed-a', { timeRange: hour, from: 0, scale: 3 });
        const attribute = (doc: EdotBrowserDocument, key: string) => doc.attributes?.[key];
        const sessionIds = new Set(docs.map((doc) => attribute(doc, 'session.id')));
        sessionIds.delete(undefined);

        it('starts every session once, however many times the user comes back to it', () => {
          const starts = docs.filter(
            (doc) => 'event_name' in doc && doc.event_name === 'session.start'
          );

          expect(new Set(starts.map((doc) => attribute(doc, 'session.id')))).toEqual(sessionIds);
          expect(starts).toHaveLength(sessionIds.size);
        });

        it('has sessions that span two tabs', () => {
          const tabsBySession = new Map<unknown, Set<unknown>>();
          docs.forEach((doc) => {
            const id = attribute(doc, 'session.id');
            if (id) {
              tabsBySession.set(
                id,
                (tabsBySession.get(id) ?? new Set()).add(attribute(doc, 'browser.tab.id'))
              );
            }
          });

          expect([...tabsBySession.values()].some((tabs) => tabs.size > 1)).toBe(true);
        });

        it('never lets a session go idle for 30 minutes, which would end it', () => {
          const timestampsBySession = new Map<unknown, number[]>();
          docs.forEach((doc) => {
            const id = attribute(doc, 'session.id');
            if (id) {
              timestampsBySession.set(id, [
                ...(timestampsBySession.get(id) ?? []),
                Number(doc['@timestamp']),
              ]);
            }
          });

          expect(timestampsBySession.size).toBeGreaterThan(500);
          timestampsBySession.forEach((timestamps) => {
            const ordered = [...timestamps].sort((a, b) => a - b);
            ordered.slice(1).forEach((timestamp, i) => {
              expect(timestamp - ordered[i]).toBeLessThan(30 * 60_000);
            });
          });
        });

        it('lets a session expire before the one that follows it, with the tab idle in between', () => {
          const rangeOf = (predicate: (doc: EdotBrowserDocument) => boolean) => {
            const times = docs.filter(predicate).map((doc) => Number(doc['@timestamp']));
            return { first: Math.min(...times), last: Math.max(...times) };
          };
          const followers = new Map<string, string>(
            docs.flatMap((doc) => {
              const previousId = attribute(doc, 'session.previous_id');
              return typeof previousId === 'string' && sessionIds.has(previousId)
                ? [[String(attribute(doc, 'session.id')), previousId] as [string, string]]
                : [];
            })
          );

          expect(followers.size).toBeGreaterThan(10);
          followers.forEach((expiredId, id) => {
            const expired = rangeOf((doc) => attribute(doc, 'session.id') === expiredId);
            const next = rangeOf((doc) => attribute(doc, 'session.id') === id);
            const tabId = docs.find((doc) => attribute(doc, 'session.id') === id)?.attributes?.[
              'browser.tab.id'
            ];
            const idle = rangeOf(
              (doc) => !attribute(doc, 'session.id') && attribute(doc, 'browser.tab.id') === tabId
            );

            expect(next.first - expired.last).toBeGreaterThan(30 * 60_000);
            expect(idle.first).toBeGreaterThanOrEqual(expired.last + 30 * 60_000);
            expect(idle.last).toBeLessThan(next.first);
          });
        });

        it('points sessions to the expired session they follow', () => {
          const previousIds = docs.flatMap((doc) => attribute(doc, 'session.previous_id') ?? []);

          expect(previousIds.length).toBeGreaterThan(0);
          expect(previousIds.some((id) => sessionIds.has(id))).toBe(true);
        });

        it('keeps expired tabs sending requests without a session ID', () => {
          const sessionTabs = new Set(
            docs
              .filter((doc) => attribute(doc, 'session.id'))
              .map((doc) => attribute(doc, 'browser.tab.id'))
          );
          const idleDocs = docs.filter((doc) => !attribute(doc, 'session.id'));

          expect(idleDocs.length).toBeGreaterThan(0);
          idleDocs.forEach((doc) => {
            expect(sessionTabs.has(attribute(doc, 'browser.tab.id'))).toBe(true);
          });
        });

        it('leaves out the requests of expired tabs, and nothing else, without idleRequests', () => {
          const withoutIdle = generate('seed-a', {
            timeRange: hour,
            from: 0,
            scale: 3,
            idleRequests: false,
          });
          const inSessions = docs.filter((doc) => attribute(doc, 'session.id'));

          expect(docs.some((doc) => !attribute(doc, 'session.id'))).toBe(true);
          expect(withoutIdle.some((doc) => !attribute(doc, 'session.id'))).toBe(false);
          expect(withoutIdle).toEqual(inSessions);
        });

        it('never writes after the end of the run', () => {
          docs.forEach((doc) => {
            expect(Number(doc['@timestamp'])).toBeLessThan(hour.to.getTime());
          });
        });
      });

      it('does not repeat session, trace or span IDs', () => {
        const hour = timerange(at(0), at(3600));
        // From the epoch on, so that sessions that started before the run are kept whole
        const docs = generate('seed-a', { timeRange: hour, from: 0, scale: 3 });
        const sessionCount = docs.filter(
          (doc) => 'event_name' in doc && doc.event_name === 'session.start'
        ).length;
        // Idle tabs have no session ID
        const sessionIds = new Set(docs.flatMap((doc) => doc.attributes?.['session.id'] ?? []));
        // Resource timing logs of requests carry the IDs of their span, only count the spans
        const spans = docs.flatMap((doc) => ('kind' in doc ? [doc] : []));

        expect(sessionCount).toBeGreaterThan(500);
        expect(sessionIds.size).toBe(sessionCount);
        expect(new Set(spans.map(({ trace_id: id }) => id)).size).toBe(spans.length);
        expect(new Set(spans.map(({ span_id: id }) => id)).size).toBe(spans.length);
      });

      it('derives UUID v4 session IDs and trace IDs from the seed', () => {
        const docs = generate('seed-a');
        // Idle tabs have no session ID
        const sessionIds = new Set(docs.flatMap((doc) => doc.attributes?.['session.id'] ?? []));

        expect(sessionIds.size).toBeGreaterThan(1);
        sessionIds.forEach((id) =>
          expect(id).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
          )
        );
        docs
          .filter((doc) => 'kind' in doc)
          .forEach((doc) => {
            expect(doc).toMatchObject({
              trace_id: expect.stringMatching(/^[0-9a-f]{32}$/),
              span_id: expect.stringMatching(/^[0-9a-f]{16}$/),
            });
          });
      });
    });

    it('sets the deployment environment, except for apps without one', () => {
      const appsWithoutEnvironment = DIGITAL_EXPERIENCE_APPS.filter(
        ({ withoutEnvironment }) => withoutEnvironment
      ).map(({ serviceName }) => serviceName);
      const docs = collect(false);

      expect(appsWithoutEnvironment.length).toBeGreaterThan(0);
      docs.forEach(({ resource }) => {
        if (appsWithoutEnvironment.includes(String(resource?.attributes?.['service.name']))) {
          expect(resource?.attributes).not.toHaveProperty(['deployment.environment.name']);
        } else {
          expect(resource?.attributes?.['deployment.environment.name']).toBe('test');
        }
      });
      expect(
        docs.some(({ resource }) =>
          appsWithoutEnvironment.includes(String(resource?.attributes?.['service.name']))
        )
      ).toBe(true);
    });

    it('reports the version of the distro that writes sessions only when sessions are enabled', () => {
      const distroVersions = (withSessionId: boolean) =>
        new Set(
          collect(withSessionId).map(
            (doc) => doc.resource?.attributes?.['telemetry.distro.version']
          )
        );

      expect(distroVersions(true)).toEqual(new Set(['0.4.0']));
      expect(distroVersions(false)).toEqual(new Set(['0.3.0']));
    });

    it('only writes session.id when enabled', () => {
      expect(collect(false).some((doc) => doc.attributes && 'session.id' in doc.attributes)).toBe(
        false
      );

      const withSessions = collect(true);
      const sessionIds = new Set(withSessions.map((doc) => doc.attributes?.['session.id']));
      sessionIds.delete(undefined);

      // Only tabs whose session expired send data without a session ID
      withSessions
        .filter((doc) => !doc.attributes?.['session.id'])
        .forEach((doc) => expect(doc.attributes).toHaveProperty(['browser.tab.id']));
      expect(sessionIds.size).toBeGreaterThan(DIGITAL_EXPERIENCE_APPS.length);
    });
  });

  describe('catalogue', () => {
    // Half an hour of every app, with the traffic of two, to see rare cases too
    const halfHour = timerange(at(0), at(1800));
    const generate = (
      environments: boolean,
      edgeCases: boolean = false,
      withPageRoute: boolean = true
    ) =>
      generateEdotBrowserSessions(halfHour, {
        environment: 'test',
        from: halfHour.from.getTime(),
        withSessionId: true,
        withPageRoute,
        includeRawAttribution: false,
        environments,
        geo: false,
        edgeCases,
        backendSpans: false,
        replayRate: 0,
        errorReplayRate: 0,
        replaySize: 'typical',
        sessionLength: 'typical',
        ongoingSessions: false,
        scale: 2,
        seed: 'digital-experience-test',
        frustration: true,
        idleRequests: true,
      }).flatMap((generator) =>
        Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
      );
    const docs = generate(false);
    const withEnvironments = generate(true);
    const withEdgeCases = generate(false, true);

    const attribute = (doc: EdotBrowserDocument, key: string) => doc.attributes?.[key];
    const appDocs = (all: EdotBrowserDocument[], serviceName: string) =>
      all.filter((doc) => doc.resource?.attributes?.['service.name'] === serviceName);
    const environmentOf = (doc: EdotBrowserDocument) =>
      doc.resource?.attributes?.['deployment.environment.name'];
    const eventsOf = (all: EdotBrowserDocument[], eventName: string) =>
      all.filter((doc) => 'event_name' in doc && doc.event_name === eventName);
    const count = <TValue>(values: TValue[]) => {
      const counts = new Map<TValue, number>();
      values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
      return counts;
    };
    const errorGroups = (all: EdotBrowserDocument[]) =>
      count(
        eventsOf(all, 'exception').map(
          (doc) => `${attribute(doc, 'exception.type')}\n${attribute(doc, 'exception.stacktrace')}`
        )
      );
    const pageLoadResourceUrls = (all: EdotBrowserDocument[]) =>
      count(
        eventsOf(all, 'browser.resource_timing')
          .filter(
            (doc) =>
              !['fetch', 'xmlhttprequest'].includes(
                String(attribute(doc, 'browser.resource_timing.initiator_type'))
              )
          )
          .map((doc) => String(attribute(doc, 'url.full')))
      );
    const requests = (all: EdotBrowserDocument[]) =>
      all.filter((doc): doc is EdotBrowserSpanDocument => 'kind' in doc);

    describe('stack traces', () => {
      it('groups the exceptions of an app in a few groups, each with several occurrences', () => {
        ['checkout-web', 'support-center-web'].forEach((serviceName) => {
          const occurrences = eventsOf(appDocs(docs, serviceName), 'exception').length;
          const groups = [...errorGroups(appDocs(docs, serviceName)).values()];

          expect(occurrences).toBeGreaterThan(50);
          // Random stack traces make every occurrence a group of its own
          expect(groups.length).toBeLessThan(occurrences / 3);
          expect(Math.max(...groups)).toBeGreaterThan(5);
          // Groups differ in size, so that sorting them by occurrences means something. There are
          // more of them than stacks, as Firefox and Safari write stack traces in their own way.
          expect(new Set(groups).size).toBeGreaterThan(5);
        });
      });

      it('has the files and function names of the app in its stack traces', () => {
        const traces = (serviceName: string) =>
          eventsOf(appDocs(docs, serviceName), 'exception').map((doc) =>
            String(attribute(doc, 'exception.stacktrace'))
          );

        expect(
          traces('checkout-web').some((trace) => trace.includes('PaymentForm.handleSubmit'))
        ).toBe(true);
        expect(traces('checkout-web').join('\n')).toContain('/static/js/checkout.c02e7f.js:1:');
        expect(traces('support-center-web').join('\n')).toContain('/bundle/app.js:1:');
        // Frames of other apps' bundles don't leak in
        expect(traces('support-center-web').join('\n')).not.toContain('checkout.c02e7f');
      });
    });

    describe('environments', () => {
      it('keeps a single environment per app unless asked, with the apps without one still bare', () => {
        DIGITAL_EXPERIENCE_APPS.forEach(({ serviceName, withoutEnvironment }) => {
          expect(new Set(appDocs(docs, serviceName).map(environmentOf))).toEqual(
            new Set([withoutEnvironment ? undefined : 'test'])
          );
        });
      });

      it('spreads each app over its environments with the traffic of their weights', () => {
        DIGITAL_EXPERIENCE_APPS.forEach(({ serviceName, environments = [] }) => {
          const sessions = (environment?: string) =>
            new Set(
              appDocs(withEnvironments, serviceName)
                .filter((doc) => environmentOf(doc) === environment)
                .map((doc) => attribute(doc, 'session.id'))
            ).size;
          const total = environments.reduce((sum, { weight }) => sum + weight, 0);
          const allSessions = environments.reduce((sum, { name }) => sum + sessions(name), 0);

          expect(environments.length).toBeGreaterThan(1);
          environments.forEach(({ name, weight }) => {
            // Sessions are few for the apps with little traffic, and sampled: an equal split
            // between environments is way off
            expect(Math.abs(sessions(name) / allSessions - weight / total)).toBeLessThan(0.15);
          });
        });
      });

      it('lists production, staging and a preview for the storefront and the checkout', () => {
        ['storefront-web', 'checkout-web'].forEach((serviceName) => {
          expect(new Set(appDocs(withEnvironments, serviceName).map(environmentOf))).toEqual(
            new Set(['production', 'staging', 'preview'])
          );
        });
      });

      it('keeps docs-web in production and without any environment', () => {
        expect(new Set(appDocs(withEnvironments, 'docs-web').map(environmentOf))).toEqual(
          new Set(['production', undefined])
        );
      });

      it('has page loads but no exceptions and no resources in the preview', () => {
        ['storefront-web', 'checkout-web', 'media-portal-web'].forEach((serviceName) => {
          const preview = appDocs(withEnvironments, serviceName).filter(
            (doc) => environmentOf(doc) === 'preview'
          );

          expect(eventsOf(preview, 'browser.navigation_timing').length).toBeGreaterThan(0);
          expect(eventsOf(preview, 'browser.web_vital').length).toBeGreaterThan(0);
          expect(requests(preview).length).toBeGreaterThan(0);
          expect(eventsOf(preview, 'exception')).toHaveLength(0);
          expect(eventsOf(preview, 'browser.resource_timing')).toHaveLength(0);
        });
      });

      it('has errors that only happen in one environment, so groups come and go with it', () => {
        const groupsIn = (environment: string) =>
          new Set(
            errorGroups(
              appDocs(withEnvironments, 'checkout-web').filter(
                (doc) => environmentOf(doc) === environment
              )
            ).keys()
          );
        const production = groupsIn('production');
        const staging = groupsIn('staging');

        expect([...production].some((group) => !staging.has(group))).toBe(true);
        expect([...staging].some((group) => !production.has(group))).toBe(true);
        expect([...staging].some((group) => group.includes('new-payment-flow'))).toBe(true);
        expect([...production].some((group) => group.includes('new-payment-flow'))).toBe(false);
      });

      it('generates the sessions of every environment from the seed', () => {
        expect(generate(true)).toEqual(withEnvironments);
        const sessionIds = (all: EdotBrowserDocument[]) =>
          eventsOf(all, 'session.start').map((doc) => attribute(doc, 'session.id'));

        expect(new Set(sessionIds(withEnvironments)).size).toBe(
          sessionIds(withEnvironments).length
        );
      });
    });

    describe('page routes', () => {
      const templateOf = (doc: EdotBrowserDocument) => attribute(doc, 'url.template');
      const pageLoads = (all: EdotBrowserDocument[], serviceName: string) =>
        eventsOf(appDocs(all, serviceName), 'browser.navigation_timing');
      const templatesByPath = (all: EdotBrowserDocument[], serviceName: string) => {
        const byPath = new Map<string, Set<unknown>>();
        pageLoads(all, serviceName).forEach((doc) => {
          const { pathname } = new URL(String(attribute(doc, 'url.full')));
          byPath.set(pathname, (byPath.get(pathname) ?? new Set()).add(templateOf(doc)));
        });
        return byPath;
      };

      it('puts the products of the storefront, which tells its route, under one page', () => {
        const byPath = templatesByPath(docs, 'storefront-web');
        const products = [...byPath].filter(([pathname]) => pathname.startsWith('/products/'));

        expect(products.length).toBeGreaterThan(1);
        products.forEach(([, templates]) =>
          expect(templates).toEqual(new Set(['/products/{slug}']))
        );
      });

      it('leaves the SDK to turn IDs into {id}, and the slugs it cannot tell stay in the route', () => {
        const orders = [...templatesByPath(docs, 'storefront-web')].filter(([pathname]) =>
          pathname.startsWith('/account/orders/')
        );
        expect(orders.length).toBeGreaterThan(0);
        orders.forEach(([, templates]) =>
          expect(templates).toEqual(new Set(['/account/orders/{id}']))
        );

        const guides = templatesByPath(docs, 'docs-web').get('/guides/getting-started');
        expect(guides).toEqual(new Set(['/guides/getting-started']));
      });

      it('drops the query of the pages', () => {
        const search = templatesByPath(docs, 'docs-web').get('/search');
        expect(search).toEqual(new Set(['/search']));
      });

      it('writes it on logs of every kind but the resource timings, and on no span', () => {
        const storefront = appDocs(docs, 'storefront-web');
        const logs = storefront.filter((doc) => 'event_name' in doc);

        ['browser.web_vital', 'browser.user_action.click', 'exception', 'session.start'].forEach(
          (eventName) => {
            const events = eventsOf(storefront, eventName);
            expect(events.length).toBeGreaterThan(0);
            events.forEach((doc) => expect(templateOf(doc)).toBeDefined());
          }
        );
        eventsOf(logs, 'browser.resource_timing').forEach((doc) =>
          expect(templateOf(doc)).toBeUndefined()
        );
        requests(storefront).forEach((doc) => expect(templateOf(doc)).toBeUndefined());
      });

      it('is left out of the app that turns page routes off, whose pages are their URLs', () => {
        const supportLoads = pageLoads(docs, 'support-center-web');

        expect(supportLoads.length).toBeGreaterThan(0);
        supportLoads.forEach((doc) => expect(templateOf(doc)).toBeUndefined());
      });

      it('is left out everywhere with withPageRoute off', () => {
        const withoutRoutes = generate(false, false, false);

        expect(withoutRoutes.length).toBeGreaterThan(0);
        withoutRoutes.forEach((doc) => expect(templateOf(doc)).toBeUndefined());
      });
    });

    describe('edge cases', () => {
      const lengths = (all: EdotBrowserDocument[]) =>
        all.map((doc) => String(attribute(doc, 'url.full')).length);
      const tracesOf = (all: EdotBrowserDocument[]) =>
        eventsOf(all, 'exception')
          .map((doc) => attribute(doc, 'exception.stacktrace'))
          .filter((trace): trace is string => typeof trace === 'string');

      it('adds nothing out of the ordinary without the option', () => {
        const exceptions = eventsOf(docs, 'exception');

        expect(
          Math.max(...lengths([...eventsOf(docs, 'browser.resource_timing'), ...requests(docs)]))
        ).toBeLessThan(1_024);
        expect(Math.max(...tracesOf(docs).map((trace) => trace.length))).toBeLessThan(8_191);
        expect(
          exceptions.every(
            (doc) =>
              attribute(doc, 'exception.type') !== undefined &&
              attribute(doc, 'exception.stacktrace') !== undefined
          )
        ).toBe(true);
        // Only the bots' crawler, which EDOT Browser can't identify either
        expect(
          docs.every(
            (doc) =>
              doc.resource?.attributes?.['browser.name'] ||
              String(doc.resource?.attributes?.['user_agent.original']).includes('Googlebot')
          )
        ).toBe(true);
      });

      it('has URLs of thousands of characters, in resources and in requests', () => {
        expect(
          Math.max(...lengths(eventsOf(withEdgeCases, 'browser.resource_timing')))
        ).toBeGreaterThan(2_083);
        expect(Math.max(...lengths(requests(withEdgeCases)))).toBeGreaterThan(4_000);
      });

      it('has stack traces of dozens of frames, one of them over 8,191 characters', () => {
        const traces = tracesOf(withEdgeCases);

        expect(Math.max(...traces.map((trace) => trace.length))).toBeGreaterThan(8_191);
        expect(Math.max(...traces.map((trace) => trace.split('\n').length))).toBeGreaterThan(50);
      });

      it('has a stack trace just under 8,191 characters, and one over', () => {
        const lengthsOf = (message: string) =>
          eventsOf(withEdgeCases, 'exception')
            .filter((doc) => attribute(doc, 'exception.message') === message)
            .map((doc) => String(attribute(doc, 'exception.stacktrace')).length);

        // The longest ones are the ones of Chromium, which also writes the error and indents
        expect(
          Math.max(
            ...lengthsOf(
              'Too many re-renders. React limits the number of renders to prevent an infinite loop.'
            )
          )
        ).toBeLessThan(8_191);
        expect(
          Math.max(
            ...lengthsOf(
              'Too many re-renders. React limits the number of renders to prevent an infinite loop.'
            )
          )
        ).toBeGreaterThan(7_000);
        expect(Math.min(...lengthsOf('Maximum update depth exceeded'))).toBeGreaterThan(8_191);
      });

      it('has the errors that one engine words or throws in the sessions of that engine only', () => {
        // Rare ones, as only the sessions of one engine throw them: three hours of traffic
        const threeHours = timerange(at(0), at(3 * 3_600));
        const longRun = generateEdotBrowserSessions(threeHours, {
          environment: 'test',
          from: threeHours.from.getTime(),
          withSessionId: true,
          withPageRoute: true,
          includeRawAttribution: false,
          environments: false,
          geo: false,
          edgeCases: true,
          backendSpans: false,
          replayRate: 0,
          errorReplayRate: 0,
          replaySize: 'typical',
          sessionLength: 'typical',
          ongoingSessions: false,
          scale: 1,
          seed: 'digital-experience-test',
          frustration: true,
          idleRequests: true,
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
        );
        const userAgentsOf = (message: string) =>
          eventsOf(longRun, 'exception')
            .filter((doc) => attribute(doc, 'exception.message') === message)
            .map((doc) => String(doc.resource?.attributes?.['user_agent.original']));
        const javaScriptCore = userAgentsOf(
          "undefined is not an object (evaluating 'window.webkit.messageHandlers')"
        );
        const extension = userAgentsOf("Cannot read properties of null (reading 'type')");

        // Safari words it this way, and Chrome and Firefox have their own wording
        expect(javaScriptCore.length).toBeGreaterThan(0);
        javaScriptCore.forEach((userAgent) => expect(userAgent).not.toMatch(/Chrome\/|Firefox\//));
        // The frames are of a `chrome-extension://` script
        expect(extension.length).toBeGreaterThan(0);
        extension.forEach((userAgent) => expect(userAgent).toContain('Chrome/'));
      });

      it('has errors with no type, with no stack trace and with an empty one', () => {
        const exceptions = eventsOf(withEdgeCases, 'exception');

        expect(exceptions.some((doc) => attribute(doc, 'exception.type') === undefined)).toBe(true);
        expect(exceptions.some((doc) => attribute(doc, 'exception.stacktrace') === undefined)).toBe(
          true
        );
        expect(exceptions.some((doc) => attribute(doc, 'exception.stacktrace') === '')).toBe(true);
      });

      it('has more than 100 distinct stack traces for one app', () => {
        const stacks = (
          DIGITAL_EXPERIENCE_EDGE_CASES['support-center-web'].exceptions ?? []
        ).flatMap(({ stacks: exceptionStacks = [] }) => exceptionStacks);

        expect(new Set(stacks.map((stack) => JSON.stringify(stack))).size).toBeGreaterThan(100);
      });

      it('has browsers that are not identified, and clicks without a selector', () => {
        expect(
          withEdgeCases.some((doc) => doc.resource?.attributes?.['browser.name'] === undefined)
        ).toBe(true);
        expect(
          eventsOf(withEdgeCases, 'browser.user_action.click').some(
            (doc) => attribute(doc, 'browser.css_selector') === undefined
          )
        ).toBe(true);
      });

      it('has the pages of a list as pages of their own', () => {
        const pages = new Set(
          withEdgeCases
            .map((doc) => String(attribute(doc, 'url.full')))
            .filter((url) => url.includes('example-store.com/products?page='))
        );

        expect(pages.size).toBeGreaterThan(2);
      });

      it('draws the same sessions with edge cases as without', () => {
        // A session that ends soon after the run's start can have all its events before it with
        // other pages, which take other dwell times before the session's end, so only the
        // sessions with events well after the start are surely in the other run
        const sessionsOf = (all: EdotBrowserDocument[], after = halfHour.from.getTime()) =>
          new Set(
            appDocs(all, 'docs-web')
              .filter((doc) => Number(doc['@timestamp']) >= after)
              .map((doc) => attribute(doc, 'session.id'))
              .filter(Boolean)
          );
        const laterSessionsOf = (all: EdotBrowserDocument[]) =>
          sessionsOf(all, halfHour.from.getTime() + 10 * 60_000);

        // docs-web only brings a search index and browsers that aren't identified
        expect(laterSessionsOf(docs).size).toBeGreaterThan(20);
        expect([...sessionsOf(withEdgeCases)]).toEqual(
          expect.arrayContaining([...laterSessionsOf(docs)])
        );
        expect([...sessionsOf(docs)]).toEqual(
          expect.arrayContaining([...laterSessionsOf(withEdgeCases)])
        );
      });
    });

    describe('frustration signals', () => {
      const signals = docs.filter((doc) =>
        String('event_name' in doc ? doc.event_name : '').startsWith('elastic.frustration.')
      );
      const sessionIdOf = (doc: EdotBrowserDocument) => attribute(doc, 'session.id');
      const signalsPerSession = (all: EdotBrowserDocument[], ofSignals = signals) => {
        const sessions = new Set(all.map(sessionIdOf).filter(Boolean));
        const signalCounts = count(ofSignals.map(sessionIdOf));
        return [...sessions].map((sessionId) => signalCounts.get(sessionId) ?? 0);
      };
      const perSession = (all: EdotBrowserDocument[], ofSignals: EdotBrowserDocument[]) => {
        const counts = signalsPerSession(all, ofSignals);
        return counts.reduce((sum, value) => sum + value, 0) / counts.length;
      };
      const ofVersion = (all: EdotBrowserDocument[], version: string) =>
        all.filter((doc) => doc.resource?.attributes?.['service.version'] === version);
      const errorClicksOn = (all: EdotBrowserDocument[], selector: string) =>
        eventsOf(all, 'elastic.frustration.error_click').filter(
          (doc) => attribute(doc, 'browser.css_selector') === selector
        );

      it('leaves most sessions without signals, and has a few with many', () => {
        const counts = signalsPerSession(docs);
        const share = (predicate: (value: number) => boolean) =>
          counts.filter(predicate).length / counts.length;

        expect(share((value) => value === 0)).toBeGreaterThan(0.5);
        expect(share((value) => value >= 1 && value <= 2)).toBeGreaterThan(0.15);
        expect(share((value) => value >= 5)).toBeGreaterThan(0.005);
        expect(share((value) => value >= 5)).toBeLessThan(0.1);
      });

      it('has most signals on a few elements of a few pages', () => {
        const byElement = [
          ...count(signals.map((doc) => attribute(doc, 'browser.css_selector'))).values(),
        ].sort((a, b) => b - a);
        const pageViews = count(
          eventsOf(docs, 'browser.navigation').map((doc) => attribute(doc, 'url.full'))
        );
        const signalShares = [...count(signals.map((doc) => attribute(doc, 'url.full')))].map(
          ([url, signalCount]) => signalCount / (pageViews.get(url) ?? 1)
        );
        const topShare =
          byElement.slice(0, 10).reduce((sum, value) => sum + value, 0) / signals.length;

        expect(byElement.length).toBeGreaterThan(20);
        expect(topShare).toBeGreaterThan(0.5);
        expect(signalShares.filter((share) => share > 0.3).length).toBeGreaterThan(1);
        expect(signalShares.filter((share) => share < 0.1).length).toBeGreaterThan(5);
      });

      it('has more error clicks in the versions with a regression', () => {
        [
          { app: 'storefront-web', old: '4.12.0', regressed: '4.13.0', selector: '#add-to-cart' },
          {
            app: 'checkout-web',
            old: '2.3.1',
            regressed: '2.4.0',
            selector: '#continue-to-payment',
          },
        ].forEach(({ app, old, regressed, selector }) => {
          const errorClicksPerSession = (version: string) => {
            const versionDocs = ofVersion(appDocs(docs, app), version);
            return perSession(versionDocs, errorClicksOn(versionDocs, selector));
          };

          expect(errorClicksPerSession(regressed)).toBeGreaterThan(2 * errorClicksPerSession(old));
        });
      });

      it('has more signals on mobile devices than on desktop ones', () => {
        const signalsPerDevice = (mobile: boolean) => {
          const isOfDevice = (doc: EdotBrowserDocument) =>
            doc.resource?.attributes?.['browser.mobile'] === mobile;
          return perSession(docs.filter(isOfDevice), signals.filter(isOfDevice));
        };

        expect(signalsPerDevice(true)).toBeGreaterThan(signalsPerDevice(false));
      });

      it('carries the exception that an element throws on its error clicks', () => {
        const messages = new Set(
          errorClicksOn(ofVersion(docs, '2.4.0'), '#continue-to-payment').map((doc) =>
            attribute(doc, 'exception.message')
          )
        );

        expect([...messages]).toEqual(
          expect.arrayContaining(["Cannot read properties of undefined (reading 'postalCode')"])
        );
      });
    });

    describe('network', () => {
      it('has more resources than a page of the table in the busiest apps', () => {
        ['storefront-web', 'checkout-web', 'media-portal-web'].forEach((serviceName) => {
          expect(pageLoadResourceUrls(appDocs(docs, serviceName)).size).toBeGreaterThan(10);
        });
      });

      it('has hashed chunk names and a long CDN URL with a query string', () => {
        const urls = [...pageLoadResourceUrls(appDocs(docs, 'storefront-web')).keys()].map(String);

        expect(urls.some((url) => /\/chunk-[a-z-]+\.[0-9a-f]{6}\.js$/.test(url))).toBe(true);
        expect(urls.some((url) => url.length > 150 && url.includes('?'))).toBe(true);
      });

      it('loads some resources on some page loads only', () => {
        const counts = pageLoadResourceUrls(appDocs(docs, 'storefront-web'));
        const main = counts.get('https://www.example-store.com/assets/js/main.3f9a1c.js') ?? 0;
        const lazy =
          counts.get('https://www.example-store.com/assets/js/chunk-zoom.e6d3c8.js') ?? 0;

        expect(lazy).toBeGreaterThan(0);
        expect(lazy).toBeLessThan(main / 2);
      });

      it('has an endpoint whose slowest requests are far slower than the median', () => {
        const durations = requests(appDocs(docs, 'storefront-web'))
          .filter(
            (span) =>
              span.attributes['url.full'] === 'https://www.example-store.com/api/recommendations'
          )
          .map((span) => Number(span.duration))
          .sort((a, b) => a - b);

        expect(durations.length).toBeGreaterThan(100);
        expect(durations[Math.floor(durations.length * 0.95)]).toBeGreaterThan(
          durations[Math.floor(durations.length * 0.5)] * 5
        );
      });

      it('has one URL per order for the orders of the storefront, some of them not found', () => {
        const orders = requests(appDocs(docs, 'storefront-web')).filter((span) =>
          String(span.attributes['url.full']).includes('/api/orders/')
        );
        const urls = new Set(orders.map((span) => span.attributes['url.full']));

        expect(urls.size).toBeGreaterThanOrEqual(3);
        urls.forEach((url) => expect(url).not.toContain('{id}'));
        expect(orders.some((span) => span.attributes['http.response.status_code'] === 404)).toBe(
          true
        );
      });

      it('has an endpoint that answers 404 in another app than the checkout', () => {
        const statuses = count(
          requests(appDocs(docs, 'media-portal-web'))
            .filter((span) => String(span.attributes['url.full']).endsWith('/api/user/preferences'))
            .map((span) => span.attributes['http.response.status_code'])
        );

        expect(statuses.get(404)).toBeGreaterThan(5);
        expect(statuses.get(200)).toBeGreaterThan(statuses.get(404) ?? 0);
      });
    });
    describe('geo', () => {
      const hour = timerange(at(0), at(3600));
      const generateGeo = (opts: Record<string, unknown> = {}) =>
        generateEdotBrowserSessions(hour, {
          ...parseDigitalExperienceScenarioOpts({ seed: 'geo', scale: 2, ...opts }, FROM),
          environment: 'test',
          from: FROM,
        }).flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
        );
      const geoDocs = generateGeo();
      const countryOf = (doc: EdotBrowserDocument) =>
        doc.attributes?.['client.geo.country_iso_code'];
      const vitals = (all: EdotBrowserDocument[], name: string, country: string) =>
        all
          .filter(
            (doc) =>
              'event_name' in doc &&
              doc.event_name === 'browser.web_vital' &&
              doc.attributes?.['browser.web_vital.name'] === name &&
              countryOf(doc) === country
          )
          .map((doc) => Number(doc.attributes?.['browser.web_vital.value']))
          .sort((a, b) => a - b);
      const p75 = (values: number[]) => values[Math.floor(values.length * 0.75)];
      const countBy = (values: unknown[]) =>
        values.reduce<Map<unknown, number>>(
          (counts, value) => counts.set(value, (counts.get(value) ?? 0) + 1),
          new Map()
        );

      it('writes the location of the visitor on every record of the session', () => {
        const sessions = new Map<unknown, Set<unknown>>();
        geoDocs.forEach((doc) => {
          const sessionId = doc.attributes?.['session.id'];
          if (sessionId === undefined) {
            return;
          }
          sessions.set(sessionId, (sessions.get(sessionId) ?? new Set()).add(countryOf(doc)));
        });

        expect(sessions.size).toBeGreaterThan(100);
        sessions.forEach((countries) => expect(countries.size).toBe(1));
        const located = geoDocs.filter((doc) => countryOf(doc) !== undefined);
        expect(located.length / geoDocs.length).toBeGreaterThan(0.9);
        expect(located.length).toBeLessThan(geoDocs.length);
        located.forEach((doc) => {
          expect(doc.attributes).toEqual(
            expect.objectContaining({
              'client.geo.country_name': expect.any(String),
              'client.geo.continent_code': expect.any(String),
              'client.geo.continent_name': expect.any(String),
              'client.geo.region_iso_code': expect.stringMatching(/^[A-Z]{2}-/),
              'client.geo.region_name': expect.any(String),
              'client.geo.city_name': expect.any(String),
              'client.geo.timezone': expect.stringContaining('/'),
              'client.geo.location': { lat: expect.any(Number), lon: expect.any(Number) },
            })
          );
        });
      });

      it('covers many countries, skewed by the audience of each app', () => {
        const countriesOf = (serviceName: string) =>
          countBy(
            geoDocs
              .filter((doc) => doc.resource?.attributes?.['service.name'] === serviceName)
              .map(countryOf)
              .filter((country) => country !== undefined)
          );
        const checkout = countriesOf('checkout-web');
        const media = countriesOf('media-portal-web');

        expect(new Set(geoDocs.map(countryOf)).size).toBeGreaterThan(45);
        expect(checkout.has('NG')).toBe(false);
        expect(checkout.get('US')).toBeGreaterThan(checkout.get('GB') ?? 0);
        expect(media.get('IN')).toBeGreaterThan(media.get('DE') ?? 0);
      });

      it('covers every continent', () => {
        const continents = new Set(
          geoDocs.map((doc) => doc.attributes?.['client.geo.continent_code'])
        );
        continents.delete(undefined);

        expect(continents).toEqual(new Set(['AF', 'AS', 'EU', 'NA', 'OC', 'SA']));
      });

      it('has visitors browse in the language and on the devices of their country', () => {
        const browsers = (country: string) => [
          ...new Map(
            geoDocs
              .filter((doc) => countryOf(doc) === country && doc.attributes?.['session.id'])
              .map((doc) => [doc.attributes?.['session.id'], doc.resource?.attributes])
          ).values(),
        ];
        const languages = (country: string) =>
          new Set(browsers(country).map((resource) => resource?.['browser.language']));
        const mobileShare = (country: string) =>
          browsers(country).filter((resource) => resource?.['browser.mobile'] === true).length /
          browsers(country).length;

        expect(languages('JP')).toEqual(new Set(['ja-JP']));
        expect(languages('BR')).toEqual(new Set(['pt-BR']));
        expect(languages('FR')).toEqual(new Set(['fr-FR']));
        expect(languages('CA').size).toBeGreaterThan(1);
        expect(browsers('IN').length).toBeGreaterThan(30);
        expect(browsers('DE').length).toBeGreaterThan(30);
        expect(mobileShare('IN')).toBeGreaterThan(mobileShare('DE') + 0.15);
      });

      it('has the mix of countries follow the time of day', () => {
        // 02:00 UTC is evening in the Americas and night in Europe, 13:00 UTC the other way round
        const continentShare = (start: Date, continent: string) => {
          const window = timerange(start, new Date(start.getTime() + 3_600_000));
          const sessions = new Map(
            generateEdotBrowserSessions(window, {
              ...parseDigitalExperienceScenarioOpts(
                { seed: 'sun', scale: 4 },
                window.from.getTime()
              ),
              environment: 'test',
              from: window.from.getTime(),
            })
              .flatMap((generator) =>
                Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
              )
              .filter(
                (doc) =>
                  doc.resource?.attributes?.['service.name'] === 'storefront-web' &&
                  doc.attributes?.['session.id']
              )
              .map((doc) => [
                doc.attributes?.['session.id'],
                doc.attributes?.['client.geo.continent_code'],
              ])
          );
          const all = [...sessions.values()];
          return all.filter((code) => code === continent).length / all.length;
        };
        const americasEvening = new Date('2026-10-17T02:00:00.000Z');
        const europeAfternoon = new Date('2026-10-16T13:00:00.000Z');

        expect(continentShare(americasEvening, 'NA')).toBeGreaterThan(
          continentShare(europeAfternoon, 'NA') * 1.3
        );
        expect(continentShare(europeAfternoon, 'EU')).toBeGreaterThan(
          continentShare(americasEvening, 'EU') * 1.3
        );
      });

      it('makes the app slower to load and to react in slower countries', () => {
        const [fast, slow] = ['JP', 'IN'].map((country) => vitals(geoDocs, 'lcp', country));
        const [fastInp, slowInp] = ['JP', 'IN'].map((country) => vitals(geoDocs, 'inp', country));

        expect(fast.length).toBeGreaterThan(20);
        expect(slow.length).toBeGreaterThan(20);
        expect(p75(slow)).toBeGreaterThan(p75(fast) * 1.5);
        expect(fastInp.length).toBeGreaterThan(5);
        expect(slowInp.length).toBeGreaterThan(5);
        expect(p75(slowInp)).toBeGreaterThan(p75(fastInp));
      });

      it('slows one country down for a while, as a CDN edge or a carrier does', () => {
        const serviceName = 'storefront-web';
        const day = Date.UTC(2026, 9, 16);
        const [{ countryIsoCode, start, end }] = edotBrowser.regionalSlowdownsBetween(
          'slowdown',
          serviceName,
          undefined,
          day,
          day + 4 * 3_600_000
        );
        const window = timerange(new Date(start - 3_600_000), new Date(end + 3_600_000));
        const lcp = generateEdotBrowserSessions(window, {
          ...parseDigitalExperienceScenarioOpts(
            { seed: 'slowdown', scale: 6 },
            window.from.getTime()
          ),
          environment: 'test',
          from: window.from.getTime(),
        })
          .flatMap((generator) =>
            Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
          )
          .filter(
            (doc) =>
              doc.resource?.attributes?.['service.name'] === serviceName &&
              countryOf(doc) === countryIsoCode &&
              'event_name' in doc &&
              doc.event_name === 'browser.web_vital' &&
              doc.attributes?.['browser.web_vital.name'] === 'lcp'
          )
          .map((doc) => ({
            time: Number(doc['@timestamp']),
            value: Number(doc.attributes?.['browser.web_vital.value']),
          }));
        const median = (values: number[]) =>
          values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
        const during = lcp
          .filter(({ time }) => time >= start && time < end)
          .map(({ value }) => value);
        const outside = lcp
          .filter(({ time }) => time < start || time >= end)
          .map(({ value }) => value);

        expect(during.length).toBeGreaterThan(5);
        expect(outside.length).toBeGreaterThan(20);
        expect(median(during)).toBeGreaterThan(median(outside) * 1.6);
      });

      it('keeps the health of every app for its audience as a whole', () => {
        const medianLcp = (all: EdotBrowserDocument[], serviceName: string) => {
          const values = all
            .filter(
              (doc) =>
                doc.resource?.attributes?.['service.name'] === serviceName &&
                'event_name' in doc &&
                doc.event_name === 'browser.web_vital' &&
                doc.attributes?.['browser.web_vital.name'] === 'lcp'
            )
            .map((doc) => Number(doc.attributes?.['browser.web_vital.value']))
            .sort((a, b) => a - b);
          return values[Math.floor(values.length / 2)];
        };
        const withoutGeo = generateGeo({ geo: false });

        ['storefront-web', 'media-portal-web', 'checkout-web'].forEach((serviceName) => {
          const ratio = medianLcp(geoDocs, serviceName) / medianLcp(withoutGeo, serviceName);

          expect(ratio).toBeGreaterThan(0.8);
          expect(ratio).toBeLessThan(1.25);
        });
      });

      it('writes no location with geo off', () => {
        expect(generateGeo({ geo: false }).some((doc) => countryOf(doc) !== undefined)).toBe(false);
      });

      it('keeps the number of sessions and their IDs, whatever country they are from', () => {
        // The sessions that start in the run: one that ran into its start may leave earlier in
        // another browser, before it, as each browser throws errors of its own
        const idsOf = (all: EdotBrowserDocument[]) =>
          new Set(
            all
              .filter((doc) => 'event_name' in doc && doc.event_name === 'session.start')
              .map((doc) => doc.attributes?.['session.id'])
          );

        expect(idsOf(generateGeo({ geo: false }))).toEqual(idsOf(geoDocs));
      });
    });
  });

  describe('generatePerMinute', () => {
    const indices = (timeRange: Timerange, perMinute: number) => {
      const created: number[] = [];
      Array.from(
        generatePerMinute<EdotBrowserDocument>(timeRange, perMinute, ({ index }) => {
          created.push(index);
          return [];
        })
      );
      return created;
    };

    it('creates as many events as the rate says over a run', () => {
      expect(indices(range, 6)).toHaveLength(12);
      expect(indices(range, 0.5)).toHaveLength(1);
    });

    it('creates the same events whatever the batch size', () => {
      // Live mode uploads batches of one second, each generated on its own
      const liveBatches = Array.from({ length: 120 }, (_, second) =>
        indices(timerange(at(second), at(second + 1)), 7.5)
      ).flat();

      expect(liveBatches).toEqual(indices(range, 7.5));
      expect(liveBatches).toHaveLength(15);
    });

    it('places events evenly, by absolute time and inside their batch', () => {
      const times = (timeRange: Timerange) => {
        const created: number[] = [];
        Array.from(
          generatePerMinute<EdotBrowserDocument>(timeRange, 6, ({ time }) => {
            created.push(time);
            return [];
          })
        );
        return created;
      };
      const batches = [0, 7.3, 31, 60].map((seconds) => at(seconds));
      const batchTimes = batches.slice(1).flatMap((end, i) => times(timerange(batches[i], end)));

      expect(batchTimes).toEqual(times(timerange(at(0), at(60))));
      expect(times(timerange(at(0), at(60)))).toEqual(
        Array.from({ length: 6 }, (_, i) => range.from.getTime() + (i + 1) * 10_000 - 1)
      );
    });

    it('creates events in runs of less than a minute', () => {
      expect(indices(timerange(at(0), at(30)), 6).length).toBeGreaterThan(0);
      expect(indices(timerange(at(0), at(0.5)), 600).length).toBeGreaterThan(0);
    });

    it('keeps fractional rates, so apps stay apart at a low scale', () => {
      const fiveMinutes = timerange(at(0), at(300));

      expect(indices(fiveMinutes, 6 * 0.2)).toHaveLength(6);
      expect(indices(fiveMinutes, 1 * 0.2)).toHaveLength(1);
    });

    it('numbers events by absolute time', () => {
      expect(indices(timerange(at(0), at(60)), 3)).toEqual(indices(range, 3).slice(0, 3));
    });
  });
});

describe('digital experience ongoing sessions', () => {
  const END = Date.parse('2026-10-16T12:00:00.000Z');
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;

  interface Batch {
    from: number;
    to: number;
    docs: EdotBrowserDocument[];
  }

  // Generates `[from, to)` in batches of `batchMs`, one after the other, like live mode does
  const runInBatches = (
    from: number,
    to: number,
    batchMs: number,
    generate: (timeRange: Timerange) => Array<SynthtraceGenerator<EdotBrowserDocument>>
  ): Batch[] =>
    Array.from({ length: Math.ceil((to - from) / batchMs) }, (_, index) => {
      const batchFrom = from + index * batchMs;
      const batchTo = Math.min(batchFrom + batchMs, to);
      return {
        from: batchFrom,
        to: batchTo,
        docs: generate(timerange(new Date(batchFrom), new Date(batchTo))).flatMap((generator) =>
          Array.from(generator).flatMap((event) => event.serialize())
        ),
      };
    });

  const docsOf = (batches: Batch[]) => batches.flatMap(({ docs }) => docs);
  const timeOf = (doc: EdotBrowserDocument) => Number(doc['@timestamp']);

  const outsideTheirBatch = (batches: Batch[]) =>
    batches.flatMap(({ from, to, docs }) =>
      docs.filter((doc) => timeOf(doc) < from || timeOf(doc) >= to)
    );

  describe('generateOngoingPerMinute', () => {
    const MAX_DURATION = 5 * MINUTE;
    // The events of every session, after its start. The last one is past its maximum duration.
    const OFFSETS = [0, 30_000, 150_000, 10 * MINUTE];
    // At two sessions a minute, session `index` starts right before its rate tick
    const startOf = (index: number) => (index + 1) * 30_000 - 1;
    const from = END - 10 * MINUTE;

    const store: OngoingSessionStore<EdotBrowserDocument> = new Map();
    const generate =
      (key: string, created: number[] = []) =>
      (timeRange: Timerange) => [
        generateOngoingPerMinute(timeRange, 2, {
          store,
          key,
          maxDuration: MAX_DURATION,
          create: ({ time, index }) => {
            created.push(index);
            return OFFSETS.map(
              (offset) =>
                new Serializable<EdotBrowserDocument>({
                  '@timestamp': time + offset,
                  event_name: String(index),
                })
            );
          },
        }),
      ];
    const describeDocs = (docs: EdotBrowserDocument[]) =>
      docs.map((doc) => `${'event_name' in doc ? doc.event_name : ''}@${timeOf(doc)}`).sort();

    it('writes the events of the sessions in progress in the window they happen in', () => {
      const batches = runInBatches(from, END, 1000, generate('windows'));
      // Sessions that started before the run count too, and events past the maximum duration don't
      const firstIndex = Math.floor((2 * (from - MAX_DURATION)) / MINUTE) - 1;
      const expected = Array.from({ length: 2 * 16 }, (_, i) => firstIndex + i).flatMap((index) =>
        OFFSETS.filter((offset) => offset < MAX_DURATION)
          .map((offset) => startOf(index) + offset)
          .filter((time) => time >= from && time < END)
          .map((time) => `${index}@${time}`)
      );

      expect(outsideTheirBatch(batches)).toEqual([]);
      expect(describeDocs(docsOf(batches))).toEqual(expected.sort());
    });

    it('writes the same events however the run is split, and when it starts over', () => {
      const whole = docsOf(runInBatches(from, END, END - from, generate('split')));
      const live = docsOf(runInBatches(from, END, 1000, generate('split')));
      // A batch that doesn't follow the last one written, like the first of a worker, starts over
      const restartAt = from + 5 * MINUTE + 500;
      const restarted = runInBatches(restartAt, END, 7_300, generate('split'));

      expect(describeDocs(live)).toEqual(describeDocs(whole));
      expect(outsideTheirBatch(restarted)).toEqual([]);
      expect(describeDocs(docsOf(restarted))).toEqual(
        describeDocs(whole.filter((doc) => timeOf(doc) >= restartAt))
      );
    });

    it('writes every event in the window of its release time, when one is given', () => {
      const releaseDelay = 45_000;
      const batches = runInBatches(from, END, 1000, (timeRange) => [
        generateOngoingPerMinute(timeRange, 2, {
          store,
          key: 'release',
          maxDuration: MAX_DURATION,
          create: ({ time, index }) =>
            OFFSETS.map(
              (offset) =>
                new Serializable<EdotBrowserDocument>({
                  '@timestamp': time + offset,
                  event_name: String(index),
                })
            ),
          releaseTime: (event) => getTimestamp(event) + releaseDelay,
        }),
      ]);

      batches.forEach(({ from: batchFrom, to: batchTo, docs }) =>
        docs.forEach((doc) => {
          expect(timeOf(doc) + releaseDelay).toBeGreaterThanOrEqual(batchFrom);
          expect(timeOf(doc) + releaseDelay).toBeLessThan(batchTo);
        })
      );
      expect(docsOf(batches).length).toBeGreaterThan(0);
    });

    it('creates each session once while the batches follow each other', () => {
      const created: number[] = [];
      runInBatches(from, END, 1000, generate('once', created));

      // The sessions started within the maximum duration before the run, one more, and the run's own
      expect(created).toHaveLength(2 * 15 + 1);
      expect(new Set(created).size).toBe(created.length);
    });
  });

  describe('generateEdotBrowserSessions', () => {
    const generate =
      (scenarioOpts: Record<string, unknown>, from: number) => (timeRange: Timerange) =>
        generateEdotBrowserSessions(timeRange, {
          ...parseDigitalExperienceScenarioOpts(
            { seed: 'ongoing-sessions', ...scenarioOpts },
            from
          ),
          environment: 'test',
          from,
        });
    const sessionIdOf = (doc: EdotBrowserDocument) => doc.attributes?.['session.id'];

    it('is off unless asked', () => {
      expect(parseDigitalExperienceScenarioOpts(undefined, END).ongoingSessions).toBe(false);
      expect(
        parseDigitalExperienceScenarioOpts({ ongoingSessions: 'true' }, END).ongoingSessions
      ).toBe(true);
      expect(() =>
        parseDigitalExperienceScenarioOpts({ ongoingSessions: 'sometimes' }, END)
      ).toThrow('ongoingSessions must be true or false');
    });

    it('writes long sessions over many minutes of live mode, instead of whole when they end', () => {
      const from = END - 30 * MINUTE;
      const minutesWrittenIn = (ongoingSessions: boolean) => {
        const batches = runInBatches(
          from,
          END,
          MINUTE,
          generate({ sessionLength: 'long', ongoingSessions, scale: 0.2 }, from)
        );
        const minutes = new Map<unknown, Set<number>>();
        batches.forEach(({ docs }, minute) =>
          docs.forEach((doc) => {
            const sessionId = sessionIdOf(doc);
            if (sessionId) {
              minutes.set(sessionId, (minutes.get(sessionId) ?? new Set()).add(minute));
            }
          })
        );
        return {
          batches,
          counts: [...minutes.values()].map(({ size }) => size).sort((a, b) => a - b),
        };
      };
      const ending = minutesWrittenIn(false);
      const ongoing = minutesWrittenIn(true);

      expect(ending.counts.length).toBeGreaterThan(0);
      expect(Math.max(...ending.counts)).toBe(1);
      expect(outsideTheirBatch(ongoing.batches)).toEqual([]);
      expect(ongoing.counts[Math.floor(ongoing.counts.length / 2)]).toBeGreaterThan(5);
      expect(Math.max(...ongoing.counts)).toBeGreaterThanOrEqual(20);
    });

    it('moves every session to start when it ended without the option, with all of its events', () => {
      const from = END - 5 * HOUR;
      const timesBySession = (ongoingSessions: boolean) => {
        const docs = docsOf(
          runInBatches(from, END, END - from, generate({ ongoingSessions, scale: 0.1 }, from))
        );
        const times = new Map<unknown, number[]>();
        docs.forEach((doc) => {
          const sessionId = sessionIdOf(doc);
          if (sessionId) {
            times.set(sessionId, [...(times.get(sessionId) ?? []), timeOf(doc)]);
          }
        });
        times.forEach((sessionTimes) => sessionTimes.sort((a, b) => a - b));
        return times;
      };
      const ending = timesBySession(false);
      const starting = timesBySession(true);
      // A request fails by its own time, so a session moved into or out of an outage of its app
      // does something else there: those are left out
      const incidentUrls = DIGITAL_EXPERIENCE_APPS.flatMap(({ incident }) => incident?.url ?? []);
      const hitOutage = new Set(
        [false, true].flatMap((ongoingSessions) =>
          docsOf(
            runInBatches(from, END, END - from, generate({ ongoingSessions, scale: 0.1 }, from))
          )
            .filter(
              (doc) =>
                incidentUrls.includes(String(doc.attributes?.['url.full'])) &&
                Number(doc.attributes?.['http.response.status_code']) >= 500
            )
            .map(sessionIdOf)
        )
      );
      // Typical sessions run for less than 2 hours: those of the middle hour are whole in both runs
      const whole = [...ending].filter(
        ([sessionId, times]) =>
          !hitOutage.has(sessionId) &&
          times[times.length - 1] >= from + 2 * HOUR &&
          (starting.get(sessionId)?.[0] ?? END) < END - 2 * HOUR
      );

      expect(whole.length).toBeGreaterThan(50);
      whole.forEach(([sessionId, times]) => {
        const moved = starting.get(sessionId) ?? [];
        expect(moved).toEqual(times.map((time) => time + moved[0] - times[0]));
      });
    });
  });
});

describe('digital experience realism', () => {
  const generateWith = (
    opts: Record<string, unknown>,
    timeRange: Timerange = timerange(at(0), at(3600))
  ) =>
    generateEdotBrowserSessions(timeRange, {
      ...parseDigitalExperienceScenarioOpts({ seed: 'realism', geo: false, ...opts }, FROM),
      environment: 'test',
      from: timeRange.from.getTime(),
      to: timeRange.to.getTime(),
    }).flatMap((generator) =>
      Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
    );
  const serviceOf = (doc: EdotBrowserDocument) => doc.resource?.attributes?.['service.name'];
  const versionOf = (doc: EdotBrowserDocument) => doc.resource?.attributes?.['service.version'];
  const userAgentOf = (doc: EdotBrowserDocument) =>
    String(doc.resource?.attributes?.['user_agent.original']);
  const eventName = (doc: EdotBrowserDocument) =>
    'event_name' in doc ? doc.event_name : undefined;
  const attr = (doc: EdotBrowserDocument, key: string) => doc.attributes?.[key];
  const isBot = (doc: EdotBrowserDocument) =>
    /Googlebot|HeadlessChrome/.test(userAgentOf(doc)) ||
    (doc.resource?.attributes?.['browser.platform'] === 'Linux' &&
      doc.resource?.attributes?.['browser.name'] === 'Chrome');
  const median = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const bySession = (docs: EdotBrowserDocument[]) => {
    const sessions = new Map<unknown, EdotBrowserDocument[]>();
    docs.forEach((doc) => {
      const sessionId = attr(doc, 'session.id');
      if (sessionId !== undefined) {
        sessions.set(sessionId, [...(sessions.get(sessionId) ?? []), doc]);
      }
    });
    return sessions;
  };
  const pathOf = (doc: EdotBrowserDocument) => new URL(String(attr(doc, 'url.full'))).pathname;
  const byTime = (a: EdotBrowserDocument, b: EdotBrowserDocument) =>
    Number(a['@timestamp']) - Number(b['@timestamp']);

  const hour = generateWith({ includeRawAttribution: true });
  const realUsers = hour.filter((doc) => !isBot(doc));

  describe('journeys', () => {
    const checkout = realUsers.filter((doc) => serviceOf(doc) === 'checkout-web');
    const journey = ['/checkout/shipping', '/checkout/payment', '/checkout/confirmation'];
    const pagesOf = (docs: EdotBrowserDocument[]) =>
      docs
        .filter((doc) => eventName(doc) === 'browser.navigation')
        .sort(byTime)
        .map(pathOf);

    it('goes through the checkout steps in order, each page view one step further', () => {
      // Sessions that start in the run, whose first page view is there
      const sessions = Array.from(bySession(checkout).values())
        .filter((docs) => docs.some((doc) => eventName(doc) === 'session.start'))
        .map(pagesOf);
      expect(sessions.length).toBeGreaterThan(50);
      // A session that came back to the tab starts the journey over in its second visit
      sessions.forEach((pages) =>
        pages.forEach((path, index) =>
          expect(
            path === journey[0] || path === journey[journey.indexOf(pages[index - 1]) + 1]
          ).toBe(true)
        )
      );
      // Some buyers stop on each step, and many pay
      const reached = (step: string) => sessions.filter((pages) => pages.includes(step)).length;
      expect(reached(journey[2])).toBeGreaterThan(0);
      expect(reached(journey[2])).toBeLessThan(reached(journey[1]));
      expect(reached(journey[1])).toBeLessThan(reached(journey[0]));
    });

    it('never reaches the payment step when continuing to it keeps throwing', () => {
      const blocked = Array.from(bySession(checkout).values()).filter((docs) =>
        docs.some(
          (doc) =>
            eventName(doc) === 'exception' &&
            /postalCode/.test(String(attr(doc, 'exception.message')))
        )
      );
      expect(blocked.length).toBeGreaterThan(0);
      blocked.forEach((docs) => {
        const firstError = docs
          .filter(
            (doc) =>
              eventName(doc) === 'exception' &&
              /postalCode/.test(String(attr(doc, 'exception.message')))
          )
          .sort(byTime)[0];
        expect(
          docs.some(
            (doc) =>
              eventName(doc) === 'browser.navigation' &&
              pathOf(doc) === journey[1] &&
              Number(doc['@timestamp']) > Number(firstError['@timestamp'])
          )
        ).toBe(false);
      });
    });
  });

  describe('web vital attribution', () => {
    const vitals = (name: string, serviceName?: string) =>
      realUsers.filter(
        (doc) =>
          eventName(doc) === 'browser.web_vital' &&
          attr(doc, 'browser.web_vital.name') === name &&
          (serviceName === undefined || serviceOf(doc) === serviceName)
      );
    const attributionOf = (doc: EdotBrowserDocument) =>
      JSON.parse(String((doc as OtelLogDocument).body?.text)) as Record<string, unknown>;

    it('splits every LCP into phases that add up to it', () => {
      const lcp = vitals('lcp');
      expect(lcp.length).toBeGreaterThan(100);
      lcp.forEach((doc) => {
        const { timeToFirstByte, resourceLoadDelay, resourceLoadDuration, elementRenderDelay } =
          attributionOf(doc) as Record<string, number>;
        [resourceLoadDelay, resourceLoadDuration, elementRenderDelay].forEach((phase) =>
          expect(phase).toBeGreaterThanOrEqual(0)
        );
        expect(
          timeToFirstByte + resourceLoadDelay + resourceLoadDuration + elementRenderDelay
        ).toBeCloseTo(Number(attr(doc, 'browser.web_vital.value')), 0);
      });
    });

    it('shows a late lead image as resource load delay, and names the image', () => {
      const delays = (route: string) =>
        vitals('lcp', 'media-portal-web')
          .filter((doc) => attr(doc, 'url.template') === route)
          .map(attributionOf)
          .filter(({ url }) => url !== undefined)
          .map(({ resourceLoadDelay }) => Number(resourceLoadDelay));
      const front = delays('/');
      const article = delays('/articles/{year}/{month}/{slug}');
      expect(front.length).toBeGreaterThan(5);
      expect(article.length).toBeGreaterThan(5);
      expect(median(front)).toBeGreaterThan(median(article) * 3);
      expect(
        vitals('lcp', 'media-portal-web')
          .filter((doc) => attr(doc, 'url.template') === '/')
          .map(attributionOf)
          .some(({ url }) => String(url).endsWith('/images/front/lead-story.jpg'))
      ).toBe(true);
    });

    it('attributes INP to an element the user clicked, slowest on heavy handlers', () => {
      const inp = vitals('inp');
      expect(inp.length).toBeGreaterThan(50);
      const selectors = new Set(
        realUsers
          .filter((doc) => eventName(doc) === 'browser.user_action.click')
          .map((doc) => attr(doc, 'browser.css_selector'))
      );
      inp.forEach((doc) => {
        const attribution = attributionOf(doc);
        expect(selectors.has(attribution.interactionTarget)).toBe(true);
        const { inputDelay, processingDuration, presentationDelay } = attribution as Record<
          string,
          number
        >;
        expect(inputDelay + processingDuration + presentationDelay).toBeCloseTo(
          Number(attr(doc, 'browser.web_vital.value')),
          0
        );
      });
      const support = vitals('inp', 'support-center-web');
      const valueOf = (doc: EdotBrowserDocument) => Number(attr(doc, 'browser.web_vital.value'));
      const editor = support.filter(
        (doc) => attributionOf(doc).interactionTarget === '#ticket-description'
      );
      const others = support.filter(
        (doc) => attributionOf(doc).interactionTarget !== '#ticket-description'
      );
      expect(editor.length).toBeGreaterThan(3);
      expect(median(editor.map(valueOf))).toBeGreaterThan(median(others.map(valueOf)) * 1.3);
      expect(attributionOf(editor[0]).interactionType).toBe('keyboard');
    });

    it("names the page's own element that shifts the most", () => {
      expect(
        vitals('cls', 'media-portal-web')
          .map(attributionOf)
          .some(({ largestShiftTarget }) => String(largestShiftTarget).startsWith('div.ad-slot'))
      ).toBe(true);
    });
  });

  describe('feature flags', () => {
    const evaluations = realUsers.filter((doc) => eventName(doc) === 'feature_flag.evaluation');
    const variantOf = (docs: EdotBrowserDocument[], key: string) =>
      docs.find(
        (doc) =>
          eventName(doc) === 'feature_flag.evaluation' && attr(doc, 'feature_flag.key') === key
      )?.attributes?.['feature_flag.result.variant'];

    it('evaluates the flags of the apps on every full page load, with their session', () => {
      const keys = new Set(evaluations.map((doc) => attr(doc, 'feature_flag.key')));
      expect(keys).toEqual(
        new Set([
          'recommendations-ml-ranking',
          'checkout-button-color',
          'express-checkout',
          'hero-image-priority',
          'smart-reply-suggestions',
          'pricing-page-layout',
        ])
      );
      evaluations.forEach((doc) => {
        expect(attr(doc, 'session.id')).toBeDefined();
        expect(attr(doc, 'feature_flag.provider.name')).toBeDefined();
        expect(attr(doc, 'feature_flag.result.reason')).toBe('split');
      });
      const loads = realUsers.filter(
        (doc) =>
          serviceOf(doc) === 'media-portal-web' && eventName(doc) === 'browser.navigation_timing'
      ).length;
      expect(
        evaluations.filter((doc) => attr(doc, 'feature_flag.key') === 'hero-image-priority').length
      ).toBe(loads);
    });

    it('keeps the variants of a signed-in user across sessions', () => {
      const variants = new Map<string, unknown>();
      evaluations
        .filter((doc) => attr(doc, 'user.id') !== undefined)
        .forEach((doc) => {
          const key = `${serviceOf(doc)}:${attr(doc, 'user.id')}:${attr(doc, 'feature_flag.key')}`;
          expect(variants.get(key) ?? attr(doc, 'feature_flag.result.variant')).toBe(
            attr(doc, 'feature_flag.result.variant')
          );
          variants.set(key, attr(doc, 'feature_flag.result.variant'));
        });
      expect(variants.size).toBeGreaterThan(20);
    });

    it('gives the sessions of a variant what it changes', () => {
      const checkoutSessions = Array.from(
        bySession(realUsers.filter((doc) => serviceOf(doc) === 'checkout-web')).values()
      );
      const walletErrors = (variant: string) =>
        checkoutSessions
          .filter((docs) => variantOf(docs, 'express-checkout') === variant)
          .filter((docs) => docs.some((doc) => attr(doc, 'exception.type') === 'WalletSdkError'))
          .length;
      expect(walletErrors('on')).toBeGreaterThan(0);
      expect(walletErrors('off')).toBe(0);

      const mediaSessions = Array.from(
        bySession(realUsers.filter((doc) => serviceOf(doc) === 'media-portal-web')).values()
      );
      const lcpOf = (variant: string) =>
        mediaSessions
          .filter((docs) => variantOf(docs, 'hero-image-priority') === variant)
          .flatMap((docs) =>
            docs.filter(
              (doc) =>
                eventName(doc) === 'browser.web_vital' &&
                attr(doc, 'browser.web_vital.name') === 'lcp'
            )
          )
          .map((doc) => Number(attr(doc, 'browser.web_vital.value')));
      expect(median(lcpOf('high'))).toBeLessThan(median(lcpOf('control')) * 0.9);
    });

    it('evaluates no flag, and changes nothing, with the option off', () => {
      const withoutFlags = generateWith(
        { featureFlags: false, bots: false },
        timerange(at(0), at(600))
      );
      expect(withoutFlags.some((doc) => eventName(doc) === 'feature_flag.evaluation')).toBe(false);
      expect(withoutFlags.some((doc) => attr(doc, 'exception.type') === 'WalletSdkError')).toBe(
        false
      );
    });
  });

  describe('bots', () => {
    const withGeo = generateWith({ geo: true }, timerange(at(0), at(1800)));
    const bots = withGeo.filter(isBot);

    it('adds crawlers, headless browsers and AI agents from data centers', () => {
      expect(bots.some((doc) => userAgentOf(doc).includes('Googlebot'))).toBe(true);
      expect(bots.some((doc) => userAgentOf(doc).includes('HeadlessChrome'))).toBe(true);
      expect(bots.some((doc) => doc.resource?.attributes?.['browser.name'] === 'Chrome')).toBe(
        true
      );
      const cities = new Set(bots.map((doc) => attr(doc, 'client.geo.city_name')));
      expect(
        [...cities].every((city) =>
          [
            'Ashburn',
            'Council Bluffs',
            'The Dalles',
            'Boardman',
            'Dublin',
            'Frankfurt am Main',
          ].includes(String(city))
        )
      ).toBe(true);
    });

    it('behaves like a bot: no user, no flags, and crawlers click nothing', () => {
      expect(bots.some((doc) => attr(doc, 'user.id') !== undefined)).toBe(false);
      expect(bots.some((doc) => eventName(doc) === 'feature_flag.evaluation')).toBe(false);
      expect(
        bots.some(
          (doc) =>
            /Googlebot|HeadlessChrome/.test(userAgentOf(doc)) &&
            eventName(doc) === 'browser.user_action.click'
        )
      ).toBe(false);
      // A new session on every visit, of a few short page views
      Array.from(bySession(bots).values()).forEach((docs) =>
        expect(
          docs.filter((doc) => eventName(doc) === 'browser.navigation').length
        ).toBeLessThanOrEqual(6)
      );
    });

    it('leaves them out with the option off', () => {
      expect(generateWith({ bots: false }, timerange(at(0), at(600))).some(isBot)).toBe(false);
    });
  });

  describe('deploys', () => {
    const deployAt = deployTimeOf(FROM, FROM + 3_600_000);
    const storefront = realUsers.filter(
      (doc) => serviceOf(doc) === 'storefront-web' && eventName(doc) === 'browser.navigation_timing'
    );

    it('deploys the new release halfway through the run, after which it takes most sessions', () => {
      const newRelease = storefront.filter((doc) => versionOf(doc) === '4.14.0');
      expect(newRelease.length).toBeGreaterThan(20);
      // Sessions are placed by the time they end at, so a few page loads start just before it
      newRelease.forEach((doc) =>
        expect(Number(doc['@timestamp'])).toBeGreaterThan(deployAt - 30 * 60_000)
      );
      const after = storefront.filter((doc) => Number(doc['@timestamp']) > deployAt + 10 * 60_000);
      expect(after.filter((doc) => versionOf(doc) === '4.14.0').length).toBeGreaterThan(
        after.length * 0.6
      );
    });

    it('brings a new error with the release', () => {
      const suggestionErrors = realUsers.filter(
        (doc) =>
          eventName(doc) === 'exception' &&
          /thumbnailUrl/.test(String(attr(doc, 'exception.message')))
      );
      expect(suggestionErrors.length).toBeGreaterThan(0);
      suggestionErrors.forEach((doc) => expect(versionOf(doc)).toBe('4.14.0'));
    });

    it('keeps the releases of before the deploy with the option off', () => {
      expect(
        generateWith({ deploys: false, bots: false }).some((doc) => versionOf(doc) === '4.14.0')
      ).toBe(false);
    });
  });

  describe('incidents', () => {
    const MINUTE = 60_000;
    /** The first window of a spike or drop after FROM, scanned minute by minute. */
    const firstWindow = (isOn: (time: number) => boolean) => {
      let start = FROM;
      while (!isOn(start)) {
        start += MINUTE;
      }
      let end = start;
      while (isOn(end)) {
        end += MINUTE;
      }
      return { start, end };
    };

    it("escalates the payment script's error during its spike", () => {
      const checkout = DIGITAL_EXPERIENCE_APPS.find(
        ({ serviceName }) => serviceName === 'checkout-web'
      );
      const spike = checkout?.errorSpike;
      expect(spike).toBeDefined();
      const { start, end } = firstWindow((time) =>
        errorSpikeAt('realism', 'checkout-web', spike!, time)
      );
      const docs = generateWith(
        { bots: false },
        timerange(new Date(start - 60 * MINUTE), new Date(end + 60 * MINUTE))
      );
      const mountErrors = docs.filter(
        (doc) =>
          eventName(doc) === 'exception' && /'mount'/.test(String(attr(doc, 'exception.message')))
      );
      const perMinute = (from: number, to: number) =>
        mountErrors.filter((doc) => {
          const time = Number(doc['@timestamp']);
          return time >= from && time < to;
        }).length /
        ((to - from) / MINUTE);
      expect(perMinute(start + 5 * MINUTE, end)).toBeGreaterThan(
        5 * perMinute(start - 60 * MINUTE, start - 10 * MINUTE)
      );
    });

    it('drops most sessions of the app during its traffic drop', () => {
      const media = DIGITAL_EXPERIENCE_APPS.find(
        ({ serviceName }) => serviceName === 'media-portal-web'
      );
      const drop = media?.trafficDrop;
      expect(drop).toBeDefined();
      const { start, end } = firstWindow((time) =>
        trafficDropAt('realism', 'media-portal-web', drop!, time)
      );
      const docs = generateWith(
        { bots: false },
        timerange(new Date(start - 60 * MINUTE), new Date(end + 30 * MINUTE))
      );
      const sessionsEnding = (from: number, to: number) =>
        new Set(
          docs
            .filter((doc) => serviceOf(doc) === 'media-portal-web')
            .filter((doc) => {
              const time = Number(doc['@timestamp']);
              return time >= from && time < to;
            })
            .map((doc) => attr(doc, 'session.id'))
        ).size /
        ((to - from) / MINUTE);
      // Sessions that started before the drop still end during it, so compare its second half
      expect(sessionsEnding((start + end) / 2, end)).toBeLessThan(
        0.6 * sessionsEnding(start - 60 * MINUTE, start - 10 * MINUTE)
      );
    });
  });

  describe('session sampling', () => {
    const tenMinutes = timerange(at(0), at(600));
    const sessionsOf = (docs: EdotBrowserDocument[]) =>
      new Set(docs.map((doc) => attr(doc, 'session.id')).filter(Boolean));

    it('keeps a share of the sessions, which carry the rate', () => {
      const all = generateWith({ bots: false }, tenMinutes);
      const sampled = generateWith({ bots: false, sessionSampleRate: 0.5 }, tenMinutes);
      const allIds = sessionsOf(all);
      const sampledIds = sessionsOf(sampled);
      expect(sampledIds.size).toBeGreaterThan(allIds.size * 0.35);
      expect(sampledIds.size).toBeLessThan(allIds.size * 0.65);
      sampledIds.forEach((id) => expect(allIds.has(id)).toBe(true));
      sampled
        .filter((doc) => attr(doc, 'session.id') !== undefined)
        .forEach((doc) => expect(attr(doc, 'session.sampling_rate')).toBe(0.5));
      expect(all.some((doc) => attr(doc, 'session.sampling_rate') !== undefined)).toBe(false);
    });

    it('keeps bots as they are, only fewer of them', () => {
      const botOf = (doc: EdotBrowserDocument) =>
        `${attr(doc, 'session.id')}|${userAgentOf(doc)}|${attr(doc, 'client.geo.city_name')}`;
      const allBots = new Set(generateWith({ geo: true }, tenMinutes).filter(isBot).map(botOf));
      const sampledBots = new Set(
        generateWith({ geo: true, sessionSampleRate: 0.5 }, tenMinutes).filter(isBot).map(botOf)
      );
      expect(sampledBots.size).toBeGreaterThan(0);
      expect(sampledBots.size).toBeLessThan(allBots.size);
      sampledBots.forEach((bot) => expect(allBots.has(bot)).toBe(true));
    });
  });
});
