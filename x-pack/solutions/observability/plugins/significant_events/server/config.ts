/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';

export const ConfigSchema = schema.object({
  enabled: schema.boolean({ defaultValue: true }),
  /**
   * Discovery, the scheduled detection pipeline. With `false`, scheduled discovery can't be turned
   * on in any space and no Alerting v2 rule is created for knowledge indicator queries, because the
   * detection engine (`xpack.nightshiftDetection.enabled`) builds its own. Spaces keep the
   * Discovery workflows and rules they already have; a rule is still removed with its query, and a
   * query whose ES|QL changes in a way its rule can't follow loses the rule.
   */
  discovery: schema.object({
    enabled: schema.boolean({ defaultValue: true }),
  }),
});

/** The plugin's validated config, `xpack.significantEvents`. */
export type SignificantEventsConfig = TypeOf<typeof ConfigSchema>;
