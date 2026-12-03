/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import type { UpdateResult } from '@kbn/content-management-plugin/common';
import type { MapItem } from '../../../../common/content_management';
import type {
  mapsSearchOptionsSchema,
  mapsUpdateOptionsSchema,
} from './cm_services';

export type MapsUpdateOptions = z.output<typeof mapsUpdateOptionsSchema>;
export type MapsSearchOptions = z.output<typeof mapsSearchOptionsSchema>;

export type MapsUpdateOut = UpdateResult<MapItem>;
