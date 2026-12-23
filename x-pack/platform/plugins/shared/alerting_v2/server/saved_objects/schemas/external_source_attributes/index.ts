/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { externalSourceAttributesSchemaV1 } from './v1';
import { externalSourceAttributesSchemaV2 } from './v2';

/** Latest attributes shape, introduced by model version 2. */
export type ExternalSourceSavedObjectAttributes = TypeOf<typeof externalSourceAttributesSchemaV2>;

export { externalSourceAttributesSchemaV1, externalSourceAttributesSchemaV2 };
