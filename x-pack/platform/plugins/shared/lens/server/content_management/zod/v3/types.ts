/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import type { SOWithMetadata } from '@kbn/content-management-utils/zod';
import type { CreateIn, SearchIn, UpdateIn } from '@kbn/content-management-plugin/common';

import type { LENS_CONTENT_TYPE } from '@kbn/lens-common/content_management/constants';
import type { lensItemAttributesSchemaV3 } from './schema/common';
import type { lensCMCreateOptionsSchema } from './schema/create';
import type { lensCMUpdateOptionsSchema } from './schema/update';
import type { lensCMSearchOptionsSchema } from './schema/search';
import type { LensAttributesV0 } from '../../../../common/content_management/v0/types';
import type { LensAttributesV1 } from '../../../../common/content_management/v1/transforms/types';
import type { LensAttributesV2 } from '../../../../common/content_management/v2/transforms/types';

type LensAttributes = z.output<typeof lensItemAttributesSchemaV3>;

type LensCreateOptions = z.output<typeof lensCMCreateOptionsSchema>;
type LensUpdateOptions = z.output<typeof lensCMUpdateOptionsSchema>;
type LensSearchOptions = z.output<typeof lensCMSearchOptionsSchema>;

export type LensSavedObject = SOWithMetadata<LensAttributes>;

export type LensCreateIn = CreateIn<
  LENS_CONTENT_TYPE,
  LensAttributes | LensAttributesV0 | LensAttributesV1 | LensAttributesV2,
  LensCreateOptions
>;

// Need to handle Lens UpdateIn a bit differently
export type LensUpdateIn = UpdateIn<
  LENS_CONTENT_TYPE,
  LensAttributes | LensAttributesV0 | LensAttributesV1 | LensAttributesV2,
  LensUpdateOptions
>;

export type LensSearchIn = SearchIn<LENS_CONTENT_TYPE, LensSearchOptions>;
