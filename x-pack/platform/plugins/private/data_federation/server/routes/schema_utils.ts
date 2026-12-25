/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';

/** An optional string setting, bounded to the longest value a route accepts. */
export const optionalString = schema.maybe(schema.string({ maxLength: 4096 }));
