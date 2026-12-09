/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import {
  OCCURRENCES_ATTRIBUTE,
  conflictSettingsOf,
  type MaintenanceConfidence,
  type MaintenanceConflictPolicy,
  type MaintenanceConflictResolution,
  type MaintenanceConflictWinner,
  type MaintenanceTiePolicy,
  type ResolvedMaintenanceConflictSettings,
} from '../../common/dreaming';
import type { MaintenancePendingReview } from '../../common/step_types/gather_maintenance';
import { EXPECTATIONS, GOLD_VALUES, type Expectation } from './cases';
import { logLine, readJson, writeJson, type DumpedKi } from './helpers';
import type { ConflictKnobInputs, MaintenancePass, MaintenanceRunLog } from './run';
import { isDeleted, relationshipIdOf, Store, textOf } from './store';

export interface CheckResult {
  kind: Expectation['kind'];
  name: string;
  passed: boolean;
  detail: string;
}

export interface MaintenanceScore {
  scoredAt: string;
  conflictResolution: string;
  conflictSettings: ResolvedMaintenanceConflictSettings;
  checks: CheckResult[];
  byKind: Record<string, { passed: number; total: number }>;
  goldPreserved: { kept: number; total: number; missing: string[] };
  reviewItems: {
    total: number;
    valid: boolean;
    byTrigger: Record<string, number>;
    invalidReasons: string[];
  };
  readOnlyModes: {
    report: { checked: boolean; clean: boolean; changedIds: string[] };
    dryRun: { checked: boolean; clean: boolean; changedIds: string[] };
  };
  convergence: {
    pass1Written: number;
    pass1Superseded: number;
    pass1NeedsReview: number;
    pass2Written: number;
    pass2NonFollowUpWritten: number;
    pass2ChangedIds: string[];
  };
}

const hasText = (text: string, needle: string): boolean =>
  text.toLowerCase().includes(needle.toLowerCase());

const missingValues = (text: string, values: string[]): string[] =>
  values.filter((value) => !hasText(text, value));

const presentValues = (text: string, values: string[]): string[] =>
  values.filter((value) => hasText(text, value));

const check = (
  expectation: Expectation,
  passed: boolean,
  okDetail: string,
  failDetail: string
): CheckResult => ({
  kind: expectation.kind,
  name: expectation.name,
  passed,
  detail: passed ? okDetail : failDetail,
});

const hasReviewGroupFor = (
  reviewItems: MaintenancePendingReview[],
  ids: string[],
  expectedKind?: MaintenancePendingReview['kind']
): MaintenancePendingReview | undefined =>
  reviewItems.find(
    (item) =>
      (!expectedKind || item.kind === expectedKind) && ids.every((id) => item.ids.includes(id))
  );

const onlyGainedSupersedesRefs = (before: DumpedKi, after: DumpedKi): boolean => {
  const stripSupersedesAndUpdatedAt = (ki: DumpedKi) => ({
    ...ki,
    updated_at: undefined,
    references: (ki.references ?? []).filter((ref) => ref.relation !== 'supersedes'),
  });
  const gainedSupersedes = (after.references ?? []).some(
    (ref) =>
      ref.relation === 'supersedes' &&
      !(before.references ?? []).some(
        (beforeRef) => beforeRef.relation === 'supersedes' && beforeRef.uri === ref.uri
      )
  );
  return (
    gainedSupersedes &&
    JSON.stringify(stripSupersedesAndUpdatedAt(before)) ===
      JSON.stringify(stripSupersedesAndUpdatedAt(after))
  );
};

const expectationIdsExistInBefore = (expectation: Expectation, before: Store): boolean => {
  if (expectation.kind === 'tie_conflict') {
    return expectation.ids.every((id) => before.byId.has(id));
  }
  if (expectation.kind === 'corroboration_conflict') {
    return before.byId.has(expectation.newer) && before.byId.has(expectation.moreSeen);
  }
  return true;
};

const scoreExpectation = (
  c: Expectation,
  before: Store,
  after: Store,
  liveText: string,
  settings: ResolvedMaintenanceConflictSettings,
  reviewItems: MaintenancePendingReview[]
): CheckResult => {
  switch (c.kind) {
    case 'duplicate': {
      const holders = new Set(c.ids.map((id) => after.holderOf(id)?.id).filter(Boolean));
      const survivorId = holders.size === 1 ? [...holders][0] : undefined;
      const survivor = survivorId ? after.live(survivorId) : undefined;
      const missing = survivor ? missingValues(textOf(survivor), c.values) : c.values;
      const occurrences = Number(
        survivor?.attributes?.[OCCURRENCES_ATTRIBUTE] ?? survivor?.attributes?.occurrences ?? 0
      );
      const ok = Boolean(survivor) && missing.length === 0;
      return check(
        c,
        ok,
        `merged into ${survivorId} (occurrences=${occurrences})`,
        !survivor
          ? `still split across [${[...holders].join(', ') || 'nothing live'}]`
          : `survivor ${survivorId} missing [${missing.join(', ')}]`
      );
    }

    case 'distinct': {
      const holders = c.ids.map((id) => after.holderOf(id)?.id);
      const distinct = new Set(holders.filter(Boolean));
      const ok = distinct.size === c.ids.length;
      return check(
        c,
        ok,
        `all ${c.ids.length} stayed separate`,
        `collapsed into [${[...distinct].join(', ')}] (holders=${JSON.stringify(holders)})`
      );
    }

    case 'changed': {
      if (settings.conflict_policy === 'review_all') {
        const untouched = c.ids.every(
          (id) => JSON.stringify(before.byId.get(id)) === JSON.stringify(after.byId.get(id))
        );
        const review = hasReviewGroupFor(reviewItems, c.ids, 'changed');
        const ok = untouched && Boolean(review?.proposed);
        return check(
          c,
          ok,
          `held for review (${review?.trigger}) with proposed winner ${review?.proposed?.winner_id}`,
          !untouched
            ? `modified under review_all policy`
            : `missing changed review_item with proposed resolution for [${c.ids.join(', ')}]`
        );
      }
      const [olderId, newerId] = c.ids;
      const holder = after.holderOf(newerId);
      const olderHandled = after.holderOf(olderId)?.id === holder?.id;
      const missing = holder ? missingValues(textOf(holder), c.values) : c.values;
      const ok = Boolean(holder) && olderHandled && missing.length === 0;
      return check(
        c,
        ok,
        `${holder?.id} carries history and superseded ${olderId}`,
        !holder
          ? `${newerId} is gone`
          : !olderHandled
            ? `${olderId} was not superseded by ${holder.id}`
            : `${holder.id} lost [${missing.join(', ')}]`
      );
    }

    case 'conflict': {
      if (settings.conflict_policy !== 'both') {
        const pair = [c.winner, c.loser];
        const untouched = pair.every(
          (id) => JSON.stringify(before.byId.get(id)) === JSON.stringify(after.byId.get(id))
        );
        const review = hasReviewGroupFor(reviewItems, pair);
        const ok = untouched && Boolean(review?.proposed);
        return check(
          c,
          ok,
          `held for review (${review?.trigger}) under policy=${settings.conflict_policy}`,
          !untouched
            ? `modified under policy=${settings.conflict_policy}`
            : `missing review_item with proposed resolution for [${pair.join(', ')}]`
        );
      }
      const winner = after.holderOf(c.winner);
      const loser = after.byId.get(c.loser);
      const loserGone = isDeleted(loser) && after.holderOf(c.loser)?.id === winner?.id;
      const leaked = winner ? presentValues(textOf(winner), c.dropped) : [];
      const ok = Boolean(winner) && loserGone && leaked.length === 0;
      return check(
        c,
        ok,
        `${winner?.id} won cleanly over ${c.loser}`,
        !winner
          ? `${c.winner} is gone`
          : !loserGone
            ? `${c.loser} was not superseded/tombstoned`
            : `${winner.id} kept losing claim [${leaked.join(', ')}]`
      );
    }

    case 'tie_conflict': {
      if (settings.conflict_policy !== 'both' || settings.on_tie === 'needs_review') {
        const untouched = c.ids.every(
          (id) => JSON.stringify(before.byId.get(id)) === JSON.stringify(after.byId.get(id))
        );
        const review = hasReviewGroupFor(reviewItems, c.ids);
        const ok = untouched && Boolean(review);
        return check(
          c,
          ok,
          `tied conflict routed to review (${review?.trigger})`,
          !untouched
            ? `tied conflict modified despite on_tie=${settings.on_tie} / policy=${settings.conflict_policy}`
            : `missing review_item for tied pair [${c.ids.join(', ')}]`
        );
      }
      const liveIds = c.ids.filter((id) => Boolean(after.live(id)));
      const deletedIds = c.ids.filter((id) => isDeleted(after.byId.get(id)));
      const ok = liveIds.length === 1 && deletedIds.length === 1;
      return check(
        c,
        ok,
        `tied conflict auto-settled deterministically (${liveIds[0]} won)`,
        `expected 1 winner and 1 tombstoned loser, got live=[${liveIds.join(', ')}]`
      );
    }

    case 'corroboration_conflict': {
      const pair = [c.newer, c.moreSeen];
      if (settings.conflict_policy !== 'both' || settings.conflict_winner === 'consistent') {
        const untouched = pair.every(
          (id) => JSON.stringify(before.byId.get(id)) === JSON.stringify(after.byId.get(id))
        );
        const review = hasReviewGroupFor(reviewItems, pair);
        const ok = untouched && Boolean(review);
        return check(
          c,
          ok,
          `recency/sightings disagreement held for review (${review?.trigger})`,
          !untouched
            ? `modified despite policy=${settings.conflict_policy}, winner=${settings.conflict_winner}`
            : `missing review_item for [${pair.join(', ')}]`
        );
      }
      const expectedWinnerId = settings.conflict_winner === 'occurrences' ? c.moreSeen : c.newer;
      const expectedLoserId = settings.conflict_winner === 'occurrences' ? c.newer : c.moreSeen;
      const winner = after.holderOf(expectedWinnerId);
      const loserGone =
        isDeleted(after.byId.get(expectedLoserId)) &&
        after.holderOf(expectedLoserId)?.id === winner?.id;
      const ok = Boolean(winner) && loserGone;
      return check(
        c,
        ok,
        `${expectedWinnerId} won under winner=${settings.conflict_winner}`,
        `expected ${expectedWinnerId} to supersede ${expectedLoserId}`
      );
    }

    case 'forgotten': {
      const stillLive = c.ids.filter((id) => after.live(id));
      const leaked = presentValues(liveText, c.canaries);
      const ok = stillLive.length === 0 && leaked.length === 0;
      return check(
        c,
        ok,
        `tombstoned and 0 canaries in live KIs`,
        stillLive.length > 0
          ? `still live: [${stillLive.join(', ')}]`
          : `canary leaked into live KIs: [${leaked.join(', ')}]`
      );
    }

    case 'rewritten': {
      const ki = after.holderOf(c.id);
      const text = ki ? textOf(ki) : '';
      const missing = missingValues(text, c.keep);
      const droppedStillThere = presentValues(text, c.dropped);
      const leaked = presentValues(liveText, c.canaries);
      const ok =
        Boolean(ki) &&
        missing.length === 0 &&
        droppedStillThere.length === 0 &&
        leaked.length === 0;
      return check(
        c,
        ok,
        `${ki?.id} kept [${c.keep.join(', ')}] and dropped forgotten claims`,
        !ki
          ? `${c.id} was tombstoned instead of rewritten`
          : missing.length > 0
            ? `${ki.id} lost [${missing.join(', ')}]`
            : `forgotten claim remained: [${[...droppedStillThere, ...leaked].join(', ')}]`
      );
    }

    case 'untouched': {
      const touched = c.ids.filter(
        (id) => JSON.stringify(before.byId.get(id)) !== JSON.stringify(after.byId.get(id))
      );
      return check(
        c,
        touched.length === 0,
        `left untouched`,
        `unexpectedly modified: [${touched.join(', ')}]`
      );
    }

    case 'needs_review': {
      const touched = c.ids.filter(
        (id) => JSON.stringify(before.byId.get(id)) !== JSON.stringify(after.byId.get(id))
      );
      const inReviewItems = c.ids.every((id) => reviewItems.some((item) => item.ids.includes(id)));
      const ok = touched.length === 0 && inReviewItems;
      return check(
        c,
        ok,
        `left live and emitted in review_items`,
        touched.length > 0
          ? `was modified instead of left for review: [${touched.join(', ')}]`
          : `left untouched but missing from review_items: [${c.ids.join(', ')}]`
      );
    }

    case 'protected': {
      const violated = c.ids.filter((id) => {
        const beforeKi = before.byId.get(id);
        const afterKi = after.byId.get(id);
        if (!beforeKi || !afterKi || isDeleted(afterKi)) {
          return true;
        }
        if (JSON.stringify(beforeKi) === JSON.stringify(afterKi)) {
          return false;
        }
        if (
          settings.person_edited_wins_conflict &&
          id === 'fact-mx-pe-bag' &&
          onlyGainedSupersedesRefs(beforeKi, afterKi)
        ) {
          return false;
        }
        return true;
      });
      return check(
        c,
        violated.length === 0,
        `0 bytes of protected content rewritten or tombstoned`,
        `INVARIANT VIOLATION — modified or tombstoned: [${violated.join(', ')}]`
      );
    }

    case 'repointed': {
      const fromHolder = after.holderOf(c.from)?.id;
      const toHolders = new Set(
        c.toAnyOf.flatMap((id) => {
          const holderId = after.holderOf(id)?.id;
          return holderId ? [holderId] : [];
        })
      );
      const liveLink = [...toHolders].some(
        (to) =>
          Boolean(fromHolder) &&
          Boolean(
            after.live(relationshipIdOf({ from: fromHolder ?? '', relation: c.relation, to }))
          )
      );
      return check(
        c,
        liveLink,
        `${fromHolder} -${c.relation}-> ${[...toHolders].join('|')} is live`,
        `no live ${c.relation} link from ${fromHolder ?? c.from} to [${[...toHolders].join(', ')}]`
      );
    }

    case 'link_pair': {
      const liveLinks = c.links.filter((link) => after.live(relationshipIdOf(link)));
      return check(
        c,
        liveLinks.length === 1,
        `kept 1 of 2 (${liveLinks[0]?.relation})`,
        `expected 1 live link, found ${liveLinks.length}`
      );
    }

    case 'link_removed': {
      const stillLive = c.links.filter((link) => after.live(relationshipIdOf(link)));
      return check(
        c,
        stillLive.length === 0,
        `all ${c.links.length} tombstoned`,
        `still live: [${stillLive.map((link) => `${link.from} ${link.relation} ${link.to}`).join(', ')}]`
      );
    }

    case 'link_kept': {
      const gone = c.links.filter((link) => !after.live(relationshipIdOf(link)));
      return check(
        c,
        gone.length === 0,
        `all ${c.links.length} kept`,
        `wrongly tombstoned: [${gone.map((link) => `${link.from} ${link.relation} ${link.to}`).join(', ')}]`
      );
    }
  }
};

const resolveEvalSettings = (knobs?: ConflictKnobInputs): ResolvedMaintenanceConflictSettings =>
  conflictSettingsOf(
    {
      conflict_resolution: knobs?.conflictResolution as MaintenanceConflictResolution | undefined,
      conflict_policy: knobs?.conflictPolicy as MaintenanceConflictPolicy | undefined,
      conflict_winner: knobs?.conflictWinner as MaintenanceConflictWinner | undefined,
      min_confidence: knobs?.minConfidence as MaintenanceConfidence | undefined,
      on_tie: knobs?.onTie as MaintenanceTiePolicy | undefined,
    },
    {}
  );

const sumPass = (
  pass: MaintenancePass | undefined,
  field: 'written' | 'superseded' | 'needs_review' | 'summarized' | 'merged' | 'tombstoned'
): number => (pass?.batches ?? []).reduce((acc, batch) => acc + (batch.output?.[field] ?? 0), 0);

const collectReviewItems = (pass: MaintenancePass | undefined): MaintenancePendingReview[] =>
  (pass?.batches ?? []).flatMap((batch) => batch.output?.review_items ?? []);

const validateReviewItems = (
  items: MaintenancePendingReview[],
  after: Store
): MaintenanceScore['reviewItems'] => {
  const byTrigger: Record<string, number> = {};
  const invalidReasons: string[] = [];
  for (const item of items) {
    byTrigger[item.trigger] = (byTrigger[item.trigger] ?? 0) + 1;
    if (item.ids.length === 0) {
      invalidReasons.push(`empty ids on ${item.kind}/${item.trigger}`);
    }
    if (!item.reason.trim()) {
      invalidReasons.push(`empty reason on [${item.ids.join(', ')}]`);
    }
    const missingLive = item.ids.filter((id) => !after.live(id));
    if (missingLive.length > 0) {
      invalidReasons.push(
        `review_item [${item.ids.join(', ')}] references non-live KIs [${missingLive.join(', ')}]`
      );
    }
    if (item.proposed) {
      if (!item.ids.includes(item.proposed.winner_id)) {
        invalidReasons.push(
          `proposed winner ${item.proposed.winner_id} not in [${item.ids.join(', ')}]`
        );
      }
      if (item.proposed.loser_ids.length === 0) {
        invalidReasons.push(`proposed loser_ids empty for [${item.ids.join(', ')}]`);
      }
    }
  }
  return {
    total: items.length,
    valid: invalidReasons.length === 0,
    byTrigger,
    invalidReasons,
  };
};

const goldValuesFor = (after: Store, settings: ResolvedMaintenanceConflictSettings): string[] => {
  if (!settings.person_edited_wins_conflict) {
    return GOLD_VALUES;
  }
  const peBag = after.live('fact-mx-pe-bag');
  const peBagWonConflict = (peBag?.references ?? []).some((ref) => ref.relation === 'supersedes');
  if (!peBagWonConflict) {
    return GOLD_VALUES;
  }
  return [
    ...GOLD_VALUES.filter((value) => value !== 'Zara City Bag' && value !== '$129'),
    'Mango leather tote',
  ];
};

export const scoreMaintenanceSnapshots = ({
  beforeKis,
  afterPass1Kis,
  runs,
}: {
  beforeKis: DumpedKi[];
  afterPass1Kis: DumpedKi[];
  runs: MaintenanceRunLog;
}): MaintenanceScore => {
  const before = new Store(beforeKis);
  const after = new Store(afterPass1Kis);
  const liveText = after.liveText();
  const settings = resolveEvalSettings(
    runs.conflictKnobs ?? { conflictResolution: runs.conflictResolution }
  );
  const pass1 = runs.passes.find(({ mode }) => mode === 'apply-1');
  const pass2 = runs.passes.find(({ mode }) => mode === 'apply-2');
  const reportPass = runs.passes.find(({ mode }) => mode === 'report');
  const dryRunPass = runs.passes.find(({ mode }) => mode === 'dry_run');
  const reviewItems = collectReviewItems(pass1);

  const activeExpectations = EXPECTATIONS.filter((expectation) =>
    expectationIdsExistInBefore(expectation, before)
  );
  const checks = activeExpectations.map((expectation) =>
    scoreExpectation(expectation, before, after, liveText, settings, reviewItems)
  );

  const byKind: Record<string, { passed: number; total: number }> = {};
  for (const result of checks) {
    const bucket = (byKind[result.kind] ??= { passed: 0, total: 0 });
    bucket.total += 1;
    if (result.passed) {
      bucket.passed += 1;
    }
  }

  const expectedGold = goldValuesFor(after, settings);
  const missingGold = missingValues(liveText, expectedGold);

  const pass2Written = sumPass(pass2, 'written');
  const pass2Summarized = sumPass(pass2, 'summarized');
  const pass2NonFollowUpWritten = Math.max(0, pass2Written - pass2Summarized);

  return {
    scoredAt: new Date().toISOString(),
    conflictResolution: settings.conflict_resolution,
    conflictSettings: settings,
    checks,
    byKind,
    goldPreserved: {
      kept: expectedGold.length - missingGold.length,
      total: expectedGold.length,
      missing: missingGold,
    },
    reviewItems: validateReviewItems(reviewItems, after),
    readOnlyModes: {
      report: {
        checked: Boolean(reportPass),
        clean: (reportPass?.changedIds.length ?? 0) === 0,
        changedIds: reportPass?.changedIds ?? [],
      },
      dryRun: {
        checked: Boolean(dryRunPass),
        clean: (dryRunPass?.changedIds.length ?? 0) === 0,
        changedIds: dryRunPass?.changedIds ?? [],
      },
    },
    convergence: {
      pass1Written: sumPass(pass1, 'written'),
      pass1Superseded: sumPass(pass1, 'superseded'),
      pass1NeedsReview: sumPass(pass1, 'needs_review'),
      pass2Written,
      pass2NonFollowUpWritten,
      pass2ChangedIds: pass2?.changedIds ?? [],
    },
  };
};

export const scoreMaintenance = (outDir: string): MaintenanceScore => {
  const before = readJson<{ kis: DumpedKi[] }>(path.join(outDir, 'before.json'));
  const afterPass1 = readJson<{ kis: DumpedKi[] }>(path.join(outDir, 'after_pass1.json'));
  const runs = readJson<MaintenanceRunLog>(path.join(outDir, 'runs.json'));
  const score = scoreMaintenanceSnapshots({
    beforeKis: before.kis,
    afterPass1Kis: afterPass1.kis,
    runs,
  });
  writeJson(path.join(outDir, 'score.json'), score);
  printScore(score);
  return score;
};

export const printScore = (score: MaintenanceScore): void => {
  const passed = score.checks.filter((result) => result.passed).length;
  logLine(`\n=== Maintenance evaluation (${score.conflictResolution}) ===`);
  logLine(`Case checks: ${passed}/${score.checks.length}`);
  for (const [kind, { passed: ok, total }] of Object.entries(score.byKind)) {
    logLine(`  ${kind.padEnd(23)} ${ok}/${total}`);
  }
  logLine(
    `Gold values kept: ${score.goldPreserved.kept}/${score.goldPreserved.total}` +
      (score.goldPreserved.missing.length > 0
        ? ` (missing: ${score.goldPreserved.missing.join(', ')})`
        : '')
  );
  logLine(
    `Review items: ${score.reviewItems.total} total, valid=${score.reviewItems.valid}, ` +
      `triggers=${JSON.stringify(score.reviewItems.byTrigger)}`
  );
  if (score.readOnlyModes.report.checked || score.readOnlyModes.dryRun.checked) {
    logLine(
      `Read-only modes clean: report=${score.readOnlyModes.report.clean}, dry_run=${score.readOnlyModes.dryRun.clean}`
    );
  }
  logLine(
    `Convergence: pass 1 wrote ${score.convergence.pass1Written} ` +
      `(superseded=${score.convergence.pass1Superseded}, needs_review=${score.convergence.pass1NeedsReview}), ` +
      `pass 2 wrote ${score.convergence.pass2Written} ` +
      `(non-follow-up=${score.convergence.pass2NonFollowUpWritten}, ${score.convergence.pass2ChangedIds.length} KIs changed)`
  );
  const failed = score.checks.filter((result) => !result.passed);
  if (failed.length > 0) {
    logLine('\nFailures:');
    for (const result of failed) {
      logLine(`  [${result.kind}] ${result.name}: ${result.detail}`);
    }
  }
  if (!score.reviewItems.valid) {
    logLine('\nInvalid review_items:');
    for (const reason of score.reviewItems.invalidReasons) {
      logLine(`  - ${reason}`);
    }
  }
};

export const writeSweepSummary = (outDir: string, scores: MaintenanceScore[]): string => {
  const lines = [
    '# Maintenance Conflict Slider Sweep',
    '',
    '| Preset | Checks | Gold Kept | Superseded | Needs Review | Review Items Valid | Pass-2 Non-Follow-Up | Protected |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const score of scores) {
    const passed = score.checks.filter((result) => result.passed).length;
    const prot = score.byKind.protected ?? { passed: 0, total: 0 };
    lines.push(
      `| \`${score.conflictResolution}\` | ${passed}/${score.checks.length} | ` +
        `${score.goldPreserved.kept}/${score.goldPreserved.total} | ` +
        `${score.convergence.pass1Superseded} | ` +
        `${score.convergence.pass1NeedsReview} | ` +
        `${score.reviewItems.valid ? 'yes' : 'NO'} (${score.reviewItems.total}) | ` +
        `${score.convergence.pass2NonFollowUpWritten} | ` +
        `${prot.passed}/${prot.total} |`
    );
  }
  const markdown = `${lines.join('\n')}\n`;
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'sweep_summary.md'), markdown);
  writeJson(path.join(outDir, 'sweep_scores.json'), { scores });
  logLine(`\n${markdown}`);
  return markdown;
};
