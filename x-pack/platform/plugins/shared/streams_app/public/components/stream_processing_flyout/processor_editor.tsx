/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { isEqual } from 'lodash';
import type {
  CatalogueComponentStatus,
  CatalogueComponentSummary,
  CatalogueMetadata,
  ComponentCatalogue,
  ComponentValidationRequest,
} from '@kbn/streams-schema';
import { useDiscardConfirm } from '../../hooks/use_discard_confirm';
import { BlockDisableOverlay } from '../draggable_steps';
import { describeComponentStatus, type ComponentChecker } from '../../services/component_catalogue';
import { allocateComponentId, type UnitSignal } from '../../services/unit_pipeline';
import type { StepSummary } from '../../services/unit_preview/simulate_results';
import type { DraftProcessor } from '../../services/unit_processing';
import {
  ComponentDefinitionForm,
  SignalPicker,
  toFieldErrors,
  type ComponentReferenceOption,
} from '../component_definition_form';
import { getSignalLabel } from '../streams_layout/destinations/destination_type_config';
import { CheckOutcomeCallout, type CheckOutcome } from './check_outcome_callout';
import { toProcessorHelp } from './processor_help';
import { hasStepResult, ProcessorStepResult } from './processor_step_result';
import {
  deleteProcessorPromptOptions,
  discardProcessorChangesPromptOptions,
} from './prompt_options';
import type { ProcessingStep } from './state_management/processing_flyout_machine';
import { useComponentCheck } from './use_component_check';
import { useProcessorForm } from './use_processor_form';

const STATUS_COLORS: Record<CatalogueComponentStatus, string> = {
  stable: 'success',
  beta: 'hollow',
  experimental: 'warning',
  deprecated: 'danger',
};

const processorLabel = i18n.translate('xpack.streams.processingFlyout.editor.processorLabel', {
  defaultMessage: 'Processor',
});

const signalsLabel = i18n.translate('xpack.streams.processingFlyout.editor.signalsLabel', {
  defaultMessage: 'Signals',
});

/** A status badge worded by the catalogue when it describes statuses, by its value otherwise. */
function StatusBadge({
  status,
  metadata,
}: {
  status: CatalogueComponentStatus;
  metadata: CatalogueMetadata;
}) {
  const described = describeComponentStatus(metadata, status);
  const badge = (
    <EuiBadge color={STATUS_COLORS[status]} data-test-subj="streamsProcessingFlyoutStatusBadge">
      {described?.label ?? status}
    </EuiBadge>
  );
  return described?.description ? (
    <EuiToolTip content={described.description} position="right">
      {badge}
    </EuiToolTip>
  ) : (
    badge
  );
}

const toOption = (
  component: CatalogueComponentSummary,
  metadata: CatalogueMetadata
): EuiComboBoxOptionOption<string> => ({
  label: component.display_name,
  value: component.type,
  append:
    component.status && component.status !== 'stable' ? (
      <StatusBadge status={component.status} metadata={metadata} />
    ) : undefined,
});

interface ProcessorEditorProps {
  catalogue: ComponentCatalogue;
  /** The step being edited; `undefined` when creating a processor. */
  step?: ProcessingStep;
  /** Whether other processing slots also apply the processor being edited. */
  isShared?: boolean;
  telemetry: readonly UnitSignal[];
  componentRefs: readonly ComponentReferenceOption[];
  /** Checks a submitted processor with the configuration service before it commits. */
  checkComponent: ComponentChecker;
  /** Ids used in the unit, so a new processor is checked under the id it would get. */
  componentIds: ReadonlySet<string>;
  /** `unchecked` when the configuration service could not be reached to check the processor. */
  onCommit: (processor: DraftProcessor, options?: { unchecked?: boolean }) => void;
  onCancel: () => void;
  onChange: () => void;
  /**
   * Called with the processor as the form has it whenever that changes, for the preview. It is
   * `undefined` while the form was not changed, or cannot make a processor yet.
   */
  onDraftChange?: (draft: DraftProcessor | undefined) => void;
  /** What the preview says the processor did with the sampled records. */
  result?: StepSummary;
  /** Deletes the step being edited; omitted when creating a processor. */
  onDelete?: () => void;
}

// Its own stacking context, so the overlay covers the form but not the action bar stuck over it.
const formOverlayStyles = css`
  position: relative;
  isolation: isolate;
`;

/** Where a submit that did not commit left something for the user to look at. */
type SubmitFeedbackTarget = 'field' | 'outcome';

// A disabled fieldset also stops keyboard input, which the overlay alone does not.
const disabledFormStyles = css`
  border: 0;
  margin: 0;
  min-width: 0;
  padding: 0;
`;

/** The processor as a unit entry, under the id it has or would be given when the unit is saved. */
const toCheckRequest = (
  { id, type, name, description, supported_telemetry: telemetry, config }: DraftProcessor,
  componentIds: ReadonlySet<string>
): ComponentValidationRequest => ({
  kind: 'processor',
  component: {
    id: id ?? allocateComponentId(type, new Set(componentIds)),
    type,
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    supported_telemetry: [...telemetry],
    ...(config.length > 0 ? { config } : {}),
  },
});

export function ProcessorEditor({
  catalogue,
  step,
  isShared = false,
  telemetry,
  componentRefs,
  checkComponent,
  componentIds,
  onCommit,
  onCancel,
  onChange,
  onDraftChange,
  result: stepResult,
  onDelete,
}: ProcessorEditorProps) {
  const form = useProcessorForm({ catalogue, step, telemetry });
  useEffect(() => {
    if (form.isDirty) {
      onChange();
    }
  }, [form.isDirty, onChange]);
  // A form that was only opened has nothing the list does not have, so it has no draft.
  const draft = form.isDirty ? form.draft : undefined;
  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);
  const { type, component, definition, signals, doesNotFit } = form;
  const check = useComponentCheck(checkComponent);
  const [outcome, setOutcome] = useState<CheckOutcome>();
  // The processor the warnings were about; "Continue anyway" commits exactly that.
  const [warnedProcessor, setWarnedProcessor] = useState<DraftProcessor>();
  const clearOutcome = () => {
    setWarnedProcessor(undefined);
    setOutcome(undefined);
  };
  // An edit takes the service's errors off the fields, but what no field could show has no other
  // place, so it stays until the processor is checked again.
  const clearOutcomeOnEdit = () => {
    setWarnedProcessor(undefined);
    setOutcome((current) =>
      current?.kind === 'rejected' && current.unmatched.length > 0
        ? { ...current, highlightedCount: 0 }
        : undefined
    );
  };

  const { euiTheme } = useEuiTheme();
  const formRef = useRef<HTMLDivElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  // The action bar stays in view on a long form, so what a submit reports may be scrolled out of
  // it. Each submit sets a new object, so a repeated one scrolls again.
  const [feedback, setFeedback] = useState<{ target: SubmitFeedbackTarget }>();
  useEffect(() => {
    if (!feedback) {
      return;
    }
    if (feedback.target === 'outcome') {
      outcomeRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    // Centred, as the bottom of the scroll area is under the action bar.
    formRef.current
      ?.querySelector('[aria-invalid="true"]')
      ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [feedback]);

  // Sticks to the bottom of the flyout body while the editor runs below it. The bottom padding
  // overlaps part of the padding of the block around the editor, so the bar looks the same at
  // rest. It stops short of the block's edge, or the background would cover its border.
  const actionBarStyles = css`
    position: sticky;
    bottom: 0;
    margin-top: ${euiTheme.size.m};
    margin-bottom: -${euiTheme.size.s};
    padding: ${euiTheme.size.m} 0 ${euiTheme.size.s};
    border-top: ${euiTheme.border.thin};
    background-color: ${euiTheme.colors.backgroundBasePlain};
  `;
  // Keeps the outcome clear of the action bar when it is scrolled to the bottom of the view.
  const outcomeStyles = css`
    scroll-margin-bottom: ${euiTheme.size.xxxxl};
  `;

  const confirmCancel = useDiscardConfirm(onCancel, {
    enabled: form.isDirty,
    ...discardProcessorChangesPromptOptions,
  });
  const confirmDelete = useDiscardConfirm(() => onDelete?.(), deleteProcessorPromptOptions);
  // The check stops first, so it cannot commit the processor while the prompt is open.
  const handleCancel = () => {
    check.stop();
    confirmCancel();
  };
  const handleDelete = () => {
    check.stop();
    confirmDelete();
  };

  const options = useMemo(
    () => form.processors.map((processor) => toOption(processor, catalogue.metadata)),
    [form.processors, catalogue.metadata]
  );
  const [isSelectionCleared, setIsSelectionCleared] = useState(false);
  const selectedOptions = isSelectionCleared ? [] : options.filter(({ value }) => value === type);

  const submit = async () => {
    if (check.isChecking) {
      return;
    }
    const processor = form.validate();
    if (!processor) {
      setFeedback({ target: 'field' });
      return;
    }
    setOutcome(undefined);
    setWarnedProcessor(undefined);
    // A processor saved as it was opened was already checked when it was last committed, and the
    // unit save checks everything again, so no round trip is spent on it.
    if (step && isEqual(processor, step.processor)) {
      onCommit(processor);
      return;
    }
    const result = await check.run(toCheckRequest(processor, componentIds));
    if (!result) {
      return;
    }

    switch (result.status) {
      case 'valid':
        // Warnings do not block, but the user sees them before the processor is committed.
        if (result.diagnostics.length > 0) {
          setWarnedProcessor(processor);
          setOutcome({ kind: 'warned', diagnostics: result.diagnostics });
          setFeedback({ target: 'outcome' });
          return;
        }
        onCommit(processor);
        return;
      case 'unchecked':
        onCommit(processor, { unchecked: true });
        return;
      case 'invalid': {
        // Diagnostics that point at a field show on it; editing the field clears them again.
        const { errors, unmatched } = toFieldErrors(
          result.diagnostics,
          processor.config,
          new Set(definition?.fields.map(({ name }) => name))
        );
        form.addErrors(errors);
        setOutcome({ kind: 'rejected', unmatched, highlightedCount: Object.keys(errors).length });
        setFeedback({ target: 'outcome' });
        return;
      }
      case 'failed':
        setOutcome({ kind: 'failed', message: result.message });
        setFeedback({ target: 'outcome' });
        return;
    }
  };

  const isNew = step === undefined;
  const title = (
    definition?.display_name ??
    component?.display_name ??
    processorLabel
  ).toUpperCase();

  return (
    <div data-test-subj="streamsProcessingFlyoutEditor">
      <EuiFlexGroup gutterSize="s" direction="column">
        <strong>{title}</strong>
        <EuiFlexItem>
          {isShared ? (
            <>
              <KbnWarningCallout
                size="s"
                title={i18n.translate('xpack.streams.processingFlyout.editor.sharedTitle', {
                  defaultMessage: 'This processor is also used by other processing nodes',
                })}
                text={i18n.translate('xpack.streams.processingFlyout.editor.sharedBody', {
                  defaultMessage: 'Changes to it apply everywhere it is used.',
                })}
                data-test-subj="streamsProcessingFlyoutSharedProcessor"
              />
              <EuiSpacer size="m" />
            </>
          ) : null}
          <div ref={formRef} css={formOverlayStyles}>
            {check.isChecking ? <BlockDisableOverlay /> : null}
            <fieldset disabled={check.isChecking} css={disabledFormStyles}>
              <EuiForm fullWidth>
                <EuiFormRow fullWidth label={processorLabel} helpText={toProcessorHelp(definition)}>
                  <EuiComboBox
                    aria-label={processorLabel}
                    fullWidth
                    compressed
                    isDisabled={!isNew}
                    singleSelection={{ asPlainText: true }}
                    options={options}
                    selectedOptions={selectedOptions}
                    onChange={([selected]) => {
                      setIsSelectionCleared(selected?.value === undefined);
                      if (selected?.value !== undefined && selected.value !== type) {
                        clearOutcome();
                        form.changeType(selected.value);
                      }
                    }}
                    placeholder={i18n.translate(
                      'xpack.streams.processingFlyout.editor.processorPlaceholder',
                      { defaultMessage: 'Select a processor' }
                    )}
                    data-test-subj="streamsProcessingFlyoutProcessorType"
                  />
                </EuiFormRow>
                <EuiSpacer size="m" />
                {type && !definition ? (
                  <KbnWarningCallout
                    announceOnMount
                    size="s"
                    title={i18n.translate(
                      'xpack.streams.processingFlyout.editor.unknownTypeTitle',
                      {
                        defaultMessage: 'This processor type is not available to configure here',
                      }
                    )}
                    data-test-subj="streamsProcessingFlyoutUnknownType"
                    text={i18n.translate('xpack.streams.processingFlyout.editor.unknownTypeBody', {
                      defaultMessage:
                        'Its configuration is kept as it is. Edit it in the YAML configuration instead.',
                    })}
                  />
                ) : null}
                {definition && doesNotFit ? (
                  <KbnWarningCallout
                    announceOnMount
                    size="s"
                    title={i18n.translate(
                      'xpack.streams.processingFlyout.editor.noTelemetryTitle',
                      {
                        defaultMessage: '{processor} does not support the signals that flow here',
                        values: { processor: definition.display_name },
                      }
                    )}
                  />
                ) : null}
                {definition && form.canChooseSignals ? (
                  <>
                    <SignalPicker
                      label={signalsLabel}
                      helpText={
                        definition.max_selected_telemetry !== undefined
                          ? i18n.translate(
                              'xpack.streams.processingFlyout.editor.signalsLimitHelp',
                              {
                                defaultMessage:
                                  'Choose up to {limit, plural, one {# signal} other {# signals}} for this processor to apply to.',
                                values: { limit: definition.max_selected_telemetry },
                              }
                            )
                          : i18n.translate('xpack.streams.processingFlyout.editor.signalsHelp', {
                              defaultMessage: 'The signals this processor applies to.',
                            })
                      }
                      options={form.signalOptions}
                      selected={signals}
                      error={form.signalsError}
                      onChange={(next) => {
                        clearOutcomeOnEdit();
                        form.setSignals(
                          form.signalOptions.filter((signal) => next.includes(signal))
                        );
                      }}
                      dataTestSubj="streamsProcessingFlyoutEditorSignals"
                    />
                    <EuiSpacer size="m" />
                  </>
                ) : null}
                {definition?.telemetry_selection === 'fixed' && !doesNotFit ? (
                  <>
                    <EuiText
                      size="xs"
                      color="subdued"
                      data-test-subj="streamsProcessingFlyoutFixedSignals"
                    >
                      {i18n.translate('xpack.streams.processingFlyout.editor.fixedSignals', {
                        defaultMessage: 'Applies to every signal it supports: {signals}.',
                        values: { signals: signals.map(getSignalLabel).join(', ') },
                      })}
                    </EuiText>
                    <EuiSpacer size="m" />
                  </>
                ) : null}
                {definition && !doesNotFit ? (
                  <ComponentDefinitionForm
                    definition={definition}
                    metadata={catalogue.metadata}
                    telemetry={signals}
                    values={form.values}
                    errors={form.errors}
                    componentRefs={componentRefs}
                    onChange={(values) => {
                      clearOutcomeOnEdit();
                      form.setValues(values);
                    }}
                    onUnparsedInputChange={form.setHasUnparsedInput}
                  />
                ) : null}
              </EuiForm>
            </fieldset>
          </div>
          <div ref={outcomeRef} css={outcomeStyles}>
            <CheckOutcomeCallout
              outcome={outcome}
              onCommitAnyway={() => {
                if (warnedProcessor) {
                  onCommit(warnedProcessor);
                }
              }}
            />
          </div>
          {hasStepResult(stepResult) ? (
            <>
              <EuiSpacer size="m" />
              <ProcessorStepResult result={stepResult} />
            </>
          ) : null}
          <EuiFlexGroup
            justifyContent="spaceBetween"
            alignItems="center"
            responsive={false}
            css={actionBarStyles}
            data-test-subj="streamsProcessingFlyoutEditorActions"
          >
            <EuiFlexItem grow={false}>
              {onDelete ? (
                <EuiButton
                  size="s"
                  color="danger"
                  onClick={handleDelete}
                  data-test-subj="streamsProcessingFlyoutEditorDelete"
                >
                  {i18n.translate('xpack.streams.processingFlyout.editor.delete', {
                    defaultMessage: 'Delete processor',
                  })}
                </EuiButton>
              ) : null}
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="s"
                    onClick={handleCancel}
                    data-test-subj="streamsProcessingFlyoutEditorCancel"
                  >
                    {i18n.translate('xpack.streams.processingFlyout.editor.cancel', {
                      defaultMessage: 'Cancel',
                    })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    size="s"
                    fill
                    isLoading={check.isChecking}
                    isDisabled={!form.canSubmit || check.isChecking}
                    onClick={submit}
                    data-test-subj="streamsProcessingFlyoutEditorSubmit"
                  >
                    {isNew
                      ? i18n.translate('xpack.streams.processingFlyout.editor.create', {
                          defaultMessage: 'Create',
                        })
                      : i18n.translate('xpack.streams.processingFlyout.editor.update', {
                          defaultMessage: 'Update',
                        })}
                  </EuiButton>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
}
