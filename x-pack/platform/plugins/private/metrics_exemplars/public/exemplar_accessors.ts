/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LensXYOverlayDatum } from '@kbn/lens-common';
import { TIMESTAMP_COLUMN, VALUE_COLUMN } from './constants';

/** ES|QL returns dates as ISO strings, while time charts expect milliseconds. */
export const getTimestamp = (row: LensXYOverlayDatum): number => Date.parse(row[TIMESTAMP_COLUMN]);

export const getValue = (row: LensXYOverlayDatum): number => Number(row[VALUE_COLUMN]);

export const isDrawable = (row: LensXYOverlayDatum): boolean =>
  !Number.isNaN(getTimestamp(row)) && !Number.isNaN(getValue(row));
