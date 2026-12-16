/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContentManagementServicesDefinition } from '@kbn/object-versioning';

import { lensCMGetResultSchema } from './schema/get';
import { lensItemAttributesSchemaV3 } from './schema/common';
import { lensCMCreateOptionsSchema, lensCMCreateResultSchema } from './schema/create';
import { lensCMSearchOptionsSchema, lensCMSearchResultSchema } from './schema/search';
import { lensCMUpdateResultSchema, lensCMUpdateOptionsSchema } from './schema/update';
import type { LensAttributes, LensGetOut, LensSavedObject } from './types';
import type { LensGetOut as LensGetOutV2, LensSavedObject as LensSavedObjectV2 } from '../v2/types';
import {
  transformToV2LensSavedObjectFromV3,
  transformToV3LensItemAttributes,
  transformToV3LensSavedObject,
} from '../../../common/content_management/v3/transforms/transforms';

export const serviceDefinition = {
  get: {
    out: {
      result: {
        schema: lensCMGetResultSchema,
        up: (result: LensGetOut) => {
          return {
            ...result,
            item: transformToV3LensSavedObject(result.item),
          } satisfies LensGetOut;
        },
        down: (result: LensGetOut) => {
          return {
            ...result,
            item: transformToV2LensSavedObjectFromV3(result.item),
          } satisfies LensGetOutV2;
        },
      },
    },
  },
  create: {
    in: {
      data: {
        schema: lensItemAttributesSchemaV3,
        up: (attributes: LensAttributes) => {
          return transformToV3LensItemAttributes(attributes);
        },
      },
      options: {
        schema: lensCMCreateOptionsSchema,
      },
    },
    out: {
      result: {
        schema: lensCMCreateResultSchema,
      },
    },
  },
  update: {
    in: {
      data: {
        schema: lensItemAttributesSchemaV3,
        up: (attributes: LensAttributes) => {
          return transformToV3LensItemAttributes(attributes);
        },
      },
      options: {
        schema: lensCMUpdateOptionsSchema,
      },
    },
    out: {
      result: {
        schema: lensCMUpdateResultSchema,
      },
    },
  },
  search: {
    in: {
      options: {
        schema: lensCMSearchOptionsSchema,
      },
    },
    out: {
      result: {
        schema: lensCMSearchResultSchema,
        up: (item: LensSavedObject) => {
          // apply v3 transform per item, items may have different versions
          return transformToV3LensSavedObject(item);
        },
        down: (item: LensSavedObject): LensSavedObjectV2 => {
          return transformToV2LensSavedObjectFromV3(item);
        },
      },
    },
  },
} satisfies ContentManagementServicesDefinition;
