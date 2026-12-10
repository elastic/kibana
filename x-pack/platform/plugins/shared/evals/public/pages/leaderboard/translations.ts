/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { LeaderboardUnrankedReason } from '@kbn/evals-common';

export const SUITES_LABEL = i18n.translate('xpack.evals.leaderboard.suitesLabel', {
  defaultMessage: 'Suites',
});

export const SUITES_PLACEHOLDER = i18n.translate('xpack.evals.leaderboard.suitesPlaceholder', {
  defaultMessage: 'Select one suite, or several for a combined leaderboard',
});

export const TIME_RANGE_LABEL = i18n.translate('xpack.evals.leaderboard.timeRangeLabel', {
  defaultMessage: 'Time range',
});

export const getLastDaysOption = (days: number) =>
  i18n.translate('xpack.evals.leaderboard.lastDaysOption', {
    defaultMessage: 'Last {days} days',
    values: { days },
  });

export const BRANCH_LABEL = i18n.translate('xpack.evals.leaderboard.branchLabel', {
  defaultMessage: 'Branch',
});

export const BRANCH_HELP = i18n.translate('xpack.evals.leaderboard.branchHelp', {
  defaultMessage: 'Leave empty for every branch',
});

export const CI_ONLY_LABEL = i18n.translate('xpack.evals.leaderboard.ciOnlyLabel', {
  defaultMessage: 'CI runs only',
});

export const LATEST_RUNS_LABEL = i18n.translate('xpack.evals.leaderboard.latestRunsLabel', {
  defaultMessage: 'Latest runs per example',
});

export const LATEST_RUNS_HELP = i18n.translate('xpack.evals.leaderboard.latestRunsHelp', {
  defaultMessage: 'Older runs of an example are ignored',
});

export const MIN_COVERAGE_LABEL = i18n.translate('xpack.evals.leaderboard.minCoverageLabel', {
  defaultMessage: 'Minimum coverage',
});

export const METHOD_TITLE = i18n.translate('xpack.evals.leaderboard.methodTitle', {
  defaultMessage: 'How models are ranked',
});

export const METHOD_BODY = i18n.translate('xpack.evals.leaderboard.methodBody', {
  defaultMessage:
    'Each example counts once per model, as the mean of its latest runs, so running a model more often does not raise its score. Models are compared only on the examples they all ran. The score is the mean win rate: for each dataset and evaluator, the share of the other models a model beats, averaged over a suite and then over suites. Intervals are 95% bootstrap intervals over examples; models whose rank intervals overlap are not reliably different.',
});

export const NO_SUITES_TITLE = i18n.translate('xpack.evals.leaderboard.noSuitesTitle', {
  defaultMessage: 'Select suites to rank models',
});

export const NO_SUITES_BODY = i18n.translate('xpack.evals.leaderboard.noSuitesBody', {
  defaultMessage:
    'Pick one suite for its own leaderboard, or several to rank models across all of them.',
});

export const NO_MODELS_TITLE = i18n.translate('xpack.evals.leaderboard.noModelsTitle', {
  defaultMessage: 'No scores match these filters',
});

export const LOAD_ERROR_TITLE = i18n.translate('xpack.evals.leaderboard.loadErrorTitle', {
  defaultMessage: 'Unable to load the leaderboard',
});

export const TRUNCATED_TITLE = i18n.translate('xpack.evals.leaderboard.truncatedTitle', {
  defaultMessage: 'Some scores were left out',
});

export const TRUNCATED_BODY = i18n.translate('xpack.evals.leaderboard.truncatedBody', {
  defaultMessage:
    'Too many runs matched. Narrow the time range or the suites for a complete leaderboard.',
});

export const TOO_FEW_RANKED_TITLE = i18n.translate('xpack.evals.leaderboard.tooFewRankedTitle', {
  defaultMessage: 'Not enough models to rank',
});

export const TOO_FEW_RANKED_BODY = i18n.translate('xpack.evals.leaderboard.tooFewRankedBody', {
  defaultMessage:
    'At least two models need to meet the minimum coverage. Lower the minimum coverage or widen the time range.',
});

export const COLUMN_RANK = i18n.translate('xpack.evals.leaderboard.columns.rank', {
  defaultMessage: 'Rank',
});

export const COLUMN_RANK_TOOLTIP = i18n.translate('xpack.evals.leaderboard.columns.rankTooltip', {
  defaultMessage: 'Point rank, with the 95% bootstrap rank interval in brackets',
});

export const COLUMN_MODEL = i18n.translate('xpack.evals.leaderboard.columns.model', {
  defaultMessage: 'Model',
});

export const COLUMN_SCORE = i18n.translate('xpack.evals.leaderboard.columns.score', {
  defaultMessage: 'Mean win rate',
});

export const COLUMN_COVERAGE = i18n.translate('xpack.evals.leaderboard.columns.coverage', {
  defaultMessage: 'Coverage',
});

export const COLUMN_RUNS = i18n.translate('xpack.evals.leaderboard.columns.runs', {
  defaultMessage: 'Runs',
});

export const getRunsTooltip = (partialRuns: number, scoreCount: number) =>
  i18n.translate('xpack.evals.leaderboard.columns.runsTooltip', {
    defaultMessage:
      '{partialRuns} partial {partialRuns, plural, one {run} other {runs}}, {scoreCount} scores. Shown for information only; it does not affect the ranking.',
    values: { partialRuns, scoreCount },
  });

export const getPartialRuns = (partialRuns: number) =>
  i18n.translate('xpack.evals.leaderboard.partialRuns', {
    defaultMessage: '{partialRuns} partial',
    values: { partialRuns },
  });

export const PROVISIONAL_BADGE = i18n.translate('xpack.evals.leaderboard.provisionalBadge', {
  defaultMessage: 'Provisional',
});

export const PROVISIONAL_TOOLTIP = i18n.translate('xpack.evals.leaderboard.provisionalTooltip', {
  defaultMessage:
    'Below the minimum coverage, so not ranked. Slice means are over its own examples.',
});

export const EXPAND_ROW = i18n.translate('xpack.evals.leaderboard.expandRow', {
  defaultMessage: 'Show evaluator scores',
});

export const COLLAPSE_ROW = i18n.translate('xpack.evals.leaderboard.collapseRow', {
  defaultMessage: 'Hide evaluator scores',
});

export const COLUMN_DATASET = i18n.translate('xpack.evals.leaderboard.columns.dataset', {
  defaultMessage: 'Dataset',
});

export const COLUMN_EVALUATOR = i18n.translate('xpack.evals.leaderboard.columns.evaluator', {
  defaultMessage: 'Evaluator',
});

export const COLUMN_SUITE = i18n.translate('xpack.evals.leaderboard.columns.suite', {
  defaultMessage: 'Suite',
});

export const COLUMN_MEAN = i18n.translate('xpack.evals.leaderboard.columns.mean', {
  defaultMessage: 'Mean',
});

export const COLUMN_EXAMPLES = i18n.translate('xpack.evals.leaderboard.columns.examples', {
  defaultMessage: 'Examples',
});

export const COLUMN_SHARED_EXAMPLES = i18n.translate(
  'xpack.evals.leaderboard.columns.sharedExamples',
  { defaultMessage: 'Shared examples' }
);

export const COLUMN_STATUS = i18n.translate('xpack.evals.leaderboard.columns.status', {
  defaultMessage: 'Counts towards score',
});

export const COLUMN_JUDGES = i18n.translate('xpack.evals.leaderboard.columns.judges', {
  defaultMessage: 'Judges',
});

export const MIXED_JUDGES_TOOLTIP = i18n.translate('xpack.evals.leaderboard.mixedJudgesTooltip', {
  defaultMessage:
    'Graded by more than one judge model, so scores are less comparable. Filter by judge to fix this.',
});

export const RANKED_YES = i18n.translate('xpack.evals.leaderboard.rankedYes', {
  defaultMessage: 'Yes',
});

const UNRANKED_REASONS: Record<LeaderboardUnrankedReason, string> = {
  neutral: i18n.translate('xpack.evals.leaderboard.unranked.neutral', {
    defaultMessage: 'No, neutral evaluator',
  }),
  unbounded: i18n.translate('xpack.evals.leaderboard.unranked.unbounded', {
    defaultMessage: 'No, scores outside 0–1',
  }),
  no_shared_examples: i18n.translate('xpack.evals.leaderboard.unranked.noSharedExamples', {
    defaultMessage: 'No, no shared examples',
  }),
};

export const getUnrankedReason = (reason: LeaderboardUnrankedReason) => UNRANKED_REASONS[reason];

export const HEAD_TO_HEAD_TITLE = i18n.translate('xpack.evals.leaderboard.headToHeadTitle', {
  defaultMessage: 'Head to head',
});

export const HEAD_TO_HEAD_DESCRIPTION = i18n.translate(
  'xpack.evals.leaderboard.headToHeadDescription',
  {
    defaultMessage:
      'Share of ranked slices where the row model beats the column model; ties count half.',
  }
);

export const SLICES_TITLE = i18n.translate('xpack.evals.leaderboard.slicesTitle', {
  defaultMessage: 'Datasets and evaluators',
});
