/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import type { Unit } from '../../../../../services/unit_repository';
import type { CanvasState } from './types';

/** What a Save sends. The review check sends the same. */
export interface UnitSaveRequest {
  unit: Unit;
  secrets: StreamsUnit.Secrets;
}

export const getUnitSaveRequest = ({
  nextUnit,
  draftDestinations,
}: Pick<CanvasState, 'nextUnit' | 'draftDestinations'>): UnitSaveRequest => ({
  unit: nextUnit,
  secrets: Object.fromEntries(
    nextUnit.unit.destinations.flatMap(({ id }) =>
      Object.entries(draftDestinations[id]?.secrets ?? {})
    )
  ),
});
