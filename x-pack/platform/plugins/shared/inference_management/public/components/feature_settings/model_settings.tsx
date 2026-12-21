/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EuiEmptyPrompt, EuiLoadingSpinner, EuiPageTemplate, EuiSpacer } from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { AppHeader } from '@kbn/app-header';
import { BottomBar } from '@kbn/management-settings-components-form';
import type { AppHeaderMenu } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { DECISION_TASK_TYPE } from '@kbn/inference-common';
import type { Location } from 'history';
import { useHistory } from 'react-router-dom';
import { NO_DEFAULT_MODEL } from '../../../common/constants';
import { docLinks } from '../../../common/doc_links';
import { FeatureSection } from './feature_section';
import { DefaultModelSection } from './default_model_section';
import { NoModelsEmptyPrompt } from './no_models_empty_prompt';
import { UnsavedChangesModal } from './unsaved_changes_modal';
import { useModelSettingsForm } from './use_model_settings_form';
import { useDefaultModelSettings } from '../../hooks/use_default_model_settings';
import { useDefaultModelValidation } from '../../hooks/use_default_model_validation';
import { useConnectors } from '../../hooks/use_connectors';
import { useKibana } from '../../hooks/use_kibana';
import { useInferenceCapabilities } from '../../hooks/use_inference_capabilities';
import { useUsageTracker } from '../../contexts/usage_tracker_context';
import { EventType } from '../../analytics/constants';
import { getModelStatus, isModelDeprecated } from '../../utils/eis_utils';
import { EisModelStatus, type EndpointDeprecationInfo, type EndpointEfforts } from '../../types';
import { ModelsCallout } from './models_callout';

const NO_EFFORTS: EndpointEfforts = {};

export const ModelSettings: React.FC = () => {
  const {
    isLoading,
    isSaving: isFeatureSaving,
    isDirty: isFeatureDirty,
    assignments,
    efforts,
    effectiveRecommendedEndpoints,
    effectiveRecommendedEfforts,
    sections,
    invalidEndpointIdsByTaskType,
    hasSavedObject,
    dirtyFeatureIds,
    updateEndpoints,
    updateEfforts,
    save: saveFeatures,
    reset: resetFeatures,
  } = useModelSettingsForm();

  const defaultModelSettings = useDefaultModelSettings();
  const {
    state: defaultModelState,
    isDirty: isDefaultModelDirty,
    dirtyFields: dirtyDefaultModelFields,
    save: saveDefaultModel,
    reset: resetDefaultModel,
  } = defaultModelSettings;
  const { enableAi, featureSpecificModels } = defaultModelState;
  const defaultModelValidation = useDefaultModelValidation(defaultModelState);
  const { data: connectors, isLoading: connectorsLoading } = useConnectors();
  const { data: decisionConnectors } = useConnectors(DECISION_TASK_TYPE);
  const invalidEndpointIds = useMemo(
    () => [...new Set([...invalidEndpointIdsByTaskType.values()].flatMap((ids) => [...ids]))],
    [invalidEndpointIdsByTaskType]
  );
  const allConnectors = useMemo(
    () => [...(connectors ?? []), ...(decisionConnectors ?? [])],
    [connectors, decisionConnectors]
  );
  const {
    services: { application, http },
  } = useKibana();
  const { canManage } = useInferenceCapabilities();
  const usageTracker = useUsageTracker();
  const deprecatedEndpointsMap: Map<string, EndpointDeprecationInfo> = useMemo(() => {
    return new Map(
      allConnectors
        .filter((connector) => isModelDeprecated(connector.metadata))
        .map((connector) => [
          connector.connectorId,
          {
            name: connector.name,
            status: getModelStatus(connector.metadata),
            metadata: connector.metadata!,
          },
        ])
    );
  }, [allConnectors]);
  const [deprecatedAssignedModels, eolAssignedModels] = useMemo(() => {
    const eolModels = new Set<string>();
    const deprecatedModels = new Set<string>();

    if (defaultModelState.defaultModelId !== NO_DEFAULT_MODEL) {
      const depInfo = deprecatedEndpointsMap.get(defaultModelState.defaultModelId);
      if (depInfo) {
        switch (depInfo.status) {
          case EisModelStatus.DeprecatedEOL:
            eolModels.add(depInfo.name);
            break;
          case EisModelStatus.Deprecated:
            deprecatedModels.add(depInfo.name);
            break;
        }
      }
    }
    for (const sec of sections) {
      for (const childFeature of sec.children) {
        const selectedEndpointIds =
          assignments[childFeature.featureId] ?? childFeature.recommendedEndpoints;
        for (const endpointId of selectedEndpointIds) {
          const depInfo = deprecatedEndpointsMap.get(endpointId);
          if (depInfo) {
            switch (depInfo.status) {
              case EisModelStatus.DeprecatedEOL:
                eolModels.add(depInfo.name);
                break;
              case EisModelStatus.Deprecated:
                deprecatedModels.add(depInfo.name);
                break;
            }
          }
        }
      }
    }

    return [Array.from(deprecatedModels), Array.from(eolModels)];
  }, [deprecatedEndpointsMap, sections, assignments, defaultModelState.defaultModelId]);

  const isDirty = isFeatureDirty || isDefaultModelDirty;
  const unsavedChangesCount = dirtyDefaultModelFields.size + dirtyFeatureIds.size;
  const hasNoModels = !connectorsLoading && connectors && !connectors.length;
  const hasAdvancedSettingsSavePermission = application.capabilities.advancedSettings.save === true;

  const history = useHistory();
  const unblockRef = useRef<(() => void) | null>(null);
  const [pendingLocation, setPendingLocation] = useState<Location | null>(null);
  const [discardVersion, setDiscardVersion] = useState(0);

  useEffect(() => {
    if (!isDirty) {
      unblockRef.current?.();
      unblockRef.current = null;
      return;
    }

    unblockRef.current = history.block((location) => {
      setPendingLocation(location);
      return false;
    });

    return () => {
      unblockRef.current?.();
      unblockRef.current = null;
    };
  }, [isDirty, history]);

  const handleSave = useCallback(async () => {
    if (!defaultModelValidation.isValid) {
      return;
    }
    if (!isFeatureDirty && !isDefaultModelDirty) {
      return;
    }

    // Telemetry: count a save only when every dirty part finished successfully.
    const saveOperations: Array<Promise<unknown>> = [];
    if (isFeatureDirty) {
      saveOperations.push(saveFeatures());
    }
    if (isDefaultModelDirty) {
      saveOperations.push(saveDefaultModel());
    }

    const results = await Promise.allSettled(saveOperations);
    const allSavesSucceeded = results.every((result) => result.status === 'fulfilled');
    if (allSavesSucceeded) {
      usageTracker.count(EventType.FEATURE_SETTINGS_SAVED);
    }
  }, [
    isFeatureDirty,
    saveFeatures,
    isDefaultModelDirty,
    saveDefaultModel,
    defaultModelValidation.isValid,
    usageTracker,
  ]);

  const handleDiscard = useCallback(() => {
    resetFeatures();
    resetDefaultModel();
    setDiscardVersion((version) => version + 1);
  }, [resetFeatures, resetDefaultModel]);

  const handleDiscardAndLeave = useCallback(() => {
    handleDiscard();
    unblockRef.current?.();
    unblockRef.current = null;
    if (pendingLocation) {
      const url =
        http.basePath.prepend(pendingLocation.pathname) +
        pendingLocation.search +
        pendingLocation.hash;
      application.navigateToUrl(url, { state: pendingLocation.state });
    }
    setPendingLocation(null);
  }, [application, http.basePath, pendingLocation, handleDiscard]);

  const showFeatureSections = enableAi && featureSpecificModels;

  const menu = useMemo<AppHeaderMenu>(
    () => ({
      ...(canManage
        ? {
            primaryActionItem: {
              id: 'saveSettings',
              label: i18n.translate('xpack.searchInferenceEndpoints.settings.saveButton', {
                defaultMessage: 'Save settings',
              }),
              iconType: 'save' as const,
              run: handleSave,
              testId: 'save-settings-button',
              disableButton: !isDirty || !defaultModelValidation.isValid,
              isLoading: isFeatureSaving,
            },
          }
        : {}),
      items: [],
    }),
    [canManage, defaultModelValidation.isValid, handleSave, isDirty, isFeatureSaving]
  );

  if (connectorsLoading || isLoading) {
    return (
      <EuiPageTemplate.Section
        paddingSize="none"
        alignment="center"
        data-test-subj="modelSettingsContent"
        restrictWidth={true}
      >
        <EuiLoadingSpinner size="l" />
      </EuiPageTemplate.Section>
    );
  }

  if (hasNoModels) {
    return <NoModelsEmptyPrompt />;
  }

  return (
    <>
      <AppHeader
        title={i18n.translate('xpack.searchInferenceEndpoints.settings.title', {
          defaultMessage: 'Feature settings',
        })}
        menu={menu}
        docLink={docLinks.featureSettings}
        spacing="bleed"
      />
      <EuiSpacer size="l" />
      <EuiPageTemplate.Section
        paddingSize="none"
        data-test-subj="modelSettingsContent"
        restrictWidth={true}
      >
        {!hasAdvancedSettingsSavePermission && (
          <>
            <KbnWarningCallout
              title={i18n.translate(
                'xpack.searchInferenceEndpoints.settings.noAdvancedSettingsPermission.title',
                {
                  defaultMessage: 'Advanced Settings permission required',
                }
              )}
              data-test-subj="noAdvancedSettingsPermissionCallout"
              announceOnMount={false}
              text={
                <p data-test-subj="noAdvancedSettingsPermissionCalloutDescription">
                  {i18n.translate(
                    'xpack.searchInferenceEndpoints.settings.noAdvancedSettingsPermission.description',
                    {
                      defaultMessage:
                        'Saving the default AI model setting requires the Advanced Settings: All privilege. Contact your administrator if you need to make changes.',
                    }
                  )}
                </p>
              }
            />
            <EuiSpacer size="l" />
          </>
        )}
        {showFeatureSections && invalidEndpointIds.length > 0 && (
          <>
            <KbnDangerCallout
              title={i18n.translate(
                'xpack.searchInferenceEndpoints.settings.invalidEndpoints.title',
                {
                  defaultMessage: 'Some assigned inference endpoints are no longer available',
                }
              )}
              data-test-subj="invalidEndpointsCallout"
              announceOnMount
              text={i18n.translate(
                'xpack.searchInferenceEndpoints.settings.invalidEndpoints.description',
                {
                  defaultMessage:
                    'The following endpoints could not be found: {endpointList}. Features using these endpoints may not work as expected.',
                  values: {
                    endpointList: invalidEndpointIds.join(', '),
                  },
                }
              )}
            />
            <EuiSpacer size="l" />
          </>
        )}
        {showFeatureSections && eolAssignedModels.length > 0 && (
          <ModelsCallout
            title={i18n.translate(
              'xpack.searchInferenceEndpoints.settings.eolModelsCallout.title',
              {
                defaultMessage: 'Some assigned models have reached end of life',
              }
            )}
            message={i18n.translate(
              'xpack.searchInferenceEndpoints.settings.eolModelsCallout.description',
              {
                defaultMessage:
                  'Features using these models may not work as expected. The following models have reached end of life and are no longer available:',
              }
            )}
            modelList={eolAssignedModels}
            color="danger"
            data-test-subj="eolModelsCallout"
          />
        )}
        {showFeatureSections && deprecatedAssignedModels.length > 0 && (
          <ModelsCallout
            title={i18n.translate(
              'xpack.searchInferenceEndpoints.settings.deprecatedModelsCallout.title',
              {
                defaultMessage: 'Some assigned models are deprecated',
              }
            )}
            message={i18n.translate(
              'xpack.searchInferenceEndpoints.settings.deprecatedModelsCallout.description',
              {
                defaultMessage:
                  'Features using these models should be updated before the end-of-life date. The following models are deprecated:',
              }
            )}
            modelList={deprecatedAssignedModels}
            color="warning"
            data-test-subj="deprecatedModelsCallout"
          />
        )}
        <DefaultModelSection
          defaultModelSettings={defaultModelSettings}
          validation={defaultModelValidation}
          disabled={!canManage || !hasAdvancedSettingsSavePermission}
        />
        {showFeatureSections && (
          <>
            <EuiSpacer size="xl" />
            {sections.length === 0 ? (
              <EuiEmptyPrompt
                iconType="gear"
                title={
                  <h2>
                    {i18n.translate('xpack.searchInferenceEndpoints.settings.noFeatures.title', {
                      defaultMessage: 'No features registered',
                    })}
                  </h2>
                }
                body={
                  <p>
                    {i18n.translate(
                      'xpack.searchInferenceEndpoints.settings.noFeatures.description',
                      {
                        defaultMessage:
                          'No features have been registered for inference settings in this project.',
                      }
                    )}
                  </p>
                }
                data-test-subj="settings-no-features"
              />
            ) : (
              sections.map((section) => (
                <React.Fragment key={section.featureId}>
                  <FeatureSection
                    parentName={section.featureName}
                    parentDescription={section.featureDescription}
                    features={section.children.map((f) => ({
                      endpointIds: assignments[f.featureId] ?? f.recommendedEndpoints,
                      effectiveRecommendedEndpoints:
                        effectiveRecommendedEndpoints[f.featureId] ?? f.recommendedEndpoints,
                      efforts: efforts[f.featureId] ?? NO_EFFORTS,
                      effectiveRecommendedEfforts:
                        effectiveRecommendedEfforts[f.featureId] ?? NO_EFFORTS,
                      feature: f,
                      hasSavedObject: hasSavedObject[f.featureId] ?? false,
                      isFeatureDirty: dirtyFeatureIds.has(f.featureId),
                    }))}
                    onEndpointsChange={updateEndpoints}
                    onEffortsChange={updateEfforts}
                    invalidEndpointIdsByTaskType={invalidEndpointIdsByTaskType}
                    deprecatedEndpointsMap={deprecatedEndpointsMap}
                    isBeta={section.isBeta}
                    isTechPreview={section.isTechPreview}
                    globalDefaultId={defaultModelState.defaultModelId}
                    canManage={canManage}
                    discardVersion={discardVersion}
                  />
                  <EuiSpacer size="xl" />
                </React.Fragment>
              ))
            )}
          </>
        )}
      </EuiPageTemplate.Section>

      {canManage && isDirty && (
        <BottomBar
          onSaveAll={handleSave}
          onClearAllUnsaved={handleDiscard}
          hasInvalidChanges={!defaultModelValidation.isValid}
          isLoading={isFeatureSaving}
          unsavedChangesCount={unsavedChangesCount}
          hiddenChangesCount={0}
        />
      )}

      {pendingLocation && (
        <UnsavedChangesModal
          onConfirm={handleDiscardAndLeave}
          onCancel={() => setPendingLocation(null)}
        />
      )}
    </>
  );
};
