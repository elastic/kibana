/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { externalSourceAttributesSchemaV1 } from './v1';

/**
 * Adds `enabled`, whether the external source turns the events its connector receives into
 * alerts or signals. A disabled external source keeps its connector's inbound events on, so the
 * ingest token stays valid and the system that sends the events sees no errors.
 */
export const externalSourceAttributesSchemaV2 = externalSourceAttributesSchemaV1.extends({
  enabled: schema.boolean(),
});
