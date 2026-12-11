#!/usr/bin/env node
/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { readFileSync } = require('fs');
const { fromRoot } = require('@kbn/repo-info');

const suiteId = process.argv[2] || process.env.EVAL_SUITE_ID || '';
if (!suiteId) {
  console.error('Suite id is required (arg 1 or EVAL_SUITE_ID)');
  process.exit(1);
}

const suitesPath = fromRoot('.buildkite/pipelines/evals/evals.suites.json');
const raw = readFileSync(suitesPath, 'utf8');
const parsed = JSON.parse(raw);
const suites = Array.isArray(parsed?.suites) ? parsed.suites : [];

const suite = suites.find((s) => s?.id === suiteId) ?? null;
if (!suite) {
  process.stdout.write(JSON.stringify({ id: suiteId }));
  process.exit(0);
}

process.stdout.write(
  JSON.stringify({
    id: suite.id,
    name: suite.name,
    slackChannel: suite.slackChannel,
    // Adds the weekly quality score report to the suite's weekly Slack post.
    weeklyReport: suite.weeklyReport === true,
    // Shard `specFiles` are relative to this file's directory, so the fanout needs it to check them.
    configPath: suite.configPath,
    shards: Array.isArray(suite.shards) ? suite.shards : [],
    stepTimeoutInMinutes: suite.stepTimeoutInMinutes,
    shardStepTimeoutInMinutes: suite.shardStepTimeoutInMinutes,
    fanoutConcurrency: suite.fanoutConcurrency,
    concurrencyGroups: suite.concurrencyGroups,
    scoutHook: suite.scoutHook,
    vaultSecret: suite.vaultSecret,
    pinnedBaseline: suite.pinnedBaseline === true,
    // Threshold overrides for the pinned-baseline regression report (compare --report-gates).
    regressionReportGates: suite.regressionReportGates,
    scoutArch: suite.scoutArch,
    scoutDomain: suite.scoutDomain,
    // The Scout server config set (plugin flags the suite's stack needs). run_suite.sh
    // falls back to it when EVAL_SERVER_CONFIG_SET is unset (on-demand path).
    serverConfigSet: suite.serverConfigSet,
    // Per-spec model config and the suite-level fallback, so `get_fanout_matrix.js` can resolve each
    // spec's models without re-reading the suites config.
    specModelGroups: Array.isArray(suite.specModelGroups) ? suite.specModelGroups : [],
    weeklyEisModelGroups: Array.isArray(suite.weeklyEisModelGroups)
      ? suite.weeklyEisModelGroups
      : [],
    // The models a run that names none (an on-demand run with an empty EVAL_MODEL_GROUPS) falls
    // back to, matching what a label-only PR run gets.
    defaultModelGroups: Array.isArray(suite.defaultModelGroups) ? suite.defaultModelGroups : [],
  })
);
