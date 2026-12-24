/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const WHAT_TITLE = i18n.translate('xpack.evals.leaderboard.methodology.whatTitle', {
  defaultMessage: 'What the leaderboard answers',
});

export const WHAT_BODY = i18n.translate('xpack.evals.leaderboard.methodology.whatBody', {
  defaultMessage:
    'Which model does best on the selected suites, and how confident we can be about it. It uses the scores of every run in the time range, so no extra runs are needed.',
});

export const SCORE_TITLE = i18n.translate('xpack.evals.leaderboard.methodology.scoreTitle', {
  defaultMessage: 'How the Overall score is calculated',
});

export const SCORE_STEP_EXAMPLE = i18n.translate(
  'xpack.evals.leaderboard.methodology.scoreStepExample',
  {
    defaultMessage:
      'Each test example gets one score per model: the average over all of that model’s runs of the example.',
  }
);

export const SCORE_STEP_EVALUATOR = i18n.translate(
  'xpack.evals.leaderboard.methodology.scoreStepEvaluator',
  {
    defaultMessage:
      'Each evaluator gets one score per model: the average over the examples, with every dataset counting equally. These are the numbers in the scorecard columns.',
  }
);

export const SCORE_STEP_WINS = i18n.translate('xpack.evals.leaderboard.methodology.scoreStepWins', {
  defaultMessage:
    'On each evaluator, a model earns a point for every other model it beats, and half a point for a tie.',
});

export const SCORE_STEP_OVERALL = i18n.translate(
  'xpack.evals.leaderboard.methodology.scoreStepOverall',
  {
    defaultMessage:
      'Overall is the share of the available points the model earned, averaged over the evaluators. 100% means it was best on every evaluator; 50% is the middle of the pack.',
  }
);

export const EXAMPLE_INTRO = i18n.translate('xpack.evals.leaderboard.methodology.exampleIntro', {
  defaultMessage: 'For example, with three models and two evaluators:',
});

export const EXAMPLE_CAPTION = i18n.translate(
  'xpack.evals.leaderboard.methodology.exampleCaption',
  {
    defaultMessage: 'Worked example of the Overall score',
  }
);

export const EXAMPLE_EVALUATOR_COLUMN = i18n.translate(
  'xpack.evals.leaderboard.methodology.exampleEvaluatorColumn',
  { defaultMessage: 'Evaluator' }
);

export const getExampleModel = (name: string) =>
  i18n.translate('xpack.evals.leaderboard.methodology.exampleModel', {
    defaultMessage: 'Model {name}',
    values: { name },
  });

export const EXAMPLE_OVERALL_ROW = i18n.translate(
  'xpack.evals.leaderboard.methodology.exampleOverallRow',
  { defaultMessage: 'Overall' }
);

export const EXAMPLE_EXPLANATION = i18n.translate(
  'xpack.evals.leaderboard.methodology.exampleExplanation',
  {
    defaultMessage:
      'On evaluator_1, A beats both others (100%), B beats one (50%) and C none (0%). On evaluator_2, B beats both (100%), while A and C tie with each other (25% each). Averaging the two evaluators gives A 63%, B 75% and C 13%, so B ranks first even though A had the best evaluator_1 score.',
  }
);

export const TIERS_TITLE = i18n.translate('xpack.evals.leaderboard.methodology.tiersTitle', {
  defaultMessage: 'Tiers',
});

export const TIERS_BODY = i18n.translate('xpack.evals.leaderboard.methodology.tiersBody', {
  defaultMessage:
    'Scores from a limited number of examples and runs are noisy, so a small lead can be luck. To check, the leaderboard reruns the calculation 500 times, each time re-drawing the examples and adding run-to-run noise. A model drops to the next tier only when the top model of its tier beats it in at least 95% of those re-draws. Models in the same tier cannot be reliably told apart, so treat them as equally good.',
});

export const CERTAINTY_TITLE = i18n.translate(
  'xpack.evals.leaderboard.methodology.certaintyTitle',
  {
    defaultMessage: 'How sure are we, and how many runs is enough?',
  }
);

export const CERTAINTY_INTRO = i18n.translate(
  'xpack.evals.leaderboard.methodology.certaintyIntro',
  {
    defaultMessage:
      'Each Overall score comes with a 95% interval, such as 72% (65–79%): with other examples and other runs, the score would very likely land in that range. Two kinds of noise widen it:',
  }
);

export const CERTAINTY_EXAMPLES = i18n.translate(
  'xpack.evals.leaderboard.methodology.certaintyExamples',
  {
    defaultMessage:
      'Which examples are in the dataset. A dataset of 15 examples is a small sample; a different 15 could rank models differently. Only more examples reduce this.',
  }
);

export const CERTAINTY_RUNS = i18n.translate('xpack.evals.leaderboard.methodology.certaintyRuns', {
  defaultMessage:
    'Run-to-run randomness. The same model can pass an example in one run and fail it in the next. How much runs disagree is measured from examples that ran more than once, so a model with one run gets a wider interval than one with ten. More runs reduce this.',
});

export const CERTAINTY_ENOUGH = i18n.translate(
  'xpack.evals.leaderboard.methodology.certaintyEnough',
  {
    defaultMessage:
      'Enough runs is when more runs stop narrowing the interval: when most of what is left comes from the examples. A "More runs would help" badge marks models where run noise is still the larger part. Failed runs, such as infrastructure errors, do not distort the quality scores: they are left out of them and count once, through the Completed column.',
  }
);

export const CERTAINTY_SWAP = i18n.translate('xpack.evals.leaderboard.methodology.certaintySwap', {
  defaultMessage:
    'To decide whether to swap one model for another, compare their bars in "How certain is the ranking?". If they overlap, the data does not show that either is better.',
});

export const FAIR_TITLE = i18n.translate('xpack.evals.leaderboard.methodology.fairTitle', {
  defaultMessage: 'Keeping the comparison fair',
});

export const FAIR_RUNS = i18n.translate('xpack.evals.leaderboard.methodology.fairRuns', {
  defaultMessage:
    'Running a model more often does not raise its score: each example counts once per model, however many runs it had. More runs only make the score more precise.',
});

export const FAIR_SHARED = i18n.translate('xpack.evals.leaderboard.methodology.fairShared', {
  defaultMessage:
    'Ranked models are compared only on the examples they all ran, so a model that skipped the hard examples does not get an advantage.',
});

export const FAIR_COVERAGE = i18n.translate('xpack.evals.leaderboard.methodology.fairCoverage', {
  defaultMessage:
    'Models that ran less of the test set than the minimum coverage (80% by default) are marked Not enough data instead of being ranked.',
});

export const FAIR_FAILED = i18n.translate('xpack.evals.leaderboard.methodology.fairFailed', {
  defaultMessage:
    'A run that failed (execution_success is 0, or no evaluator could score it) has no answer to judge, so it is left out of every quality column instead of counting as a score of 0. The Completed column shows how many runs finished, and that completion rate counts once in Overall, so a model that fails often is still ranked lower for it.',
});

export const FAIR_WEIGHTS = i18n.translate('xpack.evals.leaderboard.methodology.fairWeights', {
  defaultMessage:
    'Every evaluator, dataset and suite counts the same, however many examples it has, so one large dataset does not decide the ranking.',
});

export const EVALUATORS_TITLE = i18n.translate(
  'xpack.evals.leaderboard.methodology.evaluatorsTitle',
  { defaultMessage: 'Which evaluators count' }
);

export const EVALUATORS_BODY = i18n.translate(
  'xpack.evals.leaderboard.methodology.evaluatorsBody',
  {
    defaultMessage:
      'Quality evaluators scored from 0 to 1 count towards the ranking. Measurements such as tokens, latency, estimated cost or tool call counts, and evaluators where neither higher nor lower is better, are left out. Data details on the Rankings tab lists every evaluator and why it does or does not count.',
  }
);
