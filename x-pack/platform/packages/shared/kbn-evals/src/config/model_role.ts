/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The connector id chosen for one of a suite's own model roles (for example `dreaming`), set with a
 * `models:<role>:<model>` PR label or an `EVAL_MODEL_<ROLE>` env var, or `undefined` when none was.
 * Keep the env name in sync with `modelRoleEnvName` in `.buildkite/pipelines/evals/eval_pipeline.ts`.
 */
export const getModelRoleConnectorId = (role: string): string | undefined => {
  const envName = `EVAL_MODEL_${role.toUpperCase().replace(/-/g, '_')}`;
  return process.env[envName]?.trim() || undefined;
};
