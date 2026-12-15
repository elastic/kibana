/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDefaultUnit, type Unit } from '../../../../../services/unit_repository';
import { withMapPlaceholderOf, withoutMapPlaceholder } from './map_placeholder';
import { resolveUnitDraft } from './resolve_unit_draft';
import { buildUnitAttachment } from './unit_copilot_chat';

type UnitConfiguration = Unit['unit'];

const placeholder = createDefaultUnit().unit;
const emptyUnit: UnitConfiguration = { sources: [], destinations: [], pipelines: [] };

const otlpSource: UnitConfiguration['sources'][number] = {
  id: 'otlp-in',
  name: 'OTLP',
  type: 'otlp',
  supported_telemetry: ['logs'],
};

const drafted: UnitConfiguration = {
  sources: [otlpSource],
  destinations: [{ id: 'es-logs', type: 'elasticsearch', supported_telemetry: ['logs'] }],
  pipelines: [
    {
      id: 'otlp-logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'destinations', value: ['es-logs'] },
      ],
    },
  ],
};

const withPlaceholder = (unit: UnitConfiguration): UnitConfiguration => ({
  ...unit,
  sources: [...placeholder.sources, ...unit.sources],
  destinations: [...placeholder.destinations, ...unit.destinations],
  pipelines: [...placeholder.pipelines, ...unit.pipelines],
});

describe('withoutMapPlaceholder', () => {
  it('leaves an empty unit for a Map that was never saved', () => {
    expect(withoutMapPlaceholder(placeholder)).toEqual(emptyUnit);
  });

  it('keeps what the user added next to the placeholder', () => {
    expect(withoutMapPlaceholder(withPlaceholder(drafted))).toEqual(drafted);
  });

  it('returns a unit without the placeholder as it is', () => {
    expect(withoutMapPlaceholder(drafted)).toBe(drafted);
  });

  it('keeps a placeholder that something else is wired to', () => {
    const wired: UnitConfiguration = {
      ...placeholder,
      sources: [...placeholder.sources, otlpSource],
      pipelines: [
        ...placeholder.pipelines,
        {
          id: 'otlp-debug',
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            { name: 'routes', value: [{ destinations: ['debug-out'] }] },
          ],
        },
      ],
    };

    expect(withoutMapPlaceholder(wired)).toBe(wired);
  });

  it('keeps a placeholder pipeline that was changed', () => {
    const changed: UnitConfiguration = {
      ...placeholder,
      pipelines: [{ ...placeholder.pipelines[0], supported_telemetry: ['logs'] }],
    };

    expect(withoutMapPlaceholder(changed)).toBe(changed);
  });
});

describe('withMapPlaceholderOf', () => {
  it('puts the placeholder of the Map back into a draft', () => {
    expect(withMapPlaceholderOf(drafted, placeholder)).toEqual(withPlaceholder(drafted));
  });

  it('adds nothing when the Map has no placeholder', () => {
    expect(withMapPlaceholderOf(drafted, emptyUnit)).toBe(drafted);
  });

  it('lets a draft that uses an id of the placeholder replace it', () => {
    const usesMain: UnitConfiguration = {
      ...drafted,
      pipelines: [{ ...drafted.pipelines[0], id: 'main' }],
    };

    expect(withMapPlaceholderOf(usesMain, placeholder)).toBe(usesMain);
  });
});

describe('the Map placeholder in the chat', () => {
  const neverSaved = createDefaultUnit();

  it('shares an empty unit for a Map that was never saved', () => {
    const { data } = buildUnitAttachment({
      unitId: 'default',
      unit: neverSaved,
      hasUnsavedChanges: false,
      canEdit: true,
    });

    expect(data?.unit).toEqual(emptyUnit);
  });

  it('stages a draft next to the placeholder, so nothing the user never saw shows as removed', () => {
    const resolution = resolveUnitDraft({
      draft: { unit_id: 'default', unit: drafted, summary: 'Stores the logs.', needs_setup: [] },
      unitId: 'default',
      current: neverSaved,
      readOnly: false,
      isBusy: false,
    });

    expect(resolution).toEqual({
      kind: 'stage',
      unit: { ...neverSaved, unit: withPlaceholder(drafted) },
    });
  });
});
