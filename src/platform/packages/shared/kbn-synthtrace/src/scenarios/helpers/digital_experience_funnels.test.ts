/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { timerange, type EdotBrowserDocument, type OtelLogDocument } from '@kbn/synthtrace-client';
import {
  FUNNEL_EXPECTED_COUNTS,
  FUNNEL_POPULATION,
  FUNNEL_SERVICE_NAME,
  generateFunnelEvents,
} from './digital_experience_funnels';

const range = timerange(new Date('2026-10-16T06:00:00.000Z'), new Date('2026-10-16T12:00:00.000Z'));

const isLog = (doc: EdotBrowserDocument): doc is OtelLogDocument => 'event_name' in doc;

const collect = (): OtelLogDocument[] =>
  Array.from(generateFunnelEvents(range))
    .flatMap((event) => event.serialize())
    .filter(isLog);

interface Event {
  time: number;
  step: string;
  session: string;
  person: string;
  account: string;
}

/** The step of the funnel an event is, or none, read the way a funnel query reads it. */
const stepOf = (doc: OtelLogDocument): string | undefined => {
  const attributes = doc.attributes ?? {};
  const name = doc.event_name;
  if (name === 'browser.navigation') {
    const path = new URL(String(attributes['url.full'])).pathname;
    return `page:${path}`;
  }
  if (name === 'browser.user_action.click') {
    return `click:${String(attributes['browser.user_action.name'])}`;
  }
  return name?.startsWith('action.') ? name : undefined;
};

const events = (): Event[] =>
  collect().flatMap((doc) => {
    const step = stepOf(doc);
    const attributes = doc.attributes ?? {};
    if (!step) {
      return [];
    }
    const session = String(attributes['session.id']);
    return [
      {
        time: Number(new Date(doc['@timestamp'] as string | number)),
        step,
        session,
        person: String(attributes['user.id'] ?? session),
        account: String(attributes['elastic.attributes.account']),
      },
    ];
  });

/** How many of `parts` did every step in order, each after the previous, by the first match. */
const funnel = (all: Event[], steps: string[], part: (event: Event) => string): number[] => {
  const byPart = new Map<string, Event[]>();
  for (const event of all) {
    byPart.set(part(event), [...(byPart.get(part(event)) ?? []), event]);
  }
  const reached = steps.map(() => 0);
  for (const own of byPart.values()) {
    let after = -Infinity;
    for (let i = 0; i < steps.length; i++) {
      const hits = own.filter((e) => e.step === steps[i] && e.time >= after).map((e) => e.time);
      if (hits.length === 0) {
        break;
      }
      after = Math.min(...hits);
      reached[i]++;
    }
  }
  return reached;
};

const CHECKOUT = ['page:/cart', 'click:checkout', 'page:/checkout/payment', 'action.order_placed'];
const SIGN_UP = ['page:/signup', 'click:create-account', 'action.account_created'];

describe('funnel population', () => {
  const all = events();

  it('is the same on every run', () => {
    expect(collect()).toEqual(collect());
  });

  it('is the same population whichever parts of the run are written', () => {
    const run = { from: range.from.getTime(), to: range.to.getTime() };
    const middle = new Date(run.from + 3 * 60 * 60_000);
    const parts = [timerange(range.from, middle), timerange(middle, range.to)].flatMap((part) =>
      Array.from(generateFunnelEvents(part, run)).flatMap((event) => event.serialize())
    );
    expect(parts).toHaveLength(collect().length);
    expect(new Set(parts.map((doc) => JSON.stringify(doc)))).toEqual(
      new Set(collect().map((doc) => JSON.stringify(doc)))
    );
  });

  it('keeps the sessions and the visitors it says', () => {
    expect(new Set(collect().map((doc) => doc.attributes?.['session.id'])).size).toBe(
      FUNNEL_POPULATION.sessions
    );
  });

  it('writes the app, the click names, the users and the attributes', () => {
    const logs = collect();
    expect(new Set(logs.map((doc) => doc.resource?.attributes?.['service.name']))).toEqual(
      new Set([FUNNEL_SERVICE_NAME])
    );
    const clicks = logs.filter((doc) => doc.event_name === 'browser.user_action.click');
    expect(clicks.length).toBeGreaterThan(0);
    for (const click of clicks) {
      expect(click.attributes?.['browser.user_action.name_source']).toBe('attribute');
    }
    const signedIn = logs.filter((doc) => doc.attributes?.['user.id'] !== undefined);
    expect(signedIn.length).toBeGreaterThan(0);
    for (const doc of signedIn) {
      expect(doc.attributes?.['elastic.user.account']).toMatch(/^acct-\d$/);
      expect(['pro', 'free']).toContain(doc.attributes?.['elastic.user.attributes.plan']);
    }
  });

  it('keeps every event of the population inside the range', () => {
    for (const { time } of all) {
      expect(time).toBeGreaterThanOrEqual(range.from.getTime());
      expect(time).toBeLessThan(range.to.getTime());
    }
  });

  describe('checkout', () => {
    const { bySession, byPersonWithinSession, byPersonAcrossSessions, accountsAcrossSessions } =
      FUNNEL_EXPECTED_COUNTS.checkout;
    const own = all.filter((e) => CHECKOUT.includes(e.step) && /^funnel-[A-H]-/.test(e.session));

    it('counts sessions', () => {
      expect(funnel(own, CHECKOUT, (e) => e.session)).toEqual(bySession);
    });

    it('counts people within a session', () => {
      // Each session of a person is a part of its own; a person is in a step if any of their sessions got there
      const bySessionOfPerson = (steps: string[]) => {
        const reachedBy = steps.map(() => new Set<string>());
        const sessions = new Map<string, Event[]>();
        for (const e of own) {
          sessions.set(e.session, [...(sessions.get(e.session) ?? []), e]);
        }
        for (const [, session] of sessions) {
          const person = session[0].person;
          const reached = funnel(session, steps, (e) => e.session);
          reached.forEach((count, i) => count > 0 && reachedBy[i].add(person));
        }
        return reachedBy.map((people) => people.size);
      };
      expect(bySessionOfPerson(CHECKOUT)).toEqual(byPersonWithinSession);
    });

    it('counts people across sessions', () => {
      expect(funnel(own, CHECKOUT, (e) => e.person)).toEqual(byPersonAcrossSessions);
    });

    it('counts the accounts across sessions', () => {
      expect(funnel(own, CHECKOUT, (e) => e.account)).toEqual(accountsAcrossSessions);
    });

    it('has the signed-in users the counts say', () => {
      const users = new Set(
        collect()
          .filter((doc) => doc.attributes?.['user.id'] !== undefined)
          .map((doc) => doc.attributes?.['user.id'])
      );
      expect(users.size).toBe(FUNNEL_EXPECTED_COUNTS.checkout.users);
    });
  });

  describe('sign-up', () => {
    const own = all.filter((e) => /^funnel-S/.test(e.session));

    it('counts sessions and people the same', () => {
      const { bySession, byPersonAcrossSessions } = FUNNEL_EXPECTED_COUNTS.signUp;
      expect(funnel(own, SIGN_UP, (e) => e.session)).toEqual(bySession);
      expect(funnel(own, SIGN_UP, (e) => e.person)).toEqual(byPersonAcrossSessions);
    });
  });
});
