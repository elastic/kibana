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
import { CHECKOUT_JOURNEYS, pickCheckoutJourney } from './digital_experience_checkout_journeys';

describe('checkout journeys', () => {
  it('weights add up to 100 so that a weight is a share of the sessions', () => {
    expect(CHECKOUT_JOURNEYS.reduce((sum, { weight }) => sum + weight, 0)).toBe(100);
  });

  it('resolves the product route to one product page and keeps the other pages', () => {
    const sequence = [0.0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
    let i = 0;
    const journey = pickCheckoutJourney(() => sequence[i++ % sequence.length]);
    expect(journey[0]).toBe('/');
    expect(journey[1]).toMatch(/^\/products\/[a-z-]+$/);
  });

  it('is the same journey for the same draws', () => {
    expect(pickCheckoutJourney(() => 0.42)).toEqual(pickCheckoutJourney(() => 0.42));
  });

  it('loses the most sessions at the payment step', () => {
    const reaches = (route: string) =>
      CHECKOUT_JOURNEYS.filter(({ routes }) => routes.includes(route)).reduce(
        (sum, { weight }) => sum + weight,
        0
      );
    const drops = ['/', '/products/{name}', '/cart', '/checkout/shipping', '/checkout/payment'].map(
      (route, index, all) => {
        const next = all[index + 1] ?? '/checkout/confirmation';
        const stayedPast = CHECKOUT_JOURNEYS.filter(
          ({ routes }) => routes.includes(route) && routes.includes(next)
        ).reduce((sum, { weight }) => sum + weight, 0);
        return reaches(route) - stayedPast;
      }
    );
    expect(Math.max(...drops)).toBe(drops[drops.length - 1]);
  });
});

describe('checkout-web sessions', () => {
  const range = timerange(
    new Date('2026-10-16T12:00:00.000Z'),
    new Date('2026-10-16T13:00:00.000Z')
  );
  const from = range.from.getTime();
  const docs = generateEdotBrowserSessions(range, {
    ...parseDigitalExperienceScenarioOpts({ seed: 'journeys-test', scale: 0.5 }, from),
    environment: 'test',
    from,
  }).flatMap((generator) =>
    Array.from(generator).flatMap((event): EdotBrowserDocument[] => event.serialize())
  );
  const pagesBySession = new Map<string, string[]>();
  // A session that began before the run has lost its first pages
  const startedInRun = new Set(
    docs
      .filter((doc) => 'event_name' in doc && doc.event_name === 'session.start')
      .map((doc) => String(doc.attributes?.['session.id']))
  );
  docs
    .filter(
      (doc) =>
        'event_name' in doc &&
        doc.event_name === 'browser.navigation' &&
        doc.resource?.attributes?.['service.name'] === 'checkout-web' &&
        startedInRun.has(String(doc.attributes?.['session.id']))
    )
    .sort((a, b) => Number(a['@timestamp']) - Number(b['@timestamp']))
    .forEach((doc) => {
      const id = String(doc.attributes?.['session.id']);
      pagesBySession.set(id, [...(pagesBySession.get(id) ?? []), String(doc.attributes?.['url.template'])]);
    });
  const journeys = [...pagesBySession.values()];

  it('start on the home page or on a product page', () => {
    expect(journeys.length).toBeGreaterThan(20);
    journeys.forEach(([first]) => expect(['/', '/products/{name}']).toContain(first));
  });

  it('walk the funnel in order, so that each step has a share of the one before', () => {
    const reached = (route: string) => journeys.filter((pages) => pages.includes(route)).length;
    const funnel = ['/', '/products/{name}', '/cart', '/checkout/shipping', '/checkout/payment', '/checkout/confirmation'];
    const counts = funnel.map(reached);
    counts.slice(1).forEach((count, index) => expect(count).toBeLessThan(counts[index] + 1));
    expect(counts[counts.length - 1]).toBeGreaterThan(0);
    // Most sessions that reach the payment page leave it
    expect(counts[5] / counts[4]).toBeLessThan(0.7);
  });
});
