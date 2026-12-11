/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { timerange, type EdotBrowserDocument } from '@kbn/synthtrace-client';
import {
  generateEdotBrowserSessions,
  parseDigitalExperienceScenarioOpts,
} from './digital_experience_apps';
import { HERO_SCRIPT, HERO_SESSION_ID, HERO_USER } from './digital_experience_hero';

const range = timerange(new Date('2026-10-16T12:00:00.000Z'), new Date('2026-10-16T13:00:00.000Z'));
const FROM = range.from.getTime();

const generate = (heroSession: boolean) =>
  generateEdotBrowserSessions(range, {
    ...parseDigitalExperienceScenarioOpts(
      { heroSession, replaySize: 'light', seed: 'hero-test', scale: 0.01 },
      FROM
    ),
    environment: 'test',
    from: FROM,
  }).flatMap((generator) =>
    Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
  );

const attribute = (doc: EdotBrowserDocument, key: string) => doc.attributes?.[key];
const eventName = (doc: EdotBrowserDocument) => ('event_name' in doc ? doc.event_name : undefined);

describe('hero session', () => {
  const docs = generate(true);
  const hero = docs.filter((doc) => attribute(doc, 'session.id') === HERO_SESSION_ID);
  const byTime = (a: EdotBrowserDocument, b: EdotBrowserDocument) =>
    Number(a['@timestamp']) - Number(b['@timestamp']);
  const logs = (name: string) => hero.filter((doc) => eventName(doc) === name).sort(byTime);

  it('is written once when the run is split in windows', () => {
    const middle = new Date(range.from.getTime() + 30 * 60_000);
    const windows = [timerange(range.from, middle), timerange(middle, range.to)];
    const sessionStarts = windows.flatMap((window) =>
      generateEdotBrowserSessions(window, {
        ...parseDigitalExperienceScenarioOpts(
          { heroSession: true, replaySize: 'light', seed: 'hero-test', scale: 0.01 },
          FROM
        ),
        environment: 'test',
        from: FROM,
      })
        .flatMap((generator) =>
          Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
        )
        .filter(
          (doc) =>
            attribute(doc, 'session.id') === HERO_SESSION_ID && eventName(doc) === 'session.start'
        )
    );
    expect(sessionStarts).toHaveLength(1);
  });

  it('is only there with the option', () => {
    expect(
      generate(false).filter((doc) => attribute(doc, 'session.id') === HERO_SESSION_ID)
    ).toHaveLength(0);
    expect(hero.length).toBeGreaterThan(0);
  });

  it('is the same session on every run, apart from its date', () => {
    const shifted = timerange(
      new Date(range.from.getTime() + 3_600_000),
      new Date(range.to.getTime() + 3_600_000)
    );
    const again = generateEdotBrowserSessions(shifted, {
      ...parseDigitalExperienceScenarioOpts(
        { heroSession: true, replaySize: 'light', seed: 'another-seed', scale: 0.01 },
        shifted.from.getTime()
      ),
      environment: 'test',
      from: shifted.from.getTime(),
    })
      .flatMap((generator) =>
        Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
      )
      .filter((doc) => attribute(doc, 'session.id') === HERO_SESSION_ID);
    // The ids of web vitals, the observation times and the replay bodies carry the date
    const story = (documents: EdotBrowserDocument[]) => {
      const sorted = [...documents].sort(byTime);
      const first = Number(sorted[0]['@timestamp']);
      return sorted.map((doc) => [
        Number(doc['@timestamp']) - first,
        eventName(doc),
        attribute(doc, 'browser.css_selector'),
        attribute(doc, 'url.template'),
        attribute(doc, 'http.response.status_code'),
        attribute(doc, 'browser.web_vital.value'),
      ]);
    };
    expect(again).toHaveLength(hero.length);
    expect(story(again)).toEqual(story(hero));
  });

  it('belongs to its user, on checkout-web, with a replay', () => {
    hero.forEach((doc) => {
      expect(attribute(doc, 'user.id')).toEqual(HERO_USER.id);
      expect(doc.resource?.attributes?.['service.name']).toEqual('checkout-web');
    });
    expect(
      hero.filter((doc) => eventName(doc) === 'elastic.replay.event').length
    ).toBeGreaterThan(HERO_SCRIPT.length);
  });

  it('visits the pages of the story in order', () => {
    expect(
      logs('browser.navigation_timing').map((doc) => doc.attributes?.['url.full'])
    ).toEqual(HERO_SCRIPT.map(({ path }) => `https://checkout.example-store.com${path}`));
  });

  it('has one poor LCP, on the product page', () => {
    const lcps = logs('browser.web_vital').filter(
      (doc) => attribute(doc, 'browser.web_vital.name') === 'lcp'
    );
    const poor = lcps.filter((doc) => attribute(doc, 'browser.web_vital.rating') === 'poor');
    expect(poor).toHaveLength(1);
    expect(attribute(poor[0], 'url.template')).toEqual('/products/{name}');
  });

  it('tells its click story on elements of the replay layouts', () => {
    const frustrations = hero
      .filter((doc) => String(eventName(doc)).startsWith('elastic.frustration.'))
      .sort(byTime)
      .map((doc) => [eventName(doc), attribute(doc, 'browser.css_selector')]);
    expect(frustrations).toEqual([
      ['elastic.frustration.dead_click', 'div.accepted-cards > img:nth-child(1)'],
      ['elastic.frustration.error_click', '#apply-promo'],
      ['elastic.frustration.rage_click', '#pay-now'],
      ['elastic.frustration.error_click', '#pay-now'],
    ]);
    const payNow = logs('browser.user_action.click').filter(
      (doc) => attribute(doc, 'browser.css_selector') === '#pay-now'
    );
    // Five clicks in a rage click, then the one that works
    expect(payNow).toHaveLength(6);
    expect(logs('browser.user_action.click')).toHaveLength(
      HERO_SCRIPT.flatMap(({ clicks = [] }) => clicks.map(({ burst = 1 }) => burst)).reduce(
        (sum, count) => sum + count,
        0
      )
    );
  });

  it('has a failed payment request, then a successful one, and an exception per failure', () => {
    const payments = hero
      .filter((doc) => 'name' in doc && String(attribute(doc, 'url.full')).endsWith('/api/payment'))
      .sort(byTime)
      .map((doc) => attribute(doc, 'http.response.status_code'));
    expect(payments.length).toBeGreaterThanOrEqual(2);
    expect(Number(payments[0])).toBeGreaterThanOrEqual(500);
    expect(Number(payments[payments.length - 1])).toBeLessThan(400);
    expect(logs('exception').length).toBeGreaterThanOrEqual(2);
  });

  it('annotates its replay at the rage click burst, the failed payment and the successful one', () => {
    const annotations = hero
      .filter(
        (doc) =>
          eventName(doc) === 'elastic.replay.event' &&
          attribute(doc, 'elastic.replay.event.type') === 8
      )
      .sort(byTime)
      .map((doc) => {
        const body = 'body' in doc ? doc.body?.text : undefined;
        return { time: Number(doc['@timestamp']), data: JSON.parse(String(body)).data };
      });
    expect(annotations.map(({ data }) => data)).toEqual([
      { type: 'timelineMarker', text: 'Rage click on Pay now' },
      { type: 'caption', text: expect.stringMatching(/^Payment API returned 5\d\d$/) },
      { type: 'caption', text: null },
      { type: 'timelineMarker', text: 'Payment succeeded' },
    ]);
    const [burst, failure, , success] = annotations.map(({ time }) => time);
    const rageClick = logs('elastic.frustration.rage_click')[0];
    expect(burst).toBeLessThanOrEqual(Number(rageClick['@timestamp']));
    expect(failure).toBeGreaterThanOrEqual(burst);
    expect(success).toBeGreaterThan(failure);
  });

  it('keeps the other sessions as they were', () => {
    const others = (documents: EdotBrowserDocument[]) =>
      documents.filter((doc) => attribute(doc, 'session.id') !== HERO_SESSION_ID);
    expect(others(docs)).toEqual(others(generate(false)));
  });
});
