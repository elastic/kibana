/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPageSection,
  EuiSpacer,
  EuiStepsHorizontal,
} from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { useHistory } from 'react-router-dom';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { ESQLDataGridState } from '@kbn/esql-datagrid/public';
import { FormProvider, useForm, useWatch } from 'react-hook-form';

import type { DataSetWithName, DataSource } from '../../common';
import { DATASETS_PATH } from '../app_paths';
import { getFlyoutSaveErrorMessage } from '../get_flyout_save_error_message';
import type { DataFederationKibanaServices } from '../types';
import type { DatasetFormat } from '../../common/dataset_types';
import { getDatasetCreateEvents, UI_COUNTER_EVENTS } from '../ui_counters';
import { buildDatasetPayload } from './build_dataset_payload';
import { TIMESTAMP_FIELD_ID, TIMESTAMP_LOGICAL_FIELD_NAME } from './constants';
import { type CreateDatasetFormValues } from './create_dataset_form_state';
import { createDatasetWizardStrings } from './create_dataset_wizard_i18n';
import {
  fixedSizeStyles,
  pageHeightCapStyles,
  passThroughStyles,
  shrinkableColumnStyles,
  shrinkableStyles,
} from './fill_height_styles';
import {
  cloneDataSetToFormValues,
  dataSetToFormValues,
  emptyDatasetFormValues,
} from './dataset_form_initial_values';
import { StepAdditional } from './options_step/step_additional';
import { StepDataset } from './define_step/step_dataset';
import type { PreviewMode } from './mapping_step/mapping_editor';
// Prototype variants (abandoned or for later), see the comments on the design issue. To bring the
// layout switchers back, uncomment this import, the setters and the `menu` prop below.
// import {
//   getPrototypeLayoutMenu,
//   getPrototypePreviewViewMenu,
// } from './mapping_step/prototype_layout_menu';
import type { PreviewView, StepLayout } from './mapping_step/prototype_layout_menu';
import { StepMapping } from './mapping_step/step_mapping';
import { getPrototypeErrorMenu } from './prototype_error_menu';
import type { SimulatedErrorControls, SimulatedErrorScenario } from './prototype_error_states';
import { StepPreview } from './preview_step/step_preview';
import { StepReview } from './review_step/step_review';
import { getValidStepIds } from './step_validity';
import type { DatasetWizardStepContent, DatasetWizardStepId } from './types';
import { WizardStepProvider } from './wizard_step_context';

const STEPS: Array<{ id: DatasetWizardStepId; label: string }> = [
  { id: 'dataset', label: createDatasetWizardStrings.datasetStepLabel },
  { id: 'settings', label: createDatasetWizardStrings.additionalStepLabel },
  { id: 'mapping', label: createDatasetWizardStrings.mappingStepLabel },
  { id: 'preview', label: createDatasetWizardStrings.previewStepLabel },
  { id: 'review', label: createDatasetWizardStrings.reviewStepLabel },
];
const LAST_STEP_INDEX = STEPS.length - 1;
const INITIAL_STEP_CONTENT: DatasetWizardStepContent = { validate: async () => true };
const NARROW_STEPS: DatasetWizardStepId[] = ['dataset'];
const OPTIONAL_STEP_IDS: DatasetWizardStepId[] = ['settings', 'preview'];

const MAX_WIDTH_NARROW_PX = 600;
const MAX_WIDTH_WIDE_PX = 1024;
// The page is as tall as its content, up to the application height (see `pageHeightCapStyles`).
// Past that, on the steps with a scrolling table, every wrapper down to the wizard column shrinks
// (`shrinkableStyles`) and the table scrolls, so the navigation buttons stay in view. Inside the
// column nothing but the table shrinks: the step content has no box of its own, so what does not
// fit overflows the column, below its last item, and the page grows instead of scrolling inside.
const pageSectionContentStyles = css({ display: 'flex', flexDirection: 'column' });
// `containerType` lets the expanded preview table size itself against the page width (`cqw`).
const pageContainerStyles = css({
  containerType: 'inline-size',
  display: 'flex',
  flexDirection: 'column',
});
const wizardColumnStyles = css({
  display: 'flex',
  flexDirection: 'column',
  inlineSize: '100%',
  // Keep navigation controls (Next/Back/Save) aligned consistently across steps.
  // Individual steps can still constrain their content width as needed.
  maxInlineSize: MAX_WIDTH_WIDE_PX,
  marginInline: 'auto',
});
// Steps with a scrolling table let the table give up height; the others keep their full height.
const FILL_HEIGHT_STEPS: DatasetWizardStepId[] = ['mapping', 'preview'];
const fixedHeightStepContentStyles = css([shrinkableColumnStyles, { minBlockSize: 'auto' }]);

interface SaveError {
  title: string;
  text: string;
}

const toSaveError = (text: string): SaveError => ({
  title: createDatasetWizardStrings.saveErrorTitle,
  text,
});

const HTTP_STATUS_CONFLICT = 409;

const getDatasetSaveErrorMessage = (error: unknown, datasetName: string): string =>
  isHttpFetchError(error) && error.response?.status === HTTP_STATUS_CONFLICT
    ? createDatasetWizardStrings.saveNameConflict(datasetName)
    : getFlyoutSaveErrorMessage(error);

export function CreateDatasetWizardPage({
  dataSources,
  existingDataSetNames,
  loadDataSets,
  loadDataSources,
  initialDataSet,
  cloneFromDataSet,
}: {
  dataSources: DataSource[];
  existingDataSetNames: readonly string[];
  loadDataSets: () => Promise<void>;
  loadDataSources: () => Promise<void>;
  initialDataSet?: DataSetWithName;
  /** Saved dataset whose values prefill a new dataset; ignored when `initialDataSet` is set. */
  cloneFromDataSet?: DataSetWithName;
}) {
  const history = useHistory();
  const {
    services: { datasetsClient, toasts, reportUiCounter },
  } = useKibana<DataFederationKibanaServices>();
  const isEditMode = initialDataSet !== undefined;
  const isCloneMode = !isEditMode && cloneFromDataSet !== undefined;
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const formDefaultValues = useMemo((): CreateDatasetFormValues => {
    if (initialDataSet) return dataSetToFormValues(initialDataSet);
    if (cloneFromDataSet) return cloneDataSetToFormValues(cloneFromDataSet);
    return emptyDatasetFormValues();
  }, [initialDataSet, cloneFromDataSet]);
  const methods = useForm<CreateDatasetFormValues>({
    defaultValues: formDefaultValues,
  });

  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [stepContent, setStepContent] = useState(INITIAL_STEP_CONTENT);
  const [isPreviewRequested, setIsPreviewRequested] = useState(false);
  const [isPreviewExpanded, setIsPreviewExpanded] = useState(false);
  // const [stepLayout, setStepLayout] = useState<StepLayout>('current');
  // const [previewView, setPreviewView] = useState<PreviewView>('document');
  // const [mappingPreviewMode, setMappingPreviewMode] = useState<PreviewMode>('integrated-import-mapped');
  const [stepLayout] = useState<StepLayout>('current');
  const [previewView] = useState<PreviewView>('document');
  const [mappingPreviewMode] = useState<PreviewMode>('integrated-import-mapped');
  // Prototype only: mock load error for the schema and preview steps, picked from the app header.
  const [simulatedErrorScenario, setSimulatedErrorScenario] =
    useState<SimulatedErrorScenario>('none');
  const datasetFormat = useWatch({ control: methods.control, name: 'settings.format' }) as string;
  const [previewGridState, setPreviewGridState] = useState<ESQLDataGridState>({});
  // Field rules only run while their step is mounted, so a step can only be skipped over once it
  // has passed validation, and its result is re-recorded whenever it is left in either direction.
  // A saved (or cloned) dataset's steps start out validated when its values pass them; a new
  // dataset's optional steps hold defaults that always pass, while its required steps must be visited.
  const [validatedStepIds, setValidatedStepIds] = useState<ReadonlySet<DatasetWizardStepId>>(
    () =>
      new Set(isEditMode || isCloneMode ? getValidStepIds(formDefaultValues) : OPTIONAL_STEP_IDS)
  );

  // Rules can depend on values from other steps (e.g. CSV character defaults on the format), so a
  // validated step must also still pass for the current values to be skipped over.
  const skipsUnvalidatedStep = (index: number) => {
    const validStepIds = getValidStepIds(methods.getValues());
    return STEPS.slice(activeStepIndex + 1, index).some(
      ({ id }) => !validatedStepIds.has(id) || !validStepIds.includes(id)
    );
  };

  const goToStep = async (index: number) => {
    if (index === activeStepIndex) return;
    const isForward = index > activeStepIndex;
    if (isForward && skipsUnvalidatedStep(index)) return;
    const isActiveStepValid = await stepContent.validate();
    if (isForward && !isActiveStepValid) return;
    const activeId = STEPS[activeStepIndex].id;
    setValidatedStepIds((prev) => {
      const next = new Set(prev);
      if (isActiveStepValid) next.add(activeId);
      else next.delete(activeId);
      return next;
    });
    setStepContent(INITIAL_STEP_CONTENT);
    setActiveStepIndex(index);
  };

  const simulatedError: SimulatedErrorControls = {
    scenario: simulatedErrorScenario,
    onNavigate: (stepId) => goToStep(STEPS.findIndex(({ id }) => id === stepId)),
  };

  const goToDatasets = useCallback(() => {
    history.push(DATASETS_PATH);
  }, [history]);

  const onSave = useCallback(async () => {
    const values = methods.getValues();
    setSaveError(null);

    const formatValid = await methods.trigger('settings.format');
    if (!formatValid) {
      setSaveError(toSaveError(createDatasetWizardStrings.settingsFormatRequired));
      return;
    }

    const timestampField = values.mappings.fields.find(
      (f) => f.id === TIMESTAMP_FIELD_ID || f.name.trim() === TIMESTAMP_LOGICAL_FIELD_NAME
    );
    if (timestampField && timestampField.path.trim() === '') {
      setSaveError(toSaveError(createDatasetWizardStrings.timestampFieldPathRequiredSave));
      return;
    }

    setIsSaving(true);
    let savedName: string;
    const savedFormat = values.settings?.format as DatasetFormat | undefined;
    try {
      const payload = buildDatasetPayload(values);
      await datasetsClient.add(payload, { create: !isEditMode });
      savedName = payload.name;
    } catch (error) {
      setSaveError(toSaveError(getDatasetSaveErrorMessage(error, values.name.trim())));
      setIsSaving(false);
      return;
    }

    reportUiCounter?.(
      isEditMode ? UI_COUNTER_EVENTS.datasetUpdate : getDatasetCreateEvents(savedFormat)
    );

    try {
      await loadDataSets();
    } catch (error) {
      toasts.addDanger({
        title: createDatasetWizardStrings.refreshAfterSaveErrorTitle(savedName),
        text: getFlyoutSaveErrorMessage(error),
      });
    } finally {
      setIsSaving(false);
      goToDatasets();
    }
  }, [datasetsClient, goToDatasets, isEditMode, loadDataSets, methods, reportUiCounter, toasts]);

  const activeStepId = STEPS[activeStepIndex].id;
  const isLastStep = activeStepIndex === LAST_STEP_INDEX;
  const isFillHeightStep = FILL_HEIGHT_STEPS.includes(activeStepId);
  const wrapperStyles = isFillHeightStep ? shrinkableStyles : undefined;
  // The scrolling table of a fill height step is a flex item of the wizard column, which a box
  // around it would keep from shrinking (see `passThroughStyles`).
  const contentStyles = isFillHeightStep ? passThroughStyles : fixedHeightStepContentStyles;

  const isStepDisabled = (index: number) =>
    index > activeStepIndex && (stepContent.isValid === false || skipsUnvalidatedStep(index));

  const apiError = useMemo(
    () =>
      saveError ? (
        <>
          <KbnDangerCallout
            title={saveError.title}
            text={saveError.text}
            size="s"
            announceOnMount
            data-test-subj="createDatasetWizardSaveError"
          />
          <EuiSpacer size="m" css={fixedSizeStyles} />
        </>
      ) : null,
    [saveError]
  );

  return (
    <div css={pageHeightCapStyles}>
      <AppHeader
        title={
          initialDataSet
            ? createDatasetWizardStrings.editPageTitle(initialDataSet.name)
            : createDatasetWizardStrings.pageTitle
        }
        back={{
          href: history.createHref({ pathname: DATASETS_PATH }),
          label: createDatasetWizardStrings.backToListLabel,
        }}
        menu={getPrototypeErrorMenu({
          scenario: simulatedErrorScenario,
          onScenarioChange: setSimulatedErrorScenario,
        })}
        // menu={
        //   activeStepId === 'mapping'
        //     ? getPrototypeLayoutMenu({
        //         stepLayout,
        //         onStepLayoutChange: setStepLayout,
        //         previewMode: mappingPreviewMode,
        //         onPreviewModeChange: setMappingPreviewMode,
        //       })
        //     : activeStepId === 'preview'
        //     ? getPrototypePreviewViewMenu({
        //         previewView,
        //         onPreviewViewChange: setPreviewView,
        //       })
        //     : undefined
        // }
        spacing="bleed"
      />

      <EuiPageSection
        restrictWidth={false}
        style={{ width: '100%' }}
        paddingSize="none"
        grow={false}
        css={wrapperStyles}
        contentProps={{ css: [pageSectionContentStyles, wrapperStyles] }}
      >
        <EuiSpacer size="m" css={fixedSizeStyles} />

        <div data-test-subj="createDatasetWizard" css={[pageContainerStyles, wrapperStyles]}>
          <FormProvider {...methods}>
            <div css={[wizardColumnStyles, wrapperStyles]}>
              <EuiStepsHorizontal
                css={fixedSizeStyles}
                steps={STEPS.map(({ id, label }, index) => ({
                  title: label,
                  status:
                    index === activeStepIndex
                      ? 'current'
                      : index < activeStepIndex
                        ? 'complete'
                        : 'incomplete',
                  disabled: isStepDisabled(index),
                  onClick: () => goToStep(index),
                  'data-test-subj': `createDatasetWizardStep-${id}`,
                }))}
              />
              <EuiSpacer size="l" css={fixedSizeStyles} />
              <WizardStepProvider value={setStepContent}>
                <div
                  data-test-subj="createDatasetWizardContent"
                  css={contentStyles}
                  style={
                    NARROW_STEPS.includes(activeStepId)
                      ? { width: '100%', maxWidth: MAX_WIDTH_NARROW_PX }
                      : undefined
                  }
                >
                  {activeStepId === 'dataset' && (
                    <StepDataset
                      dataSources={dataSources}
                      existingDataSetNames={existingDataSetNames}
                      loadDataSources={loadDataSources}
                      isEditMode={isEditMode}
                    />
                  )}
                  {activeStepId === 'settings' && <StepAdditional />}
                  {activeStepId === 'mapping' && (
                    <StepMapping
                      previewMode={mappingPreviewMode}
                      stepLayout={stepLayout}
                      simulatedError={simulatedError}
                    />
                  )}
                  {activeStepId === 'preview' && (
                    <StepPreview
                      gridState={previewGridState}
                      isPreviewRequested={isPreviewRequested}
                      view={previewView}
                      simulatedError={simulatedError}
                      format={datasetFormat}
                      onGridStateChange={setPreviewGridState}
                      onPreviewRequest={() => setIsPreviewRequested(true)}
                      isExpanded={isPreviewExpanded}
                      onToggleExpanded={() => setIsPreviewExpanded((expanded) => !expanded)}
                    />
                  )}
                  {activeStepId === 'review' && <StepReview dataSources={dataSources} />}
                </div>
              </WizardStepProvider>
              <EuiSpacer size="l" css={fixedSizeStyles} />
              {apiError}
              <EuiFlexGroup gutterSize="m" responsive={false} css={fixedSizeStyles}>
                {activeStepIndex > 0 ? (
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      iconType="chevronSingleLeft"
                      onClick={() => goToStep(activeStepIndex - 1)}
                      data-test-subj="backButton"
                      data-telemetry-id={`dataFederation-datasetWizard-${activeStepId}-backButton`}
                    >
                      {createDatasetWizardStrings.backButton}
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                ) : null}
                <EuiFlexItem grow={false}>
                  <EuiButton
                    fill
                    iconType={isLastStep ? undefined : 'chevronSingleRight'}
                    iconSide="right"
                    onClick={() => (isLastStep ? onSave() : goToStep(activeStepIndex + 1))}
                    disabled={stepContent.isValid === false}
                    isLoading={isSaving}
                    data-test-subj="nextButton"
                    data-telemetry-id={
                      isLastStep
                        ? 'dataFederation-datasetWizard-saveButton'
                        : `dataFederation-datasetWizard-${activeStepId}-nextButton`
                    }
                  >
                    {isLastStep
                      ? isSaving
                        ? createDatasetWizardStrings.savingButton
                        : isEditMode
                          ? createDatasetWizardStrings.saveButton
                          : createDatasetWizardStrings.addDatasetButton
                      : createDatasetWizardStrings.nextButton}
                  </EuiButton>
                </EuiFlexItem>
              </EuiFlexGroup>
              {/* Not padding, which an overflowing column would leave behind. */}
              <EuiSpacer size="l" css={fixedSizeStyles} />
            </div>
          </FormProvider>
        </div>
      </EuiPageSection>
    </div>
  );
}
