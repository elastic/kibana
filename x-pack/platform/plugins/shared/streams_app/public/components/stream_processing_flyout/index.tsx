/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiLoadingSpinner,
  EuiResizableContainer,
  EuiSpacer,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
  useIsWithinMaxBreakpoint,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useSelector } from '@xstate/react';
import {
  SUPPORTED_COMPONENT_CATALOGUE_SCHEMA_VERSIONS,
  isDiscardDestination,
} from '@kbn/streams-schema';
import { useDiscardConfirm } from '../../hooks/use_discard_confirm';
import { useKibana } from '../../hooks/use_kibana';
import { createComponentChecker, useComponentCatalogue } from '../../services/component_catalogue';
import { isolateSourceLine } from '../../services/unit_connections';
import { usedComponentIds } from '../../services/unit_pipeline';
import { getSharedProcessorIds, type DraftProcessor } from '../../services/unit_processing';
import type { ComponentReferenceOption } from '../component_definition_form';
import {
  useCanvasEvents,
  useCanvasPersistedUnit,
  useCanvasUnitDefinition,
  type CanvasProcessingFlyout,
} from '../stream_management/data_management/stream_detail_canvas/state_management';
import { NoProcessorsPrompt } from './empty_states';
import { ProcessorList } from './processor_list';
import {
  deleteAllProcessorsPromptOptions,
  discardProcessingChangesPromptOptions,
} from './prompt_options';
import { ApplyToMapButton } from './apply_to_map_button';
import { PREVIEW_FAILURE_KIND } from '../../services/unit_preview_client/preview_failure';
import type { UnitPreviewClient } from '../../services/unit_preview_client/types';
import { SamplePreviewPane } from './preview/sample_preview_pane';
import {
  PREVIEW_CALL,
  type UnitPreviewSession,
} from './preview/state_management/unit_preview_session';
import { WithUnitPreview } from './preview/unit_preview_client_provider';
import { useFlyoutPreview } from './preview/use_flyout_preview';

const deleteAllLabel = i18n.translate('xpack.streams.processingFlyout.deleteAll', {
  defaultMessage: 'Delete all processors',
});

const noop = () => {};

// The widths of the design: the processors start at a fixed column and the preview takes the
// rest. The separator between them can be dragged, down to the least width of each side.
const FLYOUT_MAX_WIDTH = 1200;
const PROCESSOR_PANE_WIDTH = 500;
const PROCESSOR_PANE_MIN_WIDTH = 300;
const PREVIEW_PANE_MIN_WIDTH = 300;
// The share of the processors when the width of the flyout cannot be measured.
const PROCESSOR_PANE_DEFAULT_SHARE = (PROCESSOR_PANE_WIDTH / FLYOUT_MAX_WIDTH) * 100;

/**
 * The share of the body the processors start with, in percent: their width in the design, less
 * when the preview would get under its least width, and never under their own.
 */
const getProcessorPaneShare = (bodyWidth: number): number => {
  if (bodyWidth <= 0) {
    return PROCESSOR_PANE_DEFAULT_SHARE;
  }
  const width = Math.max(
    PROCESSOR_PANE_MIN_WIDTH,
    Math.min(PROCESSOR_PANE_WIDTH, bodyWidth - PREVIEW_PANE_MIN_WIDTH)
  );
  return Math.min(100, (width / bodyWidth) * 100);
};
// The height the preview keeps when the two columns stack on a narrow screen.
const STACKED_PREVIEW_MIN_HEIGHT = 480;

const closeLabel = i18n.translate('xpack.streams.processingFlyout.close', {
  defaultMessage: 'Close',
});

interface ProcessingFlyoutProps {
  flyout: CanvasProcessingFlyout;
  /** Lists the processors without editing, for users without the V2 manage privilege. */
  readOnly?: boolean;
}

export function ProcessingFlyout(props: ProcessingFlyoutProps) {
  return (
    <WithUnitPreview>
      {({ client, session }) => (
        <ProcessingFlyoutContent {...props} previewClient={client} previewSession={session} />
      )}
    </WithUnitPreview>
  );
}

function ProcessingFlyoutContent({
  flyout,
  readOnly = false,
  previewClient,
  previewSession,
}: ProcessingFlyoutProps & {
  previewClient: UnitPreviewClient;
  previewSession: UnitPreviewSession;
}) {
  const { euiTheme } = useEuiTheme();
  // Without a preview service the flyout is the list of processors alone, at the width it had.
  // TODO: remove once `xpack.streams.preview.url` is set everywhere. The first sample of a page
  // finds out (a 503) and the session remembers it, so later flyouts open without the preview.
  const [hasPreview, setHasPreview] = useState(
    () =>
      previewSession.getStopped(PREVIEW_CALL.sample)?.kind !== PREVIEW_FAILURE_KIND.notConfigured
  );
  const hidePreview = useCallback(() => setHasPreview(false), []);
  const isNarrow = useIsWithinMaxBreakpoint('m');
  const isStacked = isNarrow || !hasPreview;
  // The panels take their first size in percent, so the width of the body is read before they
  // are drawn.
  const [bodyWidth, setBodyWidth] = useState<number>();
  const measureBody = useCallback((body: HTMLDivElement | null) => {
    if (body) {
      setBodyWidth(body.getBoundingClientRect().width);
    }
  }, []);
  const headerId = useGeneratedHtmlId();
  const { closeProcessingFlyout } = useCanvasEvents();
  const unit = useCanvasUnitDefinition();
  const savedUnit = useCanvasPersistedUnit();
  const { catalogue, editableCatalogue, unsupportedVersion, stale, loading, error, refresh } =
    useComponentCatalogue();

  const { ref } = flyout;
  const steps = useSelector(ref, (state) => state.context.steps);
  const editingKey = useSelector(ref, (state) => state.context.editingKey);
  const isEditing = useSelector(ref, (state) => state.matches('editing'));
  const createPosition = useSelector(ref, (state) => state.context.createPosition);
  const isSaving = useSelector(ref, (state) => state.matches('saving'));
  const hasChanges = useSelector(ref, (state) => state.context.hasChanges);
  const hasEditorChanges = useSelector(ref, (state) => state.context.hasEditorChanges);
  const selectedKey = useSelector(ref, (state) => state.context.selectedKey);
  const editable = useSelector(ref, (state) => state.context.editable);
  const telemetry = useSelector(ref, (state) => state.context.telemetry);
  const diagnostics = useSelector(ref, (state) => state.context.diagnostics);
  const saveError = useSelector(ref, (state) => state.context.saveError);
  const validationSkipped = useSelector(ref, (state) => state.context.validationSkipped);

  const {
    dependencies: {
      start: {
        streams: { streamsRepositoryClient },
      },
    },
  } = useKibana();
  const checkComponent = useMemo(
    () => createComponentChecker({ streamsRepositoryClient }),
    [streamsRepositoryClient]
  );
  const componentIds = useMemo(
    () => new Set([...usedComponentIds(unit), ...usedComponentIds(savedUnit)]),
    [unit, savedUnit]
  );
  // A line that shares its pipeline with other lines gets a pipeline of its own when processing
  // is applied. Until then that pipeline is not in the staged unit, so the preview samples the
  // unit as applying would make it, which is the one the slot of the flyout points into.
  const { line, slot } = flyout;
  const previewUnit = useMemo(() => {
    if (!line) {
      return unit;
    }
    const isolated = isolateSourceLine(
      unit,
      line.sourceId,
      line.destinationId,
      usedComponentIds(savedUnit)
    );
    return isolated?.pipelineId === slot.pipelineId ? isolated.unit : unit;
  }, [unit, savedUnit, line, slot]);
  // A new processor gets the id that applying the list to the map would give it.
  const reservedIds = useMemo(() => usedComponentIds(savedUnit), [savedUnit]);
  const preview = useFlyoutPreview({
    flyoutRef: ref,
    client: previewClient,
    session: previewSession,
    unit: previewUnit,
    slot,
    readOnly,
    reservedIds,
    onNotConfigured: hidePreview,
  });

  const isCatalogueUnsupported = unsupportedVersion !== undefined;
  const canEdit = editable && !isCatalogueUnsupported && !readOnly;
  // Steps are still listed from an unsupported catalogue, but nothing in it is interpreted, so the
  // list falls back to raw types for display names.
  const listCatalogue = useMemo(
    () =>
      editableCatalogue ??
      (catalogue ? { ...catalogue, components: [], definitions: [] } : undefined),
    [catalogue, editableCatalogue]
  );

  // A flyout opened to add a processor cannot add one from a catalogue this Kibana cannot read.
  useEffect(() => {
    if ((isCatalogueUnsupported || readOnly) && isEditing) {
      ref.send({ type: 'step.cancel' });
    }
  }, [isCatalogueUnsupported, isEditing, readOnly, ref]);

  const componentRefs = useMemo<ComponentReferenceOption[]>(
    () => [
      ...(unit.unit.processors ?? []).map(({ id }) => ({ id, kind: 'processor' as const })),
      ...unit.unit.destinations
        .filter((destination) => !isDiscardDestination(destination))
        .map(({ id }) => ({ id, kind: 'destination' as const })),
    ],
    [unit]
  );
  const sharedProcessorIds = useMemo(
    () => getSharedProcessorIds(unit, flyout.slot),
    [unit, flyout.slot]
  );

  const createStep = useCallback(() => ref.send({ type: 'step.create' }), [ref]);
  const editStep = useCallback((key: string) => ref.send({ type: 'step.edit', key }), [ref]);
  const deleteStep = useCallback((key: string) => ref.send({ type: 'step.delete', key }), [ref]);
  const duplicateStep = useCallback(
    (key: string) => ref.send({ type: 'step.duplicate', key }),
    [ref]
  );
  const moveStep = useCallback(
    (from: number, to: number) => ref.send({ type: 'step.reorder', from, to }),
    [ref]
  );
  const commitStep = useCallback(
    (processor: DraftProcessor, options?: { unchecked?: boolean }) =>
      ref.send({ type: 'step.commit', processor, unchecked: options?.unchecked }),
    [ref]
  );
  const cancelStep = useCallback(() => ref.send({ type: 'step.cancel' }), [ref]);
  const changeStep = useCallback(() => ref.send({ type: 'step.change' }), [ref]);
  const selectStep = useCallback((key: string) => ref.send({ type: 'step.select', key }), [ref]);
  const draftStep = useCallback(
    (draft: DraftProcessor | undefined) => ref.send({ type: 'step.draft', draft }),
    [ref]
  );

  const confirmClose = useDiscardConfirm(closeProcessingFlyout, {
    enabled: hasChanges || hasEditorChanges,
    ...discardProcessingChangesPromptOptions,
  });
  const requestClose = isSaving ? noop : confirmClose;
  const requestDeleteAll = useDiscardConfirm(
    () => ref.send({ type: 'step.deleteAll' }),
    deleteAllProcessorsPromptOptions
  );

  // The output of a processor is only there to look at with a preview that can simulate.
  const canSelectStep =
    hasPreview && preview.canSample && preview.simulate.sessionStopped === undefined;

  const renderProcessors = () => {
    if (loading && !listCatalogue) {
      return <EuiLoadingSpinner size="l" data-test-subj="streamsProcessingFlyoutLoading" />;
    }
    if (!listCatalogue) {
      return (
        <KbnDangerCallout
          announceOnMount
          title={i18n.translate('xpack.streams.processingFlyout.catalogueErrorTitle', {
            defaultMessage: 'Unable to load the available processors',
          })}
          text={error?.message}
          actionProps={{
            primary: {
              children: i18n.translate('xpack.streams.processingFlyout.catalogueRetry', {
                defaultMessage: 'Try again',
              }),
              onClick: refresh,
            },
          }}
        />
      );
    }
    if (steps.length === 0 && !isEditing) {
      return <NoProcessorsPrompt canAdd={canEdit} onAddProcessor={createStep} />;
    }
    return (
      <ProcessorList
        catalogue={listCatalogue}
        steps={steps}
        editingKey={editingKey}
        isEditing={isEditing}
        newStepPosition={createPosition}
        editable={canEdit && !isSaving}
        telemetry={telemetry}
        diagnostics={diagnostics}
        results={preview.simulate.result?.stepsByKey}
        selectedKey={canSelectStep ? selectedKey : undefined}
        sharedProcessorIds={sharedProcessorIds}
        componentRefs={componentRefs}
        checkComponent={checkComponent}
        componentIds={componentIds}
        onCreate={createStep}
        onEdit={editStep}
        onDelete={deleteStep}
        onDuplicate={duplicateStep}
        onMove={moveStep}
        onCommit={commitStep}
        onCancel={cancelStep}
        onChange={changeStep}
        onDraftChange={draftStep}
        onSelect={canSelectStep ? selectStep : undefined}
      />
    );
  };

  const processors = (
    <>
      {!editable ? (
        <>
          <KbnInfoCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.streams.processingFlyout.readOnlyCallout', {
              defaultMessage:
                'This processing uses telemetry-specific processor lists. Edit it in the YAML configuration.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      ) : null}
      {stale && listCatalogue ? (
        <>
          <KbnWarningCallout
            size="s"
            title={i18n.translate('xpack.streams.processingFlyout.staleCatalogueTitle', {
              defaultMessage: 'The list of available processors may be out of date',
            })}
            text={i18n.translate('xpack.streams.processingFlyout.staleCatalogueText', {
              defaultMessage:
                'The configuration service could not be reached, so this is the last list Kibana received.',
            })}
            actionProps={{
              primary: {
                children: i18n.translate('xpack.streams.processingFlyout.staleCatalogueRetry', {
                  defaultMessage: 'Try again',
                }),
                onClick: refresh,
              },
            }}
            data-test-subj="streamsProcessingFlyoutStaleCatalogue"
          />
          <EuiSpacer size="m" />
        </>
      ) : null}
      {unsupportedVersion !== undefined ? (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.streams.processingFlyout.unsupportedCatalogueTitle', {
              defaultMessage: 'This version of Kibana cannot edit this processing',
            })}
            text={i18n.translate('xpack.streams.processingFlyout.unsupportedCatalogueText', {
              defaultMessage:
                'The configuration service describes processors in catalogue version {version}, and this Kibana supports {supported}. You can still view the processors, or edit them in the YAML configuration.',
              values: {
                version: unsupportedVersion,
                supported: SUPPORTED_COMPONENT_CATALOGUE_SCHEMA_VERSIONS.join(', '),
              },
            })}
            data-test-subj="streamsProcessingFlyoutUnsupportedCatalogue"
          />
          <EuiSpacer size="m" />
        </>
      ) : null}
      {saveError ? (
        <>
          <KbnDangerCallout
            announceOnMount
            title={i18n.translate('xpack.streams.processingFlyout.applyErrorTitle', {
              defaultMessage: 'Unable to apply processing to the map',
            })}
            data-test-subj="streamsProcessingFlyoutSaveError"
            text={saveError}
          />
          <EuiSpacer size="m" />
        </>
      ) : null}
      {validationSkipped ? (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.streams.processingFlyout.validationSkippedTitle', {
              defaultMessage: 'Some processors could not be checked',
            })}
            text={i18n.translate('xpack.streams.processingFlyout.validationSkippedText', {
              defaultMessage:
                'The configuration service could not be reached. Your changes will be validated when you save the map.',
            })}
            data-test-subj="streamsProcessingFlyoutValidationSkipped"
          />
          <EuiSpacer size="m" />
        </>
      ) : null}
      {renderProcessors()}
    </>
  );
  const previewPane = <SamplePreviewPane preview={preview} />;

  return (
    <EuiFlyout
      size={hasPreview ? 'l' : 'm'}
      maxWidth={hasPreview ? FLYOUT_MAX_WIDTH : undefined}
      aria-labelledby={headerId}
      onClose={requestClose}
      data-test-subj="streamsProcessingFlyout"
      paddingSize="none"
      hideCloseButton
    >
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup
          alignItems="center"
          gutterSize="s"
          responsive={false}
          css={css`
            padding: ${euiTheme.size.m} ${euiTheme.size.l};
          `}
        >
          <EuiFlexItem grow={false}>
            <EuiTitle size="s" data-test-subj="streamsCanvasFlyoutTitle">
              <h1 id={headerId}>
                {i18n.translate('xpack.streams.processingFlyout.title', {
                  defaultMessage: 'Processing',
                })}
              </h1>
            </EuiTitle>
          </EuiFlexItem>
          {!canEdit ? (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">
                {i18n.translate('xpack.streams.processingFlyout.readOnlyBadge', {
                  defaultMessage: 'Read only',
                })}
              </EuiBadge>
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem />
          {canEdit && steps.length > 0 ? (
            <EuiFlexItem grow={false}>
              <EuiToolTip content={deleteAllLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="trash"
                  color="danger"
                  aria-label={deleteAllLabel}
                  isDisabled={isSaving}
                  onClick={requestDeleteAll}
                  data-test-subj="streamsProcessingFlyoutDeleteAll"
                />
              </EuiToolTip>
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false}>
            <EuiToolTip content={closeLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="cross"
                color="text"
                aria-label={closeLabel}
                isDisabled={isSaving}
                onClick={requestClose}
                data-test-subj="streamsProcessingFlyoutClose"
              />
            </EuiToolTip>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      <div
        ref={measureBody}
        css={css`
          display: flex;
          flex: 1 1 auto;
          flex-direction: ${isStacked ? 'column' : 'row'};
          min-height: 0;
          overflow-y: ${isStacked ? 'auto' : 'hidden'};
        `}
        data-test-subj="streamsProcessingFlyoutBody"
      >
        {isStacked ? (
          <>
            <div
              css={css`
                padding: ${euiTheme.size.l};
              `}
              data-test-subj="streamsProcessingFlyoutProcessors"
            >
              {processors}
            </div>
            {hasPreview ? (
              <div
                css={css`
                  min-height: ${STACKED_PREVIEW_MIN_HEIGHT}px;
                  border-top: ${euiTheme.border.thin};
                `}
              >
                {previewPane}
              </div>
            ) : null}
          </>
        ) : bodyWidth === undefined ? null : (
          <EuiResizableContainer
            css={css`
              width: 100%;
              height: 100%;
            `}
          >
            {(EuiResizablePanel, EuiResizableButton) => {
              const processorShare = getProcessorPaneShare(bodyWidth);
              return (
                <>
                  <EuiResizablePanel
                    initialSize={processorShare}
                    minSize={`${PROCESSOR_PANE_MIN_WIDTH}px`}
                    // The padding is inside the scroll area and not on it: on it, the action bar
                    // of the editor would stick above the padding, with the form showing below.
                    paddingSize="none"
                    tabIndex={0}
                    data-test-subj="streamsProcessingFlyoutProcessors"
                  >
                    <div
                      css={css`
                        padding: ${euiTheme.size.l};
                      `}
                    >
                      {processors}
                    </div>
                  </EuiResizablePanel>
                  <EuiResizableButton
                    indicator="border"
                    data-test-subj="streamsProcessingFlyoutResize"
                  />
                  <EuiResizablePanel
                    initialSize={100 - processorShare}
                    minSize={`${PREVIEW_PANE_MIN_WIDTH}px`}
                    paddingSize="none"
                    scrollable={false}
                    data-test-subj="streamsProcessingFlyoutPreview"
                  >
                    {previewPane}
                  </EuiResizablePanel>
                </>
              );
            }}
          </EuiResizableContainer>
        )}
      </div>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              isDisabled={isSaving}
              onClick={requestClose}
              data-test-subj="streamsProcessingFlyoutCancel"
            >
              {i18n.translate('xpack.streams.processingFlyout.cancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <ApplyToMapButton
              isApplying={isSaving}
              isDisabled={!canEdit || !hasChanges || isEditing}
              isEditing={isEditing}
              onClick={() => ref.send({ type: 'flyout.save' })}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}
