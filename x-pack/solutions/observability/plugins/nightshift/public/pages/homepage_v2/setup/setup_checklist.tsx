/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { EuiButton } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import {
  DEFAULT_TRIAGE_AUTOMATION_ID,
  investigatesHighSeveritySignificantEvents,
} from '@kbn/nightshift-investigations-plugin/common';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useFetchAutomations } from '../../../data/automations/use_automations';
import {
  isNightshiftSetUp,
  useInvestigatorServiceAccount,
} from '../../../data/service_accounts/use_investigator_service_account';
import { useKibana } from '../../../hooks/use_kibana';
import { useAutomationConnections } from '../../automations/connections/use_automation_connections';
import {
  getAutomaticItems,
  getManualItems,
  getToolsProgress,
  hasSlackAutomation,
  isChecklistComplete,
  type AutomaticStepId,
} from './setup_checklist_model';
import {
  useEnableNightshift,
  useIsNightshiftSetupStarting,
  useNightshiftSetupState,
} from '../../../data/setup/use_nightshift_setup';
import { SetupTools } from './setup_tools';
import { SetupIntroView, SetupProgressView, type OutcomeLink } from './setup_view';

const labels = {
  serviceAccountsOff: i18n.translate(
    'xpack.nightshift.homepageV2.setup.enable.serviceAccountsOff',
    {
      defaultMessage:
        'Service accounts are turned off in this deployment. Turn them on in kibana.yml, then come back to enable nightshift.',
    }
  ),
  needsAdmin: i18n.translate('xpack.nightshift.homepageV2.setup.enable.needsAdmin', {
    defaultMessage:
      'A space administrator with the manage_security privilege and permission to configure nightshift has to enable it once for this space.',
  }),
  runningTitle: i18n.translate('xpack.nightshift.homepageV2.setup.progress.runningTitle', {
    defaultMessage: 'Setting up nightshift',
  }),
  runningBody: i18n.translate('xpack.nightshift.homepageV2.setup.progress.runningBody', {
    defaultMessage: 'This runs in the background. You can leave this page and come back.',
  }),
  failedTitle: i18n.translate('xpack.nightshift.homepageV2.setup.progress.failedTitle', {
    defaultMessage: 'The nightshift setup did not finish',
  }),
  failedBody: i18n.translate('xpack.nightshift.homepageV2.setup.progress.failedBody', {
    defaultMessage: 'One step failed. Try it again.',
  }),
  finishTitle: i18n.translate('xpack.nightshift.homepageV2.setup.checklist.title', {
    defaultMessage: 'Finish setting up nightshift',
  }),
  finishBody: i18n.translate('xpack.nightshift.homepageV2.setup.progress.finishBody', {
    defaultMessage:
      'Elastic nightshift is working. Connect your tools to give it more to work with.',
  }),
  notStartedBody: i18n.translate('xpack.nightshift.homepageV2.setup.progress.notStartedBody', {
    defaultMessage:
      'Elastic nightshift is enabled, but the automatic setup has not run in this space.',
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
  followProgress: i18n.translate('xpack.nightshift.homepageV2.setup.links.followProgress', {
    defaultMessage: 'Follow progress',
  }),
  openAutomation: i18n.translate('xpack.nightshift.homepageV2.setup.links.openAutomation', {
    defaultMessage: 'Open automation',
  }),
};

/** Shown until the space is set up: one button runs the enable and the automatic setup. */
const EnableNightshiftPrompt = ({ disabledReason }: { disabledReason: string | undefined }) => {
  const { enable, isEnabling } = useEnableNightshift();
  const isStarting = useIsNightshiftSetupStarting();

  return (
    <SetupIntroView
      items={getAutomaticItems({ setup: undefined, hasSignificantEventsAutomation: false })}
      disabledReason={disabledReason}
      isStarting={isEnabling || isStarting}
      onStart={() => void enable()}
    />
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

/** The result of the automatic steps, then the tools left for the user. Hides once all is done. */
const SetupProgress = ({ canConfigure }: { canConfigure: boolean }) => {
  const { application } = useKibana().services;
  const setup = useNightshiftSetupState({ enabled: true });
  const automations = useFetchAutomations();
  const connections = useAutomationConnections();
  const { runAutomaticSetup } = useEnableNightshift();
  const isStarting = useIsNightshiftSetupStarting();
  const { isDismissed, dismiss } = useDismissed();

  const automationList = automations.data?.automations ?? [];
  const significantEventsAutomation = automationList.find(
    investigatesHighSeveritySignificantEvents
  );
  const automaticItems = getAutomaticItems({
    setup: setup.data,
    hasSignificantEventsAutomation: significantEventsAutomation !== undefined,
  });
  const slackHasAutomation = hasSlackAutomation(automationList);
  // The setup's alert triage automation, while its results still show in Kibana only.
  const canPostTriageToSlack = automationList.some(
    ({ id, completions }) => id === DEFAULT_TRIAGE_AUTOMATION_ID && completions.length === 0
  );
  const tools = {
    github: connections.github,
    slack: connections.slack,
    hasSlackAutomation: slackHasAutomation,
  };
  const manualItems = getManualItems(tools);
  const toolsProgress = getToolsProgress(tools);

  const status = setup.data?.status;
  const isRunning = status === 'running' || isStarting;
  const needsRun =
    status === 'not_started' ||
    status === 'failed' ||
    automaticItems.some(
      ({ id, status: itemStatus }) => id === 'automation' && itemStatus !== 'done'
    );

  // Nothing to show before the first reads, or once every step is done, or once dismissed. A
  // running or failed setup stays visible, so its outcome is never hidden by a dismissal.
  if (setup.isLoading || automations.isLoading) return null;
  if (isChecklistComplete([...automaticItems, ...manualItems])) return null;
  if (isDismissed && !isRunning && status !== 'failed') return null;

  const sourcesHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: '/sources' });
  const links: Partial<Record<AutomaticStepId, OutcomeLink>> = {
    sources: {
      label: labels.openSources,
      href: sourcesHref,
      ebtAction: NIGHTSHIFT_EBT_ACTIONS.OPEN_SETUP_SOURCES,
    },
    knowledge: {
      label: labels.followProgress,
      href: sourcesHref,
      ebtAction: NIGHTSHIFT_EBT_ACTIONS.OPEN_SETUP_SOURCES,
    },
    automation: significantEventsAutomation
      ? {
          label: labels.openAutomation,
          href: application.getUrlForApp(NIGHTSHIFT_APP_ID, {
            path: `/automations/${significantEventsAutomation.id}`,
          }),
          ebtAction: NIGHTSHIFT_EBT_ACTIONS.OPEN_AUTOMATION,
        }
      : undefined,
  };

  const { title, body } = isRunning
    ? { title: labels.runningTitle, body: labels.runningBody }
    : status === 'failed'
      ? { title: labels.failedTitle, body: labels.failedBody }
      : status === 'not_started'
        ? { title: labels.finishTitle, body: labels.notStartedBody }
        : { title: labels.finishTitle, body: labels.finishBody };

  return (
    <SetupProgressView
      title={title}
      body={body}
      isRunning={isRunning}
      items={automaticItems}
      links={links}
      errorMessage={setup.isError ? setup.error.message : undefined}
      runAction={
        needsRun && !isRunning && canConfigure ? (
          <EuiButton
            size="s"
            color={status === 'failed' ? 'danger' : 'primary'}
            iconType={status === 'failed' ? 'refresh' : 'play'}
            onClick={() => void runAutomaticSetup()}
            data-test-subj="nightshiftSetupRun"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.RUN_AUTOMATIC_SETUP,
              element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
            })}
          >
            {status === 'failed' ? labels.retry : labels.runSetup}
          </EuiButton>
        ) : undefined
      }
      onDismiss={dismiss}
      toolsProgress={toolsProgress.total > 0 ? toolsProgress : undefined}
      tools={
        <SetupTools
          slack={connections.slack}
          hasSlackAutomation={slackHasAutomation}
          canPostTriageToSlack={canPostTriageToSlack}
          canConfigure={canConfigure}
        />
      }
    />
  );
};

/**
 * The homepage setup: the "Set up nightshift" call to action while the space is not set up, then
 * the result of the automatic steps and the tools left for the user.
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
        disabledReason={
          canEnable ? undefined : serviceAccountsOff ? labels.serviceAccountsOff : labels.needsAdmin
        }
      />
    );
  }
  return <SetupProgress canConfigure={canManageAndConfigure} />;
};
