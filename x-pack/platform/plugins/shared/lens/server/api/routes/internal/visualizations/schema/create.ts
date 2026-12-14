/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';

import { lensItemDataSchemaV3 } from '../../../../../content_management/zod/latest';
import { lensItemDataSchemaV0 } from '../../../../../content_management/zod/v0/schema/common';
import { lensItemDataSchemaV1 } from '../../../../../content_management/zod/v1/schema/common';
import { lensItemDataSchemaV2 } from '../../../../../content_management/zod/v2/schema/common';
import { lensApiConfigLibItemSchemaNoESQL } from '../../../visualizations/schema/common';
import { lensResponseItemSchema } from './common';

export const lensCreateRequestBodySchema = z.union([
  lensApiConfigLibItemSchemaNoESQL,
  lensItemDataSchemaV3,
  lensItemDataSchemaV2,
  lensItemDataSchemaV1,
  lensItemDataSchemaV0, // Temporarily permit passing old v0 SO attributes on create
]);

export const lensCreateResponseBodySchema = lensResponseItemSchema;
