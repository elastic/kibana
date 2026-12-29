/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useSelector } from '@xstate/react';
import { useMemo } from 'react';
import type { ProcessingFlyoutActorRef } from '../state_management/processing_flyout_machine';
import { toSimulatedList } from './simulated_list';
import { useUnitPreview, type UnitPreviewState } from './use_unit_preview';

type UnitPreviewOptions = Parameters<typeof useUnitPreview>[0];

/**
 * The preview of a processing flyout: the samples of its node, and what the processors of the
 * flyout do with them, with the processor that is open in the editor as the editor has it. The
 * records are shown as they leave the processor that is selected in the flyout, if one is.
 */
export const useFlyoutPreview = ({
  flyoutRef,
  ...options
}: Omit<UnitPreviewOptions, 'processors' | 'mode' | 'outputAtKey'> & {
  flyoutRef: ProcessingFlyoutActorRef;
}): UnitPreviewState => {
  const steps = useSelector(flyoutRef, (state) => state.context.steps);
  const isEditing = useSelector(flyoutRef, (state) => state.matches('editing'));
  const editingKey = useSelector(flyoutRef, (state) => state.context.editingKey);
  const createPosition = useSelector(flyoutRef, (state) => state.context.createPosition);
  const editorDraft = useSelector(flyoutRef, (state) => state.context.editorDraft);
  const hasEditorChanges = useSelector(flyoutRef, (state) => state.context.hasEditorChanges);
  const selectedKey = useSelector(flyoutRef, (state) => state.context.selectedKey);

  const { processors, mode } = useMemo(
    () =>
      toSimulatedList({
        steps,
        isEditing,
        editingKey,
        createPosition,
        editorDraft,
        hasEditorChanges,
      }),
    [steps, isEditing, editingKey, createPosition, editorDraft, hasEditorChanges]
  );

  return useUnitPreview({ ...options, processors, mode, outputAtKey: selectedKey });
};
