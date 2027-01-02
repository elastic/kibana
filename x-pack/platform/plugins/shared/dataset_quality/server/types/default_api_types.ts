/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, boundedString, lazySchema } from '@kbn/zod/v4';
import { isoToEpoch } from '@kbn/zod-helpers/v4';
import { DATA_STREAM_TYPES, type DataStreamType } from '../../common/types';

const dataStreamTypeSchema = lazySchema(() => z.enum(DATA_STREAM_TYPES));

export const typeSchema = lazySchema(() =>
  z.object({
    type: dataStreamTypeSchema,
  })
);

export const typesSchema = lazySchema(
  () =>
    z.union([
      boundedString({ maxLength: 256 })
        .transform((value) => value.split(','))
        .pipe(z.array(dataStreamTypeSchema).max(20)),
      z.array(dataStreamTypeSchema).max(20),
    ]) as unknown as z.ZodType<DataStreamType[], DataStreamType[]> // ClientRequestParamsOf derives client query types passed to rison.encodeArray()
);

export const rangeSchema = lazySchema(() =>
  z.object({
    start: boundedString({ maxLength: 64 }).transform(isoToEpoch),
    end: boundedString({ maxLength: 64 }).transform(isoToEpoch),
  })
);

export const groupBySchema = lazySchema(() =>
  boundedString({ maxLength: 1024 }).transform((value) => value.split(','))
);
