/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RejectedResponse, ResponseFixture } from '../engine/stored_responses';
import type { ContractCall } from '../fetch/emulator_types';
import type { OperationDescription } from '../fetch/describe_operation';
import type { EmulatorOperation } from '../fetch/list_operations';
import { checkFixtures } from './check_fixtures';
import type { ControlledEmulator } from './controlled_emulator';
import type { EmulatorMcpOptions } from './emulator_mcp';
import { createEmulatorMcpHandler } from './emulator_mcp';
import { JSON_HEADERS } from '../contract/json_headers';
import { isRecord } from '../schema/schema_walk';
import type {
  EventDelivery,
  EventListing,
  EventRequest,
  EventSender,
  EventSubscription,
  EventToSend,
} from './event_sender';
import { EventSenderError } from './event_sender';
import { errorMessage } from '../schema/error_message';

/** The path the control endpoints are served under, on the proxy's own origin. */
export const CONTROL_PATH = '/_emulator';

/** The most bytes a control request's body may have, e.g. a `PUT /_emulator/fixtures`. */
export const MAX_CONTROL_BODY_BYTES = 10 * 1024 * 1024;

export interface EmulatorCalls {
  /** The calls from index `since` on, in the order they arrived. */
  readonly calls: readonly ContractCall[];
  /** How many calls the emulator holds; pass it as `since` to read only later calls. */
  readonly total: number;
}

/** Answers requests to the control endpoints; the proxy hands it requests under `CONTROL_PATH`. */
export type EmulatorControlHandler = (request: Request) => Promise<Response>;

export interface EmulatorControlOptions {
  /** Scopes every endpoint to one connector of an emulator combined by `combineEmulators`. */
  readonly connector?: string;
}

/** Reads, resets and steers a running emulator through its control endpoints. */
export interface EmulatorControl {
  /** The calls the emulator received, from index `since` (default 0) on. */
  readonly calls: (since?: number) => Promise<EmulatorCalls>;
  /** Empties the emulator's calls and responder state, and drops its runtime fixtures. */
  readonly reset: () => Promise<void>;
  /** The operations the emulator answers. */
  readonly operations: () => Promise<readonly EmulatorOperation[]>;
  /** What an OpenAPI operation accepts and answers, by its `id` as `operations` lists it. */
  readonly describeOperation: (
    id: string,
    options?: { readonly source?: string }
  ) => Promise<OperationDescription>;
  /**
   * Sets runtime fixtures, replacing those of the operations they name. Resolves to the
   * fixtures the spec rejects, in which case none is set.
   */
  readonly setFixtures: (
    fixtures: readonly ResponseFixture[]
  ) => Promise<readonly RejectedResponse[]>;
  /** The runtime fixtures in effect. */
  readonly getFixtures: () => Promise<readonly ResponseFixture[]>;
  /** Drops the runtime fixtures of one OpenAPI operation, or all of them. */
  readonly clearFixtures: (options?: {
    readonly id?: string;
    readonly source?: string;
  }) => Promise<void>;
  /** The event fixtures the emulator can send to Kibana. */
  readonly events: () => Promise<readonly EventListing[]>;
  /**
   * Registers a Kibana connector to send events to, by its id and ingest token, after the vendor's
   * handshake with it succeeds. Resolves to the handshake's delivery, when the vendor has one.
   */
  readonly subscribeEvents: (
    subscription: Omit<EventSubscription, 'connector'>
  ) => Promise<EventDelivery | undefined>;
  /** Sends an event fixture, by its key, or a request given as is, and resolves to Kibana's answer. */
  readonly sendEvent: (
    event: { readonly event: string } | { readonly request: EventRequest }
  ) => Promise<EventDelivery>;
  /** The events the emulator sent, from index `since` (default 0) on. */
  readonly deliveries: (
    since?: number
  ) => Promise<{ readonly deliveries: readonly EventDelivery[]; readonly total: number }>;
}

type Answer = (
  request: Request,
  url: URL,
  connector: string | undefined
) => Response | Promise<Response>;

const problem = (status: number, title: string, detail: string, headers?: HeadersInit) =>
  Response.json({ title, detail }, { status, headers });

/** Returns whether a request path (with any query) is one of the control endpoints. */
export const isControlPath = (path: string): boolean =>
  path === CONTROL_PATH || /^\/_emulator[/?]/.test(path);

// Reads the body up to `MAX_CONTROL_BODY_BYTES`, stopping as soon as it is over.
const readBoundedText = async (request: Request): Promise<string | undefined> => {
  if (request.body === null) {
    return '';
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > MAX_CONTROL_BODY_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(read.value);
  }
  return Buffer.concat(chunks).toString('utf8');
};

const readFixtures = async (
  request: Request
): Promise<{ fixtures: ResponseFixture[] } | { error: string; status?: number }> => {
  const text = await readBoundedText(request);
  if (text === undefined) {
    return { error: `The body is over ${MAX_CONTROL_BODY_BYTES} bytes`, status: 413 };
  }
  try {
    return checkFixtures(JSON.parse(text));
  } catch {
    return { error: 'The body is not JSON' };
  }
};

const optional = (url: URL, name: string): string | undefined =>
  url.searchParams.get(name) ?? undefined;

const readJson = async (request: Request): Promise<{ value: unknown } | { error: Response }> => {
  const text = await readBoundedText(request);
  if (text === undefined) {
    return {
      error: problem(413, 'Body too large', `The body is over ${MAX_CONTROL_BODY_BYTES} bytes`),
    };
  }
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: problem(400, 'Invalid body', 'The body is not JSON') };
  }
};

const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');

const CONTENT_TYPES = ['application/json', 'application/x-www-form-urlencoded', 'text/plain'];

// The shape of an event to send: { event } or { request: { contentType?, headers?, query?, body? } }.
const toEventToSend = (value: unknown, connector: string | undefined): EventToSend | string => {
  const at = connector === undefined ? {} : { connector };
  if (isRecord(value) && typeof value.event === 'string') {
    return { ...at, event: value.event };
  }
  const request = isRecord(value) ? value.request : undefined;
  if (
    !isRecord(request) ||
    (request.contentType !== undefined && !CONTENT_TYPES.includes(String(request.contentType))) ||
    (request.headers !== undefined && !isStringRecord(request.headers)) ||
    (request.query !== undefined && !isStringRecord(request.query))
  ) {
    return `The body must be { "event": "<key>" } or { "request": { contentType?, headers?, query?, body? } } with contentType one of ${CONTENT_TYPES.join(
      ', '
    )}, and headers and query mapping names to strings`;
  }
  return { ...at, request: request as EventRequest };
};

const toSubscription = (
  value: unknown,
  connector: string | undefined
): (Omit<EventSubscription, 'connector'> & { readonly connector?: string }) | string => {
  const { connectorId, token, kibanaUrl, spaceId } = isRecord(value) ? value : {};
  if (
    typeof connectorId !== 'string' ||
    typeof token !== 'string' ||
    typeof kibanaUrl !== 'string' ||
    (spaceId !== undefined && typeof spaceId !== 'string') ||
    !URL.canParse(kibanaUrl)
  ) {
    return 'The body must be { "connectorId", "token", "kibanaUrl", "spaceId"? }, with kibanaUrl a URL';
  }
  return {
    connectorId,
    token,
    kibanaUrl,
    ...(spaceId === undefined ? {} : { spaceId }),
    ...(connector === undefined ? {} : { connector }),
  };
};

// Runs a sender call, answering its refusals, and Kibana being unreachable, as problems.
const fromSender = async (call: () => Promise<unknown>, status = 200): Promise<Response> => {
  try {
    const value = await call();
    return value === undefined
      ? new Response(null, { status: 204 })
      : Response.json(value, { status });
  } catch (error) {
    if (error instanceof EventSenderError) {
      return problem(error.status, 'Event not sent', error.message);
    }
    return problem(502, 'Kibana unreachable', errorMessage(error));
  }
};

/**
 * Serves an emulator's control endpoints, all as JSON: `GET /_emulator/calls?since=<n>`,
 * `POST /_emulator/reset`, `GET /_emulator/operations`, `GET /_emulator/operations/<id>`, and
 * `GET`, `PUT` and `DELETE /_emulator/fixtures` for runtime fixtures; and an MCP server with tools
 * for the same at `/_emulator/mcp`. For emulators combined by `combineEmulators`, each endpoint takes
 * `?connector=<id>` to see or change only that connector's emulator. They are for local test
 * runs and take no credentials.
 */
export const createEmulatorControlHandler = (
  emulator: ControlledEmulator,
  mcpOptions: EmulatorMcpOptions = {}
): EmulatorControlHandler => {
  const { calls, operations, reset, connectors, runtimeFixtures, describeOperation } = emulator;
  const { events } = mcpOptions;
  const mcp = createEmulatorMcpHandler(emulator, mcpOptions);
  // The event endpoints answer only when the emulator has connectors with event fixtures.
  const withEvents =
    (answer: (sender: EventSender, ...args: Parameters<Answer>) => ReturnType<Answer>): Answer =>
    (...args) =>
      events
        ? answer(events, ...args)
        : problem(404, 'No events', 'No connector the emulator serves has event fixtures');
  const byConnector = <T extends { readonly connector?: string }>(
    items: readonly T[],
    connector: string | undefined
  ): readonly T[] =>
    connector === undefined ? items : items.filter((item) => item.connector === connector);
  const forMcp: Answer = (request) => mcp(request);

  const routes: Record<string, Record<string, Answer>> = {
    [`${CONTROL_PATH}/mcp`]: { POST: forMcp, GET: forMcp, DELETE: forMcp },
    [`${CONTROL_PATH}/calls`]: {
      GET: (_request, { searchParams }, connector) => {
        const since = Number(searchParams.get('since') ?? 0);
        if (!Number.isSafeInteger(since) || since < 0) {
          return problem(400, 'Invalid since', 'since must be a non-negative integer');
        }
        const scoped = byConnector(calls, connector);
        const body: EmulatorCalls = { calls: scoped.slice(since), total: scoped.length };
        return Response.json(body);
      },
    },
    [`${CONTROL_PATH}/reset`]: {
      POST: (_request, _url, connector) => {
        reset(connector);
        events?.reset(connector);
        return new Response(null, { status: 204 });
      },
    },
    [`${CONTROL_PATH}/events`]: {
      GET: withEvents((sender, _request, _url, connector) =>
        fromSender(async () => ({ events: sender.events(connector) }))
      ),
      POST: withEvents(async (sender, request, _url, connector) => {
        const read = await readJson(request);
        if ('error' in read) {
          return read.error;
        }
        const toSend = toEventToSend(read.value, connector);
        return typeof toSend === 'string'
          ? problem(400, 'Invalid event', toSend)
          : fromSender(() => sender.send(toSend));
      }),
    },
    [`${CONTROL_PATH}/subscriptions`]: {
      GET: withEvents((sender, _request, _url, connector) =>
        fromSender(async () => ({ subscriptions: sender.subscriptions(connector) }))
      ),
      POST: withEvents(async (sender, request, _url, connector) => {
        const read = await readJson(request);
        if ('error' in read) {
          return read.error;
        }
        const subscription = toSubscription(read.value, connector);
        if (typeof subscription === 'string') {
          return problem(400, 'Invalid subscription', subscription);
        }
        return fromSender(async () => {
          const handshake = await sender.subscribe(subscription);
          return {
            subscriptions: sender.subscriptions(connector),
            ...(handshake ? { handshake } : {}),
          };
        }, 201);
      }),
      DELETE: withEvents((sender, _request, _url, connector) => {
        sender.unsubscribe(connector);
        return new Response(null, { status: 204 });
      }),
    },
    [`${CONTROL_PATH}/deliveries`]: {
      GET: withEvents((sender, _request, { searchParams }, connector) => {
        const since = Number(searchParams.get('since') ?? 0);
        if (!Number.isSafeInteger(since) || since < 0) {
          return problem(400, 'Invalid since', 'since must be a non-negative integer');
        }
        const deliveries = sender.deliveries(connector);
        return Response.json({ deliveries: deliveries.slice(since), total: deliveries.length });
      }),
    },
    [`${CONTROL_PATH}/operations`]: {
      GET: (_request, _url, connector) =>
        Response.json({ operations: byConnector(operations, connector) }),
    },
    [`${CONTROL_PATH}/fixtures`]: {
      GET: (_request, _url, connector) =>
        Response.json({ fixtures: runtimeFixtures.list({ connector }) }),
      PUT: async (request, _url, connector) => {
        const read = await readFixtures(request);
        if ('error' in read) {
          return problem(read.status ?? 400, 'Invalid fixtures', read.error);
        }
        const rejected = runtimeFixtures.set(read.fixtures, { connector });
        if (rejected.length > 0) {
          return Response.json(
            {
              title: 'Fixtures rejected',
              detail: 'The spec rejects these fixtures, so none was set',
              rejected,
            },
            { status: 400 }
          );
        }
        return Response.json({ fixtures: runtimeFixtures.list({ connector }) });
      },
      DELETE: (_request, url, connector) => {
        runtimeFixtures.clear({
          id: optional(url, 'operation'),
          source: optional(url, 'source'),
          connector,
        });
        return new Response(null, { status: 204 });
      },
    },
  };
  // Rejects ?connector= for a single emulator, and connectors it doesn't combine.
  const connectorProblem = (connector: string): Response | undefined => {
    if (!connectors) {
      return problem(
        400,
        'Not a combined emulator',
        `connector=${connector}: the emulator serves one connector; omit the connector parameter`
      );
    }
    if (!connectors.includes(connector)) {
      return problem(
        400,
        'Unknown connector',
        `connector=${connector}: the emulator serves ${connectors.join(', ')}`
      );
    }
  };

  const operationPrefix = `${CONTROL_PATH}/operations/`;
  const describe: Record<string, Answer> = {
    GET: (_request, url, connector) => {
      const id = decodeURIComponent(url.pathname.slice(operationPrefix.length));
      const description = describeOperation(id, { source: optional(url, 'source'), connector });
      return description
        ? Response.json(description)
        : problem(404, 'No such operation', `No OpenAPI operation has the id ${id}`);
    },
  };

  return async (request) => {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/$/, '');
    const methods =
      routes[pathname] ?? (pathname.startsWith(operationPrefix) ? describe : undefined);
    if (!methods) {
      return problem(
        404,
        'No control endpoint',
        `${url.pathname}: the control endpoints are ${[
          ...Object.keys(routes),
          `${operationPrefix}<id>`,
        ].join(', ')}`
      );
    }
    const answer = methods[request.method] ?? (request.method === 'HEAD' ? methods.GET : undefined);
    if (!answer) {
      const allowed = Object.keys(methods).join(', ');
      return problem(405, 'Method not allowed', `${url.pathname} only answers ${allowed}`, {
        allow: allowed,
      });
    }
    // The MCP server takes the connector as a tool argument instead.
    const connector =
      methods === routes[`${CONTROL_PATH}/mcp`] ? undefined : optional(url, 'connector');
    const invalid = connector === undefined ? undefined : connectorProblem(connector);
    return invalid ?? answer(request, url, connector);
  };
};

const send = async (url: URL, method: string, body?: unknown): Promise<Response> => {
  const response = await fetch(url, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: JSON_HEADERS }),
  });
  if (!response.ok) {
    throw new Error(`${method} ${url} failed with ${response.status}: ${await response.text()}`);
  }
  return response;
};

/**
 * Returns a client for the control endpoints of an emulator served by `createEmulatorProxy` at
 * `proxyUrl`, e.g. for a Scout or FTR test that drives Kibana against the emulator. With
 * `connector`, it sees and changes only that connector's emulator of a combined emulator.
 */
export const createEmulatorControl = (
  proxyUrl: string | URL,
  { connector }: EmulatorControlOptions = {}
): EmulatorControl => {
  const endpoint = (path: string) => {
    const url = new URL(`${CONTROL_PATH}/${path}`, proxyUrl);
    if (connector !== undefined) {
      url.searchParams.set('connector', connector);
    }
    return url;
  };
  const withSource = (url: URL, source?: string) => {
    if (source !== undefined) {
      url.searchParams.set('source', source);
    }
    return url;
  };
  return {
    calls: async (since = 0) => {
      const url = endpoint('calls');
      url.searchParams.set('since', String(since));
      return (await send(url, 'GET')).json();
    },
    reset: async () => {
      await send(endpoint('reset'), 'POST');
    },
    operations: async () => (await (await send(endpoint('operations'), 'GET')).json()).operations,
    describeOperation: async (id, { source } = {}) =>
      (
        await send(withSource(endpoint(`operations/${encodeURIComponent(id)}`), source), 'GET')
      ).json(),
    setFixtures: async (fixtures) => {
      const response = await fetch(endpoint('fixtures'), {
        method: 'PUT',
        body: JSON.stringify({ fixtures }),
        headers: JSON_HEADERS,
      });
      const body = await response.json();
      if (response.ok) {
        return [];
      }
      if (Array.isArray(body?.rejected)) {
        return body.rejected;
      }
      throw new Error(
        `PUT ${endpoint('fixtures')} failed with ${response.status}: ${body?.detail}`
      );
    },
    getFixtures: async () => (await (await send(endpoint('fixtures'), 'GET')).json()).fixtures,
    events: async () => (await (await send(endpoint('events'), 'GET')).json()).events,
    subscribeEvents: async (subscription) =>
      (await (await send(endpoint('subscriptions'), 'POST', subscription)).json()).handshake,
    sendEvent: async (event) => (await send(endpoint('events'), 'POST', event)).json(),
    deliveries: async (since = 0) => {
      const url = endpoint('deliveries');
      url.searchParams.set('since', String(since));
      return (await send(url, 'GET')).json();
    },
    clearFixtures: async ({ id, source } = {}) => {
      const url = withSource(endpoint('fixtures'), source);
      if (id !== undefined) {
        url.searchParams.set('operation', id);
      }
      await send(url, 'DELETE');
    },
  };
};
