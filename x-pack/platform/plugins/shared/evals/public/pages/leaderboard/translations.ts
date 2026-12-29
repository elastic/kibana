/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { LeaderboardUnrankedReason } from '@kbn/evals-common';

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

export const TOP_TIER_LABEL = i18n.translate('xpack.evals.leaderboard.topTierLabel', {
  defaultMessage: 'Top tier',
});

export const NEXT_TIER_LABEL = i18n.translate('xpack.evals.leaderboard.nextTierLabel', {
  defaultMessage: 'Next',
});

export const TOP_TIER_SINGLE_NOTE = i18n.translate('xpack.evals.leaderboard.topTierSingleNote', {
  defaultMessage: 'Clearly ahead of the other models',
});

export const TOP_TIER_TIE_NOTE = i18n.translate('xpack.evals.leaderboard.topTierTieNote', {
  defaultMessage: 'Too close to call: the data cannot reliably tell them apart',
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

export const LOADING_TITLE = i18n.translate('xpack.evals.leaderboard.loadingTitle', {
  defaultMessage: 'Ranking models…',
});

export const LOADING_BODY = i18n.translate('xpack.evals.leaderboard.loadingBody', {
  defaultMessage: 'Reading every run in the time range and comparing the models.',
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

export const SHOW_FIRST_NONE = i18n.translate('xpack.evals.leaderboard.showFirstNone', {
  defaultMessage: 'alphabetical order',
});

export const getShowFirstSummary = (datasets: string) =>
  i18n.translate('xpack.evals.leaderboard.showFirstSummary', {
    defaultMessage: 'Show first: {datasets}',
    values: { datasets },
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
      'Each row is a model. The columns after Efficiency are its average measurement per example, such as tokens, latency or tool calls. Efficiency orders the rows but does not change the quality tiers.',
  }
);

export const NO_EFFICIENCY_COLUMNS = i18n.translate('xpack.evals.leaderboard.noEfficiencyColumns', {
  defaultMessage:
    'This suite records no token, latency or tool call evaluators. Add the trace-based evaluators to its specs to see them here.',
});

export const NO_QUALITY_COLUMNS = i18n.translate('xpack.evals.leaderboard.noQualityColumns', {
  defaultMessage:
    'There are no quality scores to show here. Measurements such as tokens and latency are in each suite’s efficiency view.',
});

export const getEvaluatorCount = (evaluators: number) =>
  i18n.translate('xpack.evals.leaderboard.evaluatorCount', {
    defaultMessage: '{evaluators, plural, one {# evaluator} other {# evaluators}}',
    values: { evaluators },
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

export const COLUMN_QUALITY_TIER = i18n.translate('xpack.evals.leaderboard.columns.qualityTier', {
  defaultMessage: 'Quality tier',
});

export const COLUMN_EFFICIENCY = i18n.translate('xpack.evals.leaderboard.columns.efficiency', {
  defaultMessage: 'Efficiency',
});

export const COLUMN_EFFICIENCY_TOOLTIP = i18n.translate(
  'xpack.evals.leaderboard.columns.efficiencyTooltip',
  {
    defaultMessage:
      'How often this model beats the other ranked models on the measurements in this table (fewer tokens, lower latency, fewer tool calls), averaged over them. 100% means it was the leanest on every one. Rows are sorted by it. It does not change the quality ranking.',
  }
);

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

export const getFailedRunsLabel = (failed: number) =>
  i18n.translate('xpack.evals.leaderboard.failedRunsLabel', {
    defaultMessage: '{failed, plural, one {# run failed} other {# runs failed}}',
    values: { failed },
  });

export const LEGEND_ALL_EXAMPLES = i18n.translate('xpack.evals.leaderboard.legendAllExamples', {
  defaultMessage: 'Scored on every example',
});

export const LEGEND_MISSING_EXAMPLES = i18n.translate(
  'xpack.evals.leaderboard.legendMissingExamples',
  {
    defaultMessage: 'Some examples failed in every run and are left out',
  }
);

export const getPartialCellTooltip = (examples: number, sharedExamples: number) =>
  i18n.translate('xpack.evals.leaderboard.partialCellTooltip', {
    defaultMessage:
      'Average over {examples} of {sharedExamples} {sharedExamples, plural, one {example} other {examples}}. The others failed in every run of this model, so they are left out.',
    values: { examples, sharedExamples },
  });

export const getFailedRunsTooltip = (failed: number, total: number) =>
  i18n.translate('xpack.evals.leaderboard.failedRunsTooltip', {
    defaultMessage:
      '{failed} of {total} {total, plural, one {run} other {runs}} failed. They are left out of the quality columns and lower the completion score in Overall.',
    values: { failed, total },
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
      'How often this model beats the other ranked models, averaged over every evaluator. 100% means it was best on every evaluator; 50% is the middle of the pack. The range below is the 95% interval: where the score would likely land with other examples and other runs.',
  }
);

export const getIntervalTooltip = ({
  interval,
  rankLower,
  rankUpper,
}: {
  interval: string;
  rankLower: number;
  rankUpper: number;
}) =>
  rankLower === rankUpper
    ? i18n.translate('xpack.evals.leaderboard.intervalTooltipSingleRank', {
        defaultMessage:
          '95% interval {interval}. It ranks #{rankLower} in nearly every resample of the examples and runs.',
        values: { interval, rankLower },
      })
    : i18n.translate('xpack.evals.leaderboard.intervalTooltip', {
        defaultMessage:
          '95% interval {interval}. Across resamples of the examples and runs it ranks anywhere from #{rankLower} to #{rankUpper}.',
        values: { interval, rankLower, rankUpper },
      });

export const RUNS_HINT_MORE_RUNS = i18n.translate('xpack.evals.leaderboard.runsHintMoreRuns', {
  defaultMessage:
    'Most of this uncertainty is run-to-run noise: more runs of this model would narrow the range.',
});

export const RUNS_HINT_MORE_EXAMPLES = i18n.translate(
  'xpack.evals.leaderboard.runsHintMoreExamples',
  {
    defaultMessage:
      'Most of this uncertainty comes from which examples are in the dataset: more runs would barely narrow it, more examples would.',
  }
);

// Score intervals

export const INTERVALS_TITLE = i18n.translate('xpack.evals.leaderboard.intervalsTitle', {
  defaultMessage: 'How certain is the ranking?',
});

export const INTERVALS_DESCRIPTION = i18n.translate(
  'xpack.evals.leaderboard.intervalsDescription',
  {
    defaultMessage:
      'Each bar is a ranked model’s 95% interval: where its score would likely land with other examples and other runs. Overlapping bars mean the data cannot tell those models apart, so swapping one for the other is not clearly better or worse.',
  }
);

export const INTERVALS_MORE_RUNS_BADGE = i18n.translate(
  'xpack.evals.leaderboard.intervalsMoreRunsBadge',
  {
    defaultMessage: 'More runs would help',
  }
);

export const getIntervalAriaLabel = (modelId: string, score: string, interval: string) =>
  i18n.translate('xpack.evals.leaderboard.intervalAriaLabel', {
    defaultMessage: '{modelId}: score {score}, 95% interval {interval}',
    values: { modelId, score, interval },
  });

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
    defaultMessage:
      'Average over this model’s {examples} completed {examples, plural, one {example} other {examples}}.',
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
    defaultMessage: 'No: a measurement such as tokens, latency or cost',
  }),
  no_shared_examples: i18n.translate('xpack.evals.leaderboard.unranked.noSharedExamples', {
    defaultMessage: 'No: not every ranked model ran it',
  }),
};

export const getUnrankedReason = (reason: LeaderboardUnrankedReason) => UNRANKED_REASONS[reason];

// Quality vs cost

export const COST_QUALITY_TITLE = i18n.translate('xpack.evals.leaderboard.costQualityTitle', {
  defaultMessage: 'Quality vs cost',
});

export const getCostQualityDescription = (frontier: string[]) =>
  i18n.translate('xpack.evals.leaderboard.costQualityDescription', {
    defaultMessage:
      'Each point is a ranked model: its quality score on the suite against its average estimated cost per example. The dashed line joins the models no other model beats on both: {frontier}.',
    values: { frontier: frontier.join(', ') },
  });

export const COST_AXIS_TITLE = i18n.translate('xpack.evals.leaderboard.costAxisTitle', {
  defaultMessage: 'Average estimated cost per example (USD)',
});

export const QUALITY_AXIS_TITLE = i18n.translate('xpack.evals.leaderboard.qualityAxisTitle', {
  defaultMessage: 'Quality score',
});

export const FRONTIER_SERIES_NAME = i18n.translate('xpack.evals.leaderboard.frontierSeriesName', {
  defaultMessage: 'Best quality for the cost',
});

// Examples flyout

export const getExamplesFlyoutTitle = (modelId: string) =>
  i18n.translate('xpack.evals.leaderboard.examples.title', {
    defaultMessage: '{modelId}: examples',
    values: { modelId },
  });

export const EXAMPLES_FLYOUT_DESCRIPTION = i18n.translate(
  'xpack.evals.leaderboard.examples.description',
  {
    defaultMessage:
      'The examples behind this model’s scores, with the leaderboard’s filters. Examples with failed runs come first. Open an example’s latest run to see how the model handled it, or follow its id to the dataset.',
  }
);

export const EXAMPLES_SUITE_LABEL = i18n.translate('xpack.evals.leaderboard.examples.suiteLabel', {
  defaultMessage: 'Suite',
});

export const EXAMPLES_EVALUATOR_LABEL = i18n.translate(
  'xpack.evals.leaderboard.examples.evaluatorLabel',
  {
    defaultMessage: 'Score',
  }
);

export const EXAMPLES_ALL_EVALUATORS = i18n.translate(
  'xpack.evals.leaderboard.examples.allEvaluators',
  {
    defaultMessage: 'All evaluators',
  }
);

export const EXAMPLES_ALL_DATASETS = i18n.translate(
  'xpack.evals.leaderboard.examples.allDatasets',
  {
    defaultMessage: 'All datasets',
  }
);

export const EXAMPLES_DATASET_LABEL = i18n.translate(
  'xpack.evals.leaderboard.examples.datasetLabel',
  {
    defaultMessage: 'Dataset',
  }
);

export const EXAMPLES_COLUMN_EXAMPLE = i18n.translate(
  'xpack.evals.leaderboard.examples.columns.example',
  {
    defaultMessage: 'Example',
  }
);

export const EXAMPLES_COLUMN_RUNS = i18n.translate(
  'xpack.evals.leaderboard.examples.columns.runs',
  {
    defaultMessage: 'Runs',
  }
);

export const getExamplesRuns = (completed: number, total: number) =>
  i18n.translate('xpack.evals.leaderboard.examples.runsValue', {
    defaultMessage: '{completed}/{total} completed',
    values: { completed, total },
  });

export const EXAMPLES_OPEN = i18n.translate('xpack.evals.leaderboard.examples.open', {
  defaultMessage: 'Open',
});

export const EXAMPLES_COLUMN_LATEST_RUN = i18n.translate(
  'xpack.evals.leaderboard.examples.columns.latestRun',
  {
    defaultMessage: 'Latest run',
  }
);

export const getExamplesSummary = (examples: number, failing: number) =>
  i18n.translate('xpack.evals.leaderboard.examples.summary', {
    defaultMessage:
      '{examples, plural, one {# example} other {# examples}}, {failing} with failed runs',
    values: { examples, failing },
  });

export const EXAMPLES_EMPTY = i18n.translate('xpack.evals.leaderboard.examples.empty', {
  defaultMessage: 'No examples match these filters.',
});

export const EXAMPLES_LOAD_ERROR = i18n.translate('xpack.evals.leaderboard.examples.loadError', {
  defaultMessage: 'Could not load the examples',
});

export const EXAMPLES_TRUNCATED = i18n.translate('xpack.evals.leaderboard.examples.truncated', {
  defaultMessage:
    'This model has more runs than one request reads, so some examples may be missing.',
});

export const getShowExamplesLabel = (modelId: string) =>
  i18n.translate('xpack.evals.leaderboard.examples.showLabel', {
    defaultMessage: 'Show the examples behind {modelId}’s scores',
    values: { modelId },
  });

export const getShowScoreExamplesLabel = ({
  score,
  column,
  modelId,
}: {
  score: string;
  column: string;
  modelId: string;
}) =>
  i18n.translate('xpack.evals.leaderboard.examples.showScoreLabel', {
    defaultMessage: '{score} on {column}, show the examples behind {modelId}’s score',
    values: { score, column, modelId },
  });

export const CELL_DRILLDOWN_HINT = i18n.translate('xpack.evals.leaderboard.cellDrilldownHint', {
  defaultMessage: 'Click to see the examples.',
});
