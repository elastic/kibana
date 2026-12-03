/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import type { Unit } from '../../../../../services/unit_repository';
import { localElasticsearchCredentialName } from '../../../../streams_layout/destinations/destination_models';
import type { CanvasState } from './types';

/** What a Save sends, before any destination key is minted. */
export interface UnitSaveRequest {
  unit: Unit;
  secrets: StreamsUnit.Secrets;
  destinationKeysToCreate: Array<{ id: string; patterns: string[] }>;
}

export const getUnitSaveRequest = ({
  nextUnit,
  draftDestinations,
}: Pick<CanvasState, 'nextUnit' | 'draftDestinations'>): UnitSaveRequest => {
  const { destinations } = nextUnit.unit;
  return {
    unit: nextUnit,
    secrets: Object.fromEntries(
      destinations.flatMap(({ id }) => Object.entries(draftDestinations[id]?.secrets ?? {}))
    ),
    destinationKeysToCreate: destinations.flatMap(({ id }) => {
      const patterns = draftDestinations[id]?.apiKeyPatterns;
      return patterns ? [{ id, patterns }] : [];
    }),
  };
};

/** An encoded API key in shape only, so the check never mints a key the Save would replace. */
export const UNIT_CHECK_KEY_PLACEHOLDER = 'c3RyZWFtcy1yZXZpZXctY2hlY2s6cGxhY2Vob2xkZXI=';

/** The Save request as the review check sends it, with a placeholder for each key to create. */
export const getUnitCheckRequest = ({
  unit,
  secrets,
  destinationKeysToCreate,
}: UnitSaveRequest): { unit: Unit; secrets: StreamsUnit.Secrets } => ({
  unit,
  secrets: {
    ...secrets,
    ...Object.fromEntries(
      destinationKeysToCreate.map(({ id }) => [
        localElasticsearchCredentialName(id),
        UNIT_CHECK_KEY_PLACEHOLDER,
      ])
    ),
  },
});
