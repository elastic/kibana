/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import type { GetResultSO, SOWithMetadata } from '@kbn/content-management-utils';

import type { lensItemAttributesSchemaV2 } from './schema/common';

export type LensAttributes = TypeOf<typeof lensItemAttributesSchemaV2>;

export type LensSavedObject = SOWithMetadata<LensAttributes>;
export type LensGetOut = GetResultSO<LensSavedObject>;
