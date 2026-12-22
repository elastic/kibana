/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { accessPatternAttributes, renderContent } from '../dreaming/access_patterns';
import { kindOf, type DreamedKi } from '../dreaming/dreamed_ki';
import { gatherMaintenance, parseRelationship, type GatherOptions } from './gather';
import type { ChangeCursor, ChangedPage, MaintenanceReader } from './reader';

const WRITER = 'workflow://system-context-engine-maintenance-a';
const deleted = { lifecycle: { status: 'deleted' as const } };
const derivedFrom = (...ids: string[]) =>
  ids.map((id) => ({ uri: `ki://${id}`, relation: 'derived_from' as const }));
const derivedFromSessionMemories = (...ids: string[]) =>
  ids.map((id) => ({ uri: `session-memory://${id}`, relation: 'derived_from' as const }));

const sessionMemory = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id: `session-memory:${id}`,
  type: 'memory.session',
  title: `Session memory ${id}`,
  content: `What ${id} says.`,
  ...overrides,
});

const memory = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'memory.session_fact',
  title: `Memory ${id}`,
  content: `What ${id} says.`,
  ...overrides,
});

const fact = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'fact.preference',
  title: `Fact ${id}`,
  content: `Fact ${id}.`,
  references: derivedFrom('m-1'),
  ...overrides,
});

const entity = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'entity.person',
  title: `Entity ${id}`,
  references: derivedFrom('m-1'),
  ...overrides,
});

const relationship = (from: string, relation: string, to: string, overrides = {}): DreamedKi => ({
  id: `rel-${from}-${relation}-${to}`,
  type: 'memory.relationship',
  title: `${from} ${relation} ${to}`,
  attributes: {
    'relationship.from': from,
    'relationship.relation': relation,
    'relationship.to': to,
  },
  ...overrides,
});

const restrictedTo = (name: string) => ({
  kibana: { privileges: [{ space: 'default', name: [name], count: 1 }] },
});

const cursorAt = (position: number) => ({
  from: `2026-11-02T00:00:00.${String(position).padStart(3, '0')}Z`,
  afterId: `cursor-${position}`,
});

const fakeReader = (
  stored: DreamedKi[],
  {
    changed = [],
    resume,
    similar = {},
    forgotten = [],
    forgottenCursors = forgotten.map((id) => ({ from: '2026-11-01T12:00:00.000Z', afterId: id })),
    forgottenResume,
  }: Partial<Omit<ChangedPage, 'cursors'>> & {
    changed?: DreamedKi[];
    similar?: Record<string, string[]>;
    forgotten?: string[];
    forgottenCursors?: ChangeCursor[];
    forgottenResume?: ChangeCursor;
  } = {}
): MaintenanceReader => {
  const byId = new Map(stored.map((ki) => [ki.id, ki]));
  const byIds = async (ids: readonly string[]) =>
    new Map(ids.flatMap((id) => (byId.has(id) ? [[id, byId.get(id)!] as const] : [])));
  return {
    changedSince: async () => ({
      kis: changed,
      cursors: changed.map((_, position) => cursorAt(position)),
      ...(resume && { resume }),
    }),
    latestByIds: byIds,
    citing: async (uris) =>
      stored.filter(
        (ki) =>
          kindOf(ki) !== undefined && (ki.references ?? []).some(({ uri }) => uris.includes(uri))
      ),
    linking: async (kiIds) =>
      stored.filter(
        ({ type, attributes }) =>
          type === 'memory.relationship' &&
          [attributes?.['relationship.from'], attributes?.['relationship.to']].some((endId) =>
            kiIds.includes(String(endId))
          )
      ),
    sweep: async (afterId, size) =>
      stored
        .filter((ki) => kindOf(ki) !== undefined && (!afterId || ki.id > afterId))
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, size),
    similar: async (items) =>
      new Map(items.map((ki) => [ki.id, (similar[ki.id] ?? []).map((id) => byId.get(id)!)])),
    forgottenSessionMemories: async () => ({
      memoryIds: forgotten,
      cursors: forgottenCursors,
      ...(forgottenResume && { resume: forgottenResume }),
    }),
    sessionMemories: byIds,
    countLiveItems: async () =>
      stored.filter((ki) => kindOf(ki) !== undefined && ki.governance !== deleted).length,
  };
};

const options: GatherOptions = {
  spaceId: 'default',
  writerUri: WRITER,
  neighbors: 5,
  sweepSize: 0,
  maxStaleRemovalsPercent: 50,
  maxModelRemovalsPercent: 30,
  since: '2026-11-01T00:00:00.000Z',
};

describe('parseRelationship', () => {
  it('reads the ends and type of a relationship, whatever its ids contain', () => {
    const ki = relationship('entity|a', 'knows', 'entity|b', { description: 'They met.' });

    expect(parseRelationship(ki)).toEqual({
      ki,
      id: ki.id,
      from: 'entity|a',
      relation: 'knows',
      to: 'entity|b',
      description: 'They met.',
    });
  });

  it.each(['relationship.from', 'relationship.relation', 'relationship.to'])(
    'ignores a relationship without %s',
    (attribute) => {
      const ki = relationship('entity-a', 'knows', 'entity-b');
      const { [attribute]: _missing, ...attributes } = ki.attributes ?? {};

      expect(parseRelationship({ ...ki, attributes })).toBeUndefined();
    }
  );
});

describe('gatherMaintenance', () => {
  it('reviews changed items with their similar items, skipping its own writes', async () => {
    const stored = [
      memory('m-1'),
      fact('fact-a'),
      fact('fact-b'),
      fact('fact-c', { governance: { provenance: { updated_by: { uri: WRITER, metadata: {} } } } }),
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, {
        changed: [stored[1], stored[3]],
        similar: { 'fact-a': ['fact-b', 'fact-a'] },
      }),
      options
    );

    expect(output.reviewed).toBe(1);
    expect(output.batches).toEqual([
      {
        audience: 'open',
        items: [
          expect.objectContaining({
            id: 'fact-a',
            kind: 'fact',
            reasons: ['changed'],
            neighbor_ids: ['fact-b'],
            occurrences: 1,
          }),
        ],
        neighbors: [expect.objectContaining({ id: 'fact-b' })],
        about_facts: [],
        relationships: [],
      },
    ]);
  });

  it('only compares items with others of their kind and audience', async () => {
    const restricted = { kibana: { privileges: [{ space: 'default', name: ['a'], count: 1 }] } };
    const stored = [
      memory('m-1'),
      fact('fact-a'),
      fact('fact-hidden', { permissions: restricted }),
      entity('entity-a'),
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, {
        changed: [stored[1]],
        similar: { 'fact-a': ['fact-hidden', 'entity-a'] },
      }),
      options
    );

    expect(output.batches[0].items[0].neighbor_ids).toBeUndefined();
    expect(output.batches[0].neighbors).toEqual([]);
  });

  it('never shows as a neighbor an item the run tombstones', async () => {
    const stored = [
      memory('m-1'),
      memory('m-gone', { governance: deleted }),
      fact('fact-a'),
      fact('fact-dead', { references: derivedFrom('m-gone') }),
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, {
        changed: [stored[1], stored[2]],
        similar: { 'fact-a': ['fact-dead'] },
      }),
      options
    );

    expect(output.fixes).toEqual([expect.objectContaining({ id: 'fact-dead' })]);
    expect(output.batches[0].items[0].neighbor_ids).toBeUndefined();
    expect(output.batches[0].neighbors).toEqual([]);
  });

  it('never shows an item the run rewrites as a neighbor, nor neighbors of it', async () => {
    const stored = [
      memory('m-1'),
      memory('m-gone', { governance: deleted }),
      fact('fact-a'),
      fact('fact-partial', { references: derivedFrom('m-1', 'm-gone') }),
      fact('fact-b'),
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, {
        changed: [stored[1], stored[2]],
        similar: { 'fact-a': ['fact-partial'], 'fact-partial': ['fact-a', 'fact-b'] },
      }),
      options
    );

    const items = output.batches.flatMap((batch) => batch.items);
    expect(items.map(({ id }) => id)).toEqual(['fact-a', 'fact-partial']);
    expect(items.map(({ neighbor_ids: neighborIds }) => neighborIds)).toEqual([
      undefined,
      undefined,
    ]);
    expect(output.batches.flatMap(({ neighbors }) => neighbors)).toEqual([]);
  });

  it('leaves out items and relationships that belong to one user, even broken ones', async () => {
    const stored = [
      memory('m-1'),
      entity('entity-a'),
      entity('entity-mine', { user_id: 'u-1' }),
      entity('entity-b'),
      entity('entity-gone', { governance: deleted }),
      relationship('entity-a', 'knows', 'entity-mine'),
      relationship('entity-a', 'manages', 'entity-b', { user_id: 'u-1' }),
      relationship('entity-a', 'mentors', 'entity-gone', { user_id: 'u-1' }),
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, {
        changed: [stored[1], stored[2]],
        similar: { 'entity-a': ['entity-mine'] },
      }),
      options
    );

    expect(output.batches.flatMap(({ items }) => items.map(({ id }) => id))).toEqual(['entity-a']);
    expect(output.batches[0].neighbors).toEqual([]);
    expect(output.batches[0].relationships).toEqual([]);
    expect(output.fixes).toEqual([]);
  });

  it('tombstones items whose memories were all deleted, and rewrites those that lost some', async () => {
    const stored = [
      memory('m-1', { governance: deleted }),
      memory('m-2'),
      fact('fact-lost'),
      fact('fact-partial', { references: derivedFrom('m-1', 'm-2') }),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[0]] }), options);

    expect(output.fixes).toEqual([
      { id: 'fact-lost', change: 'tombstoned', reason: 'Every memory it came from was deleted.' },
    ]);
    expect(output.batches[0].items).toEqual([
      expect.objectContaining({
        id: 'fact-partial',
        reasons: ['lost_sources'],
        lost_source_ids: ['m-1'],
        remaining_memories: [{ id: 'm-2', title: 'Memory m-2', content: 'What m-2 says.' }],
      }),
    ]);
    expect(output.counts).toEqual({
      changed: 0,
      lost_sources: 1,
      about_facts_changed: 0,
      sweep: 0,
      retry: 0,
    });
    expect(output.held_back).toEqual([]);
  });

  it('removes no more items for losing their memories than one run may, holding back the rest', async () => {
    const stale = Array.from({ length: 13 }, (_, index) =>
      fact(`fact-${String(index).padStart(2, '0')}`)
    );
    const stored = [
      memory('m-1', { governance: deleted }),
      ...stale,
      ...Array.from({ length: 7 }, (_, index) =>
        fact(`fact-live-${index}`, { references: derivedFrom('m-2') })
      ),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[0]] }), options);

    expect(output.fixes.map(({ id }) => id)).toEqual(stale.slice(0, 10).map(({ id }) => id));
    expect(output.held_back).toEqual([
      {
        reason:
          '13 items lost all their memories, more than the 10 one run may remove (50% of 20 facts and entities). The others wait for the next runs.',
        count: 3,
        changes: stale
          .slice(10)
          .map(({ id }) => expect.objectContaining({ id, change: 'tombstoned' })),
      },
    ]);
  });

  it('removes all the items that lost their memories when few enough did', async () => {
    const stored = [
      memory('m-1', { governance: deleted }),
      ...Array.from({ length: 11 }, (_, index) => fact(`fact-${index}`)),
      ...Array.from({ length: 12 }, (_, index) =>
        fact(`fact-live-${index}`, { references: derivedFrom('m-2') })
      ),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[0]] }), options);

    expect(output.fixes).toHaveLength(11);
    expect(output.held_back).toEqual([]);
  });

  it('reviews again the items the last run held back', async () => {
    const stored = [memory('m-1'), fact('fact-a'), fact('fact-b', { user_id: 'u-1' })];

    const output = await gatherMaintenance(fakeReader(stored), {
      ...options,
      retryIds: ['fact-a', 'fact-b', 'fact-missing'],
    });

    expect(output.batches.flatMap(({ items }) => items)).toEqual([
      expect.objectContaining({ id: 'fact-a', reasons: ['retry'] }),
    ]);
    expect(output.counts.retry).toBe(1);
    expect(output.retried).toEqual(['fact-a', 'fact-b', 'fact-missing']);
    expect(output.retry_next).toEqual([]);
  });

  it('hands on to the next run the held-back items that do not fit in this one', async () => {
    const changed = Array.from({ length: 100 }, (_, index) =>
      fact(`fact-${index}`, { permissions: restrictedTo(`audience-${index}`) })
    );
    const stored = [memory('m-1'), ...changed, fact('fact-retry')];

    const output = await gatherMaintenance(fakeReader(stored, { changed }), {
      ...options,
      retryIds: ['fact-retry'],
    });

    expect(output.batches).toHaveLength(100);
    expect(output.counts.retry).toBe(0);
    expect(output.retried).toEqual([]);
    expect(output.retry_next).toEqual(['fact-retry']);
  });

  it('lets the model remove a share of the reviewed items, and always a few', async () => {
    const stored = [
      memory('m-1'),
      ...Array.from({ length: 20 }, (_, index) => fact(`fact-${index}`)),
    ];
    const reviewing = (count: number) =>
      gatherMaintenance(fakeReader(stored, { changed: stored.slice(1, count + 1) }), options);

    expect((await reviewing(20)).max_model_removals).toBe(6);
    expect((await reviewing(2)).max_model_removals).toBe(3);
  });

  it('tombstones items whose session memories were all forgotten, and rewrites those that lost some', async () => {
    const stored = [
      sessionMemory('sm-1', { governance: deleted, content: undefined }),
      sessionMemory('sm-2'),
      fact('fact-lost', { references: derivedFromSessionMemories('sm-1') }),
      fact('fact-partial', { references: derivedFromSessionMemories('sm-1', 'sm-2') }),
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, { forgotten: ['session-memory:sm-1'] }),
      options
    );

    expect(output.fixes).toEqual([
      { id: 'fact-lost', change: 'tombstoned', reason: 'Every memory it came from was deleted.' },
    ]);
    expect(output.batches[0].items).toEqual([
      expect.objectContaining({
        id: 'fact-partial',
        reasons: ['lost_sources'],
        lost_source_ids: ['session-memory:sm-1'],
        remaining_memories: [
          { id: 'session-memory:sm-2', title: 'Session memory sm-2', content: 'What sm-2 says.' },
        ],
      }),
    ]);
    expect(output.counts.lost_sources).toBe(1);
    expect(output.resume_from).toBe('');
  });

  it('resumes after the last forget read when more were forgotten than one read takes', async () => {
    const stored = [
      sessionMemory('sm-1', { governance: deleted, content: undefined }),
      fact('fact-lost', { references: derivedFromSessionMemories('sm-1') }),
    ];
    const forgottenResume = { from: '2026-11-01T12:00:00.000Z', afterId: 'sm-1' };

    const output = await gatherMaintenance(
      fakeReader(stored, { forgotten: ['session-memory:sm-1'], forgottenResume }),
      options
    );

    expect(output.fixes).toEqual([
      { id: 'fact-lost', change: 'tombstoned', reason: 'Every memory it came from was deleted.' },
    ]);
    expect(output.resume_from).toBe(forgottenResume.from);
    expect(output.resume_after_id).toBe(forgottenResume.afterId);
  });

  it.each([
    [
      'the forgets stop first',
      { from: '2026-11-02T00:00:00.001Z', afterId: 'sm-9' },
      { from: '2026-11-02T00:00:00.001Z', afterId: 'sm-9' },
    ],
    ['the changes stop first', { from: '2026-11-02T00:00:00.005Z', afterId: 'sm-9' }, cursorAt(3)],
    [
      'both stop at the same time',
      { from: cursorAt(3).from, afterId: 'a-0' },
      { from: cursorAt(3).from, afterId: 'a-0' },
    ],
  ])(
    'resumes at the earlier of the changes and the forgets when %s',
    async (_, forgottenResume, expected) => {
      const output = await gatherMaintenance(
        fakeReader([], { resume: cursorAt(3), forgottenResume }),
        options
      );

      expect(output.resume_from).toBe(expected.from);
      expect(output.resume_after_id).toBe(expected.afterId);
    }
  );

  it.each([
    [
      'before the forget behind an item that does not fit',
      { from: cursorAt(50).from, afterId: 'sm-1' },
      cursorAt(50),
    ],
    [
      'past that forget when it was the first read',
      { from: '2026-11-01T12:00:00.000Z', afterId: 'sm-1' },
      { from: '2026-11-01T12:00:00.000Z', afterId: 'sm-1' },
    ],
  ])('resumes %s', async (_name, forgetCursor, expected) => {
    const changed = Array.from({ length: 100 }, (_, index) =>
      fact(`fact-${String(index).padStart(3, '0')}`, { permissions: restrictedTo(`r${index}`) })
    );
    const leftOut = entity('entity-left-out', {
      permissions: restrictedTo('r-left-out'),
      references: derivedFromSessionMemories('sm-1', 'sm-2'),
    });
    const stored = [
      memory('m-1'),
      sessionMemory('sm-1', { governance: deleted, content: undefined }),
      sessionMemory('sm-2'),
      leftOut,
      ...changed,
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, {
        changed,
        forgotten: ['session-memory:sm-1'],
        forgottenCursors: [forgetCursor],
      }),
      options
    );

    expect(output.batches).toHaveLength(100);
    expect(output.counts.lost_sources).toBe(0);
    expect(output.resume_from).toBe(expected.from);
    expect(output.resume_after_id).toBe(expected.afterId);
  });

  it('lists for review items that lost memories but also came from traces', async () => {
    const stored = [
      memory('m-1', { governance: deleted }),
      fact('fact-traced', {
        references: [...derivedFrom('m-1'), { uri: 'session://abc', relation: 'derived_from' }],
      }),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[0]] }), options);

    expect(output.batches).toEqual([]);
    expect(output.needs_review).toEqual([
      expect.objectContaining({ id: 'fact-traced', change: 'needs_review' }),
    ]);
  });

  it('lists for review an item with more remaining memories than a rewrite can read', async () => {
    const remainingIds = Array.from({ length: 11 }, (_, index) => `m-r${index}`);
    const stored = [
      memory('m-1', { governance: deleted }),
      ...remainingIds.map((id) => memory(id)),
      fact('fact-wide', { references: derivedFrom('m-1', ...remainingIds) }),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[0]] }), options);

    expect(output.batches).toEqual([]);
    expect(output.needs_review).toEqual([
      expect.objectContaining({
        id: 'fact-wide',
        change: 'needs_review',
        reason: expect.stringContaining('more remain than the 10'),
      }),
    ]);
  });

  it('keeps items whose memories aged out, and lists for review those that also lost some', async () => {
    const stored = [
      memory('m-1', { governance: deleted }),
      fact('fact-aged', { references: derivedFrom('m-gone') }),
      fact('fact-mixed', { references: derivedFrom('m-1', 'm-gone') }),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[0]] }), {
      ...options,
      sweepSize: 10,
    });

    expect(output.fixes).toEqual([]);
    expect(output.needs_review).toEqual([
      expect.objectContaining({
        id: 'fact-mixed',
        change: 'needs_review',
        reason: expect.stringContaining('aged out'),
      }),
    ]);
    expect(output.batches[0].items).toEqual([
      expect.objectContaining({ id: 'fact-aged', reasons: ['sweep'] }),
    ]);
    expect(output.batches[0].items[0].lost_source_ids).toBeUndefined();
  });

  it('refreshes an entity whose facts changed, with the facts about it', async () => {
    const stored = [
      memory('m-1'),
      fact('fact-a', { updated_at: '2026-11-03T00:00:00.000Z' }),
      fact('fact-b', { updated_at: '2026-11-04T00:00:00.000Z' }),
      entity('entity-a'),
      relationship('fact-a', 'about', 'entity-a'),
      relationship('fact-b', 'about', 'entity-a'),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[1]] }), options);

    const [batch] = output.batches;
    expect(batch.items.map(({ id }) => id)).toEqual(['fact-a', 'entity-a']);
    expect(batch.items[1]).toEqual(
      expect.objectContaining({
        reasons: ['about_facts_changed'],
        about_fact_ids: ['fact-b', 'fact-a'],
      })
    );
    expect(batch.about_facts.map(({ id }) => id)).toEqual(['fact-b']);
    expect(batch.relationships).toEqual([
      { id: 'rel-fact-a-about-entity-a', from: 'fact-a', relation: 'about', to: 'entity-a' },
      { id: 'rel-fact-b-about-entity-a', from: 'fact-b', relation: 'about', to: 'entity-a' },
    ]);
  });

  it('summarizes an entity whose memories or facts lost sources, from the facts that kept theirs', async () => {
    const stored = [
      memory('m-1', { governance: deleted }),
      memory('m-2'),
      memory('m-3', { governance: deleted }),
      fact('fact-lost'),
      fact('fact-partial', { references: derivedFrom('m-3', 'm-2') }),
      fact('fact-kept', { references: derivedFrom('m-2'), updated_at: '2026-11-04T00:00:00.000Z' }),
      fact('fact-traced', {
        references: [...derivedFrom('m-1'), { uri: 'session://abc', relation: 'derived_from' }],
        updated_at: '2026-11-03T00:00:00.000Z',
      }),
      entity('entity-a', {
        references: [...derivedFrom('m-1'), { uri: 'session://abc', relation: 'derived_from' }],
      }),
      relationship('fact-lost', 'about', 'entity-a'),
      relationship('fact-partial', 'about', 'entity-a'),
      relationship('fact-kept', 'about', 'entity-a'),
      relationship('fact-traced', 'about', 'entity-a'),
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, { changed: [stored[0], stored[2]] }),
      options
    );

    expect(output.fixes).toEqual([
      { id: 'fact-lost', change: 'tombstoned', reason: 'Every memory it came from was deleted.' },
    ]);
    expect(output.needs_review.map(({ id }) => id)).toEqual(['fact-traced']);
    const [batch] = output.batches;
    expect(batch.items.find(({ id }) => id === 'entity-a')).toEqual(
      expect.objectContaining({
        reasons: ['lost_sources', 'about_facts_changed'],
        lost_source_ids: ['m-1'],
        remaining_memories: [],
        about_fact_ids: ['fact-kept', 'fact-traced'],
      })
    );
    expect(batch.about_facts.map(({ id }) => id)).toEqual(['fact-kept', 'fact-traced']);
  });

  it('lists for review an entity that lost memories and has nothing left to summarize it from', async () => {
    const stored = [
      memory('m-1', { governance: deleted }),
      memory('m-2'),
      entity('entity-a', {
        references: [...derivedFrom('m-1'), { uri: 'session://abc', relation: 'derived_from' }],
      }),
      entity('entity-b', { references: derivedFrom('m-2') }),
    ];

    const output = await gatherMaintenance(
      fakeReader(stored, {
        changed: [stored[0], stored[3]],
        similar: { 'entity-b': ['entity-a'] },
      }),
      options
    );

    expect(output.batches).toEqual([
      expect.objectContaining({
        items: [expect.objectContaining({ id: 'entity-b' })],
        neighbors: [],
      }),
    ]);
    expect(output.reviewed).toBe(1);
    expect(output.needs_review).toEqual([
      expect.objectContaining({
        id: 'entity-a',
        change: 'needs_review',
        reason: expect.stringContaining('nothing maintenance can read is left'),
      }),
    ]);
  });

  it('tombstones relationships that link a deleted item or differ in permissions from their ends', async () => {
    const restricted = { kibana: { privileges: [{ space: 'default', name: ['a'], count: 1 }] } };
    const stored = [
      memory('m-1'),
      entity('entity-a'),
      entity('entity-gone', { governance: deleted }),
      entity('entity-b'),
      relationship('entity-a', 'knows', 'entity-gone'),
      relationship('entity-a', 'manages', 'entity-b', { permissions: restricted }),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[1]] }), options);

    expect(output.fixes).toEqual([
      {
        id: 'rel-entity-a-knows-entity-gone',
        change: 'tombstoned',
        reason: 'It links an item that was deleted.',
      },
      {
        id: 'rel-entity-a-manages-entity-b',
        change: 'tombstoned',
        reason: 'Its permissions differ from those of the items it links.',
      },
    ]);
    expect(output.batches[0].relationships).toEqual([]);
  });

  it('sweeps items in id order, and starts over once it reaches the end', async () => {
    const stored = [memory('m-1'), fact('fact-a'), fact('fact-b'), fact('fact-c')];

    const first = await gatherMaintenance(fakeReader(stored), { ...options, sweepSize: 2 });
    const second = await gatherMaintenance(fakeReader(stored), {
      ...options,
      sweepSize: 2,
      sweepAfterId: first.sweep_after_id,
    });

    expect(first.batches[0].items.map(({ id }) => id)).toEqual(['fact-a', 'fact-b']);
    expect(first.sweep_after_id).toBe('fact-b');
    expect(second.batches[0].items.map(({ id }) => id)).toEqual(['fact-c']);
    expect(second.sweep_after_id).toBe('');
  });

  it('batches items by audience and hands on where to resume', async () => {
    const restricted = { kibana: { privileges: [{ space: 'default', name: ['a'], count: 1 }] } };
    const stored = [memory('m-1'), fact('fact-a'), fact('fact-b', { permissions: restricted })];

    const output = await gatherMaintenance(
      fakeReader(stored, {
        changed: [stored[1], stored[2]],
        resume: { from: '2026-11-02T00:00:00.000Z', afterId: 'fact-b' },
      }),
      options
    );

    expect(output.batches.map(({ items }) => items.map(({ id }) => id))).toEqual([
      ['fact-a'],
      ['fact-b'],
    ]);
    expect(output.resume_from).toBe('2026-11-02T00:00:00.000Z');
    expect(output.resume_after_id).toBe('fact-b');
  });

  it('shows two similar items together in one batch only, so a change is proposed once', async () => {
    const facts = Array.from({ length: 21 }, (_, index) =>
      fact(`fact-${String(index).padStart(3, '0')}`)
    );

    const output = await gatherMaintenance(
      fakeReader([memory('m-1'), ...facts], {
        changed: facts,
        similar: { 'fact-000': ['fact-020'], 'fact-020': ['fact-000'] },
      }),
      options
    );

    const [first, second] = output.batches;
    expect(first.items[0].neighbor_ids).toEqual(['fact-020']);
    expect(first.neighbors.map(({ id }) => id)).toEqual(['fact-020']);
    expect(second.items.map(({ id }) => id)).toEqual(['fact-020']);
    expect(second.items[0].neighbor_ids).toBeUndefined();
    expect(second.neighbors).toEqual([]);
  });

  it('tells apart pairs of items whose ids contain spaces', async () => {
    const fillers = Array.from({ length: 19 }, (_, index) => fact(`filler-${index}`));
    const [first, last] = [fact('a'), fact('c')];

    const output = await gatherMaintenance(
      fakeReader([memory('m-1'), first, ...fillers, last, fact('b c'), fact('a b')], {
        changed: [first, ...fillers, last],
        similar: { a: ['b c'], c: ['a b'] },
      }),
      options
    );

    expect(output.batches.map(({ neighbors }) => neighbors.map(({ id }) => id))).toEqual([
      ['b c'],
      ['a b'],
    ]);
  });

  it('marks person-edited items', async () => {
    const stored = [
      memory('m-1'),
      fact('fact-a', {
        attributes: { 'memory.edited_by': 'api://context_engine.ki.update' },
      }),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[1]] }), options);

    expect(output.batches[0].items[0].person_edited).toBe(true);
  });

  it('shows the access patterns of items apart from their content', async () => {
    const patterns = [
      {
        question_type: 'preference',
        esql_template: 'FROM prefs | WHERE user == ?',
        esql_example: 'FROM prefs | WHERE user == "Bob"',
        returns: 'Bob prefers tea',
      },
    ];
    const stored = [
      memory('m-1'),
      fact('fact-a', {
        content: renderContent('Bob prefers tea.', patterns),
        attributes: accessPatternAttributes(patterns),
      }),
    ];

    const output = await gatherMaintenance(fakeReader(stored, { changed: [stored[1]] }), options);

    expect(output.batches[0].items[0]).toEqual(
      expect.objectContaining({ content: 'Bob prefers tea.', access_patterns: patterns })
    );
  });

  it('never shows an entity the facts about it that its audience cannot see', async () => {
    const secret = restrictedTo('a');
    const stored = [
      memory('m-1'),
      entity('entity-a'),
      fact('fact-secret', { permissions: secret }),
      fact('fact-open'),
      relationship('fact-secret', 'about', 'entity-a', { permissions: secret }),
      relationship('fact-open', 'about', 'entity-a'),
    ];

    const onlySecret = await gatherMaintenance(
      fakeReader(stored, { changed: [stored[2]] }),
      options
    );
    const both = await gatherMaintenance(
      fakeReader(stored, { changed: [stored[2], stored[3]] }),
      options
    );

    expect(onlySecret.counts.about_facts_changed).toBe(0);
    expect(onlySecret.batches.flatMap(({ items }) => items.map(({ id }) => id))).toEqual([
      'fact-secret',
    ]);
    const open = both.batches.find(({ audience }) => audience === 'open');
    expect(open?.items.map(({ id }) => id)).toEqual(['fact-open', 'entity-a']);
    expect(open?.items[1].about_fact_ids).toEqual(['fact-open']);
    expect(open?.about_facts).toEqual([]);
    expect(open?.relationships.map(({ id }) => id)).toEqual(['rel-fact-open-about-entity-a']);
  });

  it('caps the facts and relationships one batch shows', async () => {
    const entities = Array.from({ length: 20 }, (_, index) => entity(`entity-${index}`));
    const facts = entities.flatMap(({ id }) =>
      Array.from({ length: 50 }, (_, index) => fact(`fact-${id}-${index}`))
    );
    const links = facts.map(({ id }, index) =>
      relationship(id, 'about', entities[Math.floor(index / 50)].id)
    );

    const output = await gatherMaintenance(
      fakeReader([memory('m-1'), ...entities, ...facts, ...links], { changed: entities }),
      options
    );

    const [batch] = output.batches;
    expect(batch.about_facts).toHaveLength(500);
    expect(batch.relationships).toHaveLength(500);
    const shown = new Set(batch.about_facts.map(({ id }) => id));
    expect(
      batch.items.every(({ about_fact_ids: aboutFactIds = [] }) =>
        aboutFactIds.every((id) => shown.has(id))
      )
    ).toBe(true);
  });

  it('only looks up similar items for what fits, and resumes at the first change left out', async () => {
    const changed = Array.from({ length: 101 }, (_, index) =>
      fact(`fact-${String(index).padStart(3, '0')}`, { permissions: restrictedTo(`r${index}`) })
    );
    const gone = memory('m-gone', { governance: deleted });
    const leftOut = entity('entity-left-out', {
      permissions: restrictedTo('r-left-out'),
      references: [...derivedFrom('m-gone'), { uri: 'session://abc', relation: 'derived_from' }],
    });
    const reader = fakeReader([memory('m-1'), gone, leftOut, ...changed], {
      changed: [...changed, gone],
      resume: cursorAt(300),
    });
    const similar = jest.spyOn(reader, 'similar');

    const output = await gatherMaintenance(reader, options);

    expect(output.batches).toHaveLength(100);
    expect(output.reviewed).toBe(100);
    expect(output.needs_review).toEqual([]);
    expect(output.counts.changed).toBe(100);
    expect(similar.mock.calls[0][0]).toHaveLength(100);
    expect(output.resume_from).toBe(cursorAt(99).from);
    expect(output.resume_after_id).toBe(cursorAt(99).afterId);
  });

  it('sweeps on from the last swept item that fit', async () => {
    const changed = Array.from({ length: 99 }, (_, index) =>
      fact(`c-${String(index).padStart(3, '0')}`, { permissions: restrictedTo(`r${index}`) })
    );
    const swept = Array.from({ length: 25 }, (_, index) =>
      fact(`s-${String(index).padStart(3, '0')}`)
    );

    const output = await gatherMaintenance(
      fakeReader([memory('m-1'), ...changed, ...swept], { changed }),
      { ...options, sweepSize: 25, sweepAfterId: 'r' }
    );

    expect(output.batches).toHaveLength(100);
    expect(output.counts.sweep).toBe(20);
    expect(output.sweep_after_id).toBe('s-019');
    expect(output.resume_from).toBe('');
  });

  it('emits structured review_items alongside needs_review for lost-source edge cases', async () => {
    const gone = memory('m-gone', { governance: deleted });
    const edited = fact('fact-edited', {
      references: derivedFrom('m-gone'),
      attributes: { 'memory.edited_by': 'u_editor' },
    });
    const aged = fact('fact-aged', {
      references: derivedFrom('m-gone', 'm-aged-out'),
    });

    const output = await gatherMaintenance(
      fakeReader([gone, edited, aged], { changed: [gone] }),
      options
    );

    expect(output.review_items).toEqual([
      {
        kind: 'lost_sources',
        ids: ['fact-edited'],
        trigger: 'person_edited',
        reason: 'A person edited it, and 1 of the memories it came from were deleted.',
      },
      {
        kind: 'lost_sources',
        ids: ['fact-aged'],
        trigger: 'unreadable_sources',
        reason:
          '1 of the memories it came from were deleted, and 1 more aged out, so a rewrite from those left would drop what the aged-out ones stated.',
      },
    ]);
  });
});
