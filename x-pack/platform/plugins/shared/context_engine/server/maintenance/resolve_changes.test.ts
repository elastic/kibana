/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { conflictSettingsOf, type MaintenanceConflictOverrides } from '../../common/dreaming';
import type { MaintenanceChangeSet } from '../../common/step_types/apply_maintenance_changes';
import type {
  MaintenanceBatch,
  MaintenanceReviewItem,
} from '../../common/step_types/gather_maintenance';
import { accessPatternAttributes, renderContent } from '../dreaming/access_patterns';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { relationshipId, relationshipKey } from '../dreaming/ids';
import { toMaintenanceItem } from './gather';
import {
  decidedGroup,
  resolveMaintenanceChanges,
  splitByPlanned,
  withoutRepeats,
  type ResolvedMaintenance,
} from './resolve_changes';

const personEdited = { 'memory.edited_by': 'api://context_engine.ki.update' };
const restricted = { kibana: { privileges: [{ space: 'default', name: ['a'], count: 1 }] } };
const derivedFrom = (...ids: string[]) =>
  ids.map((id) => ({ uri: `ki://${id}`, relation: 'derived_from' as const }));

const fact = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'fact.plan',
  title: `Fact ${id}`,
  content: `Fact ${id}.`,
  references: derivedFrom(`m-${id}`),
  attributes: { 'memory.number_of_occurrences': 1 },
  ...overrides,
});

const entity = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'entity.person',
  title: `Entity ${id}`,
  references: derivedFrom(`m-${id}`),
  ...overrides,
});

const link = (from: string, relation: string, to: string): DreamedKi => {
  const key = relationshipKey(from, relation, to);
  return {
    id: relationshipId(key),
    type: 'memory.relationship',
    title: `${from} ${relation} ${to}`,
    attributes: { 'memory.key': key, 'relationship.relation': relation },
    references: [
      { uri: `ki://${from}`, relation: 'relates_to', description: 'from' },
      { uri: `ki://${to}`, relation: 'relates_to', description: 'to' },
      ...derivedFrom('m-link'),
    ],
  };
};

const changeSet = (changes: Partial<MaintenanceChangeSet>): MaintenanceChangeSet => ({
  merges: [],
  contradictions: [],
  rewrites: [],
  summaries: [],
  relationships: [],
  ...changes,
});

const resolve = (
  kis: DreamedKi[],
  changes: Partial<MaintenanceChangeSet>,
  {
    neighbors = [],
    items = kis
      .filter(({ id, type }) => type !== 'memory.relationship' && !neighbors.includes(id))
      .map(({ id }) => id),
    extra = {},
    links = {},
    relationships = [],
    plannedIds,
    conflictOverrides,
  }: {
    neighbors?: string[];
    items?: string[];
    extra?: Record<string, Partial<MaintenanceReviewItem>>;
    links?: Record<string, DreamedKi[]>;
    relationships?: MaintenanceBatch['relationships'];
    plannedIds?: ReadonlySet<string>;
    conflictOverrides?: MaintenanceConflictOverrides;
  } = {}
): ResolvedMaintenance => {
  const byId = new Map(kis.map((ki) => [ki.id, ki]));
  const batch: MaintenanceBatch = {
    audience: 'open',
    items: items.map((id) => ({
      ...toMaintenanceItem(byId.get(id)!),
      reasons: ['changed'],
      ...extra[id],
    })),
    neighbors: neighbors.map((id) => toMaintenanceItem(byId.get(id)!)),
    about_facts: [],
    relationships,
  };
  return resolveMaintenanceChanges(changeSet(changes), {
    batch,
    kis: byId,
    links: new Map(Object.entries(links)),
    spaceId: 'default',
    plannedIds,
    ...(conflictOverrides && {
      conflictSettings: conflictSettingsOf(undefined, conflictOverrides),
    }),
  });
};

const listedOf = (...links: DreamedKi[]): MaintenanceBatch['relationships'] =>
  links.map(({ id, attributes }) => {
    const [from, relation, to] = String(attributes?.['memory.key']).split('|');
    return { id, from, relation, to };
  });

const build = (resolved: ResolvedMaintenance, kis: DreamedKi[], group = 0, write = 0) => {
  const { id, build: buildDocument } = resolved.groups[group].writes[write];
  return buildDocument(kis.find((ki) => ki.id === id));
};

describe('resolveMaintenanceChanges', () => {
  describe('merges', () => {
    it('keeps the survivor with the memories, sightings and text, superseding the others', () => {
      const kis = [
        entity('e-1', {
          attributes: {
            'memory.number_of_occurrences': 2,
            'memory.last_seen_at': '2026-11-01T00:00:00.000Z',
          },
        }),
        entity('e-2', {
          attributes: {
            role: 'SRE',
            'memory.number_of_occurrences': 3,
            'memory.last_seen_at': '2026-11-05T00:00:00.000Z',
          },
        }),
      ];

      const resolved = resolve(kis, {
        merges: [
          { survivor: 'e-1', absorbed: ['e-2'], content: 'Bob, an SRE.', reason: 'Same Bob' },
        ],
      });

      expect(resolved.groups[0]).toEqual(
        expect.objectContaining({
          tombstones: ['e-2'],
          changes: [
            { id: 'e-1', change: 'merged', reason: 'Same Bob' },
            { id: 'e-2', change: 'superseded', reason: 'Merged into e-1: Same Bob' },
          ],
        })
      );
      expect(build(resolved, kis)).toEqual(
        expect.objectContaining({
          content: 'Bob, an SRE.',
          attributes: {
            role: 'SRE',
            'memory.number_of_occurrences': 5,
            'memory.last_seen_at': '2026-11-05T00:00:00.000Z',
          },
          references: [
            ...derivedFrom('m-e-1', 'm-e-2'),
            { uri: 'ki://e-2', relation: 'supersedes' },
          ],
        })
      );
    });

    it('leaves for review a merge that would absorb more than three items', () => {
      const kis = ['f-1', 'f-2', 'f-3', 'f-4', 'f-5'].map((id) => fact(id));

      const resolved = resolve(kis, {
        merges: [
          {
            survivor: 'f-1',
            absorbed: ['f-2', 'f-3', 'f-4', 'f-5'],
            title: 'Plan',
            reason: 'Same plan',
          },
        ],
      });

      expect(resolved.groups).toEqual([]);
      expect(resolved.held).toEqual([{ review: resolved.reviewItems[0], text: { title: 'Plan' } }]);
      expect(resolved.needsReview).toEqual(
        ['f-1', 'f-2', 'f-3', 'f-4', 'f-5'].map((id) => ({
          id,
          change: 'needs_review',
          reason:
            'They look like duplicates, but one merge may absorb 3 items at most, and this one would absorb 4: Same plan',
        }))
      );
      expect(resolved.reviewItems).toEqual([
        {
          kind: 'merge',
          ids: ['f-1', 'f-2', 'f-3', 'f-4', 'f-5'],
          trigger: 'merge_limit',
          reason:
            'They look like duplicates, but one merge may absorb 3 items at most, and this one would absorb 4: Same plan',
          proposed: { winner_id: 'f-1', loser_ids: ['f-2', 'f-3', 'f-4', 'f-5'] },
        },
      ]);
    });

    it('moves the relationships of the absorbed items, skipping links to itself', () => {
      const kis = [entity('e-1'), entity('e-2'), entity('e-3')];
      const knows = link('e-2', 'knows', 'e-3');
      const self = link('e-2', 'knows', 'e-1');

      const resolved = resolve(
        kis,
        { merges: [{ survivor: 'e-1', absorbed: ['e-2'], reason: 'Same' }] },
        { items: ['e-1', 'e-2'], links: { 'e-2': [knows, self] } }
      );

      const key = relationshipKey('e-1', 'knows', 'e-3');
      expect(resolved.groups[0].moves).toEqual([
        {
          id: relationshipId(key),
          document: expect.objectContaining({
            type: 'memory.relationship',
            title: 'Entity e-1 knows Entity e-3',
            attributes: { 'memory.key': key, 'relationship.relation': 'knows' },
            references: [
              { uri: 'ki://e-1', relation: 'relates_to' },
              { uri: 'ki://e-3', relation: 'relates_to' },
              ...derivedFrom('m-link'),
            ],
          }),
        },
      ]);
    });

    it('moves relationships to what another change keeps of their other end, with new titles', () => {
      const kis = [
        entity('e-1'),
        entity('e-2'),
        entity('e-3'),
        entity('e-4'),
        entity('e-gone', { governance: { lifecycle: { status: 'deleted' } } }),
        fact('f-old', { attributes: { 'memory.last_seen_at': '2026-01-01T00:00:00.000Z' } }),
        fact('f-new', { attributes: { 'memory.last_seen_at': '2026-05-01T00:00:00.000Z' } }),
      ];
      const toAbsorbed = link('e-2', 'knows', 'e-4');
      const toDeleted = link('e-2', 'knows', 'e-gone');
      const toLoser = link('e-2', 'about', 'f-old');

      const resolved = resolve(
        kis,
        {
          merges: [
            { survivor: 'e-1', absorbed: ['e-2'], title: 'Bob', reason: 'Same' },
            { survivor: 'e-3', absorbed: ['e-4'], title: 'Alex', reason: 'Same' },
          ],
          contradictions: [
            {
              ids: ['f-old', 'f-new'],
              label: 'conflict',
              confidence: 'high',
              reason: 'Both claim',
            },
          ],
        },
        {
          items: ['e-1', 'e-2', 'e-3', 'e-4', 'f-old', 'f-new'],
          links: { 'e-2': [toAbsorbed, toDeleted, toLoser], 'e-4': [toAbsorbed] },
        }
      );

      const moved = relationshipId(relationshipKey('e-1', 'knows', 'e-3'));
      expect(resolved.groups[0].moves).toEqual([
        { id: moved, document: expect.objectContaining({ title: 'Bob knows Alex' }) },
      ]);
      expect(resolved.groups[1].moves.map(({ id }) => id)).toEqual([moved]);
    });

    it('titles a moved relationship with the new title of an end that is rewritten', () => {
      const kis = [
        entity('e-1'),
        entity('e-2'),
        entity('e-3', { references: derivedFrom('m-1', 'm-2') }),
      ];

      const resolved = resolve(
        kis,
        {
          merges: [{ survivor: 'e-1', absorbed: ['e-2'], reason: 'Same' }],
          rewrites: [{ id: 'e-3', title: 'Carol', content: 'Carol.', reason: 'm-1 deleted' }],
        },
        {
          items: ['e-1', 'e-2', 'e-3'],
          links: { 'e-2': [link('e-2', 'knows', 'e-3')] },
          extra: { 'e-3': { lost_source_ids: ['m-1'] } },
        }
      );

      expect(resolved.groups[0].moves).toEqual([
        expect.objectContaining({
          document: expect.objectContaining({
            title: 'Entity e-1 knows Carol',
            references: [
              { uri: 'ki://e-1', relation: 'relates_to' },
              { uri: 'ki://e-3', relation: 'relates_to' },
              ...derivedFrom('m-link'),
            ],
          }),
        }),
      ]);
    });

    it('does not move a relationship whose permissions would widen', () => {
      const kis = [entity('e-1'), entity('e-2'), entity('e-4')];
      const narrower = { ...link('e-2', 'mentors', 'e-4'), permissions: restricted };

      const resolved = resolve(
        kis,
        { merges: [{ survivor: 'e-1', absorbed: ['e-2'], reason: 'Same' }] },
        { items: ['e-1', 'e-2'], links: { 'e-2': [narrower] } }
      );

      expect(resolved.groups[0].moves).toEqual([]);
      expect(resolved.groups[0].tombstones).toEqual(['e-2']);
    });

    it('rejects an item that belongs to one user', () => {
      const kis = [entity('e-1'), entity('e-2', { user_id: 'u-1' })];

      const resolved = resolve(kis, {
        merges: [{ survivor: 'e-1', absorbed: ['e-2'], reason: 'Same' }],
      });

      expect(resolved.groups).toEqual([]);
      expect(resolved.rejected.map(({ reason }) => reason)).toEqual(['e-2 belongs to one user']);
    });

    it('counts a memory that more than one merged item came from once', () => {
      const kis = [
        entity('e-1', {
          references: derivedFrom('m-1', 'm-2'),
          attributes: { 'memory.number_of_occurrences': 2 },
        }),
        entity('e-2', {
          references: derivedFrom('m-2', 'm-3'),
          attributes: { 'memory.number_of_occurrences': 2 },
        }),
      ];

      const resolved = resolve(kis, {
        merges: [{ survivor: 'e-1', absorbed: ['e-2'], reason: 'Same' }],
      });

      expect(build(resolved, kis)?.attributes).toEqual(
        expect.objectContaining({ 'memory.number_of_occurrences': 3 })
      );
    });

    it('leaves a merge with a person-edited item for review, with or without merged text', () => {
      const kis = [entity('e-1'), entity('e-2', { attributes: personEdited })];

      const withText = resolve(kis, {
        merges: [{ survivor: 'e-2', absorbed: ['e-1'], title: 'Bob Smith', reason: 'Same' }],
      });
      const withoutText = resolve(kis, {
        merges: [{ survivor: 'e-1', absorbed: ['e-2'], reason: 'Same' }],
      });

      expect(withText.groups).toEqual([]);
      expect(withText.needsReview.map(({ id }) => id)).toEqual(['e-2', 'e-1']);
      expect(withText.held).toEqual([
        { review: withText.reviewItems[0], text: { title: 'Bob Smith' } },
      ]);
      expect(withoutText.groups).toEqual([]);
      expect(withoutText.needsReview.map(({ id }) => id)).toEqual(['e-1', 'e-2']);
    });

    it('rejects a change to an item whose text changed after the batch was gathered', () => {
      const kis = [entity('e-1'), entity('e-2')];
      const gathered = [entity('e-1', { title: 'Bob' }), entity('e-2')];

      const resolved = resolveMaintenanceChanges(
        changeSet({ merges: [{ survivor: 'e-1', absorbed: ['e-2'], reason: 'Same' }] }),
        {
          batch: {
            audience: 'open',
            items: gathered.map((ki) => ({ ...toMaintenanceItem(ki), reasons: ['changed'] })),
            neighbors: [],
            about_facts: [],
            relationships: [],
          },
          kis: new Map(kis.map((ki) => [ki.id, ki])),
          links: new Map(),
          spaceId: 'default',
        }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.rejected).toEqual([
        { item: 'merge into e-1', reason: 'e-1 changed after it was reviewed' },
      ]);
    });

    it('leaves a merge for review when a relationship that belongs to one user links an item to absorb', () => {
      const kis = [entity('e-1'), entity('e-2')];

      const resolved = resolve(
        kis,
        { merges: [{ survivor: 'e-1', absorbed: ['e-2'], reason: 'Same' }] },
        { links: { 'e-2': [{ ...link('e-2', 'knows', 'e-9'), user_id: 'u-1' }] } }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.needsReview.map(({ id }) => id)).toEqual(['e-1', 'e-2']);
    });

    it('rejects items outside the batch or its audience, mixed kinds, and items changed twice', () => {
      const kis = [
        entity('e-1'),
        entity('e-2'),
        entity('e-3', { permissions: restricted }),
        fact('f-1'),
      ];

      const resolved = resolve(kis, {
        merges: [
          { survivor: 'e-1', absorbed: ['e-9'], reason: 'r' },
          { survivor: 'e-1', absorbed: ['e-3'], reason: 'r' },
          { survivor: 'e-1', absorbed: ['f-1'], reason: 'r' },
          { survivor: 'e-1', absorbed: ['e-2'], reason: 'r' },
          { survivor: 'e-2', absorbed: ['e-1'], reason: 'r' },
        ],
      });

      expect(resolved.groups).toHaveLength(1);
      expect(resolved.rejected.map(({ reason }) => reason)).toEqual([
        'e-9 is not in the batch',
        'e-3 has different permissions than the batch',
        'facts and entities cannot be merged together',
        'e-2 is already changed by another change',
      ]);
    });

    it('rejects a merge or contradiction among neighbors only', () => {
      const kis = [entity('e-1'), entity('e-2'), entity('e-3'), fact('f-1'), fact('f-2')];

      const resolved = resolve(
        kis,
        {
          merges: [{ survivor: 'e-2', absorbed: ['e-3'], reason: 'r' }],
          contradictions: [
            { ids: ['f-1', 'f-2'], label: 'conflict', confidence: 'high', reason: 'r' },
          ],
        },
        { neighbors: ['e-2', 'e-3', 'f-1', 'f-2'] }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.rejected.map(({ reason }) => reason)).toEqual([
        'it names none of the reviewed items',
        'it names none of the reviewed items',
      ]);
    });
  });

  describe('contradictions', () => {
    const older = fact('f-old', {
      content: 'Plan is Basic.',
      attributes: {
        'memory.number_of_occurrences': 4,
        'memory.last_seen_at': '2026-02-01T00:00:00.000Z',
      },
    });
    const newer = fact('f-new', {
      content: 'Plan is Pro.',
      attributes: {
        'memory.number_of_occurrences': 1,
        'memory.last_seen_at': '2026-05-01T00:00:00.000Z',
      },
    });

    it('merges a value that changed into the newer fact, with its history', () => {
      const resolved = resolve([older, newer], {
        contradictions: [
          {
            ids: ['f-old', 'f-new'],
            label: 'changed',
            confidence: 'high',
            content: 'Plan is Pro as of May 2026, up from Basic in February 2026.',
            reason: 'Upgraded',
          },
        ],
      });

      expect(resolved.groups[0].tombstones).toEqual(['f-old']);
      expect(build(resolved, [older, newer])).toEqual(
        expect.objectContaining({
          id: 'f-new',
          content: 'Plan is Pro as of May 2026, up from Basic in February 2026.',
          references: [
            ...derivedFrom('m-f-new', 'm-f-old'),
            { uri: 'ki://f-old', relation: 'supersedes' },
          ],
        })
      );
    });

    it('leaves a value that changed for review when a person edited the newer fact', () => {
      const edited = { ...newer, attributes: { ...newer.attributes, ...personEdited } };

      const resolved = resolve([older, edited], {
        contradictions: [
          {
            ids: ['f-old', 'f-new'],
            label: 'changed',
            confidence: 'high',
            content: 'Plan is Pro as of May 2026, up from Basic in February 2026.',
            reason: 'Upgraded',
          },
        ],
      });

      expect(resolved.groups).toEqual([]);
      expect(resolved.needsReview.map(({ id }) => id)).toEqual(['f-old', 'f-new']);
    });

    it('rejects a value that changed without what the newer fact now says', () => {
      const resolved = resolve([older, newer], {
        contradictions: [
          { ids: ['f-old', 'f-new'], label: 'changed', confidence: 'high', reason: 'Upgraded' },
        ],
      });

      expect(resolved.groups).toEqual([]);
      expect(resolved.rejected).toEqual([
        {
          item: 'contradiction between f-old and f-new',
          reason: 'a changed fact needs the content the newer one keeps',
        },
      ]);
    });

    it('keeps the fact seen last in a conflict, with only its own text and sources', () => {
      const resolved = resolve([older, newer], {
        contradictions: [
          { ids: ['f-new', 'f-old'], label: 'conflict', confidence: 'high', reason: 'Both claim' },
        ],
      });

      expect(resolved.groups[0].tombstones).toEqual(['f-old']);
      expect(resolved.groups[0].changes).toEqual([
        { id: 'f-old', change: 'superseded', reason: 'Conflicts with f-new: Both claim' },
      ]);
      expect(build(resolved, [older, newer])).toEqual(
        expect.objectContaining({
          content: 'Plan is Pro.',
          references: [...derivedFrom('m-f-new'), { uri: 'ki://f-old', relation: 'supersedes' }],
        })
      );
    });

    it('never lets a person-edited fact lose, leaving the pair for review', () => {
      const edited = { ...older, attributes: { ...older.attributes, ...personEdited } };

      const resolved = resolve([edited, newer], {
        contradictions: [
          { ids: ['f-old', 'f-new'], label: 'conflict', confidence: 'high', reason: 'Both claim' },
        ],
      });

      expect(resolved.groups).toEqual([]);
      expect(resolved.needsReview.map(({ id }) => id)).toEqual(['f-old', 'f-new']);
    });

    it('leaves the pair for review when a relationship that belongs to one user links the older fact', () => {
      const resolved = resolve(
        [older, newer],
        {
          contradictions: [
            {
              ids: ['f-old', 'f-new'],
              label: 'conflict',
              confidence: 'high',
              reason: 'Both claim',
            },
          ],
        },
        { links: { 'f-old': [{ ...link('f-old', 'about', 'e-9'), user_id: 'u-1' }] } }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.needsReview.map(({ id }) => id)).toEqual(['f-old', 'f-new']);
    });

    it('only settles contradictions between facts', () => {
      const resolved = resolve([entity('e-1'), entity('e-2')], {
        contradictions: [
          { ids: ['e-1', 'e-2'], label: 'conflict', confidence: 'high', reason: 'r' },
        ],
      });

      expect(resolved.rejected).toEqual([
        {
          item: 'contradiction between e-1 and e-2',
          reason: 'only facts can contradict each other',
        },
      ]);
    });

    it('holds changed and conflict pairs in reviewItems with proposed resolutions at review_all', () => {
      const resolved = resolve(
        [older, newer],
        {
          contradictions: [
            {
              ids: ['f-old', 'f-new'],
              label: 'changed',
              confidence: 'high',
              content: 'Plan is Pro as of May 2026, up from Basic in February 2026.',
              reason: 'Upgraded',
            },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'review_all' } }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.needsReview.map(({ id }) => id)).toEqual(['f-old', 'f-new']);
      expect(resolved.reviewItems).toEqual([
        {
          kind: 'changed',
          ids: ['f-old', 'f-new'],
          trigger: 'policy',
          confidence: 'high',
          reason: 'The value changed, and conflict resolution is set to review changes: Upgraded',
          proposed: {
            winner_id: 'f-new',
            loser_ids: ['f-old'],
          },
        },
      ]);
      expect(resolved.held).toEqual([
        {
          review: resolved.reviewItems[0],
          text: { content: 'Plan is Pro as of May 2026, up from Basic in February 2026.' },
        },
      ]);
    });

    it('holds no text for a change that would keep the winner as written', () => {
      const editedOlder = {
        ...older,
        attributes: {
          ...older.attributes,
          ...personEdited,
          'memory.edited_at': '2026-06-01T00:00:00.000Z',
        },
      };
      const contradiction = { ids: ['f-old', 'f-new'] as [string, string], reason: 'Differs' };

      const conflict = resolve(
        [older, newer],
        { contradictions: [{ ...contradiction, label: 'conflict', confidence: 'high' }] },
        { conflictOverrides: { conflict_resolution: 'review_all' } }
      );
      const editedWins = resolve(
        [editedOlder, newer],
        {
          contradictions: [
            { ...contradiction, label: 'changed', confidence: 'high', content: 'Plan is Pro.' },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'review_all' } }
      );

      expect(conflict.held.map(({ text }) => text)).toEqual([{}]);
      expect(editedWins.reviewItems[0].proposed).toEqual({
        winner_id: 'f-old',
        loser_ids: ['f-new'],
      });
      expect(editedWins.held.map(({ text }) => text)).toEqual([{}]);
    });

    it('settles high-confidence changed pairs by recency and holds conflicts and lower-confidence changes at conservative', () => {
      const changedOk = resolve(
        [older, newer],
        {
          contradictions: [
            {
              ids: ['f-old', 'f-new'],
              label: 'changed',
              confidence: 'high',
              content: 'Plan is Pro as of May 2026.',
              reason: 'Upgraded',
            },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'conservative' } }
      );
      expect(changedOk.groups[0].tombstones).toEqual(['f-old']);

      const mediumChangedHeld = resolve(
        [older, newer],
        {
          contradictions: [
            {
              ids: ['f-old', 'f-new'],
              label: 'changed',
              confidence: 'medium',
              content: 'Plan is Pro as of May 2026.',
              reason: 'Maybe upgraded',
            },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'conservative' } }
      );
      expect(mediumChangedHeld.groups).toEqual([]);
      expect(mediumChangedHeld.reviewItems[0]).toMatchObject({
        kind: 'changed',
        trigger: 'low_confidence',
      });

      const conflictHeld = resolve(
        [older, newer],
        {
          contradictions: [
            { ids: ['f-old', 'f-new'], label: 'conflict', confidence: 'high', reason: 'Differs' },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'conservative' } }
      );
      expect(conflictHeld.groups).toEqual([]);
      expect(conflictHeld.reviewItems[0]).toMatchObject({
        kind: 'conflict',
        trigger: 'policy',
        proposed: { winner_id: 'f-new', loser_ids: ['f-old'] },
      });
    });

    it('gates contradictions below min_confidence to reviewItems with trigger confidence', () => {
      const resolved = resolve(
        [older, newer],
        {
          contradictions: [
            { ids: ['f-old', 'f-new'], label: 'conflict', confidence: 'medium', reason: 'Hedged' },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'balanced' } }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.reviewItems[0]).toMatchObject({
        kind: 'conflict',
        ids: ['f-old', 'f-new'],
        trigger: 'low_confidence',
        confidence: 'medium',
      });
    });

    it('holds exact ties at balanced and breaks them deterministically at auto regardless of array order', () => {
      const tieA = fact('f-tie-a', {
        attributes: {
          'memory.number_of_occurrences': 2,
          'memory.last_seen_at': '2026-05-01T00:00:00.000Z',
        },
      });
      const tieB = fact('f-tie-b', {
        attributes: {
          'memory.number_of_occurrences': 2,
          'memory.last_seen_at': '2026-05-01T00:00:00.000Z',
        },
      });

      const held = resolve(
        [tieA, tieB],
        {
          contradictions: [
            { ids: ['f-tie-a', 'f-tie-b'], label: 'conflict', confidence: 'high', reason: 'Tied' },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'balanced' } }
      );
      expect(held.groups).toEqual([]);
      expect(held.reviewItems[0]).toMatchObject({ trigger: 'tie' });

      const autoForward = resolve(
        [tieA, tieB],
        {
          contradictions: [
            { ids: ['f-tie-a', 'f-tie-b'], label: 'conflict', confidence: 'low', reason: 'Tied' },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'auto' } }
      );
      const autoReverse = resolve(
        [tieA, tieB],
        {
          contradictions: [
            { ids: ['f-tie-b', 'f-tie-a'], label: 'conflict', confidence: 'low', reason: 'Tied' },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'auto' } }
      );
      expect(autoForward.groups[0].writes[0].id).toBe('f-tie-a');
      expect(autoReverse.groups[0].writes[0].id).toBe('f-tie-a');
    });

    it.each([
      ['conflict', undefined, 'Conflicts with f-old: Differs'],
      [
        'changed',
        'Plan was Basic, now Pro.',
        'Replaced by f-old, which a person edited later: Differs',
      ],
    ] as const)(
      'lets a person-edited fact win a %s pair when its edit is later than the last sighting of the other, without rewriting its text',
      (label, content, changeReason) => {
        const editedOlder = {
          ...older,
          attributes: {
            ...older.attributes,
            ...personEdited,
            'memory.edited_at': '2026-06-01T00:00:00.000Z',
          },
        };

        const resolved = resolve([editedOlder, newer], {
          contradictions: [
            { ids: ['f-old', 'f-new'], label, confidence: 'low', content, reason: 'Differs' },
          ],
        });

        expect(resolved.needsReview).toEqual([]);
        expect(resolved.groups[0].tombstones).toEqual(['f-new']);
        expect(resolved.groups[0].changes).toEqual([
          { id: 'f-new', change: 'superseded', reason: changeReason },
        ]);
        expect(build(resolved, [editedOlder, newer])).toEqual(
          expect.objectContaining({
            id: 'f-old',
            content: 'Plan is Basic.',
            references: [...derivedFrom('m-f-old'), { uri: 'ki://f-new', relation: 'supersedes' }],
          })
        );
      }
    );

    it('lets a person-edited newer fact replace the older one of a value that changed, without taking in its history, when its edit is later', () => {
      const editedNewer = {
        ...newer,
        attributes: {
          ...newer.attributes,
          ...personEdited,
          'memory.edited_at': '2026-06-01T00:00:00.000Z',
        },
      };

      const resolved = resolve([older, editedNewer], {
        contradictions: [
          {
            ids: ['f-old', 'f-new'],
            label: 'changed',
            confidence: 'high',
            content: 'Plan was Basic, now Pro.',
            reason: 'Upgraded',
          },
        ],
      });

      expect(resolved.needsReview).toEqual([]);
      expect(resolved.groups[0].tombstones).toEqual(['f-old']);
      expect(build(resolved, [older, editedNewer])).toEqual(
        expect.objectContaining({
          id: 'f-new',
          content: 'Plan is Pro.',
          references: [...derivedFrom('m-f-new'), { uri: 'ki://f-old', relation: 'supersedes' }],
        })
      );
    });

    it.each([
      ['the other fact was seen after the edit', '2026-04-01T00:00:00.000Z', {}],
      ['both facts are person-edited', '2026-06-01T00:00:00.000Z', personEdited],
    ])(
      'leaves a conflict with a person-edited older fact for review when %s',
      (_, editedAt, newerEdit) => {
        const editedOlder = {
          ...older,
          attributes: { ...older.attributes, ...personEdited, 'memory.edited_at': editedAt },
        };
        const other = { ...newer, attributes: { ...newer.attributes, ...newerEdit } };

        const resolved = resolve([editedOlder, other], {
          contradictions: [
            { ids: ['f-old', 'f-new'], label: 'conflict', confidence: 'high', reason: 'Differs' },
          ],
        });

        expect(resolved.groups).toEqual([]);
        expect(resolved.reviewItems[0]).toMatchObject({
          trigger: 'person_edited',
          proposed: { winner_id: 'f-new', loser_ids: ['f-old'] },
        });
      }
    );

    it('still holds a conflict a person-edited fact would win when the slider reviews conflicts', () => {
      const editedOlder = {
        ...older,
        attributes: {
          ...older.attributes,
          ...personEdited,
          'memory.edited_at': '2026-06-01T00:00:00.000Z',
        },
      };

      const resolved = resolve(
        [editedOlder, newer],
        {
          contradictions: [
            { ids: ['f-old', 'f-new'], label: 'conflict', confidence: 'high', reason: 'Differs' },
          ],
        },
        { conflictOverrides: { conflict_resolution: 'conservative' } }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.reviewItems[0]).toMatchObject({
        trigger: 'policy',
        proposed: { winner_id: 'f-old', loser_ids: ['f-new'] },
      });
    });

    it('leaves a value that changed for review when the newer fact was seen after a person edited the older one', () => {
      const editedOlder = {
        ...older,
        attributes: {
          ...older.attributes,
          ...personEdited,
          'memory.edited_at': '2026-04-01T00:00:00.000Z',
        },
      };

      const resolved = resolve([editedOlder, newer], {
        contradictions: [
          {
            ids: ['f-old', 'f-new'],
            label: 'changed',
            confidence: 'high',
            content: 'Plan was Basic, now Pro.',
            reason: 'Upgraded',
          },
        ],
      });

      expect(resolved.groups).toEqual([]);
      expect(resolved.reviewItems[0]).toMatchObject({ kind: 'changed', trigger: 'person_edited' });
    });
  });

  it('rewrites an item that lost memories, dropping them from its sources', () => {
    const kis = [fact('f-1', { references: derivedFrom('m-1', 'm-2') }), fact('f-2')];

    const resolved = resolve(
      kis,
      {
        rewrites: [
          { id: 'f-1', content: 'From m-2 only.', reason: 'm-1 deleted' },
          { id: 'f-2', content: 'Nope.', reason: 'r' },
        ],
      },
      { extra: { 'f-1': { lost_source_ids: ['m-1'] } } }
    );

    expect(build(resolved, kis)).toEqual(
      expect.objectContaining({ content: 'From m-2 only.', references: derivedFrom('m-2') })
    );
    expect(resolved.rejected).toEqual([
      { item: 'rewrite of f-2', reason: 'f-2 did not lose any memories' },
    ]);
  });

  it('only rewrites an item that lost memories, never merging it or settling a contradiction with it', () => {
    const kis = [fact('f-1', { references: derivedFrom('m-1', 'm-2') }), fact('f-2'), fact('f-3')];

    const resolved = resolve(
      kis,
      {
        merges: [{ survivor: 'f-2', absorbed: ['f-1'], content: 'Both.', reason: 'Same plan' }],
        contradictions: [
          { ids: ['f-1', 'f-3'], label: 'conflict', confidence: 'high', reason: 'Different plans' },
        ],
        rewrites: [{ id: 'f-1', content: 'From m-2 only.', reason: 'm-1 deleted' }],
      },
      { extra: { 'f-1': { lost_source_ids: ['m-1'] } } }
    );

    expect(resolved.groups.map(({ item }) => item)).toEqual(['rewrite of f-1']);
    expect(resolved.rejected).toEqual([
      {
        item: 'merge into f-2',
        reason: 'f-1 lost memories, so it can only be rewritten or summarized',
      },
      {
        item: 'contradiction between f-1 and f-3',
        reason: 'f-1 lost memories, so it can only be rewritten or summarized',
      },
    ]);
  });

  it('rejects a change to an item whose access patterns changed after the batch was gathered', () => {
    const pattern = {
      question_type: 'plan',
      esql_template: 'FROM plans | WHERE customer == ?',
      esql_example: 'FROM plans | WHERE customer == "Acme"',
      returns: 'Acme plan',
    };
    const kis = [
      fact('f-1'),
      fact('f-2', {
        attributes: { 'memory.number_of_occurrences': 1, ...accessPatternAttributes([pattern]) },
      }),
    ];

    const resolved = resolve(
      kis,
      { merges: [{ survivor: 'f-1', absorbed: ['f-2'], reason: 'Same plan' }] },
      { extra: { 'f-2': { access_patterns: undefined } } }
    );

    expect(resolved.groups).toEqual([]);
    expect(resolved.rejected).toEqual([
      { item: 'merge into f-1', reason: 'f-2 changed after it was reviewed' },
    ]);
  });

  it('drops the access patterns of an item rewritten after it lost memories', () => {
    const patterns = [
      {
        question_type: 'plan',
        esql_template: 'FROM plans | WHERE customer == ?',
        esql_example: 'FROM plans | WHERE customer == "Acme"',
        returns: 'Acme plan',
      },
    ];
    const kis = [
      fact('f-1', {
        content: renderContent('Acme is on Pro.', patterns),
        references: derivedFrom('m-1', 'm-2'),
        attributes: { 'memory.number_of_occurrences': 2, ...accessPatternAttributes(patterns) },
      }),
    ];

    const resolved = resolve(
      kis,
      {
        rewrites: [
          {
            id: 'f-1',
            content: renderContent('A customer is on Pro.', patterns) ?? '',
            reason: 'm-1 deleted',
          },
        ],
      },
      { extra: { 'f-1': { lost_source_ids: ['m-1'] } } }
    );

    expect(resolved.rejected).toEqual([]);
    expect(build(resolved, kis)).toEqual(
      expect.objectContaining({
        content: 'A customer is on Pro.',
        attributes: { 'memory.number_of_occurrences': 2 },
      })
    );
  });

  it('keeps the access patterns of an entity summarized because its facts changed', () => {
    const patterns = [
      {
        question_type: 'owner',
        esql_template: 'FROM teams | WHERE owner == ?',
        esql_example: 'FROM teams | WHERE owner == "Bob"',
        returns: 'Teams Bob owns',
      },
    ];
    const kis = [
      entity('e-1', {
        content: renderContent('Bob.', patterns),
        attributes: accessPatternAttributes(patterns),
      }),
    ];

    const resolved = resolve(kis, {
      summaries: [{ id: 'e-1', content: 'Bob runs on-call.', reason: 'New facts' }],
    });

    expect(resolved.rejected).toEqual([]);
    expect(build(resolved, kis)).toEqual(
      expect.objectContaining({
        content: renderContent('Bob runs on-call.', patterns),
        attributes: accessPatternAttributes(patterns),
      })
    );
  });

  it('keeps an access patterns heading in the text of an item with no stored patterns', () => {
    const content = 'Bob runs on-call.\n\n## Access patterns\nAsk Bob first.';
    const kis = [entity('e-1')];

    const resolved = resolve(kis, {
      summaries: [{ id: 'e-1', content, reason: 'New facts' }],
    });

    expect(build(resolved, kis)).toEqual(expect.objectContaining({ content }));
  });

  it('drops the session memories an item lost from its sources when it is rewritten', () => {
    const fromSessionMemories = [
      { uri: 'session-memory://sm-1', relation: 'derived_from' as const },
      { uri: 'session-memory://sm-2', relation: 'derived_from' as const },
    ];
    const kis = [fact('f-1', { references: fromSessionMemories })];

    const resolved = resolve(
      kis,
      { rewrites: [{ id: 'f-1', content: 'From sm-2 only.', reason: 'sm-1 forgotten' }] },
      { extra: { 'f-1': { lost_source_ids: ['session-memory:sm-1'] } } }
    );

    expect(build(resolved, kis)).toEqual(
      expect.objectContaining({
        content: 'From sm-2 only.',
        references: [fromSessionMemories[1]],
      })
    );
  });

  it('refreshes the summary of a reviewed entity that no person edited', () => {
    const kis = [entity('e-1'), entity('e-2', { attributes: personEdited })];

    const resolved = resolve(kis, {
      summaries: [
        { id: 'e-1', content: 'Bob runs on-call.', reason: 'New facts' },
        { id: 'e-2', content: 'Overwrite.', reason: 'r' },
      ],
    });

    expect(build(resolved, kis)).toEqual(expect.objectContaining({ content: 'Bob runs on-call.' }));
    expect(resolved.rejected).toEqual([{ item: 'summary of e-2', reason: 'a person edited it' }]);
  });

  it('drops the memories an entity lost from its sources when it is summarized', () => {
    const kis = [
      entity('e-1', {
        references: [
          ...derivedFrom('m-1', 'm-2'),
          { uri: 'session://abc', relation: 'derived_from' },
        ],
      }),
    ];

    const resolved = resolve(
      kis,
      { summaries: [{ id: 'e-1', content: 'Bob runs on-call.', reason: 'm-1 deleted' }] },
      { extra: { 'e-1': { lost_source_ids: ['m-1'] } } }
    );

    expect(build(resolved, kis)).toEqual(
      expect.objectContaining({
        content: 'Bob runs on-call.',
        references: [...derivedFrom('m-2'), { uri: 'session://abc', relation: 'derived_from' }],
      })
    );
  });

  it('removes a relationship only when another links the same two items', () => {
    const knows = link('e-1', 'knows', 'e-2');
    const inverse = link('e-2', 'knows', 'e-1');
    const lonely = link('e-1', 'manages', 'e-3');
    const kis = [entity('e-1'), entity('e-2'), knows, inverse, lonely];
    const listed = [knows, inverse, lonely].map(({ id, attributes }) => {
      const [from, relation, to] = String(attributes?.['memory.key']).split('|');
      return { id, from, relation, to };
    });

    const resolved = resolve(
      kis,
      {
        relationships: [
          { id: inverse.id, reason: 'Inverse of knows' },
          { id: knows.id, reason: 'Inverse too' },
          { id: lonely.id, reason: 'r' },
        ],
      },
      { relationships: listed }
    );

    expect(resolved.groups.map(({ tombstones }) => tombstones)).toEqual([[inverse.id]]);
    expect(resolved.rejected.map(({ reason }) => reason)).toEqual([
      'it is neither a duplicate nor the inverse of another',
      'it is neither a duplicate nor the inverse of another',
    ]);
  });

  it('keeps a relationship whose twin another batch already removed', () => {
    const knows = link('e-1', 'knows', 'e-2');
    const inverse = {
      ...link('e-2', 'knows', 'e-1'),
      governance: { lifecycle: { status: 'deleted' as const } },
    };
    const listed = [knows, inverse].map(({ id, attributes }) => {
      const [from, relation, to] = String(attributes?.['memory.key']).split('|');
      return { id, from, relation, to };
    });

    const resolved = resolve(
      [entity('e-1'), entity('e-2'), knows, inverse],
      { relationships: [{ id: knows.id, reason: 'Inverse of the other' }] },
      { relationships: listed }
    );

    expect(resolved.groups).toEqual([]);
    expect(resolved.rejected.map(({ reason }) => reason)).toEqual([
      'it is neither a duplicate nor the inverse of another',
    ]);
  });

  describe('changes earlier batches of the run already plan', () => {
    it('rejects a change that names an item an earlier batch changes', () => {
      const resolved = resolve(
        [fact('f-1'), fact('f-2'), fact('f-3')],
        {
          merges: [{ survivor: 'f-1', absorbed: ['f-2', 'f-3'], reason: 'Same plan' }],
        },
        { plannedIds: new Set(['f-2']) }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.rejected).toEqual([
        { item: 'merge into f-1', reason: 'f-2 is already changed by another change' },
      ]);
    });

    it('keeps a relationship whose twin an earlier batch removes', () => {
      const knows = link('e-1', 'knows', 'e-2');
      const inverse = link('e-2', 'knows', 'e-1');

      const resolved = resolve(
        [entity('e-1'), entity('e-2'), knows, inverse],
        { relationships: [{ id: knows.id, reason: 'Inverse of the other' }] },
        { relationships: listedOf(knows, inverse), plannedIds: new Set([inverse.id]) }
      );

      expect(resolved.groups).toEqual([]);
      expect(resolved.rejected.map(({ reason }) => reason)).toEqual([
        'it is neither a duplicate nor the inverse of another',
      ]);
    });
  });
});

describe('withoutRepeats', () => {
  it('leaves out merges, contradictions and relationship removals that name only planned items', () => {
    const changes = changeSet({
      merges: [
        { survivor: 'f-2', absorbed: ['f-1'], reason: 'Repeat' },
        { survivor: 'f-1', absorbed: ['f-3'], reason: 'New item' },
      ],
      contradictions: [
        { ids: ['f-1', 'f-2'], label: 'conflict', confidence: 'high', reason: 'Repeat' },
        { ids: ['f-1', 'f-4'], label: 'conflict', confidence: 'high', reason: 'New item' },
      ],
      rewrites: [{ id: 'f-1', content: 'Fact f-1.', reason: 'Left for resolving' }],
      relationships: [
        { id: 'relationship-1', reason: 'Repeat' },
        { id: 'relationship-2', reason: 'New' },
      ],
    });

    expect(withoutRepeats(changes, new Set(['f-1', 'f-2', 'relationship-1']))).toEqual({
      ...changes,
      merges: [changes.merges[1]],
      contradictions: [changes.contradictions[1]],
      relationships: [changes.relationships[1]],
    });
  });
});

describe('splitByPlanned', () => {
  it('splits off every change that names a planned item', () => {
    const changes = changeSet({
      merges: [
        { survivor: 'f-1', absorbed: ['f-3'], reason: 'Names a planned item' },
        { survivor: 'f-4', absorbed: ['f-5'], reason: 'New items' },
      ],
      contradictions: [
        {
          ids: ['f-3', 'f-1'],
          label: 'conflict',
          confidence: 'high',
          reason: 'Names a planned item',
        },
        { ids: ['f-4', 'f-6'], label: 'conflict', confidence: 'high', reason: 'New items' },
      ],
      rewrites: [
        { id: 'f-1', content: 'Fact f-1.', reason: 'Planned' },
        { id: 'f-7', content: 'Fact f-7.', reason: 'New' },
      ],
      summaries: [
        { id: 'e-1', content: 'Entity e-1.', reason: 'Planned' },
        { id: 'e-2', content: 'Entity e-2.', reason: 'New' },
      ],
      relationships: [
        { id: 'relationship-1', reason: 'Planned' },
        { id: 'relationship-2', reason: 'New' },
      ],
    });

    expect(splitByPlanned(changes, new Set(['f-1', 'e-1', 'relationship-1']))).toEqual({
      unplanned: {
        merges: [changes.merges[1]],
        contradictions: [changes.contradictions[1]],
        rewrites: [changes.rewrites[1]],
        summaries: [changes.summaries[1]],
        relationships: [changes.relationships[1]],
      },
      overlapping: {
        merges: [changes.merges[0]],
        contradictions: [changes.contradictions[0]],
        rewrites: [changes.rewrites[0]],
        summaries: [changes.summaries[0]],
        relationships: [changes.relationships[0]],
      },
    });
  });
});

describe('decidedGroup', () => {
  const older = fact('f-old', { content: 'Plan is Basic.' });
  const newer = fact('f-new', { content: 'Plan is Pro.' });
  const kis = new Map([older, newer].map((ki) => [ki.id, ki]));

  it('only supersedes the replaced items without text', () => {
    const group = decidedGroup({
      item: 'review item r-1',
      kept: older,
      replaced: [newer],
      reason: 'Decided',
      kis,
      links: new Map(),
      spaceId: 'default',
    });

    expect(group.tombstones).toEqual(['f-new']);
    expect(group.moves).toEqual([]);
    expect(group.changes).toEqual([{ id: 'f-new', change: 'superseded', reason: 'Decided' }]);
    expect(group.writes[0].build(older)).toEqual(
      expect.objectContaining({
        content: 'Plan is Basic.',
        references: [...derivedFrom('m-f-old'), { uri: 'ki://f-new', relation: 'supersedes' }],
      })
    );
  });

  it('supersedes every replaced item without text', () => {
    const other = fact('f-other', { content: 'Plan is Free.' });

    const group = decidedGroup({
      item: 'review item r-1',
      kept: older,
      replaced: [newer, other],
      reason: 'Decided',
      kis: new Map([...kis, [other.id, other]]),
      links: new Map(),
      spaceId: 'default',
    });

    expect(group.tombstones).toEqual(['f-new', 'f-other']);
    expect(group.changes.map(({ id, change }) => [id, change])).toEqual([
      ['f-new', 'superseded'],
      ['f-other', 'superseded'],
    ]);
    expect(group.writes[0].build(older)?.references).toEqual([
      ...derivedFrom('m-f-old'),
      { uri: 'ki://f-new', relation: 'supersedes' },
      { uri: 'ki://f-other', relation: 'supersedes' },
    ]);
  });

  it('absorbs the replaced items and moves their relationships with text', () => {
    const about = link('f-old', 'about', 'e-1');

    const group = decidedGroup({
      item: 'review item r-1',
      kept: newer,
      replaced: [older],
      text: { content: 'Plan is Pro, up from Basic.' },
      reason: 'Decided',
      kis: new Map([...kis, ['e-1', entity('e-1')]]),
      links: new Map([['f-old', [about]]]),
      spaceId: 'default',
    });

    expect(group.tombstones).toEqual(['f-old']);
    expect(group.moves.map(({ id }) => id)).toEqual([
      relationshipId(relationshipKey('f-new', 'about', 'e-1')),
    ]);
    expect(group.writes[0].build(newer)).toEqual(
      expect.objectContaining({
        content: 'Plan is Pro, up from Basic.',
        attributes: { 'memory.number_of_occurrences': 2 },
        references: [
          ...derivedFrom('m-f-new', 'm-f-old'),
          { uri: 'ki://f-old', relation: 'supersedes' },
        ],
      })
    );
  });
});
