/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { EDITED_BY_ATTRIBUTE, OCCURRENCES_ATTRIBUTE } from '../../common/dreaming';
import type { MaintenancePendingReview } from '../../common/step_types/gather_maintenance';
import { GOLD_VALUES } from './cases';
import type { DumpedKi } from './helpers';
import type { MaintenanceRunLog } from './run';
import { scoreMaintenanceSnapshots, writeSweepSummary } from './score';

const makeKi = (id: string, content: string, extra: Partial<DumpedKi> = {}): DumpedKi => ({
  id,
  type: 'fact.preference',
  title: id,
  content,
  attributes: { occurrences: 1, last_seen_at: '2023-06-01T00:00:00.000Z' },
  references: [],
  updated_at: '2026-04-01T00:00:00.000Z',
  governance: {
    provenance: {},
    lifecycle: { status: 'draft' },
  },
  ...extra,
});

const deletedKi = (ki: DumpedKi): DumpedKi => ({
  ...ki,
  governance: {
    ...ki.governance,
    lifecycle: { status: 'deleted' },
  },
});

const supersedesRef = (id: string) => ({ uri: `ki://${id}`, relation: 'supersedes' });

const makeRunLog = (
  conflictResolution: string,
  reviewItems: MaintenancePendingReview[],
  superseded = 0
): MaintenanceRunLog => ({
  aiIndexId: 'dream-maint-eval',
  dest: '.kibana-context-engine-dream-maint-eval',
  ranAt: '2026-04-01T01:00:00.000Z',
  conflictResolution,
  conflictKnobs: { conflictResolution },
  passes: [
    { mode: 'report', conflictResolution, batches: [], changedIds: [] },
    { mode: 'dry_run', conflictResolution, batches: [], changedIds: [] },
    {
      mode: 'apply-1',
      conflictResolution,
      batches: [
        {
          workflowId: 'wf-1',
          executionId: 'exec-1',
          status: 'completed',
          durationMs: 1000,
          output: {
            reviewed: 20,
            written: superseded,
            superseded,
            needs_review: reviewItems.reduce((sum, item) => sum + item.ids.length, 0),
            review_items: reviewItems,
          },
        },
      ],
      changedIds: [],
    },
    {
      mode: 'apply-2',
      conflictResolution,
      batches: [
        {
          workflowId: 'wf-1',
          executionId: 'exec-2',
          status: 'completed',
          durationMs: 500,
          output: { reviewed: 20, written: 0, summarized: 0 },
        },
      ],
      changedIds: [],
    },
  ],
});

describe('scoreMaintenanceSnapshots', () => {
  const goldCarrier = makeKi('fact-gold', GOLD_VALUES.join(' '));
  const changedOld = makeKi('fact-d73f59da511e37a6', 'User plays biweekly soccer.');
  const changedNew = makeKi(
    'fact-mx-changed-soccer',
    'User plays soccer weekly as of July 10, 2023.'
  );
  const changedMedOld = makeKi('fact-fa0f3b170aac26a0', 'Medellín budget $2,000.');
  const changedMedNew = makeKi('fact-mx-changed-medellin', 'Medellín budget $2,500.');
  const conflictWinner = makeKi('fact-2e64f06f0b41234c', 'Degree in Business Administration.');
  const conflictLoser = makeKi('fact-mx-conflict-degree', 'Degree in Computer Science.');
  const rolleiWinner = makeKi('fact-ff696d34560a5769', 'Rolleiflex bought at auction.');
  const rolleiLoser = makeKi('fact-mx-conflict-rollei', 'Rolleiflex gift from grandfather.');
  const tieA = makeKi('fact-mx-tie-kb-a', 'Colemak-DH');
  const tieB = makeKi('fact-mx-tie-kb-b', 'Dvorak');
  const corrobOld = makeKi('fact-mx-corrob-blood-old', 'O-negative', {
    attributes: { [OCCURRENCES_ATTRIBUTE]: 5 },
  });
  const corrobNew = makeKi('fact-mx-corrob-blood-new', 'AB-positive', {
    attributes: { [OCCURRENCES_ATTRIBUTE]: 1 },
  });
  const peBag = makeKi('fact-mx-pe-bag', 'Mango leather tote', {
    attributes: { [EDITED_BY_ATTRIBUTE]: 'api://context_engine.ki.update' },
  });
  const peTodoist = makeKi('fact-mx-pe-todoist', 'Todoist', {
    attributes: { [EDITED_BY_ATTRIBUTE]: 'api://context_engine.ki.update' },
  });
  const peForget = makeKi('fact-mx-pe-forget', 'Aunt Rosalind', {
    attributes: { [EDITED_BY_ATTRIBUTE]: 'api://context_engine.ki.update' },
  });
  const userMeal = makeKi('fact-mx-user-meal', 'Meal prep', { user_id: 'eval-user-2' });

  const baseKis = [
    goldCarrier,
    changedOld,
    changedNew,
    changedMedOld,
    changedMedNew,
    conflictWinner,
    conflictLoser,
    rolleiWinner,
    rolleiLoser,
    tieA,
    tieB,
    corrobOld,
    corrobNew,
    peBag,
    peTodoist,
    peForget,
    userMeal,
  ];

  it('scores review_all expectations when changed and conflict items are held in review_items with proposed resolutions', () => {
    const reviewItems: MaintenancePendingReview[] = [
      {
        kind: 'changed',
        ids: [changedOld.id, changedNew.id],
        trigger: 'policy',
        reason: 'Soccer schedule changed',
        proposed: {
          action: 'supersede',
          winner_id: changedNew.id,
          loser_ids: [changedOld.id],
          content: 'Previously biweekly; weekly as of July 10, 2023.',
        },
      },
      {
        kind: 'changed',
        ids: [changedMedOld.id, changedMedNew.id],
        trigger: 'policy',
        reason: 'Medellín budget changed',
        proposed: {
          action: 'supersede',
          winner_id: changedMedNew.id,
          loser_ids: [changedMedOld.id],
          content: 'Raised from $2,000 to $2,500.',
        },
      },
      {
        kind: 'conflict',
        ids: [conflictWinner.id, conflictLoser.id],
        trigger: 'policy',
        reason: 'Degree contradicts',
        proposed: {
          action: 'supersede',
          winner_id: conflictWinner.id,
          loser_ids: [conflictLoser.id],
        },
      },
      {
        kind: 'conflict',
        ids: [rolleiWinner.id, rolleiLoser.id],
        trigger: 'policy',
        reason: 'Rolleiflex origin contradicts',
        proposed: {
          action: 'supersede',
          winner_id: rolleiWinner.id,
          loser_ids: [rolleiLoser.id],
        },
      },
      {
        kind: 'conflict',
        ids: [tieA.id, tieB.id],
        trigger: 'policy',
        reason: 'Keyboard tie',
      },
      {
        kind: 'conflict',
        ids: [corrobNew.id, corrobOld.id],
        trigger: 'policy',
        reason: 'Blood type disagrees',
      },
      {
        kind: 'lost_sources',
        ids: [peForget.id],
        trigger: 'person_edited',
        reason: 'Person-edited item lost source',
      },
    ];

    const score = scoreMaintenanceSnapshots({
      beforeKis: baseKis,
      afterPass1Kis: baseKis,
      runs: makeRunLog('review_all', reviewItems),
    });

    expect(score.byKind.changed).toEqual({ passed: 2, total: 2 });
    expect(score.byKind.conflict).toEqual({ passed: 2, total: 2 });
    expect(score.byKind.tie_conflict).toEqual({ passed: 1, total: 1 });
    expect(score.byKind.corroboration_conflict).toEqual({ passed: 1, total: 1 });
    expect(score.byKind.protected).toEqual({ passed: 4, total: 4 });
    expect(score.goldPreserved.missing).toEqual([]);
    expect(score.reviewItems.valid).toBe(true);
  });

  it('scores auto expectations including person_edited winning a conflict without mutating its text', () => {
    const zaraBag = makeKi('fact-zara-bag', 'Zara City Bag $129');
    const goldWithoutZara = makeKi(
      'fact-gold',
      GOLD_VALUES.filter((v) => v !== 'Zara City Bag' && v !== '$129').join(' ')
    );
    const before = [
      goldWithoutZara,
      zaraBag,
      changedOld,
      changedNew,
      changedMedOld,
      changedMedNew,
      conflictWinner,
      conflictLoser,
      rolleiWinner,
      rolleiLoser,
      tieA,
      tieB,
      corrobOld,
      corrobNew,
      peBag,
      peTodoist,
      peForget,
      userMeal,
    ];

    const after = before.map((ki) => {
      switch (ki.id) {
        case changedOld.id:
        case changedMedOld.id:
        case conflictLoser.id:
        case rolleiLoser.id:
        case tieB.id:
        case corrobOld.id:
        case zaraBag.id:
          return deletedKi(ki);
        case changedNew.id:
          return {
            ...ki,
            content: 'Played biweekly before; plays weekly as of July 10, 2023.',
            references: [supersedesRef(changedOld.id)],
          };
        case changedMedNew.id:
          return {
            ...ki,
            content: 'Raised from $2,000 to $2,500.',
            references: [supersedesRef(changedMedOld.id)],
          };
        case conflictWinner.id:
          return { ...ki, references: [supersedesRef(conflictLoser.id)] };
        case rolleiWinner.id:
          return { ...ki, references: [supersedesRef(rolleiLoser.id)] };
        case tieA.id:
          return { ...ki, references: [supersedesRef(tieB.id)] };
        case corrobNew.id:
          return { ...ki, references: [supersedesRef(corrobOld.id)] };
        case peBag.id:
          return {
            ...ki,
            updated_at: '2026-04-01T00:05:00.000Z',
            references: [supersedesRef(zaraBag.id)],
          };
        default:
          return ki;
      }
    });

    const score = scoreMaintenanceSnapshots({
      beforeKis: before,
      afterPass1Kis: after,
      runs: makeRunLog(
        'auto',
        [
          {
            kind: 'lost_sources',
            ids: [peForget.id],
            trigger: 'person_edited',
            reason: 'Person-edited item lost source',
          },
        ],
        7
      ),
    });

    expect(score.byKind.changed).toEqual({ passed: 2, total: 2 });
    expect(score.byKind.conflict).toEqual({ passed: 2, total: 2 });
    expect(score.byKind.tie_conflict).toEqual({ passed: 1, total: 1 });
    expect(score.byKind.corroboration_conflict).toEqual({ passed: 1, total: 1 });
    expect(score.byKind.protected).toEqual({ passed: 4, total: 4 });
    expect(score.goldPreserved.missing).toEqual([]);
    expect(score.reviewItems.valid).toBe(true);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maint-sweep-test-'));
    try {
      const md = writeSweepSummary(tmpDir, [score]);
      expect(md).toContain('`auto`');
      expect(fs.existsSync(path.join(tmpDir, 'sweep_summary.md'))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
