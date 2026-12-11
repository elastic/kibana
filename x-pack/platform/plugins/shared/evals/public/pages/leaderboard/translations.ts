/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { LeaderboardUnrankedReason } from '@kbn/evals-common';

export const TECHNICAL_PREVIEW_LABEL = i18n.translate(
  'xpack.evals.leaderboard.technicalPreviewLabel',
  { defaultMessage: 'Technical preview' }
);

export const TECHNICAL_PREVIEW_TOOLTIP = i18n.translate(
  'xpack.evals.leaderboard.technicalPreviewTooltip',
  {
    defaultMessage:
      'The leaderboard is experimental. How models are ranked may change, so check surprising results against the underlying runs.',
  }
);

export const RANKINGS_TAB = i18n.translate('xpack.evals.leaderboard.rankingsTab', {
  defaultMessage: 'Rankings',
});

export const METHODOLOGY_TAB = i18n.translate('xpack.evals.leaderboard.methodologyTab', {
  defaultMessage: 'How it works',
});

// Filters

export const SUITES_LABEL = i18n.translate('xpack.evals.leaderboard.suitesLabel', {
  defaultMessage: 'Suites',
});

export const SUITES_PLACEHOLDER = i18n.translate('xpack.evals.leaderboard.suitesPlaceholder', {
  defaultMessage: 'Select one suite, or several to rank models across all of them',
});

export const TIME_RANGE_LABEL = i18n.translate('xpack.evals.leaderboard.timeRangeLabel', {
  defaultMessage: 'Time range',
});

export const getLastDaysOption = (days: number) =>
  i18n.translate('xpack.evals.leaderboard.lastDaysOption', {
    defaultMessage: 'Last {days} days',
    values: { days },
  });

export const DATASETS_LABEL = i18n.translate('xpack.evals.leaderboard.datasetsLabel', {
  defaultMessage: 'Datasets',
});

export const DATASETS_HELP = i18n.translate('xpack.evals.leaderboard.datasetsHelp', {
  defaultMessage: 'Rank models on these datasets only. Leave empty for every dataset.',
});

export const DATASETS_PLACEHOLDER = i18n.translate('xpack.evals.leaderboard.datasetsPlaceholder', {
  defaultMessage: 'All datasets',
});

export const PIPELINES_LABEL = i18n.translate('xpack.evals.leaderboard.pipelinesLabel', {
  defaultMessage: 'Pipelines',
});

export const PIPELINES_HELP = i18n.translate('xpack.evals.leaderboard.pipelinesHelp', {
  defaultMessage:
    'Which Buildkite pipelines to count runs from, including builds started with the bk CLI. Leave empty for every CI pipeline. Add Local runs to also count runs started from a laptop, which can include local changes.',
});

export const PIPELINES_PLACEHOLDER = i18n.translate(
  'xpack.evals.leaderboard.pipelinesPlaceholder',
  { defaultMessage: 'All CI pipelines' }
);

export const LOCAL_RUNS_OPTION = i18n.translate('xpack.evals.leaderboard.localRunsOption', {
  defaultMessage: 'Local runs',
});

export const BRANCH_LABEL = i18n.translate('xpack.evals.leaderboard.branchLabel', {
  defaultMessage: 'Branch',
});

export const BRANCH_HELP = i18n.translate('xpack.evals.leaderboard.branchHelp', {
  defaultMessage: 'Only count runs of this branch. Leave empty for every branch.',
});

export const RUNS_LABEL = i18n.translate('xpack.evals.leaderboard.runsLabel', {
  defaultMessage: 'Runs to include',
});

export const RUNS_HELP = i18n.translate('xpack.evals.leaderboard.runsHelp', {
  defaultMessage:
    'Average every run of an example in the time range, or only its latest runs to leave out older code versions.',
});

export const ALL_RUNS_OPTION = i18n.translate('xpack.evals.leaderboard.allRunsOption', {
  defaultMessage: 'All runs',
});

export const getLatestRunsOption = (runs: number) =>
  i18n.translate('xpack.evals.leaderboard.latestRunsOption', {
    defaultMessage: 'Latest {runs, plural, one {run} other {# runs}}',
    values: { runs },
  });

export const MIN_COVERAGE_LABEL = i18n.translate('xpack.evals.leaderboard.minCoverageLabel', {
  defaultMessage: 'Minimum coverage',
});

export const MIN_COVERAGE_HELP = i18n.translate('xpack.evals.leaderboard.minCoverageHelp', {
  defaultMessage: 'Models that ran less of the test set than this are not ranked.',
});

// Verdict

export const getVerdictTitle = (suites: string) =>
  i18n.translate('xpack.evals.leaderboard.verdictTitle', {
    defaultMessage: 'Best on {suites}',
    values: { suites },
  });

export const getTopTierSingle = (model: string) =>
  i18n.translate('xpack.evals.leaderboard.topTierSingle', {
    defaultMessage: '{model} is clearly ahead of the other models.',
    values: { model },
  });

export const getTopTierMany = (models: string) =>
  i18n.translate('xpack.evals.leaderboard.topTierMany', {
    defaultMessage: '{models} are the top tier. The data cannot reliably tell them apart.',
    values: { models },
  });

export const getNextTier = (models: string) =>
  i18n.translate('xpack.evals.leaderboard.nextTier', {
    defaultMessage: 'Next: {models}.',
    values: { models },
  });

export const getEvaluatedCount = (count: number) =>
  i18n.translate('xpack.evals.leaderboard.evaluatedCount', {
    defaultMessage: '{count, plural, one {# model} other {# models}} evaluated',
    values: { count },
  });

export const EVALUATED_TIP = i18n.translate('xpack.evals.leaderboard.evaluatedTip', {
  defaultMessage:
    'Every model with runs in the selected suites, datasets, time range and pipelines is listed in the table. A model that is not listed was not evaluated here, which says nothing about how good it is.',
});

export const getNotRankedCount = (count: number) =>
  i18n.translate('xpack.evals.leaderboard.notRankedCount', {
    defaultMessage: '{count} with too little data to rank',
    values: { count },
  });

export const getElsewhereCount = (count: number) =>
  i18n.translate('xpack.evals.leaderboard.elsewhereCount', {
    defaultMessage:
      '{count, plural, one {# other model was} other {# other models were}} evaluated in this period, but not on these suites',
    values: { count },
  });

export const getElsewhereTip = (models: string) =>
  i18n.translate('xpack.evals.leaderboard.elsewhereTip', {
    defaultMessage:
      'These models have runs on other suites in the selected time range and pipelines. They are missing here because they were not run on these suites, not because they did badly: {models}.',
    values: { models },
  });

export const getUnrankedSuitesCount = (count: number) =>
  i18n.translate('xpack.evals.leaderboard.unrankedSuitesCount', {
    defaultMessage: '{count, plural, one {# suite} other {# suites}} not ranked',
    values: { count },
  });

export const getUnrankedSuitesTip = (suites: string) =>
  i18n.translate('xpack.evals.leaderboard.unrankedSuitesTip', {
    defaultMessage: '{suites}: not every ranked model ran it in the time range.',
    values: { suites },
  });

export const LIST_SEPARATOR = i18n.translate('xpack.evals.leaderboard.listSeparator', {
  defaultMessage: ', ',
});

export const LIST_LAST_SEPARATOR = i18n.translate('xpack.evals.leaderboard.listLastSeparator', {
  defaultMessage: ' and ',
});

export const LEARN_HOW = i18n.translate('xpack.evals.leaderboard.learnHow', {
  defaultMessage: 'How is this calculated?',
});

// Empty and error states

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
    'At least two models need to have run most of the test set. Widen the time range or the pipelines, or lower the minimum coverage.',
});

// Scorecard

export const SCORECARD_CAPTION = i18n.translate('xpack.evals.leaderboard.scorecardCaption', {
  defaultMessage: 'Model scorecard',
});

export const SCORECARD_MODELS_CAPTION = i18n.translate(
  'xpack.evals.leaderboard.scorecardModelsCaption',
  { defaultMessage: 'Ranked models' }
);

export const BREAKDOWN_LABEL = i18n.translate('xpack.evals.leaderboard.breakdownLabel', {
  defaultMessage: 'Columns',
});

export const SCORECARD_LEGEND = i18n.translate('xpack.evals.leaderboard.scorecardLegend', {
  defaultMessage:
    'Each row is a model. The columns after Overall are that model’s average score on each evaluator; the darker the cell, the better among ranked models.',
});

export const SCORECARD_LEGEND_SUITES = i18n.translate(
  'xpack.evals.leaderboard.scorecardLegendSuites',
  {
    defaultMessage:
      'Each row is a model. The columns after Overall are its Overall score on each suite. Pick a suite under Columns to see that model’s average score on each evaluator.',
  }
);

export const SHOW_FIRST_LABEL = i18n.translate('xpack.evals.leaderboard.showFirstLabel', {
  defaultMessage: 'Show first',
});

export const SHOW_FIRST_PLACEHOLDER = i18n.translate(
  'xpack.evals.leaderboard.showFirstPlaceholder',
  { defaultMessage: 'Datasets to pin to the top, in order' }
);

export const GROUP_BY_DATASET_LABEL = i18n.translate(
  'xpack.evals.leaderboard.groupByDatasetLabel',
  { defaultMessage: 'Group by dataset' }
);

const getDirectionValue = (lowerIsBetter: boolean, neutral: boolean) => {
  if (neutral) {
    return 'neutral';
  }
  return lowerIsBetter ? 'lower' : 'higher';
};

export const getDatasetEvaluatorTooltip = (
  evaluator: string,
  dataset: string,
  lowerIsBetter: boolean,
  neutral: boolean
) =>
  i18n.translate('xpack.evals.leaderboard.columns.datasetEvaluatorTooltip', {
    defaultMessage:
      '{evaluator} on {dataset}: average per model. {direction, select, lower {Lower is better; the darkest cell is the best ranked model.} neutral {Neither higher nor lower is better, so cells are not shaded.} other {Higher is better; the darkest cell is the best ranked model.}}',
    values: { evaluator, dataset, direction: getDirectionValue(lowerIsBetter, neutral) },
  });

export const VIEW_LEGEND = i18n.translate('xpack.evals.leaderboard.viewLegend', {
  defaultMessage: 'Which evaluators to show',
});

export const VIEW_QUALITY = i18n.translate('xpack.evals.leaderboard.viewQuality', {
  defaultMessage: 'Quality',
});

export const VIEW_EFFICIENCY = i18n.translate('xpack.evals.leaderboard.viewEfficiency', {
  defaultMessage: 'Tokens, latency and tool calls',
});

export const SCORECARD_LEGEND_EFFICIENCY = i18n.translate(
  'xpack.evals.leaderboard.scorecardLegendEfficiency',
  {
    defaultMessage:
      'Each row is a model. The columns after Overall are its average measurement per investigation, such as tokens, latency or tool calls. They do not count towards the ranking.',
  }
);

export const NO_EFFICIENCY_COLUMNS = i18n.translate('xpack.evals.leaderboard.noEfficiencyColumns', {
  defaultMessage:
    'This suite records no token, latency or tool call evaluators. Add the trace-based evaluators to its specs to see them here.',
});

export const getDatasetSectionTitle = (dataset: string, evaluators: number) =>
  i18n.translate('xpack.evals.leaderboard.datasetSectionTitle', {
    defaultMessage: '{dataset} · {evaluators, plural, one {# evaluator} other {# evaluators}}',
    values: { dataset, evaluators },
  });

export const BREAKDOWN_BY_SUITE = i18n.translate('xpack.evals.leaderboard.breakdownBySuite', {
  defaultMessage: 'One column per suite',
});

export const getBreakdownBySuiteEvaluators = (suiteId: string) =>
  i18n.translate('xpack.evals.leaderboard.breakdownSuiteEvaluators', {
    defaultMessage: 'Evaluators of {suiteId}',
    values: { suiteId },
  });

export const COLUMN_TIER = i18n.translate('xpack.evals.leaderboard.columns.tier', {
  defaultMessage: 'Tier',
});

export const COLUMN_TIER_TOOLTIP = i18n.translate('xpack.evals.leaderboard.columns.tierTooltip', {
  defaultMessage:
    'Models in the same tier perform too similarly to call a winner. A model only drops to the next tier when the data clearly shows it is worse.',
});

export const getTierBadge = (tier: number) =>
  i18n.translate('xpack.evals.leaderboard.tierBadge', {
    defaultMessage: 'Tier {tier}',
    values: { tier },
  });

export const NOT_ENOUGH_DATA_BADGE = i18n.translate('xpack.evals.leaderboard.notEnoughDataBadge', {
  defaultMessage: 'Not enough data',
});

export const getNotEnoughDataTooltip = (coverage: string) =>
  i18n.translate('xpack.evals.leaderboard.notEnoughDataTooltip', {
    defaultMessage:
      'Ran {coverage} of the test set, below the minimum coverage, so it is not ranked. Its scores are over the examples it ran and are not comparable with the ranked models.',
    values: { coverage },
  });

export const COLUMN_MODEL = i18n.translate('xpack.evals.leaderboard.columns.model', {
  defaultMessage: 'Model',
});

export const getModelDetails = (runs: number, coverage: string) =>
  i18n.translate('xpack.evals.leaderboard.modelDetails', {
    defaultMessage: '{runs, plural, one {# run} other {# runs}} · {coverage} of test set',
    values: { runs, coverage },
  });

export const getModelDetailsTooltip = (partialRuns: number) =>
  i18n.translate('xpack.evals.leaderboard.modelDetailsTooltip', {
    defaultMessage:
      '{partialRuns, plural, =0 {All runs covered the full suite.} one {# run covered only part of the suite.} other {# runs covered only part of the suite.}} The number of runs does not affect the ranking: each example counts once per model.',
    values: { partialRuns },
  });

export const COLUMN_COMPLETED = i18n.translate('xpack.evals.leaderboard.columns.completed', {
  defaultMessage: 'Completed',
});

export const COLUMN_COMPLETED_TOOLTIP = i18n.translate(
  'xpack.evals.leaderboard.columns.completedTooltip',
  {
    defaultMessage:
      'Runs that finished, out of all runs (one per example and repetition). A run failed when execution_success is 0, or when no evaluator could score it. Failed runs are left out of every quality column, and the completion rate counts once in Overall.',
  }
);

export const getCompletionValue = (completed: number, total: number, rate: string) =>
  i18n.translate('xpack.evals.leaderboard.completionValue', {
    defaultMessage: '{completed}/{total} · {rate}',
    values: { completed, total, rate },
  });

export const getLowCompletionTooltip = (completed: number) =>
  i18n.translate('xpack.evals.leaderboard.lowCompletionTooltip', {
    defaultMessage:
      'Fewer than half of the runs completed, so the quality columns rest on only {completed} completed {completed, plural, one {run} other {runs}}.',
    values: { completed },
  });

export const COLUMN_OVERALL = i18n.translate('xpack.evals.leaderboard.columns.overall', {
  defaultMessage: 'Overall',
});

export const COLUMN_OVERALL_TOOLTIP = i18n.translate(
  'xpack.evals.leaderboard.columns.overallTooltip',
  {
    defaultMessage:
      'How often this model beats the other ranked models, averaged over every evaluator. 100% means it was best on every evaluator; 50% is the middle of the pack.',
  }
);

export const getEvaluatorTooltip = (
  evaluator: string,
  datasets: number,
  lowerIsBetter: boolean,
  neutral: boolean
) =>
  i18n.translate('xpack.evals.leaderboard.columns.evaluatorTooltip', {
    defaultMessage:
      '{evaluator}: average per model{datasets, plural, one {} other { over # datasets}}. {direction, select, lower {Lower is better; the darkest cell is the best ranked model.} neutral {Neither higher nor lower is better, so cells are not shaded.} other {Higher is better; the darkest cell is the best ranked model.}}',
    values: { evaluator, datasets, direction: getDirectionValue(lowerIsBetter, neutral) },
  });

export const getSuiteColumnTooltip = (suiteId: string) =>
  i18n.translate('xpack.evals.leaderboard.columns.suiteTooltip', {
    defaultMessage:
      'How often this model beats the others on {suiteId}. Pick this suite under Columns to see its evaluators.',
    values: { suiteId },
  });

export const getCellTooltip = (examples: number) =>
  i18n.translate('xpack.evals.leaderboard.cellTooltip', {
    defaultMessage: 'Over {examples} examples',
    values: { examples },
  });

// Data details

export const DATA_DETAILS_TITLE = i18n.translate('xpack.evals.leaderboard.dataDetailsTitle', {
  defaultMessage: 'Data details',
});

export const DATA_DETAILS_DESCRIPTION = i18n.translate(
  'xpack.evals.leaderboard.dataDetailsDescription',
  {
    defaultMessage:
      'Every dataset and evaluator in the selected suites, whether it counts towards the ranking, and which judge graded it.',
  }
);

export const COLUMN_SUITE = i18n.translate('xpack.evals.leaderboard.columns.suite', {
  defaultMessage: 'Suite',
});

export const COLUMN_DATASET = i18n.translate('xpack.evals.leaderboard.columns.dataset', {
  defaultMessage: 'Dataset',
});

export const COLUMN_EVALUATOR = i18n.translate('xpack.evals.leaderboard.columns.evaluator', {
  defaultMessage: 'Evaluator',
});

export const COLUMN_SHARED_EXAMPLES = i18n.translate(
  'xpack.evals.leaderboard.columns.sharedExamples',
  { defaultMessage: 'Examples every ranked model ran' }
);

export const COLUMN_STATUS = i18n.translate('xpack.evals.leaderboard.columns.status', {
  defaultMessage: 'Counts towards ranking',
});

export const COLUMN_JUDGES = i18n.translate('xpack.evals.leaderboard.columns.judges', {
  defaultMessage: 'Judges',
});

export const MIXED_JUDGES_TOOLTIP = i18n.translate('xpack.evals.leaderboard.mixedJudgesTooltip', {
  defaultMessage: 'Graded by more than one judge model, so scores are less comparable.',
});

export const RANKED_YES = i18n.translate('xpack.evals.leaderboard.rankedYes', {
  defaultMessage: 'Yes',
});

const UNRANKED_REASONS: Record<LeaderboardUnrankedReason, string> = {
  neutral: i18n.translate('xpack.evals.leaderboard.unranked.neutral', {
    defaultMessage: 'No: neither higher nor lower is better',
  }),
  unbounded: i18n.translate('xpack.evals.leaderboard.unranked.unbounded', {
    defaultMessage: 'No: a measurement such as tokens or latency',
  }),
  no_shared_examples: i18n.translate('xpack.evals.leaderboard.unranked.noSharedExamples', {
    defaultMessage: 'No: not every ranked model ran it',
  }),
};

export const getUnrankedReason = (reason: LeaderboardUnrankedReason) => UNRANKED_REASONS[reason];
