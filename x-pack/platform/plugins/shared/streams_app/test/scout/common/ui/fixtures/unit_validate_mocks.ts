/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';
import type { StreamsUnit } from '@kbn/streams-schema';

const VALID: StreamsUnit.ValidateResponse = { valid: true, diagnostics: [] };

export type MockedUnitResponse = StreamsUnit.GetResponse & { revision: string };

/** A revision in the shape the unit routes return. Mocks count versions instead of hashing units. */
export const mockUnitRevision = (version: number): string => version.toString(16).padStart(64, '0');

/**
 * The review checks the unit it would save. Specs serve that unit from a mock, so the real
 * `_validate` route must not check the stored unit instead.
 */
export const mockUnitValidate = async (
  page: ScoutPage,
  validation: StreamsUnit.ValidateResponse = VALID
) => {
  await page.route('**/internal/streams/unit/*/_validate', (route) =>
    route.fulfill({ json: validation })
  );
};
