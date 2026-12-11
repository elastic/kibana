/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const onDemandRunsStrings = {
  runSuiteButton: i18n.translate('xpack.evals.onDemandRuns.runSuiteButton', {
    defaultMessage: 'Run suite in CI',
  }),
  refreshButton: i18n.translate('xpack.evals.onDemandRuns.refreshButton', {
    defaultMessage: 'Refresh',
  }),
  scopeLegend: i18n.translate('xpack.evals.onDemandRuns.scopeLegend', {
    defaultMessage: 'Whose runs to show',
  }),
  scopeAll: i18n.translate('xpack.evals.onDemandRuns.scopeAll', { defaultMessage: 'Everyone' }),
  scopeMine: i18n.translate('xpack.evals.onDemandRuns.scopeMine', { defaultMessage: 'Mine' }),
  stateFilterLabel: i18n.translate('xpack.evals.onDemandRuns.stateFilterLabel', {
    defaultMessage: 'Filter by state',
  }),
  stateAny: i18n.translate('xpack.evals.onDemandRuns.stateAny', { defaultMessage: 'Any state' }),
  stateLabels: {
    running: i18n.translate('xpack.evals.onDemandRuns.state.running', {
      defaultMessage: 'Running',
    }),
    scheduled: i18n.translate('xpack.evals.onDemandRuns.state.scheduled', {
      defaultMessage: 'Scheduled',
    }),
    passed: i18n.translate('xpack.evals.onDemandRuns.state.passed', { defaultMessage: 'Passed' }),
    failed: i18n.translate('xpack.evals.onDemandRuns.state.failed', { defaultMessage: 'Failed' }),
    canceled: i18n.translate('xpack.evals.onDemandRuns.state.canceled', {
      defaultMessage: 'Canceled',
    }),
  },
  pipelineLegend: i18n.translate('xpack.evals.onDemandRuns.pipelineLegend', {
    defaultMessage: 'Pipeline',
  }),
  pipelineDescriptions: {
    on_demand: i18n.translate('xpack.evals.onDemandRuns.pipelineDescription.onDemand', {
      defaultMessage: 'Runs started from here or with bk. You can start, cancel and re-run them.',
    }),
    pr: i18n.translate('xpack.evals.onDemandRuns.pipelineDescription.pr', {
      defaultMessage: 'Runs triggered by evals labels on pull requests.',
    }),
    daily: i18n.translate('xpack.evals.onDemandRuns.pipelineDescription.daily', {
      defaultMessage: 'Scheduled daily runs on main.',
    }),
    weekly: i18n.translate('xpack.evals.onDemandRuns.pipelineDescription.weekly', {
      defaultMessage: 'Scheduled weekly runs on main, comparing models.',
    }),
  },

  noPermissionTitle: i18n.translate('xpack.evals.onDemandRuns.noPermissionTitle', {
    defaultMessage: 'You need permission to manage evaluations',
  }),
  noPermissionBody: i18n.translate('xpack.evals.onDemandRuns.noPermissionBody', {
    defaultMessage: 'Ask an administrator for the "all" privilege on Evaluations.',
  }),
  connectTitle: i18n.translate('xpack.evals.onDemandRuns.connectTitle', {
    defaultMessage: 'Connect your Buildkite account',
  }),
  connectBody: i18n.translate('xpack.evals.onDemandRuns.connectBody', {
    defaultMessage:
      'On-demand runs are read from and started in Buildkite with your own API token. Connect your account once to see and start runs.',
  }),
  connectButton: i18n.translate('xpack.evals.onDemandRuns.connectButton', {
    defaultMessage: 'Connect Buildkite',
  }),
  getCommitTooltip: (commit: string) =>
    i18n.translate('xpack.evals.onDemandRuns.commitTooltip', {
      defaultMessage: 'Ran on commit {commit}',
      values: { commit },
    }),
  getMoreModels: (count: number) =>
    i18n.translate('xpack.evals.onDemandRuns.moreModels', {
      defaultMessage: '+{count}',
      values: { count },
    }),
  suiteFilterLabel: i18n.translate('xpack.evals.onDemandRuns.suiteFilterLabel', {
    defaultMessage: 'Filter by suite',
  }),
  suiteAny: i18n.translate('xpack.evals.onDemandRuns.suiteAny', {
    defaultMessage: 'Any suite',
  }),
  pipelineHealthButton: i18n.translate('xpack.evals.onDemandRuns.pipelineHealthButton', {
    defaultMessage: 'Pipeline health',
  }),
  accountButton: i18n.translate('xpack.evals.onDemandRuns.accountButton', {
    defaultMessage: 'Buildkite account',
  }),
  loadErrorTitle: i18n.translate('xpack.evals.onDemandRuns.loadErrorTitle', {
    defaultMessage: 'Could not load on-demand runs',
  }),
  retryButton: i18n.translate('xpack.evals.onDemandRuns.retryButton', { defaultMessage: 'Retry' }),
  getEmptyTitle: (pipeline: string) =>
    i18n.translate('xpack.evals.onDemandRuns.emptyTitle', {
      defaultMessage: 'No {pipeline} runs found',
      values: { pipeline },
    }),
  loadingRuns: i18n.translate('xpack.evals.onDemandRuns.loadingRuns', {
    defaultMessage: 'Loading runs…',
  }),
  emptyBody: i18n.translate('xpack.evals.onDemandRuns.emptyBody', {
    defaultMessage: 'Change the filters, or start a run.',
  }),
  emptyBodyReadOnly: i18n.translate('xpack.evals.onDemandRuns.emptyBodyReadOnly', {
    defaultMessage:
      'Change the filters, or check older pages. Not every suite runs in every pipeline.',
  }),
  tableCaption: i18n.translate('xpack.evals.onDemandRuns.tableCaption', {
    defaultMessage: 'On-demand eval suite runs',
  }),

  columnBuild: i18n.translate('xpack.evals.onDemandRuns.column.build', { defaultMessage: 'Build' }),
  columnTitle: i18n.translate('xpack.evals.onDemandRuns.column.title', { defaultMessage: 'Title' }),
  columnState: i18n.translate('xpack.evals.onDemandRuns.column.state', { defaultMessage: 'State' }),
  columnSuites: i18n.translate('xpack.evals.onDemandRuns.column.suites', {
    defaultMessage: 'Suites',
  }),
  columnModels: i18n.translate('xpack.evals.onDemandRuns.column.models', {
    defaultMessage: 'Models',
  }),
  columnCode: i18n.translate('xpack.evals.onDemandRuns.column.code', { defaultMessage: 'Code' }),
  columnStartedBy: i18n.translate('xpack.evals.onDemandRuns.column.startedBy', {
    defaultMessage: 'Started by',
  }),
  columnCreated: i18n.translate('xpack.evals.onDemandRuns.column.created', {
    defaultMessage: 'Created',
  }),
  columnDuration: i18n.translate('xpack.evals.onDemandRuns.column.duration', {
    defaultMessage: 'Duration',
  }),
  columnActions: i18n.translate('xpack.evals.onDemandRuns.column.actions', {
    defaultMessage: 'Actions',
  }),
  sourceEvalsUi: i18n.translate('xpack.evals.onDemandRuns.source.evalsUi', {
    defaultMessage: 'Evals UI',
  }),
  getPullRequest: (number: number) =>
    i18n.translate('xpack.evals.onDemandRuns.pullRequest', {
      defaultMessage: 'PR #{number}',
      values: { number },
    }),
  actionViewRun: i18n.translate('xpack.evals.onDemandRuns.action.viewRun', {
    defaultMessage: 'View run',
  }),
  actionViewRunDescription: i18n.translate('xpack.evals.onDemandRuns.action.viewRunDescription', {
    defaultMessage: 'Open the run: state, failures and results of each suite and model',
  }),
  actionExperiments: i18n.translate('xpack.evals.onDemandRuns.action.experiments', {
    defaultMessage: 'View experiments',
  }),
  actionExperimentsDescription: i18n.translate(
    'xpack.evals.onDemandRuns.action.experimentsDescription',
    { defaultMessage: 'Open the experiments this build exported' }
  ),
  getNoExperiments: (buildNumber: number) =>
    i18n.translate('xpack.evals.onDemandRuns.noExperiments', {
      defaultMessage: 'Build #{buildNumber} has not exported any experiments yet.',
      values: { buildNumber },
    }),
  experimentsError: i18n.translate('xpack.evals.onDemandRuns.experimentsError', {
    defaultMessage: 'Could not find the experiments of this build',
  }),
  actionOpenInBuildkite: i18n.translate('xpack.evals.onDemandRuns.action.openInBuildkite', {
    defaultMessage: 'Open in Buildkite',
  }),
  actionOpenInBuildkiteDescription: i18n.translate(
    'xpack.evals.onDemandRuns.action.openInBuildkiteDescription',
    { defaultMessage: 'Open this build in Buildkite' }
  ),
  actionRunAgain: i18n.translate('xpack.evals.onDemandRuns.action.runAgain', {
    defaultMessage: 'Run again',
  }),
  actionRunAgainOnDemand: i18n.translate('xpack.evals.onDemandRuns.action.runAgainOnDemand', {
    defaultMessage: 'Run again on demand',
  }),
  actionRunAgainDescription: i18n.translate('xpack.evals.onDemandRuns.action.runAgainDescription', {
    defaultMessage: 'Start a new run with the same code and settings',
  }),
  actionCancel: i18n.translate('xpack.evals.onDemandRuns.action.cancel', {
    defaultMessage: 'Cancel run',
  }),
  actionCancelDescription: i18n.translate('xpack.evals.onDemandRuns.action.cancelDescription', {
    defaultMessage: 'Cancel this build in Buildkite',
  }),
  getCancelConfirmTitle: (buildNumber: number) =>
    i18n.translate('xpack.evals.onDemandRuns.cancelConfirmTitle', {
      defaultMessage: 'Cancel build #{buildNumber}?',
      values: { buildNumber },
    }),
  cancelConfirmBody: i18n.translate('xpack.evals.onDemandRuns.cancelConfirmBody', {
    defaultMessage:
      'Steps still running are stopped. Scores already exported stay in the experiments list.',
  }),
  cancelConfirmButton: i18n.translate('xpack.evals.onDemandRuns.cancelConfirmButton', {
    defaultMessage: 'Cancel build',
  }),
  cancelKeepButton: i18n.translate('xpack.evals.onDemandRuns.cancelKeepButton', {
    defaultMessage: 'Keep running',
  }),
  getCanceled: (buildNumber: number) =>
    i18n.translate('xpack.evals.onDemandRuns.canceled', {
      defaultMessage: 'Canceling build #{buildNumber}',
      values: { buildNumber },
    }),
  cancelError: i18n.translate('xpack.evals.onDemandRuns.cancelError', {
    defaultMessage: 'Could not cancel the build',
  }),

  stepsTitle: i18n.translate('xpack.evals.onDemandRuns.stepsTitle', { defaultMessage: 'Steps' }),

  newerPage: i18n.translate('xpack.evals.onDemandRuns.newerPage', { defaultMessage: 'Newer' }),
  olderPage: i18n.translate('xpack.evals.onDemandRuns.olderPage', { defaultMessage: 'Older' }),
  getPage: (page: number) =>
    i18n.translate('xpack.evals.onDemandRuns.page', {
      defaultMessage: 'Page {page}',
      values: { page },
    }),
};
