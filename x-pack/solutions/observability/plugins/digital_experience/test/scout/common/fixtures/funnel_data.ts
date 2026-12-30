/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-oblt';

/** An application no other suite uses, so its events are exactly the ones below. */
export const FUNNEL_APP = 'dx-funnels';

const RAW_EVENTS_INDEX = 'logs-generic.otel-default';

const MINUTE_MS = 60_000;

/** Between the steps of a visit, and between a person's two sessions. */
const STEP_GAP_MS = 10_000;
const SESSION_GAP_MS = 30 * MINUTE_MS;

/** The checkout funnel: a page, a click by its selector and an action. */
export const FUNNEL_CHECKOUT_STEPS = {
  page: '/cart',
  click: '#checkout',
  action: 'order_placed',
} as const;

interface Visit {
  session: string;
  /** Who the visit is of, when signed in. */
  user?: string;
  /** How many of the steps the visit does, from the first. */
  steps: 0 | 1 | 2 | 3;
  /** Where in the steps it starts: a 2nd visit of a person does only the last one. */
  from?: 0 | 1 | 2;
  /** Minutes after the start of the data. */
  startMinutes: number;
}

const visits = (): Visit[] => {
  const numbered = (prefix: string, count: number, make: (n: number) => Omit<Visit, 'session'>) =>
    Array.from({ length: count }, (_, n) => ({ session: `dx-funnel-${prefix}-${n}`, ...make(n) }));
  return [
    // Six people who buy in one visit.
    ...numbered('buy', 6, (n) => ({ user: `buyer-${n}`, steps: 3, startMinutes: n })),
    // Four who only look at the cart.
    ...numbered('look', 4, (n) => ({ user: `looker-${n}`, steps: 1, startMinutes: 10 + n })),
    // Three who begin to buy and come back 30 minutes later to pay.
    ...numbered('split-a', 3, (n) => ({ user: `splitter-${n}`, steps: 2, startMinutes: 20 + n })),
    ...numbered('split-b', 3, (n) => ({
      user: `splitter-${n}`,
      steps: 3,
      from: 2,
      startMinutes: 20 + n + SESSION_GAP_MS / MINUTE_MS,
    })),
    // Visitors that nothing names: five stop after the click, two buy.
    ...numbered('anon-click', 5, (n) => ({ steps: 2, startMinutes: 40 + n })),
    ...numbered('anon-buy', 2, (n) => ({ steps: 3, startMinutes: 50 + n })),
  ];
};

/**
 * What a funnel of `FUNNEL_CHECKOUT_STEPS` counts over the population, per step, by how it is
 * counted. A person who pays in a second session is one that reached the last step by user across
 * sessions, and not by user within a session or by session.
 */
export const FUNNEL_EXPECTED = {
  bySession: [20, 16, 8],
  byUserWithinSession: [20, 16, 8],
  byUserAcrossSessions: [20, 16, 11],
  /** Of the 20 that began: 13 are people, 7 are sessions of visitors nothing names. */
  identifiedShare: 13 / 20,
} as const;

const eventsOf = ({ session, user, steps, from = 0, startMinutes }: Visit, startMs: number) => {
  const at = (stepIndex: number) =>
    new Date(startMs + startMinutes * MINUTE_MS + stepIndex * STEP_GAP_MS).toISOString();
  const event = (
    stepIndex: number,
    eventName: string,
    attributes: Record<string, string>
  ): Record<string, unknown> => ({
    '@timestamp': at(stepIndex),
    event_name: eventName,
    resource: { attributes: { 'service.name': FUNNEL_APP, 'telemetry.sdk.language': 'webjs' } },
    attributes: {
      'session.id': session,
      ...(user ? { 'user.id': user } : {}),
      'url.full': `https://${FUNNEL_APP}.example.com${FUNNEL_CHECKOUT_STEPS.page}`,
      ...attributes,
    },
  });
  const all = [
    event(0, 'browser.navigation', {}),
    event(1, 'browser.user_action.click', {
      'browser.css_selector': FUNNEL_CHECKOUT_STEPS.click,
    }),
    event(2, `action.${FUNNEL_CHECKOUT_STEPS.action}`, {}),
  ];
  return all.slice(from, steps);
};

/** The documents of the population, with ids derived from their sessions. */
const documents = (startMs: number): Array<{ id: string; document: Record<string, unknown> }> =>
  visits().flatMap((visit) =>
    eventsOf(visit, startMs).map((document, index) => ({
      id: `${visit.session}-${index}`,
      document,
    }))
  );

/** Indexes the population from `startMs`, returning when the last of it is searchable. */
export const ingestFunnelData = async (esClient: EsClient, startMs: number): Promise<void> => {
  await deleteFunnelData(esClient);
  const { errors, items } = await esClient.bulk({
    operations: documents(startMs).flatMap(({ id, document }) => [
      { create: { _index: RAW_EVENTS_INDEX, _id: id } },
      document,
    ]),
    refresh: 'wait_for',
  });
  if (errors) {
    const failure = items.map((item) => item.create).find((result) => result?.error);
    throw new Error(`Could not ingest the funnel data: ${JSON.stringify(failure)}`);
  }
};

/** Removes the population by the ids it was indexed with, leaving the rest of the data stream. */
export const deleteFunnelData = async (esClient: EsClient): Promise<void> => {
  await esClient.deleteByQuery({
    index: RAW_EVENTS_INDEX,
    query: { ids: { values: documents(0).map(({ id }) => id) } },
    refresh: true,
    ignore_unavailable: true,
  });
};
