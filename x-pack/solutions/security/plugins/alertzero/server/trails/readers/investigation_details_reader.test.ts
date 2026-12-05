/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { ConversationWithPermissions } from '@kbn/agent-builder-common';
import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import { TRAIL_INVESTIGATION_BOUNDS, TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createFakeConversations } from '../__fixtures__/fake_trail_deps';
import { readInvestigationDetails } from './investigation_details_reader';
import type { InvestigationDetails } from './investigation_details_reader';

const { maxInvestigations, maxEntities, maxEvents, maxEventTextLength, maxToolNames } =
  TRAIL_INVESTIGATION_BOUNDS;

const FIXTURE_ID = 'b5f5fbcd-2b1f-405d-8dae-7d032598ce4b';

/**
 * The example Investigation conversation as `GET /api/agent_builder/conversations/<id>` returned it.
 * Read as a file so the JSON keeps its own shape instead of a union of the literals.
 */
const realConversation: ConversationWithPermissions = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'investigation_conversation.json'), 'utf8')
);

/** A conversation of the given parts; the round trip through JSON also lets a test write a malformed shape. */
const conversationWith = (parts: object): ConversationWithPermissions =>
  JSON.parse(JSON.stringify({ ...realConversation, events: [], attachments: [], ...parts }));

const time = (second: number): string =>
  new Date(Date.UTC(2026, 10, 30, 12, 0, second)).toISOString();

const ACTOR = { type: 'user', id: 'u1', username: 'analyst', full_name: 'Ana Analyst' };

const userMessage = (second: number, message: unknown, actor: object = ACTOR) => ({
  id: `event-${second}`,
  type: 'user_message',
  created_at: time(second),
  actor,
  data: { message },
});

const agentRound = (second: number, data: object) => ({
  id: `event-${second}`,
  type: 'execution_terminated',
  created_at: time(second),
  actor: { type: 'agent', id: 'agent' },
  data,
});

const responded = (message: unknown) => ({ outcome: { type: 'responded', response: { message } } });

const toolCall = (toolId: unknown) => ({
  type: 'tool_call',
  tool_id: toolId,
  params: {},
  results: [],
});

const attachmentAdded = (second: number, data: object) => ({
  id: `event-${second}`,
  type: 'attachment_added',
  created_at: time(second),
  actor: ACTOR,
  data: { source: 'workflow', format: 2, current_version: 1, render_inline: false, ...data },
});

const attachmentOf = (id: string, type: string, extra: object = {}) => ({
  id,
  type,
  versions: [{ version: 1, data: {}, created_at: time(0), content_hash: 'h' }],
  current_version: 1,
  ...extra,
});

const impactOf = (versions: Array<{ version: number; entities: unknown }>, current: unknown) => ({
  id: 'impact',
  type: 'investigation_impact',
  hidden: true,
  current_version: current,
  versions: versions.map(({ version, entities }) => ({
    version,
    data: { entities },
    created_at: time(version),
    content_hash: `h${version}`,
  })),
});

const messages = (count: number) =>
  Array.from({ length: count }, (_, index) => userMessage(index + 1, `message ${index + 1}`));

const entityList = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `entity-${index + 1}` }));

const clientOf = (get: (id: string) => Promise<ConversationWithPermissions>) => {
  const { conversations } = createFakeConversations();
  const faked = jest.fn(get);
  const client: ConversationPublicClient = { ...conversations, get: faked };
  return { client, get: faked };
};

const readOne = async (
  conversation: ConversationWithPermissions
): Promise<InvestigationDetails> => {
  const { client } = clientOf(async () => conversation);
  const details = await readInvestigationDetails(
    client,
    [FIXTURE_ID],
    loggingSystemMock.createLogger()
  );
  const found = details.get(FIXTURE_ID);
  if (found === undefined) throw new Error('no details for the id');
  return found;
};

const readOk = async (conversation: ConversationWithPermissions) => {
  const details = await readOne(conversation);
  if (details.status !== 'ok') throw new Error(`expected ok, got ${details.reason}`);
  return details;
};

describe('readInvestigationDetails: a real conversation', () => {
  it('reads the entities and the non-hidden events of the recorded Investigation', async () => {
    const details = await readOk(realConversation);

    expect(details.entities).toEqual([
      {
        id: 'host:gke-prod-cluster-billing-api-7f3a',
        name: 'gke-prod-cluster-billing-api-7f3a',
        type: 'host',
      },
      {
        id: 'user:liveness-probe@prod-billing-project.iam.gserviceaccount.com',
        name: 'liveness-probe@prod-billing-project.iam.gserviceaccount.com',
        type: 'user',
      },
    ]);
    // 4 of the 7 events count: the creation, the hidden impact attachment and the metadata update do not.
    expect(details.eventCount).toBe(4);
    expect(details.events).toEqual([
      {
        id: '6492a5e0-8643-4599-a33f-2c76dc3319ba',
        kind: 'attachment',
        time: '2026-11-30T15:29:05.755Z',
        attachmentType: 'security.alerts',
        text: 'Alerts in this Investigation',
      },
      {
        id: 'e683ab30-ee51-4094-b97f-938428bdc266',
        kind: 'message',
        time: '2026-11-30T15:29:06.378Z',
        author: 'Alert Triage worker',
        text: 'Proposing to close **2 alerts** out of 4 analyzed from rule **gcp processes** as false positives.',
      },
      {
        id: '68a0b6a2-526b-44c9-ad1f-6759146f2943',
        kind: 'message',
        time: '2026-11-30T15:29:11.711Z',
        author: 'Alert Triage worker',
        // The recorded line has 222 characters: cut to the cap, ending with the marker.
        text: 'Closure of 2 alerts classified as false positive at or above the 0.5 confidence floor was handed to the closure review. Autonomy level: manual. A human decision is required. This Investigation is clo…',
      },
      {
        id: '1fda1f32-c1f5-4366-8794-6ea5c6798b94',
        kind: 'attachment',
        time: '2026-11-30T15:29:20.271Z',
        attachmentType: 'platform.proposal',
      },
    ]);
  });

  it('is JSON-serializable without loss', async () => {
    const details = await readOk(realConversation);
    expect(JSON.parse(JSON.stringify(details))).toEqual(details);
  });
});

describe('readInvestigationDetails: the event kinds', () => {
  it('maps a user message and an agent message to a message, authored by the full name, else the username', async () => {
    const details = await readOk(
      conversationWith({
        events: [
          userMessage(1, 'from a user', ACTOR),
          userMessage(2, 'from a username only', { type: 'user', id: 'u2', username: 'bob' }),
          userMessage(3, 'no actor name', { type: 'user', id: 'u3' }),
          {
            ...userMessage(4, 'from the agent'),
            type: 'agent_message',
            actor: { type: 'agent', id: 'a', full_name: 'The agent' },
          },
        ],
      })
    );

    expect(details.events.map(({ kind, author, text }) => ({ kind, author, text }))).toEqual([
      { kind: 'message', author: 'Ana Analyst', text: 'from a user' },
      { kind: 'message', author: 'bob', text: 'from a username only' },
      { kind: 'message', author: undefined, text: 'no actor name' },
      { kind: 'message', author: 'The agent', text: 'from the agent' },
    ]);
  });

  it('maps a terminated execution to an agent round: the first line of the response and the tool names', async () => {
    const details = await readOk(
      conversationWith({
        events: [
          agentRound(1, {
            ...responded('first line\nsecond line'),
            steps: [
              toolCall('platform.core.search'),
              { type: 'reasoning', reasoning: 'thinking', tool_id: 'not-a-tool' },
              toolCall('security.get_alerts'),
            ],
          }),
        ],
      })
    );

    expect(details.events).toEqual([
      {
        id: 'event-1',
        kind: 'agent_round',
        time: time(1),
        text: 'first line',
        tools: ['platform.core.search', 'security.get_alerts'],
      },
    ]);
  });

  it('keeps an agent round that asked a question: it has no text and no tools', async () => {
    const details = await readOk(
      conversationWith({
        events: [agentRound(1, { outcome: { type: 'prompt_requested', prompts: [] } })],
      })
    );
    expect(details.events).toEqual([{ id: 'event-1', kind: 'agent_round', time: time(1) }]);
  });

  it('maps an added attachment to an attachment: its type and description', async () => {
    const details = await readOk(
      conversationWith({
        attachments: [attachmentOf('att-1', 'security.alerts', { description: 'the alerts' })],
        events: [
          attachmentAdded(1, { attachment_id: 'att-1', attachment_type: 'security.alerts' }),
        ],
      })
    );
    expect(details.events).toEqual([
      {
        id: 'event-1',
        kind: 'attachment',
        time: time(1),
        attachmentType: 'security.alerts',
        text: 'the alerts',
      },
    ]);
  });

  it('skips every other event type', async () => {
    const others = [
      'conversation_created',
      'metadata_updated',
      'prompt_response',
      'execution_started',
      'execution_step',
      'execution_failed',
      'execution_aborted',
      'attachment_updated',
      'attachment_deleted',
      'attachment_restored',
      'something_new',
    ].map((type, index) => ({
      id: `other-${index}`,
      type,
      created_at: time(index),
      actor: ACTOR,
      data: { message: 'text', attachment_id: 'att-1', attachment_type: 'x' },
    }));
    const details = await readOk(
      conversationWith({ events: [...others, userMessage(50, 'kept')] })
    );

    expect(details.eventCount).toBe(1);
    expect(details.events.map(({ id }) => id)).toEqual(['event-50']);
  });

  it('skips the events of a hidden attachment: by the attachment, and by the event itself', async () => {
    const details = await readOk(
      conversationWith({
        attachments: [
          attachmentOf('hidden-by-attachment', 'some.type', { hidden: true }),
          attachmentOf('visible', 'some.type'),
        ],
        events: [
          attachmentAdded(1, {
            attachment_id: 'hidden-by-attachment',
            attachment_type: 'some.type',
          }),
          attachmentAdded(2, { attachment_id: 'not-stored', attachment_type: 'x', hidden: true }),
          attachmentAdded(3, { attachment_id: 'visible', attachment_type: 'some.type' }),
        ],
      })
    );

    expect(details.eventCount).toBe(1);
    expect(details.events.map(({ id }) => id)).toEqual(['event-3']);
  });

  it('skips the event of a soft-deleted attachment and keeps the ones of an active or unmarked one', async () => {
    const details = await readOk(
      conversationWith({
        attachments: [
          attachmentOf('deleted', 'some.type', { active: false }),
          attachmentOf('active', 'some.type', { active: true }),
          attachmentOf('unmarked', 'some.type'),
        ],
        events: [
          attachmentAdded(1, { attachment_id: 'deleted', attachment_type: 'some.type' }),
          attachmentAdded(2, { attachment_id: 'active', attachment_type: 'some.type' }),
          attachmentAdded(3, { attachment_id: 'unmarked', attachment_type: 'some.type' }),
          attachmentAdded(4, { attachment_id: 'not-stored', attachment_type: 'some.type' }),
        ],
      })
    );

    expect(details.eventCount).toBe(3);
    expect(details.events.map(({ id }) => id)).toEqual(['event-2', 'event-3', 'event-4']);
  });

  it('counts every mapped event in eventCount, not only the ones carried', async () => {
    const details = await readOk(conversationWith({ events: messages(maxEvents + 5) }));
    expect(details.eventCount).toBe(maxEvents + 5);
    expect(details.events).toHaveLength(maxEvents);
  });
});

describe('readInvestigationDetails: the entities', () => {
  it('reads the entities of the current version of the impact attachment', async () => {
    const attachments = [
      impactOf(
        [
          { version: 1, entities: [{ id: 'old' }] },
          { version: 2, entities: [{ id: 'new', name: 'New', type: 'host' }] },
        ],
        2
      ),
    ];
    expect((await readOk(conversationWith({ attachments }))).entities).toEqual([
      { id: 'new', name: 'New', type: 'host' },
    ]);

    const [impact] = attachments;
    expect(
      (await readOk(conversationWith({ attachments: [{ ...impact, current_version: 1 }] })))
        .entities
    ).toEqual([{ id: 'old' }]);
  });

  it('has no entities from a soft-deleted impact attachment, and reads an active one next to it', async () => {
    const versions = [{ version: 1, entities: [{ id: 'a' }] }];
    const deleted = { ...impactOf(versions, 1), active: false };
    expect((await readOk(conversationWith({ attachments: [deleted] }))).entities).toEqual([]);

    const active = { ...impactOf([{ version: 1, entities: [{ id: 'b' }] }], 1), id: 'impact-2' };
    expect((await readOk(conversationWith({ attachments: [deleted, active] }))).entities).toEqual([
      { id: 'b' },
    ]);
    expect(
      (await readOk(conversationWith({ attachments: [{ ...active, active: true }] }))).entities
    ).toEqual([{ id: 'b' }]);
  });

  it('has no entities when the current version is missing, or no impact attachment exists', async () => {
    const versions = [{ version: 1, entities: [{ id: 'a' }] }];
    expect(
      (await readOk(conversationWith({ attachments: [impactOf(versions, 7)] }))).entities
    ).toEqual([]);
    expect(
      (await readOk(conversationWith({ attachments: [impactOf(versions, 'x')] }))).entities
    ).toEqual([]);
    expect(
      (
        await readOk(
          conversationWith({
            attachments: [{ ...impactOf(versions, 1), type: 'other', id: 'o' }],
          })
        )
      ).entities
    ).toEqual([]);
  });

  it('requires the id, keeps name and type when they are text, and keeps only what exists', async () => {
    const entities = [
      { name: 'no id' },
      { id: '', name: 'empty id' },
      { id: 42, name: 'numeric id' },
      'a string',
      null,
      { id: 'only-id' },
      { id: 'bad-parts', name: 5, type: ['host'] },
      { id: 'empty-parts', name: '', type: '' },
      { id: 'full', name: 'Full', type: 'host', evidence: { big: 'object' }, featureId: 'f' },
    ];
    const details = await readOk(
      conversationWith({ attachments: [impactOf([{ version: 1, entities }], 1)] })
    );
    expect(details.entities).toEqual([
      { id: 'only-id' },
      { id: 'bad-parts' },
      { id: 'empty-parts' },
      { id: 'full', name: 'Full', type: 'host' },
    ]);
  });

  it('reads no entities from a malformed attachment list or entity list', async () => {
    for (const attachments of [
      null,
      'x',
      { a: 1 },
      [null, 3, 'x'],
      [{ type: 'investigation_impact', versions: 'no', current_version: 1 }],
      [{ type: 'investigation_impact', versions: [null], current_version: 1 }],
      [impactOf([{ version: 1, entities: 'no' }], 1)],
      [impactOf([{ version: 1, entities: { id: 'a' } }], 1)],
      [{ ...impactOf([{ version: 1, entities: [{ id: 'a' }] }], 1), versions: [{ version: 1 }] }],
    ]) {
      expect((await readOk(conversationWith({ attachments }))).entities).toEqual([]);
    }
  });

  it('caps the entities: all at the cap, the first ones at cap + 1', async () => {
    const at = (count: number) =>
      readOk(
        conversationWith({
          attachments: [impactOf([{ version: 1, entities: entityList(count) }], 1)],
        })
      );

    const atCap = await at(maxEntities);
    expect(atCap.entities.map(({ id }) => id)).toEqual(entityList(maxEntities).map(({ id }) => id));

    const overCap = await at(maxEntities + 1);
    expect(overCap.entities).toHaveLength(maxEntities);
    expect(overCap.entities.at(-1)).toEqual({ id: `entity-${maxEntities}` });
  });

  it('skips a duplicate entity id', async () => {
    const entities = [{ id: 'a', name: 'first' }, { id: 'a', name: 'second' }, { id: 'b' }];
    const details = await readOk(
      conversationWith({ attachments: [impactOf([{ version: 1, entities }], 1)] })
    );
    expect(details.entities).toEqual([{ id: 'a', name: 'first' }, { id: 'b' }]);
  });
});

describe('readInvestigationDetails: the bounds on events', () => {
  it('carries all the events at the cap, oldest first', async () => {
    const details = await readOk(conversationWith({ events: messages(maxEvents) }));
    expect(details.eventCount).toBe(maxEvents);
    expect(details.events.map(({ id }) => id)).toEqual(
      Array.from({ length: maxEvents }, (_, index) => `event-${index + 1}`)
    );
  });

  it('carries the latest events at cap + 1: the earliest one is left out', async () => {
    const details = await readOk(conversationWith({ events: messages(maxEvents + 1) }));
    expect(details.eventCount).toBe(maxEvents + 1);
    expect(details.events).toHaveLength(maxEvents);
    expect(details.events[0].id).toBe('event-2');
    expect(details.events.at(-1)?.id).toBe(`event-${maxEvents + 1}`);
  });

  it('puts the latest events in time order, oldest first, whatever order they were stored in', async () => {
    const stored = [...messages(maxEvents + 3)].reverse();
    const details = await readOk(conversationWith({ events: stored }));
    expect(details.events.map(({ id }) => id)).toEqual(
      Array.from({ length: maxEvents }, (_, index) => `event-${index + 4}`)
    );
  });

  it('drops an event with no usable time, and an event with no id', async () => {
    const details = await readOk(
      conversationWith({
        events: [
          { ...userMessage(1, 'no time'), created_at: undefined },
          { ...userMessage(2, 'bad time'), created_at: 'yesterday' },
          { ...userMessage(3, 'no id'), id: undefined },
          { ...userMessage(4, 'numeric id'), id: 4 },
          userMessage(5, 'kept'),
        ],
      })
    );
    expect(details.events.map(({ text }) => text)).toEqual(['kept']);
    expect(details.eventCount).toBe(1);
  });
});

describe('readInvestigationDetails: the bounds on text', () => {
  const longLine = (length: number): string => 'a'.repeat(length);

  it('keeps an event text of the cap as it is and cuts one of cap + 1 to the cap, ending with one marker', async () => {
    const details = await readOk(
      conversationWith({
        events: [
          userMessage(1, longLine(maxEventTextLength)),
          userMessage(2, longLine(maxEventTextLength + 1)),
        ],
      })
    );
    const [atCap, overCap] = details.events;
    expect(atCap.text).toBe(longLine(maxEventTextLength));
    expect(overCap.text).toBe(`${longLine(maxEventTextLength - 1)}…`);
    expect(overCap.text).toHaveLength(maxEventTextLength);
  });

  it('cuts an event id to the cap and keeps the event', async () => {
    const details = await readOk(
      conversationWith({
        events: [{ ...userMessage(1, 'hello'), id: longLine(5000) }],
      })
    );
    expect(details.eventCount).toBe(1);
    expect(details.events).toHaveLength(1);
    expect(details.events[0].id).toBe(`${longLine(maxEventTextLength - 1)}…`);
  });

  it('cuts the text of an agent round and of an attachment the same way', async () => {
    const details = await readOk(
      conversationWith({
        attachments: [attachmentOf('att', 'x', { description: longLine(maxEventTextLength + 1) })],
        events: [
          agentRound(1, responded(longLine(maxEventTextLength + 1))),
          attachmentAdded(2, { attachment_id: 'att', attachment_type: 'x' }),
        ],
      })
    );
    expect(details.events.map(({ text }) => text)).toEqual([
      `${longLine(maxEventTextLength - 1)}…`,
      `${longLine(maxEventTextLength - 1)}…`,
    ]);
  });

  it('cuts an author name and an entity name to the cap', async () => {
    const details = await readOk(
      conversationWith({
        attachments: [
          impactOf(
            [{ version: 1, entities: [{ id: 'e', name: longLine(maxEventTextLength + 1) }] }],
            1
          ),
        ],
        events: [userMessage(1, 'hi', { ...ACTOR, full_name: longLine(maxEventTextLength + 1) })],
      })
    );
    expect(details.events[0].author).toBe(`${longLine(maxEventTextLength - 1)}…`);
    expect(details.entities[0].name).toBe(`${longLine(maxEventTextLength - 1)}…`);
  });

  it('takes the first line only, so a later long line does not count', async () => {
    const details = await readOk(
      conversationWith({
        events: [
          userMessage(1, `short\r\n${longLine(5000)}`),
          userMessage(2, `\n\n  \nthird line\n${longLine(5000)}`),
        ],
      })
    );
    expect(details.events.map(({ text }) => text)).toEqual(['short', 'third line']);
  });

  it('keeps all the tool names at the cap and the first ones at cap + 1', async () => {
    const calls = (count: number) =>
      Array.from({ length: count }, (_, index) => toolCall(`tool-${index + 1}`));
    const details = await readOk(
      conversationWith({
        events: [
          agentRound(1, { ...responded('a'), steps: calls(maxToolNames) }),
          agentRound(2, { ...responded('b'), steps: calls(maxToolNames + 1) }),
        ],
      })
    );
    const expected = Array.from({ length: maxToolNames }, (_, index) => `tool-${index + 1}`);
    expect(details.events[0].tools).toEqual(expected);
    expect(details.events[1].tools).toEqual(expected);
  });

  it('cuts a long tool name to the cap', async () => {
    const details = await readOk(
      conversationWith({
        events: [
          agentRound(1, { ...responded('a'), steps: [toolCall(longLine(maxEventTextLength + 1))] }),
        ],
      })
    );
    expect(details.events[0].tools).toEqual([`${longLine(maxEventTextLength - 1)}…`]);
  });

  it('cuts the first line, not the whole text, of a 5,000 character message', async () => {
    const details = await readOk(conversationWith({ events: [userMessage(1, longLine(5000))] }));
    expect(details.events[0].text).toHaveLength(maxEventTextLength);
  });
});

describe('readInvestigationDetails: hostile text stays text', () => {
  const hostile = [
    '<img src=x onerror=alert(1)>',
    '[click](javascript:alert(1))',
    '**bold** `code` # heading',
    '‮evil‬ rtl',
    'nul\u0000bell\u0007end',
  ];

  it('returns the text of events, authors, entities, tools and descriptions exactly as it was', async () => {
    const details = await readOk(
      conversationWith({
        attachments: [
          attachmentOf('att', 'x', { description: hostile[1] }),
          impactOf(
            [{ version: 1, entities: [{ id: hostile[2], name: hostile[0], type: hostile[3] }] }],
            1
          ),
        ],
        events: [
          userMessage(1, hostile[0], { ...ACTOR, full_name: hostile[3] }),
          userMessage(2, hostile[4]),
          agentRound(3, { ...responded(hostile[2]), steps: [toolCall(hostile[1])] }),
          attachmentAdded(4, { attachment_id: 'att', attachment_type: hostile[0] }),
        ],
      })
    );

    expect(details.entities).toEqual([{ id: hostile[2], name: hostile[0], type: hostile[3] }]);
    expect(details.events).toEqual([
      { id: 'event-1', kind: 'message', time: time(1), author: hostile[3], text: hostile[0] },
      { id: 'event-2', kind: 'message', time: time(2), author: 'Ana Analyst', text: hostile[4] },
      { id: 'event-3', kind: 'agent_round', time: time(3), text: hostile[2], tools: [hostile[1]] },
      {
        id: 'event-4',
        kind: 'attachment',
        time: time(4),
        attachmentType: 'x',
        text: hostile[1],
      },
    ]);
  });
});

describe('readInvestigationDetails: malformed shapes drop only their own piece', () => {
  it('reads no events from a missing or malformed event list', async () => {
    for (const events of [undefined, null, 'x', { a: 1 }, 5]) {
      const details = await readOk(conversationWith({ events }));
      expect(details).toMatchObject({ eventCount: 0, events: [] });
    }
  });

  it('drops an event that is not an object, or has no data, or has a message that is not text', async () => {
    const details = await readOk(
      conversationWith({
        events: [
          null,
          7,
          'event',
          [],
          { ...userMessage(1, 'x'), data: undefined },
          { ...userMessage(2, 'x'), data: 'text' },
          userMessage(3, undefined),
          userMessage(4, 12),
          userMessage(5, ''),
          userMessage(6, ' \n '),
          { ...agentRound(7, {}), data: undefined },
          attachmentAdded(8, { attachment_id: 5, attachment_type: 'x' }),
          attachmentAdded(9, { attachment_id: 'a', attachment_type: undefined }),
          userMessage(10, 'kept'),
        ],
      })
    );
    expect(details.events.map(({ id }) => id)).toEqual(['event-10']);
    expect(details.eventCount).toBe(1);
  });

  it('keeps an agent round whose response or steps are malformed, without that piece', async () => {
    const rounds = [
      { data: { outcome: 'responded', steps: 'no' }, expected: {} },
      { data: { outcome: { type: 'responded' }, steps: { a: 1 } }, expected: {} },
      { data: { outcome: { type: 'responded', response: 'text' } }, expected: {} },
      { data: { outcome: { type: 'responded', response: { message: 5 } } }, expected: {} },
      { data: { outcome: { type: 'responded', response: { message: '' } } }, expected: {} },
      {
        data: {
          ...responded('kept text'),
          steps: [null, 3, 'x', {}, toolCall(7), toolCall(''), toolCall(undefined), toolCall('ok')],
        },
        expected: { text: 'kept text', tools: ['ok'] },
      },
    ];
    const details = await readOk(
      conversationWith({ events: rounds.map(({ data }, index) => agentRound(index + 1, data)) })
    );
    expect(details.events).toEqual(
      rounds.map(({ expected }, index) => ({
        id: `event-${index + 1}`,
        kind: 'agent_round',
        time: time(index + 1),
        ...expected,
      }))
    );
  });

  it('keeps an added attachment that is not in the attachment list, by what the event recorded', async () => {
    const details = await readOk(
      conversationWith({
        attachments: [null, 5, 'x', { id: 7 }, { type: 'x' }],
        events: [
          attachmentAdded(1, {
            attachment_id: 'gone',
            attachment_type: 'some.type',
            description: 'recorded description',
          }),
        ],
      })
    );
    expect(details.events).toEqual([
      {
        id: 'event-1',
        kind: 'attachment',
        time: time(1),
        attachmentType: 'some.type',
        text: 'recorded description',
      },
    ]);
  });

  it('reads the events of a conversation whose attachment list is not a list', async () => {
    const details = await readOk(
      conversationWith({
        attachments: 'no',
        events: [
          attachmentAdded(1, { attachment_id: 'a', attachment_type: 't' }),
          userMessage(2, 'b'),
        ],
      })
    );
    expect(details.eventCount).toBe(2);
  });

  it('reads an empty conversation as no entities and no events, not as a failure', async () => {
    expect(await readOne(conversationWith({}))).toEqual({
      status: 'ok',
      entities: [],
      eventCount: 0,
      events: [],
    });
  });

  it('does not throw for a conversation that is not an object', async () => {
    for (const value of [null, undefined, 'x', 3]) {
      const { client } = clientOf(async () => JSON.parse(JSON.stringify({ value })).value);
      const details = await readInvestigationDetails(
        client,
        ['a'],
        loggingSystemMock.createLogger()
      );
      expect(details.get('a')).toEqual({
        status: 'ok',
        entities: [],
        eventCount: 0,
        events: [],
      });
    }
  });
});

describe('readInvestigationDetails: failures', () => {
  it('gives unavailable for the id whose get throws, still reads the others, and logs without the content', async () => {
    const logger = loggingSystemMock.createLogger();
    const { client, get } = clientOf(async (id) => {
      if (id === 'broken') throw new Error('storage exploded');
      return conversationWith({ events: [userMessage(1, 'SECRET TEXT')] });
    });

    const details = await readInvestigationDetails(client, ['a', 'broken', 'b'], logger);

    expect(get).toHaveBeenCalledTimes(3);
    expect(details.get('broken')).toEqual({
      status: 'unavailable',
      reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsUnreadable,
    });
    expect(details.get('a')).toMatchObject({ status: 'ok', eventCount: 1 });
    expect(details.get('b')).toMatchObject({ status: 'ok', eventCount: 1 });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [message] = jest.mocked(logger.warn).mock.calls[0];
    expect(String(message)).toContain('broken');
    expect(String(message)).not.toContain('SECRET TEXT');
  });

  it('gives the same unavailable reason when the get is refused, and logs that it was not allowed', async () => {
    const logger = loggingSystemMock.createLogger();
    const refused = Object.assign(new Error('forbidden'), { statusCode: 403 });
    const { client } = clientOf(async () => {
      throw refused;
    });

    const details = await readInvestigationDetails(client, ['a'], logger);

    expect(details.get('a')).toEqual({
      status: 'unavailable',
      reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsUnreadable,
    });
    expect(String(jest.mocked(logger.warn).mock.calls[0][0])).toContain('not allowed');
  });

  it('handles a get that throws before returning a promise', async () => {
    const { conversations } = createFakeConversations();
    const client: ConversationPublicClient = {
      ...conversations,
      get: jest.fn(() => {
        throw new Error('sync failure');
      }),
    };
    const details = await readInvestigationDetails(client, ['a'], loggingSystemMock.createLogger());
    expect(details.get('a')).toEqual({
      status: 'unavailable',
      reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsUnreadable,
    });
  });

  it('reads every id at the cap and does not load the ones beyond it, in the given order', async () => {
    const ids = Array.from({ length: maxInvestigations + 1 }, (_, index) => `inv-${index + 1}`);
    const { client, get } = clientOf(async () => conversationWith({}));

    const atCap = await readInvestigationDetails(
      client,
      ids.slice(0, maxInvestigations),
      loggingSystemMock.createLogger()
    );
    expect(get).toHaveBeenCalledTimes(maxInvestigations);
    expect([...atCap.values()].every(({ status }) => status === 'ok')).toBe(true);

    get.mockClear();
    const overCap = await readInvestigationDetails(client, ids, loggingSystemMock.createLogger());
    expect(get).toHaveBeenCalledTimes(maxInvestigations);
    expect(get).not.toHaveBeenCalledWith(ids[maxInvestigations]);
    expect([...overCap.keys()]).toEqual(ids);
    expect(overCap.get(ids[maxInvestigations])).toEqual({
      status: 'unavailable',
      reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsNotLoaded,
    });
    expect(overCap.get(ids[maxInvestigations - 1])?.status).toBe('ok');
  });

  it('counts only distinct ids against the cap', async () => {
    const distinct = Array.from({ length: maxInvestigations }, (_, index) => `inv-${index + 1}`);
    const { client, get } = clientOf(async () => conversationWith({}));

    const details = await readInvestigationDetails(
      client,
      [...distinct, ...distinct],
      loggingSystemMock.createLogger()
    );

    expect(get).toHaveBeenCalledTimes(maxInvestigations);
    expect([...details.values()].every(({ status }) => status === 'ok')).toBe(true);
  });

  it('reads each distinct id once', async () => {
    const { client, get } = clientOf(async () => conversationWith({}));
    const details = await readInvestigationDetails(
      client,
      ['a', 'b', 'a', 'a', 'b'],
      loggingSystemMock.createLogger()
    );
    expect(get).toHaveBeenCalledTimes(2);
    expect([...details.keys()]).toEqual(['a', 'b']);
  });

  it('returns an empty map and reads nothing for no ids', async () => {
    const { client, get } = clientOf(async () => conversationWith({}));
    expect(
      (await readInvestigationDetails(client, [], loggingSystemMock.createLogger())).size
    ).toBe(0);
    expect(get).not.toHaveBeenCalled();
  });

  it('starts all the reads before any of them has finished', async () => {
    const pending: Array<() => void> = [];
    const { client, get } = clientOf(
      (_id) =>
        new Promise<ConversationWithPermissions>((resolve) => {
          pending.push(() => resolve(conversationWith({})));
        })
    );

    const reading = readInvestigationDetails(
      client,
      ['a', 'b', 'c'],
      loggingSystemMock.createLogger()
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(get).toHaveBeenCalledTimes(3);

    pending.forEach((finish) => finish());
    expect((await reading).size).toBe(3);
  });
});
