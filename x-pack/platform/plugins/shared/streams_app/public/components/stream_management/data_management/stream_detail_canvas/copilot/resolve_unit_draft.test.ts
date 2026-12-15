/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitDraftUiEventData } from '@kbn/streams-plugin/common';
import type { Unit } from '../../../../../services/unit_repository';
import { resolveUnitDraft } from './resolve_unit_draft';

const current: Unit = {
  unit: {
    sources: [{ id: 'otlp-in', name: 'OTLP', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [],
    pipelines: [],
  },
  ui_metadata: { nodes: { 'source:otlp-in': { position: { x: 10, y: 20 } } } },
};

const draft: UnitDraftUiEventData = {
  unit_id: 'default',
  summary: 'Stores the OTLP logs in a new index.',
  needs_setup: [],
  unit: {
    sources: current.unit.sources,
    destinations: [
      {
        id: 'es-checkout',
        type: 'elasticsearch',
        supported_telemetry: ['logs'],
        config: [{ name: 'index', telemetry: ['logs'], value: 'logs-checkout.otel-default' }],
      },
    ],
    pipelines: [
      {
        id: 'checkout-logs',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: ['otlp-in'] },
          { name: 'destinations', value: ['es-checkout'] },
        ],
      },
    ],
  },
};

const resolve = (overrides: Partial<Parameters<typeof resolveUnitDraft>[0]> = {}) =>
  resolveUnitDraft({
    draft,
    unitId: 'default',
    current,
    readOnly: false,
    isBusy: false,
    ...overrides,
  });

describe('resolveUnitDraft', () => {
  it('stages the draft and keeps what only the Map knows', () => {
    expect(resolve()).toEqual({
      kind: 'stage',
      unit: { unit: draft.unit, ui_metadata: current.ui_metadata },
    });
  });

  it('ignores a draft for another unit', () => {
    expect(resolve({ unitId: 'other' })).toEqual({ kind: 'ignore', reason: 'other_unit' });
  });

  it('ignores a draft on a read-only Map', () => {
    expect(resolve({ readOnly: true })).toEqual({ kind: 'ignore', reason: 'read_only' });
  });

  it('ignores a draft that arrives while the Map saves', () => {
    expect(resolve({ isBusy: true })).toEqual({ kind: 'ignore', reason: 'busy' });
  });

  it('ignores a draft that is not a unit', () => {
    expect(
      resolve({ draft: { ...draft, unit: { sources: 'none' } as unknown as typeof draft.unit } })
    ).toEqual({ kind: 'ignore', reason: 'invalid' });
  });

  it('ignores a draft that changes nothing', () => {
    expect(resolve({ draft: { ...draft, unit: current.unit } })).toEqual({
      kind: 'ignore',
      reason: 'no_change',
    });
  });
});
