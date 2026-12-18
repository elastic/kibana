/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const MODELS_PREFIX = i18n.translate('xpack.evals.onDemandRun.modelsSummaryPrefix', {
  defaultMessage: 'Models',
});

export const runDetailStrings = {
  getTitle: (buildNumber: number) =>
    i18n.translate('xpack.evals.onDemandRun.title', {
      defaultMessage: 'Build #{buildNumber}',
      values: { buildNumber },
    }),
  invalidBuildNumber: i18n.translate('xpack.evals.onDemandRun.invalidBuildNumber', {
    defaultMessage: 'This is not a valid build number.',
  }),
  loadErrorTitle: i18n.translate('xpack.evals.onDemandRun.loadErrorTitle', {
    defaultMessage: 'Could not load this run',
  }),
  backToRuns: i18n.translate('xpack.evals.onDemandRun.backToRuns', {
    defaultMessage: 'CI runs',
  }),
  openInBuildkite: i18n.translate('xpack.evals.onDemandRun.openInBuildkite', {
    defaultMessage: 'Open in Buildkite',
  }),
  runAgain: i18n.translate('xpack.evals.onDemandRun.runAgain', { defaultMessage: 'Run again' }),
  cancel: i18n.translate('xpack.evals.onDemandRun.cancel', { defaultMessage: 'Cancel run' }),
  viewExperiments: i18n.translate('xpack.evals.onDemandRun.viewExperiments', {
    defaultMessage: 'View experiments',
  }),
  noExperimentsYet: i18n.translate('xpack.evals.onDemandRun.noExperimentsYet', {
    defaultMessage: 'This build has not exported any experiments yet.',
  }),

  fieldCode: i18n.translate('xpack.evals.onDemandRun.field.code', { defaultMessage: 'Code' }),
  fieldPipeline: i18n.translate('xpack.evals.onDemandRun.fieldPipeline', {
    defaultMessage: 'Pipeline',
  }),
  runAgainOnDemand: i18n.translate('xpack.evals.onDemandRun.runAgainOnDemand', {
    defaultMessage: 'Run again on demand',
  }),
  fieldStartedBy: i18n.translate('xpack.evals.onDemandRun.field.startedBy', {
    defaultMessage: 'Started by',
  }),
  fieldCreated: i18n.translate('xpack.evals.onDemandRun.field.created', {
    defaultMessage: 'Created',
  }),
  fieldDuration: i18n.translate('xpack.evals.onDemandRun.field.duration', {
    defaultMessage: 'Duration',
  }),

  summarizeRunButton: i18n.translate('xpack.evals.onDemandRun.summarizeRunButton', {
    defaultMessage: 'Summarize run',
  }),
  explainRunDescription: i18n.translate('xpack.evals.onDemandRun.explainRunDescription', {
    defaultMessage:
      'Summarize what happened across suites and models, likely causes of failures, and how the scores compare with the latest daily or weekly run on main.',
  }),
  explainFailuresButton: i18n.translate('xpack.evals.onDemandRun.explainFailuresButton', {
    defaultMessage: 'Explain failures',
  }),
  explainFailuresDescription: i18n.translate('xpack.evals.onDemandRun.explainFailuresDescription', {
    defaultMessage: "Explain what failed across this model's steps, using their logs.",
  }),
  compareWithBaselineButton: i18n.translate('xpack.evals.onDemandRun.compareWithBaselineButton', {
    defaultMessage: 'Compare with baseline',
  }),
  baselineLoading: i18n.translate('xpack.evals.onDemandRun.baselineLoading', {
    defaultMessage: 'Looking up the latest daily or weekly run on main…',
  }),
  getBaselineDescription: (schedule: string, date: string) =>
    i18n.translate('xpack.evals.onDemandRun.baselineDescription', {
      defaultMessage:
        'Compares scores with the latest {schedule} run on main{date, select, none {} other {, from {date}}}:',
      values: { schedule, date: date || 'none' },
    }),
  getBaselineBuild: (buildNumber: number) =>
    i18n.translate('xpack.evals.onDemandRun.baselineBuild', {
      defaultMessage: 'build #{buildNumber}',
      values: { buildNumber },
    }),
  noBaseline: i18n.translate('xpack.evals.onDemandRun.noBaseline', {
    defaultMessage:
      'No daily or weekly run on main has scores for this model in this Kibana, so this explains the scores on their own.',
  }),
  explainStepButton: i18n.translate('xpack.evals.onDemandRun.explainStepButton', {
    defaultMessage: 'Explain failure',
  }),
  explainStepDescription: i18n.translate('xpack.evals.onDemandRun.explainStepDescription', {
    defaultMessage: 'Explain why this step failed, using its log.',
  }),
  suitesTitle: i18n.translate('xpack.evals.onDemandRun.suitesTitle', {
    defaultMessage: 'Suites',
  }),
  suiteCanceledBeforeStart: i18n.translate('xpack.evals.onDemandRun.suiteCanceledBeforeStart', {
    defaultMessage:
      'The build was canceled before this suite started, so it has no steps or results.',
  }),
  suiteNotRun: i18n.translate('xpack.evals.onDemandRun.suiteNotRun', {
    defaultMessage:
      "This suite didn't run: the build finished before its steps were created, for example because the Kibana build failed. Check the other steps below.",
  }),
  suiteWaiting: i18n.translate('xpack.evals.onDemandRun.suiteWaiting', {
    defaultMessage:
      "This suite's steps appear once the Kibana build finishes and the suite fans out per model.",
  }),
  getSuiteWaitingOn: (step: string, duration: string) =>
    i18n.translate('xpack.evals.onDemandRun.suiteWaitingOn', {
      defaultMessage:
        'Waiting for "{step}" ({duration} so far). Steps appear here once the suite fans out per model.',
      values: { step, duration },
    }),
  triageTitle: i18n.translate('xpack.evals.onDemandRun.triageTitle', {
    defaultMessage: 'Failure triage',
  }),
  columnModel: i18n.translate('xpack.evals.onDemandRun.column.model', { defaultMessage: 'Model' }),
  columnFailure: i18n.translate('xpack.evals.onDemandRun.column.failure', {
    defaultMessage: 'Failure',
  }),
  eisBadge: i18n.translate('xpack.evals.onDemandRun.eisBadge', { defaultMessage: 'EIS' }),
  columnState: i18n.translate('xpack.evals.onDemandRun.column.state', { defaultMessage: 'State' }),
  columnShards: i18n.translate('xpack.evals.onDemandRun.column.shards', {
    defaultMessage: 'Steps',
  }),
  columnDuration: i18n.translate('xpack.evals.onDemandRun.column.duration', {
    defaultMessage: 'Duration',
  }),
  columnResults: i18n.translate('xpack.evals.onDemandRun.column.results', {
    defaultMessage: 'Results',
  }),
  getModelsSummary: ({
    passed,
    partiallyFailed,
    failed,
  }: {
    passed: number;
    partiallyFailed: number;
    failed: number;
  }): string => {
    const parts = [
      passed > 0
        ? i18n.translate('xpack.evals.onDemandRun.modelsPassed', {
            defaultMessage: '{passed} passed',
            values: { passed },
          })
        : undefined,
      partiallyFailed > 0
        ? i18n.translate('xpack.evals.onDemandRun.modelsPartiallyFailed', {
            defaultMessage: '{partiallyFailed} partially failed',
            values: { partiallyFailed },
          })
        : undefined,
      failed > 0
        ? i18n.translate('xpack.evals.onDemandRun.modelsFailed', {
            defaultMessage: '{failed} failed',
            values: { failed },
          })
        : undefined,
    ].filter(Boolean);
    return parts.length > 0 ? `${MODELS_PREFIX}: ${parts.join(', ')}` : '';
  },
  getJudgeBadge: (judge: string) =>
    i18n.translate('xpack.evals.onDemandRun.judgeBadge', {
      defaultMessage: 'Judge: {judge}',
      values: { judge },
    }),
  getJudgeTooltip: (judge: string, source?: string) =>
    i18n.translate('xpack.evals.onDemandRun.judgeTooltip', {
      defaultMessage:
        '{judge}, {source, select, shard {pinned for this shard by the suite} run {set for this run} suite {the suite default} other {CI default judge}}',
      values: { judge, source: source ?? 'ci_default' },
    }),
  getShardsPassed: (passed: number, total: number) =>
    i18n.translate('xpack.evals.onDemandRun.shardsPassed', {
      defaultMessage: '{passed} of {total} passed',
      values: { passed, total },
    }),
  showSteps: i18n.translate('xpack.evals.onDemandRun.showSteps', {
    defaultMessage: 'Show steps and logs',
  }),
  hideSteps: i18n.translate('xpack.evals.onDemandRun.hideSteps', {
    defaultMessage: 'Hide steps and logs',
  }),
  getShardLabel: (shardId?: string) =>
    shardId
      ? i18n.translate('xpack.evals.onDemandRun.shardLabel', {
          defaultMessage: 'Shard {shardId}',
          values: { shardId },
        })
      : i18n.translate('xpack.evals.onDemandRun.wholeSuite', { defaultMessage: 'Whole suite' }),
  failureLogTitle: i18n.translate('xpack.evals.onDemandRun.failureLogTitle', {
    defaultMessage: 'Run log excerpt',
  }),
  noFailureLog: i18n.translate('xpack.evals.onDemandRun.noFailureLog', {
    defaultMessage: 'No log excerpt was recorded. Open the step in Buildkite for the full log.',
  }),
  openStep: i18n.translate('xpack.evals.onDemandRun.openStep', {
    defaultMessage: 'Open step in Buildkite',
  }),

  resultsWaiting: i18n.translate('xpack.evals.onDemandRun.resultsWaiting', {
    defaultMessage: 'Waiting for scores',
  }),
  resultsNone: i18n.translate('xpack.evals.onDemandRun.resultsNone', {
    defaultMessage: 'No scores exported',
  }),
  getExperimentsLink: (count: number) =>
    i18n.translate('xpack.evals.onDemandRun.experimentsLink', {
      defaultMessage: '{count, plural, one {# experiment} other {# experiments}}',
      values: { count },
    }),
  resultsElsewhere: i18n.translate('xpack.evals.onDemandRun.resultsElsewhere', {
    defaultMessage:
      "This build's scores are exported to the evals golden cluster, so they don't show up in this Kibana.",
  }),
  resultsOnGoldenCluster: i18n.translate('xpack.evals.onDemandRun.resultsOnGoldenCluster', {
    defaultMessage:
      "This build's scores are in the evals golden cluster. Result links open it in a new tab.",
  }),
  viewResults: i18n.translate('xpack.evals.onDemandRun.viewResults', {
    defaultMessage: 'View results',
  }),

  getOtherStepsSummary: (total: number, failed: number) =>
    i18n.translate('xpack.evals.onDemandRun.otherStepsSummary', {
      defaultMessage:
        '{total} {total, plural, one {step} other {steps}}{failed, plural, =0 {} other {, # failed}}',
      values: { total, failed },
    }),
  otherStepsTitle: i18n.translate('xpack.evals.onDemandRun.otherStepsTitle', {
    defaultMessage: 'Other steps',
  }),
  settingsTitle: i18n.translate('xpack.evals.onDemandRun.settingsTitle', {
    defaultMessage: 'Settings',
  }),
};
