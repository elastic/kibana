/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { servers } from './classic.stateful.config';

const serverArgs = servers.kbnTestServer.serverArgs ?? [];

/**
 * Every flag below is load-bearing at BOOT time, so no runtime setting can substitute for it:
 * the Workflows UI/agent flags gate the `ai.agent` step the tuning workflow's diagnose node
 * runs. Dropping one does not fail loudly — the workflow is simply never installed and every
 * fixture 404s on `Workflow not found`, which reads downstream as a model failure.
 *
 * `alertzero`, `agenticInvestigations` and `proposals` are on by default in stateful and the
 * inbox plugin was removed, so they are deliberately NOT listed: re-adding a flag for them here
 * would be dead config that hides the real boot-time dependencies below.
 */
const REQUIRED_SERVER_ARGS = [
  '--uiSettings.overrides.workflows:ui:enabled=true',
  '--uiSettings.overrides.workflows:aiAgent:enabled=true',
  // The suite calls /internal/alertzero/workers, which 404s while this per-space setting is off.
  '--uiSettings.overrides.securitySolution:enableAlertZero=true',
  // It also 404s outside a Security solution space (#300822); this makes Default one at boot.
  '--xpack.spaces.defaultSolution=security',
  // A slow judge call must not be cut off at Kibana's 120 s default.
  '--server.socketTimeout=900000',
];

describe('evals_detection_watch_rule_tuning Scout config set', () => {
  it('passes every boot-time flag the tuning suite needs', () => {
    expect(REQUIRED_SERVER_ARGS.filter((arg) => !serverArgs.includes(arg))).toEqual([]);
  });

  it('enables service accounts, without which every alertzero route answers 503', () => {
    expect(serverArgs).toContain('--xpack.security.serviceAccounts.enabled=true');
  });

  it('loads no security test plugin, because the suite calls none of its routes', () => {
    expect(serverArgs.filter((arg) => arg.includes('plugins/service_accounts'))).toEqual([]);
  });

  it('enables the evals plugin so the suite can export its scores', () => {
    // Inherited from the evals_tracing set this one derives from; assert it survives the
    // override so a future edit that rebuilds serverArgs from scratch cannot drop it.
    expect(serverArgs).toContain('--xpack.evals.enabled=true');
  });

  it('enables the investigate-rule skill while keeping the inherited experimental features', () => {
    const experimentalArgs = serverArgs.filter((arg) =>
      arg.startsWith('--xpack.securitySolution.enableExperimental=')
    );
    // Exactly one: Kibana does not merge repeated values, so a second arg would drop the first.
    expect(experimentalArgs).toHaveLength(1);
    const features = JSON.parse(experimentalArgs[0].split('=').slice(1).join('=')) as string[];
    expect(features).toEqual(
      expect.arrayContaining(['investigateRuleSkill', 'rulePreviewAttachmentEnabled'])
    );
  });

  it('declares each of those flags exactly once', () => {
    // A duplicated flag is ignored by Kibana, but here it would mean the flag was added to both
    // this set and the rule-creation set it derives from — the drift this file exists to avoid.
    const duplicated = REQUIRED_SERVER_ARGS.filter(
      (arg) => serverArgs.filter((present) => present === arg).length !== 1
    );
    expect(duplicated).toEqual([]);
  });

  it('passes no flag for plugins that are on by default or were removed', () => {
    expect(
      serverArgs.filter((arg) => /^--xpack\.(alertzero|agenticInvestigations|inbox)\./.test(arg))
    ).toEqual([]);
  });
});
