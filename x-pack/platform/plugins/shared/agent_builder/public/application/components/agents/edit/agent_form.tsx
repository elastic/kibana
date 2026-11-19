/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiButtonProps, EuiTabbedContentTab } from '@elastic/eui';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiSpacer,
  EuiTabbedContent,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  AppHeader,
  AppHeaderLoading,
  type AppHeaderBack,
  type AppHeaderBadge,
  type AppHeaderMenu,
} from '@kbn/app-header';
import { formatAgentBuilderErrorMessage } from '@kbn/agent-builder-browser';
import {
  defaultAgentToolIds,
  AGENT_BUILDER_UI_EBT,
  type AgentDefinition,
} from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { defer } from 'lodash';
import { useUnsavedChangesPrompt } from '@kbn/unsaved-changes-prompt';

import { css } from '@emotion/react';
import { pushFlyoutPaddingStyles } from '../../../../common.styles';
import { useAgentEdit } from '../../../hooks/agents/use_agent_edit';
import { useKibana } from '../../../hooks/use_kibana';
import { useNavigation } from '../../../hooks/use_navigation';
import { searchParamNames } from '../../../search_param_names';
import { appPaths } from '../../../utils/app_paths';
import { labels } from '../../../utils/i18n';
import { zodResolver } from '../../../utils/zod_resolver';
import { isPreconfiguredAgentType } from '../list/agent_type_badge';
import { agentFormSchema } from './agent_form_validation';
import { AgentSettingsTab } from './tabs/settings_tab';
import { ToolsTab } from './tabs/tools_tab';
import { SkillsTab } from './tabs/skills_tab';
import { PluginsTab } from './tabs/plugins_tab';
import { useExperimentalFeatures } from '../../../hooks/use_experimental_features';
import { useAgentBuilderServices } from '../../../hooks/use_agent_builder_service';
import { useUiPrivileges } from '../../../hooks/use_ui_privileges';
import {
  getActivePlugins,
  getActiveSkills,
  getActiveTools,
} from '../../../utils/tool_selection_utils';

const BUTTON_IDS = {
  SAVE: 'save',
  SAVE_AND_CHAT: 'saveAndChat',
} as const;

const saveLabel = i18n.translate('xpack.agentBuilder.agents.form.saveButton', {
  defaultMessage: 'Save',
});

const saveButtonTooltip = i18n.translate('xpack.agentBuilder.agents.form.saveButtonTooltip', {
  defaultMessage: 'Resolve all form errors to save.',
});

const chatLabel = i18n.translate('xpack.agentBuilder.agents.form.chatButton', {
  defaultMessage: 'Chat',
});

const saveAndChatLabel = i18n.translate('xpack.agentBuilder.agents.form.saveAndChatButton', {
  defaultMessage: 'Save and chat',
});

const createAgentDescription = i18n.translate('xpack.agentBuilder.createAgent.pageDescription', {
  defaultMessage:
    'Create an AI agent with custom instructions, assign it tools to work with your data, and make it easily findable for your team.',
});

const ebt = (action: string) => ({ action, detail: AGENT_BUILDER_UI_EBT.entity.AGENT });

// We can't use useDeleteAgent here because DeleteAgentContext is not available for create mode
// so pass onDelete as prop for edit mode.
interface EditingAgentFormProps {
  editingAgentId: string;
  onDelete: () => void;
}

interface CreateAgentFormProps {
  editingAgentId?: never;
  onDelete?: never;
}

type AgentFormProps = EditingAgentFormProps | CreateAgentFormProps;

export type AgentFormData = Omit<AgentDefinition, 'type' | 'readonly'>;

export const AgentForm: React.FC<AgentFormProps> = ({ editingAgentId, onDelete }) => {
  const { euiTheme } = useEuiTheme();
  const { services } = useKibana();
  const isExperimentalFeaturesEnabled = useExperimentalFeatures();
  const { manageAgents } = useUiPrivileges();
  const { navigateToAgentBuilderUrl, createAgentBuilderUrl } = useNavigation();
  const { docLinksService } = useAgentBuilderServices();
  // Resolve state updates before navigation to avoid triggering unsaved changes prompt
  const deferNavigateToAgentBuilderUrl = useCallback(
    (...args: Parameters<typeof navigateToAgentBuilderUrl>) => {
      defer(() => navigateToAgentBuilderUrl(...args));
    },
    [navigateToAgentBuilderUrl]
  );
  const {
    notifications,
    http,
    overlays: { openConfirm },
    application: { navigateToUrl },
    appParams: { history },
  } = services;
  const agentFormId = useGeneratedHtmlId({
    prefix: 'agentForm',
  });

  const isCreateMode = !editingAgentId;

  const onSaveSuccess = () => {
    notifications.toasts.addSuccess(
      isCreateMode
        ? i18n.translate('xpack.agentBuilder.agents.createSuccessMessage', {
            defaultMessage: 'Agent created successfully',
          })
        : i18n.translate('xpack.agentBuilder.agents.updateSuccessMessage', {
            defaultMessage: 'Agent updated successfully',
          })
    );
  };

  const onSaveError = (err: Error) => {
    const errorMessageTitle = isCreateMode
      ? i18n.translate('xpack.agentBuilder.agents.createErrorMessage', {
          defaultMessage: 'Failed to create agent',
        })
      : i18n.translate('xpack.agentBuilder.agents.updateErrorMessage', {
          defaultMessage: 'Failed to update agent',
        });

    notifications.toasts.addDanger({
      title: errorMessageTitle,
      text: formatAgentBuilderErrorMessage(err),
    });
  };
  const {
    state: agentState,
    agentType,
    isLoading,
    isSubmitting,
    submit,
    tools,
    skills,
    plugins,
    permissions,
    error,
  } = useAgentEdit({
    editingAgentId,
    onSaveSuccess,
    onSaveError,
  });

  const canEditAgent = isCreateMode ? manageAgents : permissions?.update_agent ?? false;
  // A bound agent is read-only without manage_security; binding itself is API-only for now.
  const isBoundReadOnly = !isCreateMode && Boolean(agentState?.service_account_id) && !canEditAgent;

  const formMethods = useForm<AgentFormData>({
    defaultValues: { ...agentState },
    mode: 'onBlur',
    resolver: zodResolver(agentFormSchema),
  });
  const { control, handleSubmit, reset, formState, watch } = formMethods;
  const { errors, isDirty, isSubmitSuccessful } = formState;
  const hasErrors = Object.keys(errors).length > 0;

  const [isCancelling, setIsCancelling] = useState(false);

  useEffect(() => {
    if (agentState && !isLoading) {
      reset(agentState);
    }
  }, [agentState, isLoading, reset]);

  const handleCancel = useCallback(() => {
    setIsCancelling(true);
    defer(() => navigateToAgentBuilderUrl(appPaths.agents.list));
  }, [navigateToAgentBuilderUrl]);

  const handleSave = useCallback(
    async (
      data: AgentFormData,
      {
        navigateToListView = true,
        buttonId = BUTTON_IDS.SAVE,
      }: { navigateToListView?: boolean; buttonId?: string } = {}
    ) => {
      setSubmittingButtonId(buttonId);
      try {
        await submit(data);
      } finally {
        setSubmittingButtonId(undefined);
      }
      if (navigateToListView) {
        deferNavigateToAgentBuilderUrl(appPaths.agents.list);
      }
    },
    [submit, deferNavigateToAgentBuilderUrl]
  );

  const handleSaveAndChat = useCallback(
    async (data: AgentFormData) => {
      await handleSave(data, {
        buttonId: BUTTON_IDS.SAVE_AND_CHAT,
        navigateToListView: false,
      });
      deferNavigateToAgentBuilderUrl(appPaths.agent.conversations.new({ agentId: data.id }));
    },
    [deferNavigateToAgentBuilderUrl, handleSave]
  );

  const isFormDisabled = isLoading || isSubmitting;
  const isSaveDisabled = isFormDisabled || hasErrors || (!isCreateMode && !isDirty);

  const [submittingButtonId, setSubmittingButtonId] = useState<string | undefined>();

  useUnsavedChangesPrompt({
    hasUnsavedChanges: isDirty && !isSubmitSuccessful && !isCancelling,
    history,
    http,
    navigateToUrl,
    openConfirm,
    shouldPromptOnReplace: false,
  });

  const enableElasticCapabilities = watch('configuration.enable_elastic_capabilities') ?? false;
  const defaultToolIdSet = useMemo(() => new Set<string>(defaultAgentToolIds), []);

  const agentTools = watch('configuration.tools');
  const activeToolsCount = useMemo(
    () =>
      getActiveTools(tools, agentTools ?? [], enableElasticCapabilities, defaultToolIdSet).length,
    [tools, agentTools, enableElasticCapabilities, defaultToolIdSet]
  );

  const agentSkills = watch('configuration.skill_ids') as string[] | undefined;
  const activeSkillsCount = useMemo(
    () => getActiveSkills(skills, agentSkills, enableElasticCapabilities).length,
    [skills, agentSkills, enableElasticCapabilities]
  );

  const agentPlugins = watch('configuration.plugin_ids') as string[] | undefined;
  const activePluginsCount = useMemo(
    () => getActivePlugins(plugins, agentPlugins, enableElasticCapabilities).length,
    [plugins, agentPlugins, enableElasticCapabilities]
  );

  const tabs = useMemo<EuiTabbedContentTab[]>(
    () => [
      {
        id: 'settings',
        name: i18n.translate('xpack.agentBuilder.agents.form.settingsTab', {
          defaultMessage: 'Settings',
        }),
        content: (
          <AgentSettingsTab
            control={control}
            formState={formState}
            isCreateMode={isCreateMode}
            isFormDisabled={isFormDisabled || !canEditAgent}
            canChangeAccessControl={
              isCreateMode ? manageAgents : permissions?.update_access_control ?? false
            }
            canChangeApprovals={
              isCreateMode ? manageAgents : permissions?.update_approvals ?? false
            }
            isBoundReadOnly={isBoundReadOnly}
            owner={agentState?.created_by}
            agentId={editingAgentId}
          />
        ),
      },
      {
        id: 'tools',
        name: i18n.translate('xpack.agentBuilder.agents.form.toolsTab', {
          defaultMessage: 'Tools',
        }),
        content: (
          <ToolsTab
            control={control}
            tools={tools}
            isLoading={isLoading}
            isFormDisabled={isFormDisabled || !canEditAgent}
            areElasticCapabilitiesEnabled={enableElasticCapabilities}
          />
        ),
        append: (
          <EuiNotificationBadge
            color="subdued"
            css={css`
              block-size: 20px;
              min-inline-size: ${euiTheme.size.l};
              padding: 0 ${euiTheme.size.xs};
            `}
          >
            {activeToolsCount}
          </EuiNotificationBadge>
        ),
      },
      {
        id: 'skills',
        name: i18n.translate('xpack.agentBuilder.agents.form.skillsTab', {
          defaultMessage: 'Skills',
        }),
        content: (
          <SkillsTab
            control={control}
            skills={skills}
            isLoading={isLoading}
            isFormDisabled={isFormDisabled || !manageAgents}
            areElasticCapabilitiesEnabled={enableElasticCapabilities}
          />
        ),
        append: (
          <EuiNotificationBadge
            color="subdued"
            css={css`
              block-size: 20px;
              min-inline-size: ${euiTheme.size.l};
              padding: 0 ${euiTheme.size.xs};
            `}
          >
            {activeSkillsCount}
          </EuiNotificationBadge>
        ),
      },
      ...(isExperimentalFeaturesEnabled
        ? [
            {
              id: 'plugins',
              name: i18n.translate('xpack.agentBuilder.agents.form.pluginsTab', {
                defaultMessage: 'Plugins',
              }),
              content: (
                <PluginsTab
                  control={control}
                  plugins={plugins}
                  isLoading={isLoading}
                  isFormDisabled={isFormDisabled || !manageAgents}
                  areElasticCapabilitiesEnabled={enableElasticCapabilities}
                />
              ),
              append: (
                <EuiNotificationBadge
                  color="subdued"
                  css={css`
                    block-size: 20px;
                    min-inline-size: ${euiTheme.size.l};
                    padding: 0 ${euiTheme.size.xs};
                  `}
                >
                  {activePluginsCount}
                </EuiNotificationBadge>
              ),
            },
          ]
        : []),
    ],
    [
      control,
      formState,
      isCreateMode,
      isFormDisabled,
      canEditAgent,
      editingAgentId,
      tools,
      skills,
      plugins,
      isLoading,
      euiTheme,
      activeToolsCount,
      agentState?.created_by,
      activeSkillsCount,
      activePluginsCount,
      manageAgents,
      permissions?.update_access_control,
      permissions?.update_approvals,
      isBoundReadOnly,
      isExperimentalFeaturesEnabled,
      enableElasticCapabilities,
    ]
  );

  const [selectedTabId, setSelectedTabId] = useState(tabs[0].id);

  const onTabClick = (tab: EuiTabbedContentTab) => {
    setSelectedTabId(tab.id);
  };

  // Validation errors surface on the settings tab.
  const submitForm = handleSubmit(
    (data) => handleSave(data),
    () => setSelectedTabId('settings')
  );

  const renderSaveButton = useCallback(
    ({ size = 's' }: Pick<EuiButtonProps, 'size'> = {}) => {
      const saveButton = (
        <EuiButton
          data-test-subj="agentFormSaveButton"
          form={agentFormId}
          size={size}
          type="submit"
          minWidth="112px"
          fill
          iconType="save"
          isLoading={submittingButtonId === BUTTON_IDS.SAVE}
          isDisabled={isSaveDisabled}
          {...getEbtProps({
            element: AGENT_BUILDER_UI_EBT.element.pageContent,
            action: AGENT_BUILDER_UI_EBT.action.agentEdit.SAVE,
            detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
          })}
        >
          {saveLabel}
        </EuiButton>
      );
      return hasErrors ? (
        <EuiToolTip display="block" content={saveButtonTooltip}>
          {saveButton}
        </EuiToolTip>
      ) : (
        saveButton
      );
    },
    [agentFormId, submittingButtonId, isSaveDisabled, hasErrors]
  );

  const renderChatButton = useCallback(
    ({ size = 's' }: Pick<EuiButtonProps, 'size'> = {}) => {
      const commonProps: EuiButtonProps = {
        size,
        iconType: 'comment',
        isDisabled: isFormDisabled || hasErrors,
        minWidth: '112px',
      };
      return !isCreateMode ? (
        <EuiButton
          {...commonProps}
          onClick={() =>
            navigateToAgentBuilderUrl(appPaths.agent.conversations.new({ agentId: editingAgentId }))
          }
          {...getEbtProps({
            element: AGENT_BUILDER_UI_EBT.element.pageContent,
            action: AGENT_BUILDER_UI_EBT.action.agentEdit.CHAT,
            detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
          })}
        >
          {chatLabel}
        </EuiButton>
      ) : (
        <EuiButton
          {...commonProps}
          isLoading={submittingButtonId === BUTTON_IDS.SAVE_AND_CHAT}
          onClick={handleSubmit(handleSaveAndChat)}
          {...getEbtProps({
            element: AGENT_BUILDER_UI_EBT.element.pageContent,
            action: AGENT_BUILDER_UI_EBT.action.agentEdit.SAVE_AND_CHAT,
            detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
          })}
        >
          {saveAndChatLabel}
        </EuiButton>
      );
    },
    [
      navigateToAgentBuilderUrl,
      isFormDisabled,
      hasErrors,
      editingAgentId,
      isCreateMode,
      handleSubmit,
      handleSaveAndChat,
      submittingButtonId,
    ]
  );

  const back: AppHeaderBack = {
    href: createAgentBuilderUrl(appPaths.agents.list),
    label: labels.agents.title,
  };

  if (isLoading) {
    return (
      <>
        <AppHeaderLoading back={back} />
        <EuiFlexGroup justifyContent="center" alignItems="center" style={{ minHeight: '200px' }}>
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="xl" />
          </EuiFlexItem>
        </EuiFlexGroup>
      </>
    );
  }

  if (error) {
    return (
      <EuiCallOut
        announceOnMount
        title={i18n.translate('xpack.agentBuilder.agents.errorTitle', {
          defaultMessage: 'Error loading agent',
        })}
        color="danger"
        iconType="error"
      >
        <p>
          {i18n.translate('xpack.agentBuilder.agents.errorMessage', {
            defaultMessage: 'Unable to load the agent. {errorMessage}',
            values: {
              errorMessage: (error as Error)?.message || String(error),
            },
          })}
        </p>
        <EuiSpacer size="m" />
        <EuiButton
          onClick={() => navigateToAgentBuilderUrl(appPaths.agents.list)}
          {...getEbtProps({
            element: AGENT_BUILDER_UI_EBT.element.pageContent,
            action: AGENT_BUILDER_UI_EBT.action.agentEdit.BACK_TO_LIST,
            detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
          })}
        >
          {i18n.translate('xpack.agentBuilder.agents.backToListButton', {
            defaultMessage: 'Back to agents list',
          })}
        </EuiButton>
      </EuiCallOut>
    );
  }

  const agentName = watch('name');
  const ownerUsername = isCreateMode ? undefined : agentState?.created_by?.username;
  const { agentEdit } = AGENT_BUILDER_UI_EBT.action;

  const badges: AppHeaderBadge[] =
    !isCreateMode && isPreconfiguredAgentType(agentType)
      ? [
          {
            label: i18n.translate('xpack.agentBuilder.agents.preconfiguredType.badge', {
              defaultMessage: 'Preconfigured',
            }),
            tooltip: i18n.translate('xpack.agentBuilder.agents.preconfiguredType.tooltip', {
              defaultMessage:
                'This agent is based on a preconfigured type, which provides part of its configuration.',
            }),
            color: 'hollow',
            'data-test-subj': 'agentBuilderAgentPreconfiguredTypeBadge',
          },
        ]
      : [];

  const saveAndChatAction = {
    id: 'saveAndChat',
    label: saveAndChatLabel,
    iconType: 'comment',
    ebt: ebt(agentEdit.SAVE_AND_CHAT),
    run: () => handleSubmit(handleSaveAndChat)(),
  };

  const menu: AppHeaderMenu = {
    items: [
      isCreateMode
        ? {
            ...saveAndChatAction,
            disableButton: isFormDisabled || hasErrors,
            isLoading: submittingButtonId === BUTTON_IDS.SAVE_AND_CHAT,
          }
        : {
            id: 'chat',
            label: chatLabel,
            iconType: 'comment',
            disableButton: isFormDisabled || hasErrors,
            ebt: ebt(agentEdit.CHAT),
            href: createAgentBuilderUrl(
              appPaths.agent.conversations.new({ agentId: editingAgentId })
            ),
          },
      ...(canEditAgent && !isCreateMode
        ? [
            {
              id: 'clone',
              label: i18n.translate('xpack.agentBuilder.agents.form.cloneButton', {
                defaultMessage: 'Clone',
              }),
              iconType: 'copy',
              overflow: true as const,
              ebt: ebt(agentEdit.CLONE),
              run: () =>
                navigateToAgentBuilderUrl(appPaths.agents.new, {
                  [searchParamNames.sourceId]: editingAgentId,
                }),
            },
            {
              id: 'delete',
              label: i18n.translate('xpack.agentBuilder.agents.form.deleteButton', {
                defaultMessage: 'Delete',
              }),
              iconType: 'trash',
              overflow: true as const,
              isDestructive: true,
              separator: 'above' as const,
              ebt: ebt(agentEdit.DELETE),
              run: () => onDelete?.(),
            },
          ]
        : []),
    ],
    ...(canEditAgent
      ? {
          primaryActionItem: {
            id: 'save',
            label: saveLabel,
            iconType: 'save',
            testId: 'agentFormSaveButton',
            disableButton: isSaveDisabled,
            isLoading: submittingButtonId === BUTTON_IDS.SAVE,
            tooltipContent: hasErrors ? saveButtonTooltip : undefined,
            ebt: ebt(agentEdit.SAVE),
            run: () => submitForm(),
            ...(!isCreateMode
              ? {
                  splitButtonProps: {
                    secondaryButtonAriaLabel: i18n.translate(
                      'xpack.agentBuilder.agents.form.saveActionsMenuAriaLabel',
                      { defaultMessage: 'Save actions' }
                    ),
                    isSecondaryButtonDisabled: isSaveDisabled,
                    items: [{ ...saveAndChatAction, disableButton: isSaveDisabled }],
                  },
                }
              : {}),
          },
        }
      : {}),
  };

  return (
    <KibanaPageTemplate panelled bottomBorder={false}>
      <AppHeader
        title={isCreateMode ? labels.agents.newAgent : agentName ?? ''}
        {...{ back, badges, menu }}
        {...(isCreateMode
          ? {
              description: {
                text: createAgentDescription,
                learnMoreUrl: docLinksService.agentBuilderAgents,
              },
            }
          : ownerUsername
          ? {
              metadata: [
                {
                  type: 'text' as const,
                  label: i18n.translate('xpack.agentBuilder.agents.form.ownerLabel', {
                    defaultMessage: 'Owner: {username}',
                    values: { username: ownerUsername },
                  }),
                  'data-test-subj': 'agentFormOwnerLabel',
                },
              ],
            }
          : {})}
      />
      <KibanaPageTemplate.Section>
        <FormProvider {...formMethods}>
          <EuiForm id={agentFormId} component="form" onSubmit={submitForm} fullWidth>
            <EuiTabbedContent
              tabs={tabs}
              selectedTab={tabs.find((tab) => tab.id === selectedTabId)}
              onTabClick={onTabClick}
            />
          </EuiForm>
        </FormProvider>
      </KibanaPageTemplate.Section>
      <KibanaPageTemplate.BottomBar paddingSize="m" restrictWidth={false} position="sticky">
        <EuiFlexGroup gutterSize="s" justifyContent="flexEnd" css={pushFlyoutPaddingStyles}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              aria-label={labels.agents.settings.cancelButtonLabel}
              size="s"
              iconType="cross"
              color="text"
              onClick={handleCancel}
              {...getEbtProps({
                element: AGENT_BUILDER_UI_EBT.element.pageContent,
                action: AGENT_BUILDER_UI_EBT.action.agentEdit.CANCEL,
                detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
              })}
            >
              {labels.agents.settings.cancelButtonLabel}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{renderChatButton()}</EuiFlexItem>
          {canEditAgent && <EuiFlexItem grow={false}>{renderSaveButton()}</EuiFlexItem>}
        </EuiFlexGroup>
      </KibanaPageTemplate.BottomBar>
    </KibanaPageTemplate>
  );
};
