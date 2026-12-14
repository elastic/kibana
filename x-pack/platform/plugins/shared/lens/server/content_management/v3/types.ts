/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import type {
  GetResultSO,
  SOWithMetadata,
  SOWithMetadataPartial,
} from '@kbn/content-management-utils';
import type {
  CreateIn,
  CreateResult,
  DeleteIn,
  DeleteResult,
  GetIn,
  SearchIn,
  SearchResult,
  UpdateIn,
  UpdateResult,
} from '@kbn/content-management-plugin/common';

import type { LENS_CONTENT_TYPE } from '@kbn/lens-common/content_management/constants';
import type { lensItemAttributesSchemaV3, lensItemSchemaV3 } from './schema/common';
import type { lensCMCreateOptionsSchema } from './schema/create';
import type { lensCMUpdateOptionsSchema } from './schema/update';
import type { lensCMSearchOptionsSchema } from './schema/search';
import type { LensAttributesV0 } from '../../../common/content_management/v0/types';
import type { LensAttributesV1 } from '../../../common/content_management/v1/transforms/types';
import type { LensAttributesV2 } from '../../../common/content_management/v2/transforms/types';

export type LensAttributes = TypeOf<typeof lensItemAttributesSchemaV3>;
export type LensItem = TypeOf<typeof lensItemSchemaV3>;

type LensCreateOptions = TypeOf<typeof lensCMCreateOptionsSchema>;
type LensUpdateOptions = TypeOf<typeof lensCMUpdateOptionsSchema>;
type LensSearchOptions = TypeOf<typeof lensCMSearchOptionsSchema>;

export type LensSavedObject = SOWithMetadata<LensAttributes>;
type LensPartialSavedObject = SOWithMetadataPartial<LensAttributes>;

type LensGetIn = GetIn<LENS_CONTENT_TYPE>;
export type LensGetOut = GetResultSO<LensSavedObject>;

export type LensCreateIn = CreateIn<
  LENS_CONTENT_TYPE,
  LensAttributes | LensAttributesV0 | LensAttributesV1 | LensAttributesV2,
  LensCreateOptions
>;
export type LensCreateOut = CreateResult<LensSavedObject>;

// Need to handle Lens UpdateIn a bit differently
export type LensUpdateIn = UpdateIn<
  LENS_CONTENT_TYPE,
  LensAttributes | LensAttributesV0 | LensAttributesV1 | LensAttributesV2,
  LensUpdateOptions
>;
export type LensUpdateOut = UpdateResult<LensPartialSavedObject>;

type LensDeleteIn = DeleteIn<LENS_CONTENT_TYPE>;
type LensDeleteOut = DeleteResult;

export type LensSearchIn = SearchIn<LENS_CONTENT_TYPE, LensSearchOptions>;
export type LensSearchOut = SearchResult<LensSavedObject>;

export interface LensCrud {
  Attributes: LensAttributes;
  Item: LensSavedObject;
  PartialItem: LensPartialSavedObject;
  GetIn: LensGetIn;
  GetOut: LensGetOut;
  CreateIn: LensCreateIn;
  CreateOut: LensCreateOut;
  CreateOptions: LensCreateOptions;
  SearchIn: LensSearchIn;
  SearchOut: LensSearchOut;
  SearchOptions: LensSearchOptions;
  UpdateIn: LensUpdateIn;
  UpdateOut: LensUpdateOut;
  UpdateOptions: LensUpdateOptions;
  DeleteIn: LensDeleteIn;
  DeleteOut: LensDeleteOut;
}
