/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isDeepStrictEqual } from 'util';
import type { RejectedResponse, ResponseFixture } from '../engine/stored_responses';
import { isRecord } from '../schema/schema_walk';

/** The content types a vendor's event request is sent with, as Kibana's ingest route takes them. */
type EventContentType = 'application/json' | 'application/x-www-form-urlencoded' | 'text/plain';

/** A request a vendor sends to a connector's ingest URL in Kibana. */
export interface EventRequest {
  /** `application/json` when omitted. */
  readonly contentType?: EventContentType;
  readonly headers?: Readonly<Record<string, string>>;
  readonly query?: Readonly<Record<string, string>>;
  /** An object for JSON, an object of strings for a form, and a string for text. */
  readonly body?: unknown;
}

/** An event a vendor sends, and what the connector makes of it. */
interface EventFixture extends EventRequest {
  readonly description?: string;
  /** The keys of the connector's event definitions it emits, in order; none when it ignores it. */
  readonly emits: readonly string[];
  /** Responses set when the event is sent, so the lookups a workflow makes next match it. */
  readonly responses?: readonly ResponseFixture[];
}

/** The request a vendor sends to check a URL before it sends events there, and the ack it needs. */
interface EventHandshake extends EventRequest {
  readonly expect: { readonly status: number; readonly body?: unknown };
}

/** A connector's event fixtures, from its `vendor_api/events.json`. */
export interface ConnectorEvents {
  /** The connector type id, such as `.github`, as the ingest URL names it. */
  readonly connectorTypeId: string;
  readonly handshake?: EventHandshake;
  readonly events: Readonly<Record<string, EventFixture>>;
}

/** A Kibana connector the emulator sends a connector's events to. */
export interface EventSubscription {
  /** The connector the events are fixtures of, as the emulator names it. */
  readonly connector: string;
  /** The id of the Kibana connector, as its ingest URL names it. */
  readonly connectorId: string;
  /** The connector's ingest token. */
  readonly token: string;
  /** Kibana's URL, with any base path. */
  readonly kibanaUrl: string;
  readonly spaceId?: string;
}

const SUBSCRIPTION_SHAPE =
  'The subscription must be { "connectorId", "token", "kibanaUrl", "spaceId"? }, with the strings not empty and kibanaUrl an http or https URL';

const isHttpUrl = (value: string): boolean =>
  URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol);

/**
 * Reads a subscription from a control endpoint or MCP tool: the subscription, or what is wrong with
 * it, so a bad one is refused when it is registered and not when an event is sent to it.
 */
export const toSubscription = (
  value: unknown,
  connector: string | undefined
): (Omit<EventSubscription, 'connector'> & { readonly connector?: string }) | string => {
  const { connectorId, token, kibanaUrl, spaceId } = isRecord(value) ? value : {};
  if (
    typeof connectorId !== 'string' ||
    connectorId === '' ||
    typeof token !== 'string' ||
    token === '' ||
    typeof kibanaUrl !== 'string' ||
    !isHttpUrl(kibanaUrl) ||
    (spaceId !== undefined && (typeof spaceId !== 'string' || spaceId === ''))
  ) {
    return SUBSCRIPTION_SHAPE;
  }
  return {
    connectorId,
    token,
    kibanaUrl,
    ...(spaceId === undefined ? {} : { spaceId }),
    ...(connector === undefined ? {} : { connector }),
  };
};

/** An event the emulator sent, and Kibana's answer. */
export interface EventDelivery {
  readonly connector: string;
  /** The event fixture's key, or none for a request given as is. */
  readonly event?: string;
  /** The ingest URL, without the token. */
  readonly url: string;
  readonly status: number;
  readonly body: unknown;
}

export interface EventListing {
  readonly connector: string;
  readonly event: string;
  readonly description?: string;
  readonly emits: readonly string[];
}

/** What a request to send an event names: a fixture, or a request given as is. */
export type EventToSend =
  | { readonly connector?: string; readonly event: string }
  | { readonly connector?: string; readonly request: EventRequest };

/** Why the sender refused a request, with the HTTP status the control endpoints answer. */
export class EventSenderError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

/** Sends vendor events to Kibana's ingest URLs and keeps what it sent. */
export interface EventSender {
  /** The connectors with event fixtures. */
  readonly connectors: readonly string[];
  readonly events: (connector?: string) => readonly EventListing[];
  /**
   * Registers a Kibana connector, after the vendor's handshake with it succeeds. The connector may
   * be left out when only one has event fixtures.
   */
  readonly subscribe: (
    subscription: Omit<EventSubscription, 'connector'> & { readonly connector?: string }
  ) => Promise<EventDelivery | undefined>;
  /** The registered connectors, without their tokens. */
  readonly subscriptions: (connector?: string) => ReadonlyArray<Omit<EventSubscription, 'token'>>;
  readonly unsubscribe: (connector?: string) => void;
  readonly send: (event: EventToSend) => Promise<EventDelivery>;
  readonly deliveries: (connector?: string) => readonly EventDelivery[];
  /** Empties the deliveries of `connector`, or all of them; registrations stay. */
  readonly reset: (connector?: string) => void;
}

interface EventSenderOptions {
  readonly connectors: Readonly<Record<string, ConnectorEvents>>;
  /** Sets the follow-up responses of an event fixture as runtime fixtures of its connector. */
  readonly setFixtures: (
    fixtures: readonly ResponseFixture[],
    connector: string
  ) => readonly RejectedResponse[];
  readonly fetch?: typeof fetch;
}

const API_VERSION = '2023-10-31';

/** The body of an event request as sent. */
export const encodeEventBody = ({ contentType, body }: EventRequest): string => {
  if (contentType === 'text/plain') {
    return typeof body === 'string' ? body : '';
  }
  if (contentType === 'application/x-www-form-urlencoded') {
    return new URLSearchParams(
      isRecord(body) ? Object.entries(body).map(([name, value]) => [name, String(value)]) : []
    ).toString();
  }
  return JSON.stringify(body ?? {});
};

/** The body of an event request as Kibana's ingest route hands it to the connector. */
export const ingressBodyOf = (request: EventRequest): unknown =>
  request.contentType === 'application/x-www-form-urlencoded'
    ? Object.fromEntries(new URLSearchParams(encodeEventBody(request)))
    : request.contentType === 'text/plain'
      ? encodeEventBody(request)
      : (request.body ?? {});

const readBody = async (response: Response): Promise<unknown> => {
  const text = await response.text();
  if (!(response.headers.get('content-type') ?? '').includes('json')) {
    return text;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

const ingestUrl = (
  { kibanaUrl, spaceId, connectorId }: EventSubscription,
  connectorTypeId: string,
  query: Readonly<Record<string, string>> = {}
): URL => {
  const space =
    spaceId === undefined || spaceId === 'default' ? '' : `/s/${encodeURIComponent(spaceId)}`;
  const url = new URL(
    `${kibanaUrl.replace(/\/+$/, '')}${space}/api/actions/events/${encodeURIComponent(
      connectorTypeId
    )}/${encodeURIComponent(connectorId)}`
  );
  for (const [name, value] of Object.entries(query)) {
    url.searchParams.set(name, value);
  }
  return url;
};

/**
 * Sends connectors' vendor events to Kibana, as the vendor would: to the ingest URL of a Kibana
 * connector registered with `subscribe`, with its ingest token, and with the vendor's own headers,
 * query and body from the connector's event fixtures. Registering runs the vendor's handshake
 * first, when the connector has one, and fails when the connector's ack is wrong.
 */
export const createEventSender = ({
  connectors: byConnector,
  setFixtures,
  fetch: send = fetch,
}: EventSenderOptions): EventSender => {
  const connectors = Object.keys(byConnector).sort();
  const registered = new Map<string, EventSubscription>();
  let sent: EventDelivery[] = [];

  const resolve = (connector: string | undefined): string => {
    if (connector !== undefined) {
      if (!Object.hasOwn(byConnector, connector)) {
        throw new EventSenderError(
          404,
          `${connector} has no event fixtures; ${connectors.join(', ') || 'no connector'} has them`
        );
      }
      return connector;
    }
    if (connectors.length !== 1) {
      throw new EventSenderError(
        400,
        connectors.length === 0
          ? 'No connector has event fixtures'
          : `Name the connector: ${connectors.join(', ')} have event fixtures`
      );
    }
    return connectors[0];
  };

  const deliver = async (
    subscription: EventSubscription,
    request: EventRequest,
    event?: string
  ): Promise<EventDelivery> => {
    const { connector, token } = subscription;
    const url = ingestUrl(subscription, byConnector[connector].connectorTypeId, request.query);
    const response = await send(url, {
      method: 'POST',
      headers: {
        ...Object.fromEntries(
          Object.entries(request.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
        ),
        'content-type': request.contentType ?? 'application/json',
        'elastic-api-version': API_VERSION,
        authorization: `Bearer ${token}`,
      },
      body: encodeEventBody(request),
    });
    const delivery: EventDelivery = {
      connector,
      ...(event === undefined ? {} : { event }),
      url: url.href,
      status: response.status,
      body: await readBody(response),
    };
    sent.push(delivery);
    return delivery;
  };

  return {
    connectors,
    events: (connector) =>
      (connector === undefined ? connectors : [resolve(connector)]).flatMap((name) =>
        Object.entries(byConnector[name].events).map(([event, { description, emits }]) => ({
          connector: name,
          event,
          ...(description === undefined ? {} : { description }),
          emits,
        }))
      ),
    subscribe: async (subscription) => {
      const connector = resolve(subscription.connector);
      const { handshake } = byConnector[connector];
      const resolved = { ...subscription, connector };
      if (handshake === undefined) {
        registered.set(connector, resolved);
        return undefined;
      }
      const { expect, ...request } = handshake;
      const delivery = await deliver(resolved, request, 'handshake');
      if (delivery.status !== expect.status || !isDeepStrictEqual(delivery.body, expect.body)) {
        throw new EventSenderError(
          409,
          `${connector}'s handshake failed: Kibana answered ${delivery.status} ${JSON.stringify(
            delivery.body
          )}, where the vendor needs ${expect.status} ${JSON.stringify(expect.body)}`
        );
      }
      registered.set(connector, resolved);
      return delivery;
    },
    subscriptions: (connector) =>
      [...registered.values()]
        .filter((subscription) => connector === undefined || subscription.connector === connector)
        .map(({ token, ...rest }) => rest),
    unsubscribe: (connector) => {
      if (connector === undefined) {
        registered.clear();
      } else {
        registered.delete(connector);
      }
    },
    send: async (toSend) => {
      const connector = resolve(toSend.connector);
      const subscription = registered.get(connector);
      if (subscription === undefined) {
        throw new EventSenderError(
          409,
          `${connector} has no Kibana connector to send to; register one with its ingest token first`
        );
      }
      if ('request' in toSend) {
        return deliver(subscription, toSend.request);
      }
      const { events } = byConnector[connector];
      if (!Object.hasOwn(events, toSend.event)) {
        throw new EventSenderError(
          404,
          `${connector} has no event ${toSend.event}; it has ${Object.keys(events).join(', ')}`
        );
      }
      const fixture = events[toSend.event];
      if (fixture.responses !== undefined && fixture.responses.length > 0) {
        const rejected = setFixtures(fixture.responses, connector);
        if (rejected.length > 0) {
          throw new EventSenderError(
            400,
            `The vendor's spec rejects the follow-up responses of ${connector}'s ${
              toSend.event
            }: ${rejected
              .flatMap(({ violations }) => violations.map(({ message }) => message))
              .join('; ')}`
          );
        }
      }
      const { description, emits, responses, ...request } = fixture;
      return deliver(subscription, request, toSend.event);
    },
    deliveries: (connector) =>
      connector === undefined ? sent : sent.filter((delivery) => delivery.connector === connector),
    reset: (connector) => {
      sent =
        connector === undefined ? [] : sent.filter((delivery) => delivery.connector !== connector);
    },
  };
};
