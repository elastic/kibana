/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';
import { otlpUnit } from './__fixtures__/unit_fixtures';
import { buildUnitChatConfig, isMapEmpty } from './unit_copilot_chat';

const startersOf = (unit: Unit, canEdit: boolean) =>
  buildUnitChatConfig({ unitId: 'default', unit, hasUnsavedChanges: false, canEdit })
    .conversationStarters;

describe('buildUnitChatConfig', () => {
  it('offers first pipelines on a Map that holds only the placeholder it does not draw', () => {
    const neverSaved = createDefaultUnit();
    const starters = startersOf(neverSaved, true);

    expect(isMapEmpty(neverSaved)).toBe(true);
    expect(starters?.map(({ label }) => label)).toEqual([
      'Store OTLP logs',
      'Logs and metrics apart',
      'Logs without debug',
    ]);
    // Each one stands on its own: nothing is on the Map to change or explain.
    expect(starters?.every(({ prompt }) => prompt?.startsWith('Receive OTLP'))).toBe(true);
  });

  it('offers only the explanation on a Map the user cannot edit', () => {
    expect(startersOf(otlpUnit, false)?.map(({ label }) => label)).toEqual(['Explain this Map']);
  });
});
