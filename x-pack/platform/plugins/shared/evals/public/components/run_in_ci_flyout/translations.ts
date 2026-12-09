/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const formMessages = {
  missingBranch: i18n.translate('xpack.evals.runInCi.form.missingBranch', {
    defaultMessage: 'Enter the branch to run.',
  }),
  missingPullRequest: i18n.translate('xpack.evals.runInCi.form.missingPullRequest', {
    defaultMessage: 'Enter the pull request number to run, for example 123456.',
  }),
  missingSuites: i18n.translate('xpack.evals.runInCi.form.missingSuites', {
    defaultMessage: 'Choose at least one suite to run.',
  }),
  missingModelGroups: i18n.translate('xpack.evals.runInCi.form.missingModelGroups', {
    defaultMessage: 'Choose at least one model to evaluate.',
  }),
  invalidTitle: i18n.translate('xpack.evals.runInCi.form.invalidTitle', {
    defaultMessage: 'The title must be a single line of up to 200 characters.',
  }),
  invalidRef: i18n.translate('xpack.evals.runInCi.form.invalidRef', {
    defaultMessage:
      'The branch name can only use letters, numbers, ".", "_", "-" and "/", and can\'t contain "..".',
  }),
  invalidSuites: i18n.translate('xpack.evals.runInCi.form.invalidSuites', {
    defaultMessage: 'Choose up to 3 suites from the list.',
  }),
  invalidModelGroups: i18n.translate('xpack.evals.runInCi.form.invalidModelGroups', {
    defaultMessage:
      'Choose up to 5 models. A model you type must look like eis/openai-gpt-5.4 or openrouter/openai-gpt-5.4.',
  }),
  invalidJudge: i18n.translate('xpack.evals.runInCi.form.invalidJudge', {
    defaultMessage: 'The judge must be a connector ID such as eis-openai-gpt-6-sol.',
  }),
  invalidGrep: i18n.translate('xpack.evals.runInCi.form.invalidGrep', {
    defaultMessage:
      "The test name filter can't contain quotes, backslashes, $, backticks or line breaks.",
  }),
  invalidRepetitions: i18n.translate('xpack.evals.runInCi.form.invalidRepetitions', {
    defaultMessage: 'Repetitions must be a whole number from 1 to 5.',
  }),
  invalidConcurrency: i18n.translate('xpack.evals.runInCi.form.invalidConcurrency', {
    defaultMessage: 'Concurrency must be a whole number from 1 to 20.',
  }),
  invalidSpaceIds: i18n.translate('xpack.evals.runInCi.form.invalidSpaceIds', {
    defaultMessage: 'List up to 10 space IDs separated by commas, for example default, nightshift.',
  }),
  invalidKibanaBuildId: i18n.translate('xpack.evals.runInCi.form.invalidKibanaBuildId', {
    defaultMessage:
      'The Kibana build ID must be the UUID of a Buildkite build, as shown in its URL or API response.',
  }),
  invalidSlackChannel: i18n.translate('xpack.evals.runInCi.form.invalidSlackChannel', {
    defaultMessage: 'The Slack channel must look like #my-channel or a member ID.',
  }),
  invalidFallback: i18n.translate('xpack.evals.runInCi.form.invalidFallback', {
    defaultMessage: 'One of the values is not valid. Check the fields above.',
  }),
};

export const runInCiStrings = {
  title: i18n.translate('xpack.evals.runInCi.title', { defaultMessage: 'Run suite in CI' }),
  description: i18n.translate('xpack.evals.runInCi.description', {
    defaultMessage:
      'Starts an on-demand Buildkite build with your Buildkite account. Scores land in this cluster when the run finishes.',
  }),

  accountFlyoutTitle: i18n.translate('xpack.evals.runInCi.account.flyoutTitle', {
    defaultMessage: 'Buildkite account',
  }),
  accountFlyoutDescription: i18n.translate('xpack.evals.runInCi.account.flyoutDescription', {
    defaultMessage:
      'On-demand runs are listed and started with your own Buildkite API token. It is stored encrypted and only used by the Kibana server.',
  }),
  tokenSectionTitle: i18n.translate('xpack.evals.runInCi.token.sectionTitle', {
    defaultMessage: 'Buildkite account',
  }),
  tokenMissingTitle: i18n.translate('xpack.evals.runInCi.token.missingTitle', {
    defaultMessage: 'Connect your Buildkite account',
  }),
  tokenStepCreate: i18n.translate('xpack.evals.runInCi.token.stepCreate', {
    defaultMessage: 'Open the new Buildkite API token form',
  }),
  tokenStepCreateHint: i18n.translate('xpack.evals.runInCi.token.stepCreateHint', {
    defaultMessage:
      'The description and scopes (Read Builds, Write Builds, Read Pipelines) are filled in.',
  }),
  tokenStepScopes: i18n.translate('xpack.evals.runInCi.token.stepScopes', {
    defaultMessage:
      'Under Organization access, choose "elastic". Leave the IP allowlist empty, then create the token.',
  }),
  tokenStepPaste: i18n.translate('xpack.evals.runInCi.token.stepPaste', {
    defaultMessage: 'Copy the token (Buildkite shows it only once) and paste it below.',
  }),
  tokenCliTitle: i18n.translate('xpack.evals.runInCi.token.cliTitle', {
    defaultMessage: 'Prefer the terminal?',
  }),
  tokenCliCaveat: i18n.translate('xpack.evals.runInCi.token.cliCaveat', {
    defaultMessage:
      'This replaces your current bk CLI login with these scopes, and the token can expire. If runs start failing, paste a new token.',
  }),
  tokenFieldLabel: i18n.translate('xpack.evals.runInCi.token.fieldLabel', {
    defaultMessage: 'Buildkite API token',
  }),
  tokenSave: i18n.translate('xpack.evals.runInCi.token.save', { defaultMessage: 'Save token' }),
  tokenReplace: i18n.translate('xpack.evals.runInCi.token.replace', {
    defaultMessage: 'Replace token',
  }),
  tokenRemove: i18n.translate('xpack.evals.runInCi.token.remove', {
    defaultMessage: 'Remove token',
  }),
  tokenCancelReplace: i18n.translate('xpack.evals.runInCi.token.cancelReplace', {
    defaultMessage: 'Cancel',
  }),
  tokenSaved: i18n.translate('xpack.evals.runInCi.token.saved', {
    defaultMessage: 'Buildkite token saved',
  }),
  tokenRemoved: i18n.translate('xpack.evals.runInCi.token.removed', {
    defaultMessage: 'Buildkite token removed',
  }),
  tokenSaveError: i18n.translate('xpack.evals.runInCi.token.saveError', {
    defaultMessage: 'Could not save the Buildkite token',
  }),
  tokenRemoveError: i18n.translate('xpack.evals.runInCi.token.removeError', {
    defaultMessage: 'Could not remove the Buildkite token',
  }),
  tokenLoadError: i18n.translate('xpack.evals.runInCi.token.loadError', {
    defaultMessage: 'Could not check your Buildkite token',
  }),
  getTokenConfigured: (updatedAt?: string) =>
    updatedAt
      ? i18n.translate('xpack.evals.runInCi.token.configuredAt', {
          defaultMessage: 'Connected. Token saved {date}.',
          values: { date: new Date(updatedAt).toLocaleString() },
        })
      : i18n.translate('xpack.evals.runInCi.token.configured', {
          defaultMessage: 'Connected.',
        }),

  runSectionTitle: i18n.translate('xpack.evals.runInCi.run.sectionTitle', {
    defaultMessage: 'What to run',
  }),
  titleLabel: i18n.translate('xpack.evals.runInCi.titleLabel', { defaultMessage: 'Title' }),
  titleHelp: i18n.translate('xpack.evals.runInCi.titleHelp', {
    defaultMessage:
      'Optional. Shown in the runs list and in Buildkite. Defaults to the suites and models.',
  }),
  titlePlaceholder: i18n.translate('xpack.evals.runInCi.titlePlaceholder', {
    defaultMessage: 'e.g. Nightshift prompt v2 vs main',
  }),
  refLabel: i18n.translate('xpack.evals.runInCi.refLabel', { defaultMessage: 'Code to run' }),
  refBranch: i18n.translate('xpack.evals.runInCi.refBranch', { defaultMessage: 'Branch' }),
  refPullRequest: i18n.translate('xpack.evals.runInCi.refPullRequest', {
    defaultMessage: 'Pull request',
  }),
  branchLabel: i18n.translate('xpack.evals.runInCi.branchLabel', {
    defaultMessage: 'Branch name',
  }),
  pullRequestLabel: i18n.translate('xpack.evals.runInCi.pullRequestLabel', {
    defaultMessage: 'Pull request number',
  }),
  suitesLabel: i18n.translate('xpack.evals.runInCi.suitesLabel', { defaultMessage: 'Suites' }),
  suitesHelp: i18n.translate('xpack.evals.runInCi.suitesHelp', {
    defaultMessage: 'Up to 3 suites from evals.suites.json at the chosen code.',
  }),
  suitesLoadError: i18n.translate('xpack.evals.runInCi.suitesLoadError', {
    defaultMessage: 'Could not load suites for this branch or pull request.',
  }),
  modelGroupsLabel: i18n.translate('xpack.evals.runInCi.modelGroupsLabel', {
    defaultMessage: 'Models',
  }),
  modelGroupsHelp: i18n.translate('xpack.evals.runInCi.modelGroupsHelp', {
    defaultMessage:
      "The suite's default models are added for you. Edit them, pick EIS models from this deployment, or type another, such as openrouter/openai-gpt-5.4.",
  }),
  judgeLabel: i18n.translate('xpack.evals.runInCi.judgeLabel', { defaultMessage: 'Judge' }),
  shardJudgesHelp: i18n.translate('xpack.evals.runInCi.shardJudgesHelp', {
    defaultMessage: 'The suite sets the judge for these shards. Your choice applies to the rest.',
  }),
  getShardSet: (name: string, total: number) =>
    i18n.translate('xpack.evals.runInCi.shardSet', {
      defaultMessage: '{name} (all {total} parts)',
      values: { name, total },
    }),
  shardJudgesPlaceholder: i18n.translate('xpack.evals.runInCi.shardJudgesPlaceholder', {
    defaultMessage: 'Set per shard by the suite',
  }),
  judgeHelp: i18n.translate('xpack.evals.runInCi.judgeHelp', {
    defaultMessage:
      "Connector for LLM-as-a-judge evaluators. Filled with the suite's default judge, or CI's default judge when the suite has none.",
  }),
  judgePlaceholder: i18n.translate('xpack.evals.runInCi.judgePlaceholder', {
    defaultMessage: 'Pipeline default',
  }),
  advancedTitle: i18n.translate('xpack.evals.runInCi.advancedTitle', {
    defaultMessage: 'Advanced options',
  }),
  grepLabel: i18n.translate('xpack.evals.runInCi.grepLabel', {
    defaultMessage: 'Test name filter (grep)',
  }),
  repetitionsLabel: i18n.translate('xpack.evals.runInCi.repetitionsLabel', {
    defaultMessage: 'Repetitions',
  }),
  concurrencyLabel: i18n.translate('xpack.evals.runInCi.concurrencyLabel', {
    defaultMessage: 'Concurrency',
  }),
  spaceIdsLabel: i18n.translate('xpack.evals.runInCi.spaceIdsLabel', {
    defaultMessage: 'Space IDs',
  }),
  kibanaBuildIdLabel: i18n.translate('xpack.evals.runInCi.kibanaBuildIdLabel', {
    defaultMessage: 'Reuse Kibana build ID',
  }),
  kibanaBuildIdHelp: i18n.translate('xpack.evals.runInCi.kibanaBuildIdHelp', {
    defaultMessage:
      'Buildkite build UUID whose Kibana distribution to reuse. Skips the Kibana build step.',
  }),
  slackChannelLabel: i18n.translate('xpack.evals.runInCi.slackChannelLabel', {
    defaultMessage: 'Slack channel for the triage summary',
  }),
  envPreviewTitle: i18n.translate('xpack.evals.runInCi.envPreviewTitle', {
    defaultMessage: 'Buildkite environment',
  }),
  invalidInputTitle: i18n.translate('xpack.evals.runInCi.invalidInputTitle', {
    defaultMessage: 'Fix this before running',
  }),

  runButton: i18n.translate('xpack.evals.runInCi.runButton', { defaultMessage: 'Run in CI' }),
  closeButton: i18n.translate('xpack.evals.runInCi.closeButton', { defaultMessage: 'Close' }),
  runError: i18n.translate('xpack.evals.runInCi.runError', {
    defaultMessage: 'Could not start the CI run',
  }),
  getRunStartedTitle: (buildNumber: number) =>
    i18n.translate('xpack.evals.runInCi.runStartedTitle', {
      defaultMessage: 'Build #{buildNumber} started',
      values: { buildNumber },
    }),
  runStartedText: i18n.translate('xpack.evals.runInCi.runStartedText', {
    defaultMessage:
      'The Kibana build plus the suite usually takes an hour or more. Follow its progress on the On-demand runs tab.',
  }),
  viewOnDemandRuns: i18n.translate('xpack.evals.runInCi.viewOnDemandRuns', {
    defaultMessage: 'View on-demand runs',
  }),
  openInBuildkite: i18n.translate('xpack.evals.runInCi.openInBuildkite', {
    defaultMessage: 'Open in Buildkite',
  }),
};
