/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';

export const configSchema = schema.object({
  /**
   * Same affordance as the developer toolbar: on by default in dev mode, so
   * nothing has to be passed to the dev server; `webmcp.enabled: false` in
   * `kibana.dev.yml` turns the experiment off. Outside dev mode only `false`
   * is accepted, and the plugin is `devOnly` so it is never loaded there.
   */
  enabled: schema.conditional(
    schema.contextRef('dev'),
    true,
    schema.boolean(),
    schema.literal(false),
    { defaultValue: schema.contextRef('dev') }
  ),
});

export type ConfigSchema = TypeOf<typeof configSchema>;
