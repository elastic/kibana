/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ResponseFixture } from '../engine/stored_responses';
import type { ConnectorEvents } from './event_sender';
import { createEventSender, encodeEventBody, ingressBodyOf } from './event_sender';

const KIBANA = 'http://localhost:5601/base';

const connectors: Record<string, ConnectorEvents> = {
  slack: {
    connectorTypeId: '.slack2',
    handshake: {
      body: { type: 'url_verification', challenge: 'abc' },
      expect: { status: 200, body: { challenge: 'abc' } },
    },
    events: {
      message: {
        emits: ['message'],
        headers: { 'X-Slack-Request-Timestamp': '1765530000' },
        body: { type: 'event_callback', event: { type: 'message' } },
        responses: [
          {
            operation: { method: 'get', path: '/conversations.history' },
            response: { status: 200, body: { ok: true } },
          },
        ],
      },
      slash_command: {
        emits: ['slash_command'],
        contentType: 'application/x-www-form-urlencoded',
        body: { command: '/kibana', text: 'status' },
      },
    },
  },
  teams: {
    connectorTypeId: '.microsoft-teams',
    handshake: {
      contentType: 'text/plain',
      query: { validationToken: 'graph-token' },
      body: '',
      expect: { status: 200, body: 'graph-token' },
    },
    events: { channel_message: { emits: ['channel_message'], body: { value: [] } } },
  },
};

interface Sent {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

const kibana = (answer: (sent: Sent) => Response) => {
  const sent: Sent[] = [];
  const fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const request: Sent = {
      url: String(url),
      headers: init?.headers as Record<string, string>,
      body: String(init?.body),
    };
    sent.push(request);
    return answer(request);
  }) as unknown as typeof globalThis.fetch;
  return { sent, fetch };
};

// Answers as Kibana's ingest route would for these connectors: acks the handshakes, accepts events.
const ingest = ({ url, body }: Sent): Response => {
  const { searchParams } = new URL(url);
  if (searchParams.has('validationToken')) {
    return new Response(searchParams.get('validationToken'), {
      headers: { 'content-type': 'text/plain' },
    });
  }
  if (body.includes('url_verification')) {
    return Response.json({ challenge: JSON.parse(body).challenge });
  }
  return Response.json({ ok: true }, { status: 202 });
};

const setup = (answer = ingest) => {
  const { sent, fetch } = kibana(answer);
  const setFixtures = jest.fn((_fixtures: readonly ResponseFixture[], _connector: string) => []);
  const sender = createEventSender({ connectors, setFixtures, fetch });
  return { sent, sender, setFixtures };
};

const subscription = { connectorId: 'abc-123', token: 'id.secret', kibanaUrl: KIBANA };

describe('createEventSender', () => {
  it("runs the vendor's handshake before registering a Kibana connector", async () => {
    const { sent, sender } = setup();

    const handshake = await sender.subscribe({
      ...subscription,
      connector: 'teams',
      spaceId: 'ops',
    });

    expect(sent).toEqual([
      {
        url: `${KIBANA}/s/ops/api/actions/events/.microsoft-teams/abc-123?validationToken=graph-token`,
        headers: {
          'content-type': 'text/plain',
          'elastic-api-version': '2023-10-31',
          authorization: 'Bearer id.secret',
        },
        body: '',
      },
    ]);
    expect(handshake).toMatchObject({ event: 'handshake', status: 200, body: 'graph-token' });
    expect(sender.subscriptions()).toEqual([
      { connector: 'teams', connectorId: 'abc-123', kibanaUrl: KIBANA, spaceId: 'ops' },
    ]);
  });

  it('refuses to register a connector whose handshake ack is wrong', async () => {
    const { sender } = setup(() => Response.json({ ok: true }, { status: 202 }));

    await expect(sender.subscribe({ ...subscription, connector: 'slack' })).rejects.toThrow(
      `slack's handshake failed: Kibana answered 202 {"ok":true}, where the vendor needs 200 {"challenge":"abc"}`
    );
    expect(sender.subscriptions()).toEqual([]);
  });

  it("sends an event with the vendor's headers and body, after setting its follow-up responses", async () => {
    const { sent, sender, setFixtures } = setup();
    await sender.subscribe({ ...subscription, connector: 'slack' });

    const delivery = await sender.send({ connector: 'slack', event: 'message' });

    expect(setFixtures).toHaveBeenCalledWith(connectors.slack.events.message.responses, 'slack');
    expect(sent[1]).toEqual({
      url: `${KIBANA}/api/actions/events/.slack2/abc-123`,
      headers: {
        'x-slack-request-timestamp': '1765530000',
        'content-type': 'application/json',
        'elastic-api-version': '2023-10-31',
        authorization: 'Bearer id.secret',
      },
      body: JSON.stringify(connectors.slack.events.message.body),
    });
    expect(delivery).toEqual({
      connector: 'slack',
      event: 'message',
      url: `${KIBANA}/api/actions/events/.slack2/abc-123`,
      status: 202,
      body: { ok: true },
    });
  });

  it('sends a form-encoded event, and a request given as is', async () => {
    const { sent, sender } = setup();
    await sender.subscribe({ ...subscription, connector: 'slack' });

    await sender.send({ connector: 'slack', event: 'slash_command' });
    await sender.send({ connector: 'slack', request: { body: { anything: true } } });

    expect(sent[1].body).toBe('command=%2Fkibana&text=status');
    expect(sent[1].headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(sent[2].body).toBe('{"anything":true}');
    expect(sender.deliveries('slack').map(({ event }) => event)).toEqual([
      'handshake',
      'slash_command',
      undefined,
    ]);
  });

  it('refuses events of a connector with no registered Kibana connector, unknown events, and rejected follow-ups', async () => {
    const { sender, setFixtures } = setup();
    await expect(sender.send({ connector: 'slack', event: 'message' })).rejects.toThrow(
      'slack has no Kibana connector to send to'
    );
    await sender.subscribe({ ...subscription, connector: 'slack' });
    await expect(sender.send({ connector: 'slack', event: 'nope' })).rejects.toThrow(
      'slack has no event nope; it has message, slash_command'
    );
    await expect(sender.send({ event: 'message' })).rejects.toThrow(
      'Name the connector: slack, teams have event fixtures'
    );
    setFixtures.mockReturnValueOnce([
      {
        source: 'fixture',
        operation: 'GET /conversations.history',
        violations: [{ message: 'body.ok must be boolean' }],
      },
    ] as never);
    await expect(sender.send({ connector: 'slack', event: 'message' })).rejects.toThrow(
      "The vendor's spec rejects the follow-up responses of slack's message: body.ok must be boolean"
    );
  });

  it('empties the deliveries on reset and keeps the registrations', async () => {
    const { sender } = setup();
    await sender.subscribe({ ...subscription, connector: 'slack' });
    sender.reset('slack');
    expect(sender.deliveries()).toEqual([]);
    expect(sender.subscriptions()).toHaveLength(1);
  });

  it('lists the event fixtures with the events they emit', () => {
    expect(setup().sender.events('teams')).toEqual([
      { connector: 'teams', event: 'channel_message', emits: ['channel_message'] },
    ]);
  });
});

describe('event bodies', () => {
  it('are encoded as the content type says, and reach the connector as Kibana parses them', () => {
    const form = {
      contentType: 'application/x-www-form-urlencoded',
      body: { a: '1', b: 'x y' },
    } as const;
    expect(encodeEventBody(form)).toBe('a=1&b=x+y');
    expect(ingressBodyOf(form)).toEqual({ a: '1', b: 'x y' });
    expect(ingressBodyOf({ contentType: 'text/plain', body: 'hi' })).toBe('hi');
    expect(ingressBodyOf({ body: { a: 1 } })).toEqual({ a: 1 });
  });
});
