/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { DEFAULT_TRIAGE_AUTOMATION_ID } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useFetchAutomations } from '../../../data/automations/use_automations';
import { useIsMobile } from '../../../hooks/use_is_mobile';
import { useKibana } from '../../../hooks/use_kibana';
import { useActiveAlerts } from '../active_alerts/use_active_alerts';
import { HOME_SECTION_IDS, TurnOnDetectionButton } from './turn_on_detection_button';
import type { EnableDetection } from './use_enable_detection';

const scrollToSection = (id: string): void =>
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

const labels = {
  title: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.title', {
    defaultMessage: 'Elastic nightshift is always on',
  }),
  subtitle: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.subtitle', {
    defaultMessage:
      'It watches your data for problems, investigates what fires, and follows up for you, day and night.',
  }),
  on: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.on', { defaultMessage: 'On' }),
  off: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.off', { defaultMessage: 'Off' }),
  open: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.open', { defaultMessage: 'Open' }),
  investigations: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.investigations', {
    defaultMessage: 'Investigations',
  }),
  alertsFiring: (count: number) =>
    i18n.translate('xpack.nightshift.homepageV2.alwaysOn.alertsFiring', {
      defaultMessage: '{count, plural, one {# alert} other {# alerts}} firing now',
      values: { count },
    }),
  nothingFiring: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.nothingFiring', {
    defaultMessage: 'Nothing is firing. Alerts show up here, one click from an investigation.',
  }),
  investigate: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.investigate', {
    defaultMessage: 'Investigate an alert',
  }),
  detections: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.detections', {
    defaultMessage: 'Detections',
  }),
  watching: (count: number) =>
    i18n.translate('xpack.nightshift.homepageV2.alwaysOn.watching', {
      defaultMessage: 'Watching {count, plural, one {# source} other {# sources}}',
      values: { count },
    }),
  detectionsOff: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.detectionsOff', {
    defaultMessage: 'Finds problems in your logs, metrics and traces before an alert fires.',
  }),
  turnOnDetection: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.turnOnDetection', {
    defaultMessage: 'Turn on detection',
  }),
  automations: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.automations', {
    defaultMessage: 'Automations',
  }),
  running: (count: number) =>
    i18n.translate('xpack.nightshift.homepageV2.alwaysOn.running', {
      defaultMessage: '{count, plural, one {# automation} other {# automations}} running',
      values: { count },
    }),
  automationsOff: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.automationsOff', {
    defaultMessage: 'Investigates new alerts, Slack messages or a schedule without being asked.',
  }),
  postTriageToSlack: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.postTriageToSlack', {
    defaultMessage: 'Post triage to Slack',
  }),
  addAutomation: i18n.translate('xpack.nightshift.homepageV2.alwaysOn.addAutomation', {
    defaultMessage: 'Add an automation',
  }),
};

interface TileProps {
  id: 'investigations' | 'detections' | 'automations';
  iconType: string;
  name: string;
  isOn: boolean;
  isLoading: boolean;
  detail: string;
  openPath: string;
  openAction: string;
  action?: React.ReactNode;
}

const Tile = ({
  id,
  iconType,
  name,
  isOn,
  isLoading,
  detail,
  openPath,
  openAction,
  action,
}: TileProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      data-test-subj={`nightshiftAlwaysOnTile-${id}`}
      css={css`
        display: flex;
        flex-direction: column;
        height: 100%;
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type={iconType} size="m" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiTitle size="xxs">
            <h3>{name}</h3>
          </EuiTitle>
        </EuiFlexItem>
        {!isLoading && (
          <EuiFlexItem grow={false}>
            <EuiBadge
              color={isOn ? 'success' : 'hollow'}
              data-test-subj={`nightshiftAlwaysOnTileStatus-${id}`}
            >
              {isOn ? labels.on : labels.off}
            </EuiBadge>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <div
        css={css`
          flex-grow: 1;
          margin-block: ${euiTheme.size.s} ${euiTheme.size.m};
        `}
      >
        {isLoading ? (
          <EuiSkeletonText lines={2} size="s" />
        ) : (
          <EuiText size="s" color={isOn ? 'default' : 'subdued'}>
            {detail}
          </EuiText>
        )}
      </div>
      <EuiFlexGroup
        gutterSize="m"
        alignItems="center"
        justifyContent="spaceBetween"
        responsive={false}
      >
        <EuiFlexItem grow={false}>{action}</EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiLink
            href={application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: openPath })}
            data-test-subj={`nightshiftAlwaysOnTileOpen-${id}`}
            {...getEbtProps({ action: openAction, element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2 })}
          >
            {labels.open}
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

const ScrollButton = ({
  target,
  label,
  testSubject,
  action,
}: {
  target: string;
  label: string;
  testSubject: string;
  action: string;
}): React.ReactElement => (
  <EuiButton
    size="s"
    color="text"
    onClick={() => scrollToSection(target)}
    data-test-subj={testSubject}
    {...getEbtProps({ action, element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2 })}
  >
    {label}
  </EuiButton>
);

/**
 * The homepage's first view: what Nightshift runs on its own, each part one click from on. The
 * setup section sits between the heading and the tiles.
 */
export const AlwaysOnStatus = ({
  detection,
  setup,
}: {
  detection: EnableDetection;
  setup?: React.ReactNode;
}): React.ReactElement => {
  const isMobile = useIsMobile();
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const alerts = useActiveAlerts();
  const automations = useFetchAutomations();
  const alertCount = alerts.totals?.total ?? alerts.data?.length ?? 0;
  const automationList = automations.data?.automations ?? [];
  const runningCount = automationList.filter(({ isEnabled }) => isEnabled).length;
  const isTriageKibanaOnly = automationList.some(
    ({ id, completions }) => id === DEFAULT_TRIAGE_AUTOMATION_ID && completions.length === 0
  );

  return (
    <section data-test-subj="nightshiftAlwaysOnStatus">
      <EuiTitle size="l">
        <h1>{labels.title}</h1>
      </EuiTitle>
      <EuiText size="m" color="subdued">
        <p>{labels.subtitle}</p>
      </EuiText>
      <EuiSpacer size="l" />
      {setup}
      <div
        css={css`
          display: grid;
          grid-template-columns: repeat(${isMobile ? 1 : 3}, minmax(0, 1fr));
          gap: ${euiTheme.size.m};
        `}
      >
        <Tile
          id="investigations"
          iconType="productAgent"
          name={labels.investigations}
          isOn={true}
          isLoading={alerts.isLoading}
          detail={alertCount > 0 ? labels.alertsFiring(alertCount) : labels.nothingFiring}
          openPath="/"
          openAction={NIGHTSHIFT_EBT_ACTIONS.VIEW_INVESTIGATIONS}
          action={
            alertCount > 0 ? (
              <ScrollButton
                target={HOME_SECTION_IDS.investigations}
                label={labels.investigate}
                testSubject="nightshiftAlwaysOnInvestigate"
                action={NIGHTSHIFT_EBT_ACTIONS.OPEN_START_INVESTIGATION}
              />
            ) : undefined
          }
        />
        <Tile
          id="detections"
          iconType="radar"
          name={labels.detections}
          isOn={detection.isEnabled}
          isLoading={detection.isLoading}
          detail={
            detection.isEnabled ? labels.watching(detection.sources.length) : labels.detectionsOff
          }
          openPath={detection.isEnabled ? '/detections/events' : '/detections'}
          openAction={NIGHTSHIFT_EBT_ACTIONS.VIEW_DETECTIONS}
          action={
            detection.isEnabled ? undefined : (
              <TurnOnDetectionButton
                detection={detection}
                label={labels.turnOnDetection}
                testSubject="nightshiftAlwaysOnTurnOnDetection"
              />
            )
          }
        />
        <Tile
          id="automations"
          iconType="workflow"
          name={labels.automations}
          isOn={runningCount > 0}
          isLoading={automations.isLoading}
          detail={runningCount > 0 ? labels.running(runningCount) : labels.automationsOff}
          openPath="/automations"
          openAction={NIGHTSHIFT_EBT_ACTIONS.VIEW_AUTOMATIONS}
          action={
            runningCount > 0 ? (
              canManage && isTriageKibanaOnly ? (
                <EuiLink
                  href={application.getUrlForApp(NIGHTSHIFT_APP_ID, {
                    path: `/automations/${DEFAULT_TRIAGE_AUTOMATION_ID}`,
                  })}
                  data-test-subj="nightshiftAlwaysOnPostTriageToSlack"
                  {...getEbtProps({
                    action: NIGHTSHIFT_EBT_ACTIONS.EDIT_AUTOMATION,
                    element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2,
                  })}
                >
                  {labels.postTriageToSlack}
                </EuiLink>
              ) : undefined
            ) : (
              <EuiButton
                size="s"
                color="text"
                href={application.getUrlForApp(NIGHTSHIFT_APP_ID, {
                  path: '/automations?tab=templates',
                })}
                data-test-subj="nightshiftAlwaysOnAddAutomation"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.CREATE_AUTOMATION,
                  element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2,
                })}
              >
                {labels.addAutomation}
              </EuiButton>
            )
          }
        />
      </div>
    </section>
  );
};
