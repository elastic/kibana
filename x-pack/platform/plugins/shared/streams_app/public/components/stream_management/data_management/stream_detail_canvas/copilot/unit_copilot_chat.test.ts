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
  it('offers examples on a Map that holds only the placeholder it does not draw', () => {
    const neverSaved = createDefaultUnit();
    const starters = startersOf(neverSaved, true);

    expect(isMapEmpty(neverSaved)).toBe(true);
    expect(starters?.map(({ label }) => label)).toEqual([
      'Store OTLP logs',
      'Clean up logs',
      'Route errors apart',
    ]);
    // Each one adds a pipeline of its own, so all three fit on one Map.
    const sources = starters?.map(
      ({ prompt }) => prompt?.match(/OTLP source named "([^"]+)"/)?.[1]
    );
    expect(sources).toEqual(['App logs', 'Web logs', 'Payment logs']);
    expect(starters?.every(({ prompt }) => prompt?.startsWith('Add a new pipeline'))).toBe(true);
  });

  it('offers the examples a Map does not hold yet, and its explanation', () => {
    const withSource = (name: string): Unit => ({
      ...otlpUnit,
      unit: {
        ...otlpUnit.unit,
        sources: otlpUnit.unit.sources.map((source) => ({ ...source, name })),
      },
    });

    // The chat shows three starters, so the explanation takes the place of the last example.
    expect(startersOf(withSource('Checkout'), true)?.map(({ label }) => label)).toEqual([
      'Store OTLP logs',
      'Clean up logs',
      'Explain this Map',
    ]);
    expect(startersOf(withSource('App logs'), true)?.map(({ label }) => label)).toEqual([
      'Clean up logs',
      'Route errors apart',
      'Explain this Map',
    ]);
  });

  it('offers only the explanation on a Map the user cannot edit', () => {
    expect(startersOf(otlpUnit, false)?.map(({ label }) => label)).toEqual(['Explain this Map']);
  });
});
