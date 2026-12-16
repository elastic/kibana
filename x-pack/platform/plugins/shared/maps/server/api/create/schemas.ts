/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAsCodeTagsSchema } from '@kbn/as-code-shared-schemas';
import { getMapAttributesSchema } from '../schemas/map_attributes_schema/map_attributes_schema';
import { getReadResponseBodySchema } from '../read/schemas';

export const getCreateRequestBodySchema = () =>
  getMapAttributesSchema()
    .extend({
      tags: getAsCodeTagsSchema().optional(),
    })
    .strict();

export const getCreateResponseBodySchema = () => getReadResponseBodySchema();
