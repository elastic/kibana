/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiButtonProps } from '@elastic/eui';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
  useUpdateEffect,
} from '@elastic/eui';
import { css } from '@emotion/react';
import {
  AppHeader,
  AppHeaderLoading,
  type AppHeaderBack,
  type AppHeaderBadge,
  type AppHeaderDescription,
  type AppHeaderMenu,
} from '@kbn/app-header';
import type { ToolDefinitionWithSchema, ToolType } from '@kbn/agent-builder-common';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { useUnsavedChangesPrompt } from '@kbn/unsaved-changes-prompt';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { defer } from 'lodash';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FormProvider, useWatch } from 'react-hook-form';
import { i18n } from '@kbn/i18n';
import { pushFlyoutPaddingStyles } from '../../../common.styles';
import type {
  CreateToolPayload,
  CreateToolResponse,
  UpdateToolPayload,
  UpdateToolResponse,
} from '../../../../common/http_api/tools';
import { useToolForm } from '../../hooks/tools/use_tool_form';
import { useKibana } from '../../hooks/use_kibana';
import { useNavigation } from '../../hooks/use_navigation';
import { useQueryState } from '../../hooks/use_query_state';
import { appPaths } from '../../utils/app_paths';
import { labels } from '../../utils/i18n';
import {
  getToolTypeConfig,
  getCreatePayloadFromData,
  getUpdatePayloadFromData,
  getToolTypeDefaultValues,
} from './form/registry/tools_form_registry';
import { TOOL_TYPE_QUERY_PARAM, TEST_TOOL_ID_QUERY_PARAM } from './create_tool';
import { ToolForm, ToolFormMode } from './form/tool_form';
import type { ToolFormData } from './form/types/tool_form_types';
import { useAgentBuilderServices } from '../../hooks/use_agent_builder_service';
import { useToolsActions } from '../../context/tools_provider';

const BUTTON_IDS = {
  SAVE: 'save',
  SAVE_AND_TEST: 'saveAndTest',
} as const;

const createToolDescription = i18n.translate('xpack.agentBuilder.tools.createToolPageDescription', {
  defaultMessage:
    'Give your new tool a unique ID and a clear description, so both humans and LLMs can understand its purpose. Add labels for organization, and write the index pattern or ES|QL query that powers its functionality.',
});

const ebt = (action: string) => ({ action, detail: AGENT_BUILDER_UI_EBT.entity.TOOL });

interface ToolBaseProps {
  tool?: ToolDefinitionWithSchema;
  isLoading: boolean;
}

interface ToolCreateProps extends ToolBaseProps {
  mode: ToolFormMode.Create;
  isSubmitting: boolean;
  saveTool: (data: CreateToolPayload) => Promise<CreateToolResponse>;
}

interface ToolEditProps extends ToolBaseProps {
  mode: ToolFormMode.Edit;
  isSubmitting: boolean;
  saveTool: (data: UpdateToolPayload) => Promise<UpdateToolResponse>;
}

interface ToolViewProps extends ToolBaseProps {
  mode: ToolFormMode.View;
  isSubmitting?: never;
  saveTool?: never;
}

export type ToolProps = ToolCreateProps | ToolEditProps | ToolViewProps;

export const Tool: React.FC<ToolProps> = ({ mode, tool, isLoading, isSubmitting, saveTool }) => {
  const { euiTheme } = useEuiTheme();
  const { navigateToAgentBuilderUrl, createAgentBuilderUrl } = useNavigation();
  const { docLinksService } = useAgentBuilderServices();
  // Resolve state updates before navigation to avoid triggering unsaved changes prompt
  const deferNavigateToAgentBuilderUrl = useCallback(
    (...args: Parameters<typeof navigateToAgentBuilderUrl>) => {
      defer(() => navigateToAgentBuilderUrl(...args));
    },
    [navigateToAgentBuilderUrl]
  );
  const [urlToolType, setUrlToolType] = useQueryState<ToolType>(TOOL_TYPE_QUERY_PARAM);

  const initialToolType = useMemo(() => {
    if (urlToolType && getToolTypeConfig(urlToolType)) {
      return urlToolType;
    }
    return undefined;
  }, [urlToolType]);

  const form = useToolForm(tool, initialToolType);
  const { control, reset, formState, handleSubmit, getValues } = form;
  const { errors, isDirty, isSubmitSuccessful } = formState;
  const [isCancelling, setIsCancelling] = useState(false);
  const [submittingButtonId, setSubmittingButtonId] = useState<string | undefined>();
  const { testTool, cloneTool, deleteTool } = useToolsActions();
  const { services } = useKibana();
  const {
    application: { navigateToUrl },
    overlays: { openConfirm },
    http,
    appParams: { history },
  } = services;

  const currentToolId = useWatch({ name: 'toolId', control });
  const toolType = useWatch({ name: 'type', control });

  const handleCancel = useCallback(() => {
    setIsCancelling(true);
    deferNavigateToAgentBuilderUrl(appPaths.tools.list);
  }, [deferNavigateToAgentBuilderUrl]);

  const handleSave = useCallback(
    async (
      data: ToolFormData,
      {
        navigateToListView = true,
        buttonId = BUTTON_IDS.SAVE,
      }: { navigateToListView?: boolean; buttonId?: string } = {}
    ) => {
      if (mode === ToolFormMode.View) return;
      setSubmittingButtonId(buttonId);
      let response: CreateToolResponse | UpdateToolResponse | undefined;
      try {
        if (mode === ToolFormMode.Edit) {
          const updatePayload = getUpdatePayloadFromData(data);
          response = await saveTool(updatePayload);
        } else {
          const createPayload = getCreatePayloadFromData(data);
          response = await saveTool(createPayload);
        }
      } finally {
        setSubmittingButtonId(undefined);
      }
      if (navigateToListView) {
        deferNavigateToAgentBuilderUrl(appPaths.tools.list);
      }
      return response;
    },
    [mode, saveTool, deferNavigateToAgentBuilderUrl]
  );

  const handleTestTool = useCallback(() => {
    if (currentToolId) {
      testTool(currentToolId);
    }
  }, [currentToolId, testTool]);

  const handleSaveAndTest = useCallback(
    async (data: ToolFormData) => {
      const response = await handleSave(data, {
        navigateToListView: false,
        buttonId: BUTTON_IDS.SAVE_AND_TEST,
      });
      if (mode === ToolFormMode.Create && response) {
        deferNavigateToAgentBuilderUrl(appPaths.tools.list, {
          [TEST_TOOL_ID_QUERY_PARAM]: response.id,
        });
      } else {
        handleTestTool();
      }
    },
    [handleSave, handleTestTool, mode, deferNavigateToAgentBuilderUrl]
  );

  useEffect(() => {
    if (tool) {
      const toolTypeConfig = getToolTypeConfig(tool.type);
      if (toolTypeConfig) {
        const { toolToFormData } = toolTypeConfig;
        reset(toolToFormData(tool));
      }
    }
  }, [tool, reset]);

  // Switching tool types clears tool-specific fields
  useUpdateEffect(() => {
    if (!toolType) return;
    if (mode !== ToolFormMode.Create) return;
    const currentValues = getValues();
    const newDefaultValues = getToolTypeDefaultValues(toolType);

    const mergedValues: ToolFormData = {
      ...newDefaultValues,
      toolId: currentValues.toolId,
      description: currentValues.description,
      labels: currentValues.labels,
    };

    reset(mergedValues);
  }, [toolType, mode, getValues, reset]);

  useEffect(() => {
    if (urlToolType && urlToolType !== toolType) {
      setUrlToolType(toolType);
    }
  }, [urlToolType, toolType, setUrlToolType]);

  const toolFormId = useGeneratedHtmlId({
    prefix: 'toolForm',
  });

  const isViewMode = mode === ToolFormMode.View;
  const hasErrors = Object.keys(errors).length > 0;

  const isSaveDisabled =
    hasErrors || Boolean(isSubmitting) || (mode === ToolFormMode.Edit && !isDirty);
  const isSaveAndTest = mode === ToolFormMode.Create || isDirty;

  const renderSaveButton = useCallback(() => {
    const saveButton = (
      <EuiButton
        size="s"
        type="submit"
        fill
        iconType="save"
        form={toolFormId}
        disabled={isSaveDisabled}
        isLoading={submittingButtonId === BUTTON_IDS.SAVE}
        minWidth="112px"
        {...getEbtProps({
          element: AGENT_BUILDER_UI_EBT.element.pageContent,
          action: AGENT_BUILDER_UI_EBT.action.globalManagement.MANAGE_ENTITY_EDIT,
          detail: AGENT_BUILDER_UI_EBT.entity.TOOL,
        })}
      >
        {labels.tools.saveButtonLabel}
      </EuiButton>
    );
    return hasErrors ? (
      <EuiToolTip display="block" content={labels.tools.saveButtonTooltip}>
        {saveButton}
      </EuiToolTip>
    ) : (
      saveButton
    );
  }, [toolFormId, hasErrors, isSaveDisabled, submittingButtonId]);

  const renderTestButton = useCallback(() => {
    const commonProps: EuiButtonProps = {
      size: 's',
      iconType: 'play',
      isDisabled: hasErrors || isSubmitting,
    };
    return isSaveAndTest ? (
      <EuiButton
        {...commonProps}
        onClick={handleSubmit(handleSaveAndTest)}
        isLoading={submittingButtonId === BUTTON_IDS.SAVE_AND_TEST}
        minWidth="124px"
        {...getEbtProps({
          element: AGENT_BUILDER_UI_EBT.element.pageContent,
          action: AGENT_BUILDER_UI_EBT.action.globalManagement.SAVE_AND_TEST_TOOL,
          detail: AGENT_BUILDER_UI_EBT.entity.TOOL,
        })}
      >
        {labels.tools.saveAndTestButtonLabel}
      </EuiButton>
    ) : (
      <EuiButton
        {...commonProps}
        onClick={handleTestTool}
        minWidth="112px"
        {...getEbtProps({
          element: AGENT_BUILDER_UI_EBT.element.pageContent,
          action: AGENT_BUILDER_UI_EBT.action.globalManagement.TEST_TOOL,
          detail: AGENT_BUILDER_UI_EBT.entity.TOOL,
        })}
      >
        {labels.tools.testButtonLabel}
      </EuiButton>
    );
  }, [
    isSaveAndTest,
    handleSubmit,
    handleSaveAndTest,
    handleTestTool,
    hasErrors,
    isSubmitting,
    submittingButtonId,
  ]);

  useUnsavedChangesPrompt({
    hasUnsavedChanges: !isViewMode && isDirty && !isSubmitSuccessful && !isCancelling,
    history,
    http,
    navigateToUrl,
    openConfirm,
    shouldPromptOnReplace: false,
  });

  const { globalManagement } = AGENT_BUILDER_UI_EBT.action;
  const back: AppHeaderBack = {
    href: createAgentBuilderUrl(appPaths.tools.list),
    label: labels.tools.title,
  };
  const description: AppHeaderDescription | undefined =
    mode === ToolFormMode.Create
      ? { text: createToolDescription, learnMoreUrl: docLinksService.agentBuilderTools }
      : undefined;
  const badges: AppHeaderBadge[] = tool?.readonly
    ? [
        {
          label: labels.tools.readOnly,
          color: 'hollow',
          'data-test-subj': 'agentBuilderToolReadOnlyBadge',
        },
      ]
    : [];

  const menu: AppHeaderMenu = {
    items: [
      {
        id: 'test',
        label: isSaveAndTest ? labels.tools.saveAndTestButtonLabel : labels.tools.testButtonLabel,
        iconType: 'play',
        testId: 'toolFormTestButton',
        disableButton: hasErrors || Boolean(isSubmitting),
        isLoading: isSaveAndTest && submittingButtonId === BUTTON_IDS.SAVE_AND_TEST,
        ebt: ebt(isSaveAndTest ? globalManagement.SAVE_AND_TEST_TOOL : globalManagement.TEST_TOOL),
        run: isSaveAndTest ? () => handleSubmit(handleSaveAndTest)() : handleTestTool,
      },
      ...(mode === ToolFormMode.Edit
        ? [
            {
              id: 'clone',
              label: labels.tools.cloneToolButtonLabel,
              iconType: 'copy',
              overflow: true as const,
              testId: 'agentBuilderToolCloneButton',
              ebt: ebt(globalManagement.MANAGE_ENTITY_CLONE),
              run: () => cloneTool(currentToolId),
            },
            {
              id: 'delete',
              label: labels.tools.deleteToolButtonLabel,
              iconType: 'trash',
              overflow: true as const,
              isDestructive: true,
              separator: 'above' as const,
              testId: 'agentBuilderToolDeleteButton',
              ebt: ebt(globalManagement.MANAGE_ENTITY_DELETE),
              run: () =>
                deleteTool(currentToolId, {
                  onConfirm: () => navigateToAgentBuilderUrl(appPaths.tools.list),
                }),
            },
          ]
        : []),
    ],
    ...(!isViewMode
      ? {
          primaryActionItem: {
            id: 'save',
            label: labels.tools.saveButtonLabel,
            iconType: 'save',
            testId: 'toolFormSaveButton',
            disableButton: isSaveDisabled,
            isLoading: submittingButtonId === BUTTON_IDS.SAVE,
            tooltipContent: hasErrors ? labels.tools.saveButtonTooltip : undefined,
            ebt: ebt(globalManagement.MANAGE_ENTITY_EDIT),
            run: () => handleSubmit((data) => handleSave(data))(),
          },
        }
      : {}),
  };

  return (
    <>
      <FormProvider {...form}>
        <KibanaPageTemplate data-test-subj="agentBuilderToolFormPage">
          {isLoading ? (
            <AppHeaderLoading back={back} />
          ) : (
            <AppHeader
              title={
                isViewMode || mode === ToolFormMode.Edit
                  ? tool?.id ?? ''
                  : labels.tools.newToolTitle
              }
              {...{ back, description, badges, menu }}
            />
          )}
          <KibanaPageTemplate.Section>
            {isLoading ? (
              <EuiFlexGroup justifyContent="center" alignItems="center">
                <EuiLoadingSpinner size="xxl" />
              </EuiFlexGroup>
            ) : isViewMode ? (
              <ToolForm mode={ToolFormMode.View} formId={toolFormId} />
            ) : (
              <ToolForm mode={mode} formId={toolFormId} saveTool={handleSave} />
            )}
          </KibanaPageTemplate.Section>
          <KibanaPageTemplate.BottomBar
            css={css`
              z-index: ${euiTheme.levels.header};
            `}
            paddingSize="m"
            restrictWidth={false}
            position="sticky"
          >
            <EuiFlexGroup gutterSize="s" justifyContent="flexEnd" css={pushFlyoutPaddingStyles}>
              {mode !== ToolFormMode.View && (
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    aria-label={labels.tools.cancelButtonLabel}
                    size="s"
                    iconType="cross"
                    color="text"
                    onClick={handleCancel}
                    {...getEbtProps({
                      element: AGENT_BUILDER_UI_EBT.element.pageContent,
                      action: AGENT_BUILDER_UI_EBT.action.globalManagement.TOOL_CANCEL,
                      detail: AGENT_BUILDER_UI_EBT.entity.TOOL,
                    })}
                  >
                    {labels.tools.cancelButtonLabel}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>{renderTestButton()}</EuiFlexItem>
              {mode !== ToolFormMode.View && (
                <EuiFlexItem grow={false}>{renderSaveButton()}</EuiFlexItem>
              )}
            </EuiFlexGroup>
          </KibanaPageTemplate.BottomBar>
        </KibanaPageTemplate>
      </FormProvider>
    </>
  );
};
