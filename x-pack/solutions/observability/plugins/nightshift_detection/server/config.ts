/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core-plugins-server';
import { TRIAGER_MODES, type TriagerMode } from '../common/detection_triage';

const triagerModeSchema = (options?: { defaultValue: TriagerMode }) =>
  schema.oneOf([schema.literal(TRIAGER_MODES[0]), schema.literal(TRIAGER_MODES[1])], options);

export const configSchema = schema.object({
  // Core skips loading the plugin entirely when this is false, so nothing below runs on a
  // deployment that did not opt in.
  enabled: schema.boolean({ defaultValue: false }),
  rules: schema.object({
    // Alerting v2 caps the runs per minute of every rule in the cluster and does not tell its
    // limit to other plugins, so the engine keeps a budget of its own. It applies to each space on
    // its own: every space may use up to this many runs per minute for its managed rules, so a
    // deployment with several spaces can reach it times their number. The default is the lowest
    // limit Kibana ships (serverless); raise it where Alerting allows more. The limit is shared
    // with every other rule and space, so the engine can still be refused.
    maxRunsPerMinute: schema.number({ defaultValue: 400, min: 0, max: 32000 }),
  }),
  triager: schema.object({
    // `template` writes every title and summary without a model, for deployments with none.
    mode: triagerModeSchema({ defaultValue: 'triager' }),
    spaceModes: schema.recordOf(schema.spaceId(), triagerModeSchema(), {
      defaultValue: {},
      maxSize: 10_000,
    }),
    // Model calls in one run. A call takes a batch of up to ten cases.
    maxCallsPerRun: schema.number({ defaultValue: 8, min: 0, max: 50 }),
    // Model calls per UTC day in each space; past it the template decides.
    maxCallsPerDay: schema.number({ defaultValue: 500, min: 0, max: 5000 }),
    // How long one call may take before its cases get the template.
    timeoutMs: schema.number({ defaultValue: 60_000, min: 5_000, max: 300_000 }),
  }),
});

export type NightshiftDetectionConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<NightshiftDetectionConfig> = {
  schema: configSchema,
};
