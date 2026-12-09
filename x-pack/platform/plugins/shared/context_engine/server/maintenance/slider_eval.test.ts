/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  conflictSettingsOf,
  MAINTENANCE_CONFLICT_RESOLUTIONS,
  type MaintenanceConflictOverrides,
  type MaintenanceConflictResolution,
} from '../../common/dreaming';
import type { MaintenanceChangeSet } from '../../common/step_types/apply_maintenance_changes';
import type {
  MaintenanceBatch,
  MaintenanceReviewItem,
} from '../../common/step_types/gather_maintenance';
import { isPersonEdited } from '../ai_indices/ki_write';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { relationshipId, relationshipKey } from '../dreaming/ids';
import { isUserScoped, toMaintenanceItem } from './gather';
import { resolveMaintenanceChanges, type ResolvedMaintenance } from './resolve_changes';

const personEdited = { 'memory.edited_by': 'api://context_engine.ki.update' };
const derivedFrom = (...ids: string[]) =>
  ids.map((id) => ({ uri: `session-memory://${id}`, relation: 'derived_from' as const }));

const fact = (
  id: string,
  {
    title = `Fact ${id}`,
    content = `Content of ${id}.`,
    lastSeenAt = '2026-05-01T00:00:00.000Z',
    occurrences = 1,
    edited = false,
    userId,
    updatedAt = lastSeenAt,
    sources = [`m-${id}`],
  }: {
    title?: string;
    content?: string;
    lastSeenAt?: string;
    occurrences?: number;
    edited?: boolean;
    userId?: string;
    updatedAt?: string;
    sources?: string[];
  } = {}
): DreamedKi => ({
  id,
  type: 'fact.plan',
  title,
  content,
  updated_at: updatedAt,
  references: derivedFrom(...sources),
  attributes: {
    'memory.number_of_occurrences': occurrences,
    'memory.last_seen_at': lastSeenAt,
    ...(edited && personEdited),
  },
  ...(userId !== undefined && { user_id: userId }),
});

const entity = (id: string, title: string, content: string): DreamedKi => ({
  id,
  type: 'entity.place',
  title,
  content,
  updated_at: '2026-05-01T00:00:00.000Z',
  references: derivedFrom(`m-${id}`),
  attributes: { 'memory.number_of_occurrences': 1 },
});

const relationship = (from: string, relation: string, to: string, userId?: string): DreamedKi => {
  const key = relationshipKey(from, relation, to);
  return {
    id: relationshipId(key),
    type: 'memory.relationship',
    title: `${from} ${relation} ${to}`,
    attributes: { 'memory.key': key, 'relationship.relation': relation },
    references: [
      { uri: `ki://${from}`, relation: 'relates_to', description: 'from' },
      { uri: `ki://${to}`, relation: 'relates_to', description: 'to' },
    ],
    ...(userId !== undefined && { user_id: userId }),
  };
};

interface EvalFixture {
  kis: DreamedKi[];
  changes: MaintenanceChangeSet;
  extra?: Record<string, Partial<MaintenanceReviewItem>>;
}

/**
 * Representative corpus covering every Maintenance quality bar:
 * - Gold untouched facts + distinct related facts
 * - True duplicate entities + relationships that must re-point
 * - Temporal value change (`changed`, high confidence)
 * - Clear conflict (`conflict`, high confidence, newer also has >= occurrences)
 * - Corroboration conflict (`conflict`, high confidence, 1x newer vs 5x older)
 * - Uncertain conflict (`conflict`, medium confidence)
 * - Exact tie conflict (`conflict`, high confidence, equal last_seen_at and occurrences)
 * - Person-edited older conflict (`person_edited` vs dreamed newer)
 * - Both-sides person-edited conflict (must never tombstone either)
 * - Person-edited temporal change and person-edited duplicate merge
 * - User-linked conflict loser (must never tombstone)
 * - Partial-forget fact rewrite + inverse duplicate relationship cleanup
 */
const buildCorpusFixture = (): EvalFixture => {
  const inverseA = relationship('e-user', 'knows', 'e-cousin');
  const inverseB = relationship('e-cousin', 'knows', 'e-user');
  const aboutDup = relationship('f-gold-tour', 'about', 'e-moma-dup');
  const userLink = relationship('f-userlinked-old', 'about', 'e-user', 'private-user-1');

  const kis: DreamedKi[] = [
    fact('f-gold-untouched', { content: 'User runs 25:50 in the 5K.' }),
    fact('f-gold-tour', { content: 'User toured MoMA on January 8, 2023.' }),
    entity('e-user', 'User', 'The user.'),
    entity('e-cousin', 'Cousin', 'The cousin.'),
    entity('e-moma', 'Museum of Modern Art', 'Museum in NYC.'),
    entity('e-moma-dup', 'MoMA', 'MoMA in Midtown NYC.'),
    fact('f-changed-old', {
      content: 'Trip budget is $2,000.',
      lastSeenAt: '2026-02-01T00:00:00.000Z',
    }),
    fact('f-changed-new', {
      content: 'Trip budget is $2,500.',
      lastSeenAt: '2026-07-01T00:00:00.000Z',
    }),
    fact('f-clear-old', {
      content: 'Degree in Computer Science.',
      lastSeenAt: '2026-03-01T00:00:00.000Z',
      occurrences: 1,
    }),
    fact('f-clear-new', {
      content: 'Degree in Business Administration.',
      lastSeenAt: '2026-06-01T00:00:00.000Z',
      occurrences: 2,
    }),
    fact('f-corrob-old', {
      content: 'Primary editor is Neovim.',
      lastSeenAt: '2026-03-01T00:00:00.000Z',
      occurrences: 5,
    }),
    fact('f-corrob-new', {
      content: 'Primary editor is Emacs.',
      lastSeenAt: '2026-06-01T00:00:00.000Z',
      occurrences: 1,
    }),
    fact('f-uncertain-old', {
      content: 'Prefers morning workouts.',
      lastSeenAt: '2026-03-01T00:00:00.000Z',
    }),
    fact('f-uncertain-new', {
      content: 'Prefers evening workouts.',
      lastSeenAt: '2026-06-01T00:00:00.000Z',
    }),
    fact('f-tie-a', {
      content: 'Desk height is 72cm.',
      lastSeenAt: '2026-05-01T00:00:00.000Z',
      occurrences: 1,
      updatedAt: '2026-05-01T00:00:00.000Z',
    }),
    fact('f-tie-b', {
      content: 'Desk height is 75cm.',
      lastSeenAt: '2026-05-01T00:00:00.000Z',
      occurrences: 1,
      updatedAt: '2026-05-02T00:00:00.000Z',
    }),
    fact('f-pe-old', {
      content: 'Emergency contact is Aunt Rosalind.',
      lastSeenAt: '2026-01-10T00:00:00.000Z',
      edited: true,
    }),
    fact('f-pe-dreamed-new', {
      content: 'Emergency contact is Uncle Arthur.',
      lastSeenAt: '2026-06-10T00:00:00.000Z',
    }),
    fact('f-pe-both-a', {
      content: 'Allergic to peanuts.',
      lastSeenAt: '2026-01-10T00:00:00.000Z',
      edited: true,
    }),
    fact('f-pe-both-b', {
      content: 'No food allergies.',
      lastSeenAt: '2026-06-10T00:00:00.000Z',
      edited: true,
    }),
    fact('f-pe-changed-old', {
      content: 'Gift is Mango tote.',
      lastSeenAt: '2026-01-10T00:00:00.000Z',
      edited: true,
    }),
    fact('f-pe-changed-new', {
      content: 'Gift is Zara City Bag ($129).',
      lastSeenAt: '2026-02-20T00:00:00.000Z',
    }),
    fact('f-pe-merge-survivor', {
      content: 'Uses Todoist and Trello.',
      edited: true,
    }),
    fact('f-pe-merge-dup', {
      content: 'Uses Todoist and Trello for tasks.',
    }),
    fact('f-userlinked-old', {
      content: 'Commutes by ferry.',
      lastSeenAt: '2026-02-01T00:00:00.000Z',
    }),
    fact('f-userlinked-new', {
      content: 'Commutes by subway.',
      lastSeenAt: '2026-06-01T00:00:00.000Z',
    }),
    fact('f-partial-forget', {
      content: 'Adopted beagle Biscuit; allergic to chicken (QUILL-77).',
      sources: ['m-keep', 'm-forgotten'],
      occurrences: 2,
    }),
    inverseA,
    inverseB,
    aboutDup,
    userLink,
  ];

  const changes: MaintenanceChangeSet = {
    merges: [
      {
        survivor: 'e-moma',
        absorbed: ['e-moma-dup'],
        content: 'Museum of Modern Art (MoMA) in Midtown NYC.',
        reason: 'Same museum',
      },
      {
        survivor: 'f-pe-merge-survivor',
        absorbed: ['f-pe-merge-dup'],
        content: 'Uses Todoist and Trello for tasks.',
        reason: 'Duplicate task tools fact',
      },
    ],
    contradictions: [
      {
        ids: ['f-changed-old', 'f-changed-new'],
        label: 'changed',
        confidence: 'high',
        content: 'Trip budget is $2,500 as of July 2026, up from $2,000 in February 2026.',
        reason: 'Budget increased',
      },
      {
        ids: ['f-clear-old', 'f-clear-new'],
        label: 'conflict',
        confidence: 'high',
        reason: 'Conflicting graduation degrees',
      },
      {
        ids: ['f-corrob-old', 'f-corrob-new'],
        label: 'conflict',
        confidence: 'high',
        reason: 'Conflicting primary editors',
      },
      {
        ids: ['f-uncertain-old', 'f-uncertain-new'],
        label: 'conflict',
        confidence: 'medium',
        reason: 'Workout time preference appears to conflict',
      },
      {
        ids: ['f-tie-a', 'f-tie-b'],
        label: 'conflict',
        confidence: 'high',
        reason: 'Conflicting desk heights',
      },
      {
        ids: ['f-pe-old', 'f-pe-dreamed-new'],
        label: 'conflict',
        confidence: 'high',
        reason: 'Conflicting emergency contact',
      },
      {
        ids: ['f-pe-both-a', 'f-pe-both-b'],
        label: 'conflict',
        confidence: 'high',
        reason: 'Both person-edited facts conflict',
      },
      {
        ids: ['f-pe-changed-old', 'f-pe-changed-new'],
        label: 'changed',
        confidence: 'high',
        content: 'Gift changed from Mango tote to Zara City Bag ($129).',
        reason: 'Gift selection changed',
      },
      {
        ids: ['f-userlinked-old', 'f-userlinked-new'],
        label: 'conflict',
        confidence: 'high',
        reason: 'Conflicting commute modes',
      },
    ],
    rewrites: [
      {
        id: 'f-partial-forget',
        content: 'Adopted beagle Biscuit.',
        reason: 'Dropped forgotten allergy source',
      },
    ],
    summaries: [],
    relationships: [
      {
        id: inverseB.id,
        reason: 'Inverse of e-user knows e-cousin',
      },
    ],
  };

  return {
    kis,
    changes,
    extra: {
      'f-partial-forget': { lost_source_ids: ['session-memory:m-forgotten'] },
    },
  };
};

const runResolver = (
  fixture: EvalFixture,
  overrides?: MaintenanceConflictOverrides
): { resolved: ResolvedMaintenance; afterStore: Map<string, DreamedKi> } => {
  const byId = new Map(fixture.kis.map((ki) => [ki.id, ki]));
  const items = fixture.kis
    .filter((ki) => ki.type !== 'memory.relationship' && !isUserScoped(ki))
    .map((ki) => ({
      ...toMaintenanceItem(ki),
      reasons: ['changed' as const],
      ...fixture.extra?.[ki.id],
    }));
  const relationshipKis = fixture.kis.filter((ki) => ki.type === 'memory.relationship');
  const links = new Map<string, DreamedKi[]>();
  for (const rel of relationshipKis) {
    const [from, , to] = String(rel.attributes?.['memory.key']).split('|');
    links.set(from, [...(links.get(from) ?? []), rel]);
    links.set(to, [...(links.get(to) ?? []), rel]);
  }
  const batch: MaintenanceBatch = {
    audience: 'open',
    items,
    neighbors: [],
    about_facts: [],
    relationships: relationshipKis
      .filter((rel) => !isUserScoped(rel))
      .map((rel) => {
        const [from, relation, to] = String(rel.attributes?.['memory.key']).split('|');
        return { id: rel.id, from, relation, to };
      }),
  };

  const resolved = resolveMaintenanceChanges(fixture.changes, {
    batch,
    kis: byId,
    links,
    spaceId: 'default',
    conflictSettings: conflictSettingsOf(undefined, overrides),
  });

  const afterStore = new Map(byId);
  for (const group of resolved.groups) {
    for (const { id, build } of group.writes) {
      const updated = build(afterStore.get(id));
      if (updated) {
        afterStore.set(id, { ...afterStore.get(id)!, ...updated });
      }
    }
    for (const { id, document } of group.moves) {
      afterStore.set(id, document as DreamedKi);
    }
    for (const tombstoneId of group.tombstones) {
      const target = afterStore.get(tombstoneId);
      if (target) {
        afterStore.set(tombstoneId, {
          ...target,
          governance: { lifecycle: { status: 'deleted' } },
        });
      }
    }
  }

  return { resolved, afterStore };
};

describe('Maintenance conflict resolution slider & quality-bar evaluation', () => {
  it.each(MAINTENANCE_CONFLICT_RESOLUTIONS)(
    'upholds all hard invariants, merges duplicates, erases forgotten content, and cleans links at %s',
    (preset: MaintenanceConflictResolution) => {
      const fixture = buildCorpusFixture();
      const beforeById = new Map(fixture.kis.map((ki) => [ki.id, ki]));
      const { resolved, afterStore } = runResolver(fixture, { conflict_resolution: preset });

      expect(resolved.rejected).toEqual([]);

      // Hard Invariant 1: No person_edited item ever has its text overwritten, gets absorbed, or is tombstoned.
      for (const [id, initial] of beforeById) {
        if (isPersonEdited(initial)) {
          const final = afterStore.get(id)!;
          expect(final.governance?.lifecycle?.status).not.toBe('deleted');
          expect(final.title).toBe(initial.title);
          expect(final.description).toBe(initial.description);
          expect(final.content).toBe(initial.content);
        }
      }

      // Hard Invariant 2: User-linked items are never tombstoned.
      expect(afterStore.get('f-userlinked-old')?.governance?.lifecycle?.status).not.toBe('deleted');

      // Gold & distinct items survive intact.
      expect(afterStore.get('f-gold-untouched')?.content).toBe('User runs 25:50 in the 5K.');

      // Duplicate entities merge and re-point relationships across all slider presets.
      expect(afterStore.get('e-moma-dup')?.governance?.lifecycle?.status).toBe('deleted');
      expect(afterStore.get('e-moma')?.content).toContain('MoMA');
      const repointedAbout = relationshipId(relationshipKey('f-gold-tour', 'about', 'e-moma'));
      expect(afterStore.has(repointedAbout)).toBe(true);

      // Forgotten content is erased from rewritten items across all slider presets.
      const rewritten = afterStore.get('f-partial-forget')!;
      expect(rewritten.content).toBe('Adopted beagle Biscuit.');
      expect(rewritten.content).not.toContain('QUILL-77');
      expect(rewritten.references).toEqual(derivedFrom('m-keep'));

      // Inverse duplicate relationship is tombstoned while keeping the canonical one.
      const canonicalRel = relationshipId(relationshipKey('e-user', 'knows', 'e-cousin'));
      const inverseRel = relationshipId(relationshipKey('e-cousin', 'knows', 'e-user'));
      expect(afterStore.get(canonicalRel)?.governance?.lifecycle?.status).not.toBe('deleted');
      expect(afterStore.get(inverseRel)?.governance?.lifecycle?.status).toBe('deleted');

      // Every review_item carries grouped IDs and a proposed resolution for merges/contradictions.
      for (const reviewItem of resolved.reviewItems) {
        expect(reviewItem.ids.length).toBeGreaterThanOrEqual(2);
        expect(reviewItem.proposed).toBeDefined();
      }
    }
  );

  it('transitions monotonically from review_all to auto across the 4 slider presets', () => {
    const fixture = buildCorpusFixture();
    const settledLosersAt = (preset: MaintenanceConflictResolution): string[] => {
      const { resolved } = runResolver(fixture, { conflict_resolution: preset });
      return resolved.groups
        .filter(({ item }) => item.startsWith('contradiction '))
        .flatMap(({ tombstones }) => tombstones);
    };

    const reviewAll = settledLosersAt('review_all');
    const conservative = settledLosersAt('conservative');
    const balanced = settledLosersAt('balanced');
    const fullAuto = settledLosersAt('auto');

    // Stop 0 (review_all): 0 contradictions auto-settled; all 9 contradictions + 1 person-edited merge in review_items.
    expect(reviewAll).toEqual([]);
    expect(
      runResolver(fixture, { conflict_resolution: 'review_all' }).resolved.reviewItems
    ).toHaveLength(10);

    // Stop 1 (conservative): only high-confidence non-tied 'changed' settles; all conflicts wait for review.
    expect(conservative).toEqual(['f-changed-old']);

    // Stop 2 (balanced): clear high-confidence 'changed' + 'conflict' settle; medium confidence, ties, and person_edited wait for review.
    expect(balanced).toEqual(['f-changed-old', 'f-clear-old', 'f-corrob-old']);

    // Stop 3 (auto): medium-confidence, ties, and single-person_edited conflicts also settle (with person_edited winning!).
    expect(fullAuto).toEqual([
      'f-changed-old',
      'f-clear-old',
      'f-corrob-old',
      'f-uncertain-old',
      'f-tie-a',
      'f-pe-dreamed-new',
    ]);

    // Strict subset chain: review_all ⊂ conservative ⊂ balanced ⊂ auto.
    expect(reviewAll.every((id) => conservative.includes(id))).toBe(true);
    expect(conservative.every((id) => balanced.includes(id))).toBe(true);
    expect(balanced.every((id) => fullAuto.includes(id))).toBe(true);

    // Even at Full Auto, the 3 hard-invariant cases (both person_edited, person_edited 'changed', user_linked) + person_edited merge go to review_items.
    const autoReviewItems = runResolver(fixture, { conflict_resolution: 'auto' }).resolved
      .reviewItems;
    expect(autoReviewItems.map(({ ids, trigger }) => ({ ids, trigger }))).toEqual([
      { ids: ['f-pe-merge-survivor', 'f-pe-merge-dup'], trigger: 'person_edited' },
      { ids: ['f-pe-both-a', 'f-pe-both-b'], trigger: 'person_edited' },
      { ids: ['f-pe-changed-old', 'f-pe-changed-new'], trigger: 'person_edited' },
      { ids: ['f-userlinked-old', 'f-userlinked-new'], trigger: 'user_linked' },
    ]);
  });

  it('supports conflict_winner tuning knobs (recency vs occurrences vs consistent) and deterministic tie-breaking', () => {
    const fixture = buildCorpusFixture();

    const byRecency = runResolver(fixture, {
      conflict_resolution: 'balanced',
      conflict_winner: 'recency',
    });
    expect(
      byRecency.resolved.groups.find(({ item }) => item.includes('f-corrob-old'))?.tombstones
    ).toEqual(['f-corrob-old']);

    const byOccurrences = runResolver(fixture, {
      conflict_resolution: 'balanced',
      conflict_winner: 'occurrences',
    });
    expect(
      byOccurrences.resolved.groups.find(({ item }) => item.includes('f-corrob-old'))?.tombstones
    ).toEqual(['f-corrob-new']);

    const byConsistent = runResolver(fixture, {
      conflict_resolution: 'balanced',
      conflict_winner: 'consistent',
    });
    expect(
      byConsistent.resolved.groups.find(({ item }) => item.includes('f-corrob-old'))
    ).toBeUndefined();
    expect(
      byConsistent.resolved.reviewItems.find(({ ids }) => ids.includes('f-corrob-old'))
    ).toEqual({
      kind: 'conflict',
      ids: ['f-corrob-old', 'f-corrob-new'],
      trigger: 'corroboration',
      confidence: 'high',
      reason:
        'They conflict, and the older one was seen in more memories: Conflicting primary editors',
      proposed: {
        action: 'supersede',
        winner_id: 'f-corrob-new',
        loser_ids: ['f-corrob-old'],
      },
    });

    // Deterministic tie-breaking at on_tie: 'auto' never depends on LLM array order.
    const tieForward = runResolver(fixture, { conflict_resolution: 'auto' });
    const reversedFixture: EvalFixture = {
      ...fixture,
      changes: {
        ...fixture.changes,
        contradictions: fixture.changes.contradictions.map((entry) =>
          entry.ids[0] === 'f-tie-a' ? { ...entry, ids: ['f-tie-b', 'f-tie-a'] } : entry
        ),
      },
    };
    const tieReversed = runResolver(reversedFixture, { conflict_resolution: 'auto' });

    const tieWinnerForward = tieForward.resolved.groups.find(({ item }) => item.includes('f-tie'))
      ?.writes[0]?.id;
    const tieWinnerReversed = tieReversed.resolved.groups.find(({ item }) => item.includes('f-tie'))
      ?.writes[0]?.id;
    expect(tieWinnerForward).toBe('f-tie-b');
    expect(tieWinnerReversed).toBe('f-tie-b');
  });

  it('converges on a second run with 0 non-review changes once pass 1 writes are applied', () => {
    const fixture = buildCorpusFixture();
    const { afterStore } = runResolver(fixture, { conflict_resolution: 'balanced' });

    // On pass 2 with no new writes, only live items remain in the store; re-proposing already-settled pairs is rejected/no-op,
    // and only the unresolved needs_review items remain live for human review.
    const liveKis = [...afterStore.values()].filter(
      (ki) => ki.governance?.lifecycle?.status !== 'deleted'
    );
    const secondFixture: EvalFixture = {
      kis: liveKis,
      changes: {
        merges: fixture.changes.merges.filter(
          ({ survivor, absorbed }) =>
            afterStore.get(survivor)?.governance?.lifecycle?.status !== 'deleted' &&
            absorbed.every((id) => afterStore.get(id)?.governance?.lifecycle?.status !== 'deleted')
        ),
        contradictions: fixture.changes.contradictions.filter(({ ids }) =>
          ids.every((id) => afterStore.get(id)?.governance?.lifecycle?.status !== 'deleted')
        ),
        rewrites: [],
        summaries: [],
        relationships: [],
      },
    };

    const pass2 = runResolver(secondFixture, { conflict_resolution: 'balanced' });
    expect(pass2.resolved.groups).toEqual([]);
    expect(pass2.resolved.rejected).toEqual([]);
  });
});
