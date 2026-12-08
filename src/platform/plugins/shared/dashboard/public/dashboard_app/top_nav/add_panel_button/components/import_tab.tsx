/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useRef } from 'react';

import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import {
  ImportJsonEditor,
  ImportJsonServerErrorCallout,
  ImportJsonWarningsCallout,
  useImportJsonFlyoutState,
} from '@kbn/as-code-import-flyout-component';

import type { DashboardApi } from '../../../../dashboard_api/types';
import { panelJsonStrings } from '../../../../panel_json/_panel_json_strings';
import { addImportedPanels, sanitizeImportedPanels } from '../../../../panel_json/import_panels';
import type { ImportedPanels } from '../../../../panel_json/types';
import { coreServices } from '../../../../services/kibana_services';

const DATA_TEST_SUBJ_PREFIX = 'dashboardPanelJson';

/** Why the Import button is disabled, shown in its tooltip */
const getImportDisabledReason = ({
  jsonText,
  hasError,
  isValid,
}: {
  jsonText: string;
  hasError: boolean;
  isValid: boolean;
}): string | undefined => {
  if (!jsonText.trim()) return panelJsonStrings.getEmptyInputStatus();
  if (hasError) return panelJsonStrings.getFixErrorsStatus();
  if (!isValid) return panelJsonStrings.getValidatingStatus();
  return undefined;
};

/** Content of the "Import" tab of the add panel flyout, which adds panels from pasted or uploaded JSON. */
export const ImportTab = ({ dashboardApi }: { dashboardApi: DashboardApi }) => {
  const importedPanelCount = useRef(0);
  const closeFlyout = useCallback(() => dashboardApi.clearOverlays(), [dashboardApi]);
  const createFromJson = useCallback(
    async (data: ImportedPanels) => {
      importedPanelCount.current = data.panels.length;
      return addImportedPanels(dashboardApi, data);
    },
    [dashboardApi]
  );
  const onImportSuccess = useCallback(
    (firstPanelId: string, title: string) => {
      // Closing the flyout clears the scroll that was requested when the panels were added
      dashboardApi.setScrollToPanelId(firstPanelId);
      coreServices.notifications.toasts.addSuccess({
        title: panelJsonStrings.getImportSuccess(importedPanelCount.current, title),
        'data-test-subj': 'addEmbeddableToDashboardSuccess',
      });
    },
    [dashboardApi]
  );

  const {
    jsonText,
    inputError,
    serverError,
    warnings,
    relatedItems,
    relatedItemsCount,
    sanitizedState,
    isValidating,
    isImporting,
    inputVersion,
    canImport,
    onFileChange,
    onTextChange,
    onImport,
  } = useImportJsonFlyoutState<ImportedPanels>({
    title: panelJsonStrings.getImportPanelErrorTitle(),
    closeFlyout,
    services: coreServices,
    sanitizeImportJson: sanitizeImportedPanels,
    createFromJson,
    onImportSuccess,
  });

  const disabledReason = getImportDisabledReason({
    jsonText,
    hasError: Boolean(inputError || serverError),
    isValid: Boolean(sanitizedState) && !isValidating,
  });

  return (
    <>
      <EuiFlyoutBody data-test-subj={`${DATA_TEST_SUBJ_PREFIX}Tab`}>
        <EuiText size="s">
          <p>{panelJsonStrings.getTabDescription()}</p>
        </EuiText>
        <EuiSpacer size="m" />
        {serverError && (
          <ImportJsonServerErrorCallout
            dataTestSubjPrefix={DATA_TEST_SUBJ_PREFIX}
            title={panelJsonStrings.getServerValidationErrorTitle()}
            text={panelJsonStrings.getServerValidationErrorText()}
            details={serverError.details}
          />
        )}
        <ImportJsonWarningsCallout
          key={inputVersion}
          dataTestSubjPrefix={DATA_TEST_SUBJ_PREFIX}
          warnings={warnings}
          relatedItems={relatedItems}
          relatedItemsCount={relatedItemsCount}
          getWarningsSummary={panelJsonStrings.getImportWarningsSummary}
          getMissingRelatedItemsSummary={panelJsonStrings.getMissingDataViewsSummary}
        />
        <ImportJsonEditor
          dataTestSubjPrefix={DATA_TEST_SUBJ_PREFIX}
          label={panelJsonStrings.getEditorLabel()}
          value={jsonText}
          error={inputError}
          isValidating={isValidating}
          onTextChange={onTextChange}
          onFileChange={onFileChange}
        />
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              flush="left"
              onClick={closeFlyout}
              data-test-subj={`${DATA_TEST_SUBJ_PREFIX}CancelButton`}
            >
              {panelJsonStrings.getCancelButtonLabel()}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiToolTip
              content={isImporting ? undefined : disabledReason}
              data-test-subj={`${DATA_TEST_SUBJ_PREFIX}ImportButtonTooltip`}
            >
              <EuiButton
                fill
                isDisabled={!canImport}
                hasAriaDisabled
                isLoading={isImporting}
                onClick={onImport}
                data-test-subj={`${DATA_TEST_SUBJ_PREFIX}ImportButton`}
              >
                {isImporting
                  ? panelJsonStrings.getImportingLabel()
                  : panelJsonStrings.getImportButtonLabel(sanitizedState?.panels.length ?? 1)}
              </EuiButton>
            </EuiToolTip>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
};
