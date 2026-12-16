/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';

import { scaffoldTags, ruleId } from './ids';
import type { KibanaClient } from './kibana_client';
import { isOk, scaffoldRequestError, type KibanaResult } from './kibana_client';
import { all } from './parallel';
import type { RuleDefinition, Scenario } from './types';

interface InstallContext {
  readonly client: KibanaClient;
  readonly log: ToolingLog;
  readonly scenarioName: string;
  readonly tags: readonly string[];
}

const assertOk = (method: string, path: string, result: KibanaResult): void => {
  if (!isOk(result.status)) {
    throw scaffoldRequestError(method, path, result.status, result.data);
  }
};

const installRule = async (ctx: InstallContext, definition: RuleDefinition): Promise<void> => {
  const id = ruleId(ctx.scenarioName, definition.key);
  const path = `/api/alerting/v2/rules/${id}`;
  const { metadata, ...rule } = definition.rule;
  const result = await ctx.client.public('PUT', path, {
    ...rule,
    // Scaffold tags are how cleanup finds these rules. Rule tags name the incidents.
    metadata: { ...metadata, tags: [...ctx.tags, ...(metadata.tags ?? [])] },
  });
  assertOk('PUT', path, result);
  ctx.log.info(`${result.status === 201 ? 'Created' : 'Updated'} alerting v2 rule ${id}`);
};

/** Creates the rules for one scenario. */
export const installScenario = async (
  scenario: Scenario,
  client: KibanaClient,
  log: ToolingLog
): Promise<void> => {
  log.info(`Setting up scenario ${scenario.name}`);
  const ctx: InstallContext = {
    client,
    log,
    scenarioName: scenario.name,
    tags: scaffoldTags(scenario.name),
  };
  await all(scenario.rules.map((definition) => installRule(ctx, definition)));
};
