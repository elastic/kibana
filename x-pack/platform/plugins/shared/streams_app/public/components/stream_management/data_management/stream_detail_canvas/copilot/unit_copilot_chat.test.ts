/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';
import { buildUnitChatConfig, isMapEmpty } from './unit_copilot_chat';

const emptyUnit: Unit = {
  unit: { sources: [], destinations: [], pipelines: [] },
  ui_metadata: {},
};

const logsUnit: Unit = {
  unit: {
    sources: [{ id: 'otlp-in', name: 'OTLP', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [],
    pipelines: [],
  },
  ui_metadata: {},
};

const startersOf = (unit: Unit, canEdit: boolean) =>
  buildUnitChatConfig({ unitId: 'default', unit, hasUnsavedChanges: false, canEdit })
    .conversationStarters;

describe('isMapEmpty', () => {
  it('is true for a unit with nothing in it', () => {
    expect(isMapEmpty(emptyUnit)).toBe(true);
  });

  it('is true for the placeholder the Map starts from, which it does not draw', () => {
    expect(isMapEmpty(createDefaultUnit())).toBe(true);
  });

  it('is false once the Map has a component', () => {
    expect(isMapEmpty(logsUnit)).toBe(false);
  });
});

describe('buildUnitChatConfig', () => {
  it('offers first pipelines on an empty Map', () => {
    const starters = startersOf(createDefaultUnit(), true);

    expect(starters?.map(({ label }) => label)).toEqual([
      'Store OTLP logs',
      'Logs and metrics apart',
      'Logs without debug',
    ]);
    // Each one stands on its own: nothing is on the Map to change or explain.
    expect(starters?.every(({ prompt }) => prompt?.startsWith('Receive OTLP'))).toBe(true);
  });

  it('offers nothing of its own on an empty Map the user cannot edit', () => {
    expect(startersOf(emptyUnit, false)).toBeUndefined();
  });

  it('offers a change and an explanation on a Map with components', () => {
    expect(startersOf(logsUnit, true)?.map(({ label }) => label)).toEqual([
      'Store OTLP logs',
      'Drop debug logs',
      'Explain this Map',
    ]);
  });

  it('offers only the explanation on a Map the user cannot edit', () => {
    expect(startersOf(logsUnit, false)?.map(({ label }) => label)).toEqual(['Explain this Map']);
  });

  it('keeps labels within what a starter card shows', () => {
    const labels = [emptyUnit, logsUnit].flatMap(
      (unit) => startersOf(unit, true)?.map(({ label }) => label) ?? []
    );

    expect(labels.every((label) => label.length <= 30)).toBe(true);
  });
});
