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
  type EdotBrowserDocument,
  type EdotBrowserUser,
  type SynthtraceGenerator,
  type Timerange,
} from '@kbn/synthtrace-client';

/** The app the funnel flows run in. */
export const FUNNEL_SERVICE_NAME = 'funnel-shop-web';

const ORIGIN = 'https://shop.example.com';

/** The events of a visit, in the order a visitor produces them. */
type VisitEvent =
  | { kind: 'page'; path: string }
  | { kind: 'click'; selector: string; name: string }
  | { kind: 'action'; name: string; path: string };

/** What a session of a visitor does, step by step. */
const CHECKOUT_STEPS = [
  { kind: 'page', path: '/cart' },
  { kind: 'click', selector: '#checkout', name: 'checkout' },
  { kind: 'page', path: '/checkout/payment' },
  { kind: 'action', name: 'order_placed', path: '/checkout/payment' },
] as const satisfies readonly VisitEvent[];

const SIGN_UP_STEPS = [
  { kind: 'page', path: '/signup' },
  { kind: 'click', selector: '#create-account', name: 'create-account' },
  { kind: 'action', name: 'account_created', path: '/signup' },
] as const satisfies readonly VisitEvent[];

export type FunnelFlowId = 'checkout' | 'signUp';

const FLOW_STEPS: Record<FunnelFlowId, readonly VisitEvent[]> = {
  checkout: CHECKOUT_STEPS,
  signUp: SIGN_UP_STEPS,
};

/**
 * A group of visitors that behave the same way. Every visitor of a cohort has `sessions.length`
 * sessions, each doing the steps `from` up to (not including) `to` of the flow, in order, and the
 * sessions of a visitor start 30 minutes apart.
 */
interface Cohort {
  id: string;
  flow: FunnelFlowId;
  visitors: number;
  /** Signed-in visitors carry `user.id` on every record, the others only have their session. */
  signedIn: boolean;
  sessions: ReadonlyArray<{ from: number; to: number }>;
}

/**
 * The population. Its counts are known by construction: see `FUNNEL_EXPECTED_COUNTS`.
 *
 * Checkout, 4 steps (cart page, click Checkout, payment page, order placed):
 * - A: 100 users do all four steps in one session
 * - B: 60 users stop after the click, C: 40 users after the first step
 * - D: 50 users do the first two steps and come back 30 minutes later, in a new session, for the last two
 * - E: 30 users do the first two steps and come back for the payment page only
 * - F, G and H: anonymous visitors, one session each: 70 do all four steps, 50 stop after the click
 *   and 30 after the first step
 *
 * Sign-up, 3 steps (sign-up page, click Create account, account created), all anonymous:
 * 200 visitors view the page, 120 of them click and 90 of those finish.
 */
const COHORTS: readonly Cohort[] = [
  { id: 'A', flow: 'checkout', visitors: 100, signedIn: true, sessions: [{ from: 0, to: 4 }] },
  { id: 'B', flow: 'checkout', visitors: 60, signedIn: true, sessions: [{ from: 0, to: 2 }] },
  { id: 'C', flow: 'checkout', visitors: 40, signedIn: true, sessions: [{ from: 0, to: 1 }] },
  {
    id: 'D',
    flow: 'checkout',
    visitors: 50,
    signedIn: true,
    sessions: [
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ],
  },
  {
    id: 'E',
    flow: 'checkout',
    visitors: 30,
    signedIn: true,
    sessions: [
      { from: 0, to: 2 },
      { from: 2, to: 3 },
    ],
  },
  { id: 'F', flow: 'checkout', visitors: 70, signedIn: false, sessions: [{ from: 0, to: 4 }] },
  { id: 'G', flow: 'checkout', visitors: 50, signedIn: false, sessions: [{ from: 0, to: 2 }] },
  { id: 'H', flow: 'checkout', visitors: 30, signedIn: false, sessions: [{ from: 0, to: 1 }] },
  { id: 'S3', flow: 'signUp', visitors: 90, signedIn: false, sessions: [{ from: 0, to: 3 }] },
  { id: 'S2', flow: 'signUp', visitors: 30, signedIn: false, sessions: [{ from: 0, to: 2 }] },
  { id: 'S1', flow: 'signUp', visitors: 80, signedIn: false, sessions: [{ from: 0, to: 1 }] },
];

/** How many accounts the visitors of a cohort are spread over, round-robin, as `elastic.attributes.account`. */
export const FUNNEL_ACCOUNTS = 10;

/**
 * What each funnel of the population reaches, by step, counting in each way. A funnel starts at its
 * first step and, within a session, needs every step in the same session; across sessions it needs
 * them in order for the same person, which for an anonymous visitor is their only session.
 */
export const FUNNEL_EXPECTED_COUNTS = {
  checkout: {
    /** Sessions that did every step so far, in that session. */
    bySession: [430, 360, 170, 170],
    /** People (users, and anonymous visitors as their session) that did every step so far in one session. */
    byPersonWithinSession: [430, 360, 170, 170],
    /** People that did every step so far, across their sessions. */
    byPersonAcrossSessions: [430, 360, 250, 220],
    /** Signed-in users among those who reached the first step. */
    users: 280,
    /** `elastic.attributes.account` values among those that reached each step, across sessions. */
    accountsAcrossSessions: [10, 10, 10, 10],
  },
  signUp: {
    bySession: [200, 120, 90],
    byPersonWithinSession: [200, 120, 90],
    byPersonAcrossSessions: [200, 120, 90],
    users: 0,
    accountsAcrossSessions: [10, 10, 10],
  },
} as const;

/** Time between the steps of a session, and between the sessions of a visitor. */
const STEP_GAP_MS = 20_000;
const SESSION_GAP_MS = 30 * 60_000;
/** The last visit starts at least this long before the end of the range, so it ends inside it. */
const TAIL_MS = 2 * 60 * 60_000;

/** The time the whole population spans, from its first visit to its last, as a share of the range. */
const visitStartOf = (from: number, to: number, index: number, total: number): number => {
  const span = Math.max(to - from - TAIL_MS, 0);
  return from + Math.floor((index / total) * span);
};

const userOf = (cohort: Cohort, visitor: number): EdotBrowserUser => {
  const id = `funnel-user-${cohort.id}-${visitor}`;
  return {
    id,
    account: `acct-${visitor % FUNNEL_ACCOUNTS}`,
    attributes: { plan: visitor % 2 === 0 ? 'pro' : 'free' },
  };
};

/**
 * The visits of the funnel population: for every cohort, its visitors with their sessions and the
 * events of the steps they take. Signed-in visitors are known by `user.id` in every session, others
 * only by `session.id`. Every record of a session carries the page's `elastic.attributes.account`.
 * Needs a run of more than two hours, as the last visit starts that long before its end. `range` is
 * the part of the run to write, as a worker has it: the population is the same whichever part is
 * asked for, and `run` is the whole run it is spread over.
 */
export function* generateFunnelEvents(
  range: Timerange,
  run: { from: number; to: number } = { from: range.from.getTime(), to: range.to.getTime() }
): SynthtraceGenerator<EdotBrowserDocument> {
  const { from, to } = run;
  const rangeFrom = range.from.getTime();
  const rangeTo = range.to.getTime();
  const inRange = (time: number) => time >= rangeFrom && time < rangeTo;
  const app = edotBrowser.app({ serviceName: FUNNEL_SERVICE_NAME, environment: 'production' });
  const profile = edotBrowser.browserProfiles.chromeMacos;
  const total = COHORTS.reduce((sum, { visitors }) => sum + visitors, 0);

  let index = 0;
  for (const cohort of COHORTS) {
    const steps = FLOW_STEPS[cohort.flow];
    for (let visitor = 0; visitor < cohort.visitors; visitor++) {
      const user = cohort.signedIn ? userOf(cohort, visitor) : undefined;
      const visitStart = visitStartOf(from, to, index++, total);

      for (let s = 0; s < cohort.sessions.length; s++) {
        const { from: firstStep, to: lastStep } = cohort.sessions[s];
        const sessionId = `funnel-${cohort.id}-${visitor}-${s}`;
        const client = app.client(profile, {
          sessionId,
          tabId: `tab-${cohort.id}-${visitor}`,
          ...(user ? { user } : {}),
          attributes: { account: `acct-${visitor % FUNNEL_ACCOUNTS}` },
        });
        let time = visitStart + s * SESSION_GAP_MS;

        if (inRange(time)) {
          yield client.sessionStart().timestamp(time);
        }
        for (const step of steps.slice(firstStep, lastStep)) {
          time += STEP_GAP_MS;
          if (!inRange(time)) {
            continue;
          }
          if (step.kind === 'page') {
            yield client
              .navigation({ url: `${ORIGIN}${step.path}`, sameDocument: false })
              .timestamp(time);
          } else if (step.kind === 'click') {
            yield client
              .click({
                pageX: 100,
                pageY: 200,
                tagName: 'button',
                cssSelector: step.selector,
                otelAttributes: { action: step.name },
              })
              .timestamp(time);
          } else {
            yield client.action({ name: step.name, url: `${ORIGIN}${step.path}` }).timestamp(time);
          }
        }
      }
    }
  }
}

/** The number of visitors and sessions the population has: what the scenario writes, for its log. */
export const FUNNEL_POPULATION = {
  visitors: COHORTS.reduce((sum, { visitors }) => sum + visitors, 0),
  sessions: COHORTS.reduce((sum, { visitors, sessions }) => sum + visitors * sessions.length, 0),
};
