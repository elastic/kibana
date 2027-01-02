/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiPanel, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { ComponentCatalogue } from '@kbn/streams-schema';
import { getDefinition, type ComponentChecker } from '../../services/component_catalogue';
import { SLOT_POSITION } from '../../services/unit_graph';
import type { UnitSignal } from '../../services/unit_pipeline';
import type { StepSummary } from '../../services/unit_preview/simulate_results';
import { EDITOR_DRAFT_KEY } from '../../services/unit_preview/simulate_target';
import type { DraftProcessor } from '../../services/unit_processing';
import type { ComponentReferenceOption } from '../component_definition_form';
import {
  BlockDisableOverlay,
  DraggableStepWrapper,
  useListReorderMonitor,
} from '../draggable_steps';
import { CreateProcessorButton } from './create_processor_button';
import { ProcessorCard } from './processor_card';
import { ProcessorEditor } from './processor_editor';
import type { ProcessingDiagnostic } from '../../services/unit_diagnostics';
import type {
  ProcessingStep,
  ProcessingStepPosition,
} from './state_management/processing_flyout_machine';

function ProcessorBlock({
  isUnderEdit,
  isSelected = false,
  isCovered,
  dataTestSubj,
  children,
}: {
  isUnderEdit: boolean;
  /** The preview shows the output of the processor in the block. */
  isSelected?: boolean;
  isCovered: boolean;
  dataTestSubj: string;
  children: React.ReactNode;
}) {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiPanel
      hasShadow={false}
      color={isUnderEdit ? 'plain' : 'subdued'}
      css={
        isUnderEdit
          ? css`
              position: relative;
              border: 1px solid ${euiTheme.colors.borderStrongPrimary};
              box-sizing: border-box;
              padding: ${euiTheme.size.m};
            `
          : css`
              position: relative;
              border: ${euiTheme.border.thin};
              ${isSelected ? `border-color: ${euiTheme.colors.borderStrongPrimary};` : ''}
              border-radius: ${euiTheme.size.s};
              padding: ${euiTheme.size.m};
            `
      }
      data-test-subj={dataTestSubj}
      data-selected={isSelected || undefined}
    >
      {isCovered ? <BlockDisableOverlay /> : null}
      {children}
    </EuiPanel>
  );
}

interface ProcessorListProps {
  catalogue: ComponentCatalogue;
  steps: readonly ProcessingStep[];
  editingKey?: string;
  isEditing: boolean;
  /** Where the editor for a processor being created is shown. */
  newStepPosition: ProcessingStepPosition;
  editable: boolean;
  telemetry: readonly UnitSignal[];
  diagnostics: readonly ProcessingDiagnostic[];
  /** What the preview says each processor did with the sampled records, by step key. */
  results?: Readonly<Record<string, StepSummary>>;
  /** Key of the step whose output the preview shows. */
  selectedKey?: string;
  /** Ids of processors that other processing slots also apply. */
  sharedProcessorIds: ReadonlySet<string>;
  componentRefs: readonly ComponentReferenceOption[];
  /** Checks a processor the editor submits before it commits. */
  checkComponent: ComponentChecker;
  /** Ids used in the unit, for checking a new processor under the id it would get. */
  componentIds: ReadonlySet<string>;
  onCreate: () => void;
  onEdit: (key: string) => void;
  onDelete: (key: string) => void;
  onDuplicate: (key: string) => void;
  onMove: (from: number, to: number) => void;
  onCommit: (processor: DraftProcessor, options?: { unchecked?: boolean }) => void;
  onCancel: () => void;
  onChange: () => void;
  /** Called with the processor as the editor has it, for the preview. */
  onDraftChange?: (draft: DraftProcessor | undefined) => void;
  /** Selects the step whose output the preview shows. Without it the cards offer no selection. */
  onSelect?: (key: string) => void;
}

/** The processing steps in order, reordered by dragging like the processing tab's steps. */
export function ProcessorList({
  catalogue,
  steps,
  editingKey,
  isEditing,
  newStepPosition,
  editable,
  telemetry,
  diagnostics,
  results,
  selectedKey,
  sharedProcessorIds,
  componentRefs,
  checkComponent,
  componentIds,
  onCreate,
  onEdit,
  onDelete,
  onDuplicate,
  onMove,
  onCommit,
  onCancel,
  onChange,
  onDraftChange,
  onSelect,
}: ProcessorListProps) {
  const keys = useMemo(() => steps.map(({ key }) => key), [steps]);
  useListReorderMonitor(keys, onMove);

  const isCreating = isEditing && !steps.some(({ key }) => key === editingKey);
  const isDragEnabled = editable && !isEditing && steps.length > 1;
  const newStepEditor = isCreating ? (
    <EuiFlexItem grow={false}>
      <ProcessorBlock isUnderEdit isCovered={false} dataTestSubj="streamsProcessingFlyoutNewStep">
        <ProcessorEditor
          catalogue={catalogue}
          telemetry={telemetry}
          componentRefs={componentRefs}
          checkComponent={checkComponent}
          componentIds={componentIds}
          onCommit={onCommit}
          onCancel={onCancel}
          onChange={onChange}
          onDraftChange={onDraftChange}
          result={results?.[EDITOR_DRAFT_KEY]}
        />
      </ProcessorBlock>
    </EuiFlexItem>
  ) : null;

  return (
    <EuiFlexGroup direction="column" gutterSize="s" data-test-subj="streamsProcessingFlyoutSteps">
      {newStepPosition === SLOT_POSITION.start ? newStepEditor : null}
      {steps.map((step, index) => {
        const isUnderEdit = isEditing && step.key === editingKey;
        const definition = getDefinition(catalogue, 'processor', step.processor.type);
        const displayName = definition?.display_name ?? step.processor.type;
        return (
          <EuiFlexItem key={step.key} grow={false}>
            <DraggableStepWrapper
              stepId={step.key}
              index={index}
              level={0}
              isBlocked
              isDragEnabled={isDragEnabled}
            >
              <ProcessorBlock
                isUnderEdit={isUnderEdit}
                isSelected={step.key === selectedKey}
                isCovered={isEditing && !isUnderEdit}
                dataTestSubj={`streamsProcessingFlyoutStep-${index}`}
              >
                {isUnderEdit ? (
                  <ProcessorEditor
                    catalogue={catalogue}
                    step={step}
                    isShared={
                      step.processor.id !== undefined && sharedProcessorIds.has(step.processor.id)
                    }
                    telemetry={telemetry}
                    componentRefs={componentRefs}
                    checkComponent={checkComponent}
                    componentIds={componentIds}
                    onCommit={onCommit}
                    onCancel={onCancel}
                    onChange={onChange}
                    onDraftChange={onDraftChange}
                    result={results?.[step.key]}
                    onDelete={() => onDelete(step.key)}
                  />
                ) : (
                  <ProcessorCard
                    step={step}
                    displayName={displayName}
                    diagnostics={
                      step.status === 'saved'
                        ? diagnostics.filter(({ processorId }) => step.processor.id === processorId)
                        : []
                    }
                    result={results?.[step.key]}
                    editable={editable && !isEditing}
                    hasEditableDefinition={definition !== undefined}
                    isFirst={index === 0}
                    isLast={index === steps.length - 1}
                    isSelected={step.key === selectedKey}
                    onSelect={onSelect ? () => onSelect(step.key) : undefined}
                    onEdit={() => onEdit(step.key)}
                    onDelete={() => onDelete(step.key)}
                    onDuplicate={() => onDuplicate(step.key)}
                    onMoveUp={() => onMove(index, index - 1)}
                    onMoveDown={() => onMove(index, index + 1)}
                  />
                )}
              </ProcessorBlock>
            </DraggableStepWrapper>
          </EuiFlexItem>
        );
      })}
      {newStepPosition === SLOT_POSITION.end ? newStepEditor : null}
      <EuiFlexItem grow={false}>
        <EuiFlexGroup justifyContent="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <CreateProcessorButton
              isDisabled={!editable || isEditing}
              onClick={onCreate}
              dataTestSubj="streamsProcessingFlyoutAddProcessor"
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
