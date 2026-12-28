/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { servers as ruleCreationConfig } from '../../evals_detection_watch_rule_creation/stateful/classic.stateful.config';

/**
 * Config set for the detection-watch-rule-tuning eval suite. The suite drives the managed
 * rule-tuning worker + review workflows the alertzero plugin installs at start, so everything
 * the rule-creation set enables (alertzero, the Workflows UI and agent settings) is required
 * here too.
 *
 * `alertzero`, `agenticInvestigations` and `proposals` are on by default in stateful since
 * #302608, and the inbox plugin is gone since #309001 (`xpack.inbox` now only draws a config
 * deprecation warning), so none of them is passed as a plugin flag.
 *
 * `securitySolution:enableAlertZero` is overridden on too: unlike rule-creation, this suite calls
 * `/internal/alertzero/workers` (list + PATCH, to bind the service account), and every alertzero
 * route is wrapped in `withAlertZeroEnabled`, which 404s while that per-space setting is off
 * (its default). The override covers every space, including per-space worker cells.
 *
 * `withAlertZeroEnabled` also 404s in a space set to another solution view (#300822); a space with
 * no solution, a Classic space and a Security space are all supported.
 * `xpack.spaces.defaultSolution=security` makes the Default space a Security space when it is
 * created at boot.
 *
 * Service accounts must be enabled: since #295215 `withAlertZeroEnabled` answers every route with
 * 503 "AlertZero dependencies are unavailable" without them, and the suite binds the worker to one.
 * `xpack.security.serviceAccounts.enabled` is already on by default in stateful; it is passed so the
 * suite's boot requirement does not depend on that default.
 *
 * `investigateRuleSkill` gates registration of the `investigate-rule` Agent Builder skill. It is on
 * by default and passed so the suite does not depend on that default: the review workflow's diagnose
 * step is told to call `investigate-rule.get_alerts_by_ids`, so without the flag the tool does not
 * exist, the model can never call it, and Tool Routing reads 0.000 for a stack reason rather than a
 * model one.
 */
const ENABLE_EXPERIMENTAL_PREFIX = '--xpack.securitySolution.enableExperimental=';
const REQUIRED_EXPERIMENTAL_FEATURES = ['investigateRuleSkill'];
const ENABLE_ALERTZERO_ARG = '--uiSettings.overrides.securitySolution:enableAlertZero=true';
const DEFAULT_SECURITY_SOLUTION_ARG = '--xpack.spaces.defaultSolution=security';
// A judge's /internal/inference/prompt call can outlast the 120 s default, and the dropped socket
// fails the whole experiment, so the fixtures already graded lose their scores too.
const SOCKET_TIMEOUT_ARG = '--server.socketTimeout=900000';
const SERVICE_ACCOUNTS_ARG = '--xpack.security.serviceAccounts.enabled=true';

const inheritedArgs = ruleCreationConfig.kbnTestServer.serverArgs;
const inheritedExperimental = inheritedArgs
  .filter((arg) => arg.startsWith(ENABLE_EXPERIMENTAL_PREFIX))
  .flatMap((arg) => JSON.parse(arg.slice(ENABLE_EXPERIMENTAL_PREFIX.length)) as string[]);

export const servers: ScoutServerConfig = {
  ...ruleCreationConfig,
  kbnTestServer: {
    ...ruleCreationConfig.kbnTestServer,
    serverArgs: [
      // Kibana honours a single enableExperimental value, so merge into it rather than append.
      ...inheritedArgs.filter(
        (arg) =>
          !arg.startsWith(ENABLE_EXPERIMENTAL_PREFIX) &&
          arg !== '--xpack.agenticInvestigations.enabled=true'
      ),
      ENABLE_ALERTZERO_ARG,
      DEFAULT_SECURITY_SOLUTION_ARG,
      SOCKET_TIMEOUT_ARG,
      SERVICE_ACCOUNTS_ARG,
      `${ENABLE_EXPERIMENTAL_PREFIX}${JSON.stringify([
        ...new Set([...inheritedExperimental, ...REQUIRED_EXPERIMENTAL_FEATURES]),
      ])}`,
    ],
  },
};
