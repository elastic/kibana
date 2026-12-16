/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { streamsUnitSchema } from '@kbn/streams-schema';
import type { UnitDraftUiEventData } from '@kbn/streams-plugin/common';
import type { Unit } from '../../../../../services/unit_repository';
import { otlpUnit, storedLogsUnit } from './__fixtures__/unit_fixtures';
import { resolveUnitDraft } from './resolve_unit_draft';
import { toChatUnit } from './unit_copilot_chat';

const current: Unit = {
  ...otlpUnit,
  ui_metadata: { nodes: { 'source:otlp-in': { position: { x: 10, y: 20 } } } },
};

const draft: UnitDraftUiEventData = {
  unit_id: 'default',
  summary: 'Stores the OTLP logs in a new index.',
  needs_setup: [],
  based_on: current.unit,
  unit: storedLogsUnit,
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

  it('ignores a draft made from a Map the user has edited since, which it would undo', () => {
    const edited: Unit = {
      ...current,
      unit: {
        ...current.unit,
        sources: [
          ...current.unit.sources,
          { id: 'bulk-in', type: 'elasticsearch_bulk', supported_telemetry: ['logs'] },
        ],
      },
    };

    expect(resolve({ current: edited })).toEqual({ kind: 'ignore', reason: 'stale' });
  });

  it('stages a second draft of the same answer, which is made from the first', () => {
    const staged: Unit = { ...current, unit: draft.unit };
    const second = {
      ...draft,
      based_on: draft.unit,
      unit: { ...draft.unit, sources: [{ ...current.unit.sources[0], name: 'OTLP logs' }] },
    };

    expect(resolve({ draft: second, current: staged })).toMatchObject({ kind: 'stage' });
  });

  it('stages a draft made from a Map with a rule the user left unhooked, which the chat is not given', () => {
    const routed = (destinations: string[]): Unit['unit']['pipelines'][number] => ({
      id: 'checkout-logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        {
          name: 'routes',
          value: [
            { when: 'severity_number >= 17', destinations: ['es-checkout'] },
            { when: 'true', destinations },
          ],
        },
      ],
    });
    const unhooked: Unit = {
      ...current,
      unit: { ...draft.unit, pipelines: [routed([])] },
    };
    const shared = toChatUnit(unhooked);

    expect(streamsUnitSchema.safeParse(unhooked.unit).success).toBe(false);
    expect(streamsUnitSchema.safeParse(shared).success).toBe(true);
    expect(
      resolve({
        draft: { ...draft, based_on: shared, unit: { ...shared, sources: [] } },
        current: unhooked,
      })
    ).toMatchObject({ kind: 'stage' });
  });

  it('ignores a draft that changes nothing', () => {
    expect(resolve({ draft: { ...draft, unit: current.unit } })).toEqual({
      kind: 'ignore',
      reason: 'no_change',
    });
  });
});
