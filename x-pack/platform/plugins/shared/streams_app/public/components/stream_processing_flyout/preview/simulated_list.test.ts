/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EDITOR_DRAFT_KEY,
  type KeyedProcessor,
} from '../../../services/unit_preview/simulate_target';
import type { DraftProcessor } from '../../../services/unit_processing';
import { toSimulatedList } from './simulated_list';

const processor = (description: string, id?: string): DraftProcessor => ({
  ...(id ? { id } : {}),
  type: 'add_fields',
  description,
  supported_telemetry: ['logs'],
  config: [],
});

const STEPS: KeyedProcessor[] = [
  { key: 'step-0', processor: processor('first', 'parse') },
  { key: 'step-1', processor: processor('second', 'tag') },
];
const DRAFT = processor('draft');

const listOf = (change: Partial<Parameters<typeof toSimulatedList>[0]> = {}) =>
  toSimulatedList({
    steps: STEPS,
    isEditing: false,
    createPosition: 'end',
    hasEditorChanges: false,
    ...change,
  });

describe('toSimulatedList', () => {
  it('simulates the list as it is while no editor is open, or one that was not changed', () => {
    expect(listOf()).toEqual({ processors: STEPS, mode: 'list' });
    expect(listOf({ isEditing: true, editingKey: 'step-0' })).toEqual({
      processors: STEPS,
      mode: 'list',
    });
    // The same list, so nothing is asked for again when the editor opens.
    expect(listOf({ isEditing: true, editingKey: 'step-0' }).processors).toBe(STEPS);
  });

  it('puts the draft of the editor in the place of the processor that is edited', () => {
    const { processors, mode } = listOf({
      isEditing: true,
      editingKey: 'step-1',
      editorDraft: DRAFT,
      hasEditorChanges: true,
    });

    expect(mode).toBe('draft');
    expect(processors).toEqual([STEPS[0], { key: 'step-1', processor: { ...DRAFT, id: 'tag' } }]);
  });

  it.each([
    ['start', [EDITOR_DRAFT_KEY, 'step-0', 'step-1']],
    ['end', ['step-0', 'step-1', EDITOR_DRAFT_KEY]],
  ] as const)('puts the draft of a new processor at the %s', (createPosition, keys) => {
    const { processors, mode } = listOf({
      isEditing: true,
      createPosition,
      editorDraft: DRAFT,
      hasEditorChanges: true,
    });

    expect(mode).toBe('draft');
    expect(processors.map(({ key }) => key)).toEqual(keys);
  });

  it('holds the last result while the editor was changed and has no processor to run', () => {
    expect(listOf({ isEditing: true, editingKey: 'step-0', hasEditorChanges: true })).toEqual({
      processors: STEPS,
      mode: 'hold',
    });
  });

  it('does not use what an editor left behind once it is closed', () => {
    expect(listOf({ editorDraft: DRAFT, hasEditorChanges: true })).toEqual({
      processors: STEPS,
      mode: 'list',
    });
  });
});
