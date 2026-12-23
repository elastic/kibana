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
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { KbnDangerCallout } from '@kbn/ui-callout';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { investigatesHighSeveritySignificantEvents } from '@kbn/nightshift-investigations-plugin/common';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useFetchAutomations } from '../../../data/automations/use_automations';
import { useAllRelayAppBindings } from '../../../data/relay_apps/use_relay_app_bindings';
import {
  isNightshiftSetUp,
  useInvestigatorServiceAccount,
} from '../../../data/service_accounts/use_investigator_service_account';
import { useKibana } from '../../../hooks/use_kibana';
import { ConnectGithubButton } from '../../automations/connections/connect_github_button';
import { ConnectSlackChannelButton } from '../../automations/connections/connect_slack_channel_button';
import { useAutomationConnections } from '../../automations/connections/use_automation_connections';
import { CreateAutomationFlyout } from '../../automations/flyouts/create_flyout/create_automation_flyout';
import { getAutomationTemplate } from '../../automations/templates/automation_templates';
import {
  getDefaultChannels,
  withDefaultChannels,
} from '../../automations/templates/use_add_template_automation';
import {
  getAutomaticItems,
  getManualItems,
  hasSlackAutomation,
  isChecklistComplete,
  type ChecklistItem,
  type ChecklistItemStatus,
  type ManualStepId,
} from './setup_checklist_model';
import {
  useEnableNightshift,
  useIsNightshiftSetupStarting,
  useNightshiftSetupState,
} from '../../../data/setup/use_nightshift_setup';

const SLACK_AUTOMATION_TEMPLATE_ID = 'triage-alerts';

const labels = {
  enableTitle: i18n.translate('xpack.nightshift.homepageV2.setup.enable.title', {
    defaultMessage: 'Turn on Elastic nightshift',
  }),
  enableBody: i18n.translate('xpack.nightshift.homepageV2.setup.enable.body', {
    defaultMessage:
      'One click sets Nightshift up for you. It finds your data sources, starts learning from them and investigates high and critical significant events on its own. You only connect what needs your accounts.',
  }),
  enableButton: i18n.translate('xpack.nightshift.homepageV2.setup.enable.button', {
    defaultMessage: 'Enable Nightshift',
  }),
  serviceAccountsOff: i18n.translate(
    'xpack.nightshift.homepageV2.setup.enable.serviceAccountsOff',
    {
      defaultMessage:
        'Service accounts are turned off in this deployment. Turn them on in kibana.yml, then come back to enable Nightshift.',
    }
  ),
  needsAdmin: i18n.translate('xpack.nightshift.homepageV2.setup.enable.needsAdmin', {
    defaultMessage:
      'A space administrator with the manage_security privilege and permission to configure Nightshift has to enable it once for this space.',
  }),
  checklistTitle: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.title', {
    defaultMessage: 'Finish setting up Nightshift',
  }),
  automaticTitle: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.automatic', {
    defaultMessage: 'Nightshift is doing this for you',
  }),
  manualTitle: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.manual', {
    defaultMessage: 'What is left for you',
  }),
  dismiss: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.dismiss', {
    defaultMessage: 'Hide the setup list',
  }),
  runSetup: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.runSetup', {
    defaultMessage: 'Set up automatically',
  }),
  retry: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.retry', {
    defaultMessage: 'Try again',
  }),
  openSources: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.openSources', {
    defaultMessage: 'Open sources',
  }),
  createSlackAutomation: i18n.translate(
    'xpack.nightshift.homepageV2.setup.checklist.createSlackAutomation',
    {
      defaultMessage: 'Create automation',
    }
  ),
  status: {
    done: i18n.translate('xpack.nightshift.homepageV2.setup.status.done', {
      defaultMessage: 'Done',
    }),
    running: i18n.translate('xpack.nightshift.homepageV2.setup.status.running', {
      defaultMessage: 'In progress',
    }),
    failed: i18n.translate('xpack.nightshift.homepageV2.setup.status.failed', {
      defaultMessage: 'Failed',
    }),
    pending: i18n.translate('xpack.nightshift.homepageV2.setup.status.pending', {
      defaultMessage: 'Not done yet',
    }),
  },
};

const StatusIcon = ({ status }: { status: ChecklistItemStatus }) =>
  status === 'running' ? (
    <EuiLoadingSpinner size="m" aria-label={labels.status.running} />
  ) : (
    <EuiIcon
      type={status === 'done' ? 'check' : status === 'failed' ? 'error' : 'dot'}
      color={status === 'done' ? 'success' : status === 'failed' ? 'danger' : 'subdued'}
      aria-label={labels.status[status]}
    />
  );

const ChecklistRow = ({
  item,
  action,
}: {
  item: ChecklistItem<string>;
  action?: React.ReactNode;
}) => (
  <EuiFlexGroup
    gutterSize="m"
    alignItems="center"
    responsive={false}
    data-test-subj={`nightshiftSetupItem-${item.id}`}
    data-status={item.status}
  >
    <EuiFlexItem grow={false}>
      <StatusIcon status={item.status} />
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiText size="s">
        <strong>{item.title}</strong>
      </EuiText>
      {item.detail && (
        <EuiText
          size="xs"
          color={item.status === 'failed' ? 'danger' : 'subdued'}
          data-test-subj={`nightshiftSetupItemDetail-${item.id}`}
        >
          {item.detail}
        </EuiText>
      )}
    </EuiFlexItem>
    {action && <EuiFlexItem grow={false}>{action}</EuiFlexItem>}
  </EuiFlexGroup>
);

/** Shown until the space is set up: one button runs the enable and the automatic setup. */
const EnableNightshiftPrompt = ({
  canEnable,
  disabledReason,
}: {
  canEnable: boolean;
  disabledReason: string | undefined;
}) => {
  const { euiTheme } = useEuiTheme();
  const { enable, isEnabling } = useEnableNightshift();
  const isStarting = useIsNightshiftSetupStarting();

  return (
    <EuiPanel
      hasBorder
      paddingSize="l"
      data-test-subj="nightshiftSetupEnablePrompt"
      css={css`
        margin-bottom: ${euiTheme.size.l};
      `}
    >
      <EuiTitle size="s">
        <h2>{labels.enableTitle}</h2>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s" color="subdued">
        <p>{labels.enableBody}</p>
        {disabledReason && (
          <p data-test-subj="nightshiftSetupEnableDisabledReason">{disabledReason}</p>
        )}
      </EuiText>
      <EuiSpacer size="m" />
      <EuiButton
        fill
        iconType={canEnable ? 'sparkles' : 'lock'}
        isDisabled={!canEnable}
        isLoading={isEnabling || isStarting}
        onClick={() => void enable()}
        data-test-subj="nightshiftSetupEnableButton"
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.ENABLE_NIGHTSHIFT,
          element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
        })}
      >
        {labels.enableButton}
      </EuiButton>
    </EuiPanel>
  );
};

const useDismissed = () => {
  const { http } = useKibana().services;
  const [isDismissed = false, setIsDismissed] = useLocalStorage<boolean>(
    `nightshift.homepageV2.setupChecklist.dismissed:${http.basePath.get() || 'default'}`,
    false
  );
  return { isDismissed, dismiss: useCallback(() => setIsDismissed(true), [setIsDismissed]) };
};

/** Progress of the automatic steps, then what is left for the user. Hides itself once all is done. */
const SetupProgress = ({ canConfigure }: { canConfigure: boolean }) => {
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;
  const setup = useNightshiftSetupState({ enabled: true });
  const automations = useFetchAutomations();
  const connections = useAutomationConnections();
  const { bindings } = useAllRelayAppBindings();
  const { runAutomaticSetup } = useEnableNightshift();
  const isStarting = useIsNightshiftSetupStarting();
  const { isDismissed, dismiss } = useDismissed();
  const [isSlackFlyoutOpen, setIsSlackFlyoutOpen] = useState(false);

  const automationList = automations.data?.automations;
  const automaticItems = getAutomaticItems({
    setup: setup.data,
    hasSignificantEventsAutomation: (automationList ?? []).some(
      investigatesHighSeveritySignificantEvents
    ),
  });
  const manualItems = getManualItems({
    github: connections.github,
    slack: connections.slack,
    hasSlackAutomation: hasSlackAutomation(automationList ?? []),
  });
  const slackTemplate = getAutomationTemplate(SLACK_AUTOMATION_TEMPLATE_ID);
  const slackAutomationValues = useMemo(
    () =>
      slackTemplate
        ? withDefaultChannels(slackTemplate.toFormValues(), getDefaultChannels(bindings))
        : undefined,
    [slackTemplate, bindings]
  );

  const isRunning = setup.data?.status === 'running' || isStarting;
  const needsRun =
    setup.data?.status === 'not_started' ||
    setup.data?.status === 'failed' ||
    automaticItems.some(({ id, status }) => id === 'automation' && status !== 'done');
  const allItems = [...automaticItems, ...manualItems];

  // Nothing to show before the first reads, or once every step is done, or once dismissed. A
  // running or failed setup stays visible, so its outcome is never hidden by a dismissal.
  if (setup.isLoading || automations.isLoading) return null;
  if (isChecklistComplete(allItems)) return null;
  if (isDismissed && !isRunning && setup.data?.status !== 'failed') return null;

  const sourcesHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: '/sources' });

  const manualActions: Record<ManualStepId, React.ReactNode> = {
    github: connections.github.status === 'unavailable' ? undefined : <ConnectGithubButton />,
    slack:
      connections.slack.status === 'connected' ||
      connections.slack.status === 'unavailable' ? undefined : (
        <ConnectSlackChannelButton />
      ),
    slackAutomation: slackAutomationValues ? (
      <EuiButton
        size="s"
        iconType="bell"
        isDisabled={!canConfigure || connections.slack.status === 'unavailable'}
        onClick={() => setIsSlackFlyoutOpen(true)}
        data-test-subj="nightshiftSetupCreateSlackAutomation"
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.CREATE_SETUP_SLACK_AUTOMATION,
          element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
        })}
      >
        {labels.createSlackAutomation}
      </EuiButton>
    ) : undefined,
  };

  return (
    <EuiPanel
      hasBorder
      paddingSize="l"
      data-test-subj="nightshiftSetupChecklist"
      css={css`
        margin-bottom: ${euiTheme.size.l};
      `}
    >
      <EuiFlexGroup alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="s">
            <h2>{labels.checklistTitle}</h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType="cross"
            color="text"
            aria-label={labels.dismiss}
            onClick={dismiss}
            data-test-subj="nightshiftSetupDismiss"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.DISMISS_SETUP_CHECKLIST,
              element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
            })}
          />
        </EuiFlexItem>
      </EuiFlexGroup>

      {setup.isError && (
        <>
          <EuiSpacer size="s" />
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={setup.error.message}
            data-test-subj="nightshiftSetupStateError"
          />
        </>
      )}

      <EuiSpacer size="m" />
      <EuiText size="xs" color="subdued">
        <strong>{labels.automaticTitle}</strong>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiFlexGroup direction="column" gutterSize="m">
        {automaticItems.map((item) => (
          <EuiFlexItem key={item.id}>
            <ChecklistRow
              item={item}
              action={
                item.id === 'knowledge' && item.status === 'done' ? (
                  <EuiLink
                    href={sourcesHref}
                    data-test-subj="nightshiftSetupOpenSources"
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.OPEN_SETUP_SOURCES,
                      element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
                    })}
                  >
                    {labels.openSources}
                  </EuiLink>
                ) : undefined
              }
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      {needsRun && !isRunning && canConfigure && (
        <>
          <EuiSpacer size="s" />
          <EuiButtonEmpty
            size="s"
            iconType={setup.data?.status === 'failed' ? 'refresh' : 'play'}
            onClick={() => void runAutomaticSetup()}
            data-test-subj="nightshiftSetupRun"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.RUN_AUTOMATIC_SETUP,
              element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
            })}
          >
            {setup.data?.status === 'failed' ? labels.retry : labels.runSetup}
          </EuiButtonEmpty>
        </>
      )}

      {manualItems.length > 0 && (
        <>
          <EuiSpacer size="l" />
          <EuiText size="xs" color="subdued">
            <strong>{labels.manualTitle}</strong>
          </EuiText>
          <EuiSpacer size="s" />
          <EuiFlexGroup direction="column" gutterSize="m">
            {manualItems.map((item) => (
              <EuiFlexItem key={item.id}>
                <ChecklistRow
                  item={item}
                  action={item.status === 'done' ? undefined : manualActions[item.id]}
                />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </>
      )}

      {isSlackFlyoutOpen && slackTemplate && slackAutomationValues && (
        <CreateAutomationFlyout
          onClose={() => setIsSlackFlyoutOpen(false)}
          onCreated={() => setIsSlackFlyoutOpen(false)}
          initialValues={slackAutomationValues}
          template={{ title: slackTemplate.title, requirements: slackTemplate.requirements }}
        />
      )}
    </EuiPanel>
  );
};

/**
 * The homepage setup: the "Enable Nightshift" call to action while the space is not set up, then
 * the live checklist of the automatic steps and of what is left for the user.
 */
export const NightshiftSetupChecklist = (): React.ReactElement | null => {
  const { application } = useKibana().services;
  const { canManageAndConfigure } = getNightshiftCapabilities(application.capabilities.nightshift);
  const serviceAccount = useInvestigatorServiceAccount();

  if (serviceAccount.isLoading || !serviceAccount.data) return null;
  const status = serviceAccount.data;

  if (!isNightshiftSetUp(status)) {
    const serviceAccountsOff = status.serviceAccountsEnabled === false;
    const hasManageSecurity = status.canModifyBoundWorkflows === true;
    const canEnable = canManageAndConfigure && !serviceAccountsOff && hasManageSecurity;
    return (
      <EnableNightshiftPrompt
        canEnable={canEnable}
        disabledReason={
          canEnable ? undefined : serviceAccountsOff ? labels.serviceAccountsOff : labels.needsAdmin
        }
      />
    );
  }
  return <SetupProgress canConfigure={canManageAndConfigure} />;
};
