/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlotPosition } from '../../../services/unit_graph';
import {
  mergeEditorDraft,
  type KeyedProcessor,
} from '../../../services/unit_preview/simulate_target';
import type { DraftProcessor } from '../../../services/unit_processing';
import { SIMULATE_MODE, type SimulateMode } from './state_management/unit_simulate_machine';

/**
 * The processors the preview simulates for a flyout, and how:
 * - with a draft in the editor, the list with that draft in its place, after the user pauses;
 * - with an editor that was changed and has no draft, nothing new: the last result stays;
 * - otherwise the list as it is, at once. Deleting, duplicating and moving change the list.
 */
export const toSimulatedList = ({
  steps,
  isEditing,
  editingKey,
  createPosition,
  editorDraft,
  hasEditorChanges,
}: {
  steps: readonly KeyedProcessor[];
  isEditing: boolean;
  editingKey?: string;
  createPosition: SlotPosition;
  editorDraft?: DraftProcessor;
  hasEditorChanges: boolean;
}): { processors: readonly KeyedProcessor[]; mode: SimulateMode } => {
  if (isEditing && editorDraft) {
    return {
      processors: mergeEditorDraft(steps, { editingKey, createPosition, draft: editorDraft }),
      mode: SIMULATE_MODE.draft,
    };
  }
  return {
    processors: steps,
    mode: isEditing && hasEditorChanges ? SIMULATE_MODE.hold : SIMULATE_MODE.list,
  };
};
