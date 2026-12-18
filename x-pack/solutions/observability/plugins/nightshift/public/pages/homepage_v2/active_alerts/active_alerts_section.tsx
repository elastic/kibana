/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import moment from 'moment';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import {
  NIGHTSHIFT_INVESTIGATION_LOCATOR_ID,
  type InvestigationLocatorParams,
} from '@kbn/nightshift-investigations-plugin/common';
import { getFormattedError } from '../../../common/errors';
import { useKibana } from '../../../hooks/use_kibana';
import { type ActiveAlert, useActiveAlerts } from './use_active_alerts';
import { useStartAlertInvestigation } from './use_start_alert_investigation';

const SEVERITY_COLORS: Record<string, string> = {
  critical: 'danger',
  high: 'danger',
  medium: 'warning',
  low: 'primary',
  warning: 'warning',
};

const TITLE = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.title', {
  defaultMessage: 'Active alerts',
});

const DESCRIPTION = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.description', {
  defaultMessage: 'Pick an alert and Elastic nightshift will investigate it for you.',
});

const START_LABEL = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.startButton', {
  defaultMessage: 'Start investigation',
});

const VIEW_LABEL = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.viewButton', {
  defaultMessage: 'View investigation',
});

const UNNAMED_RULE = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.unnamedRule', {
  defaultMessage: 'Unnamed rule',
});

const LOAD_ERROR_TITLE = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.loadError', {
  defaultMessage: 'Could not load active alerts',
});

const EMPTY_TITLE = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.emptyTitle', {
  defaultMessage: 'No active alerts',
});

const EMPTY_BODY = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.emptyBody', {
  defaultMessage: 'Nothing is firing right now. New alerts show up here as soon as they start.',
});

const severityLabel = (severity?: string) =>
  severity
    ? i18n.translate('xpack.nightshift.homepageV2.activeAlerts.severity', {
        defaultMessage: 'Severity: {severity}',
        values: { severity },
      })
    : i18n.translate('xpack.nightshift.homepageV2.activeAlerts.noSeverity', {
        defaultMessage: 'No severity',
      });

const startedLabel = (startedAt: string) =>
  i18n.translate('xpack.nightshift.homepageV2.activeAlerts.startedAt', {
    defaultMessage: 'Started {relativeTime}',
    values: { relativeTime: moment(startedAt).fromNow() },
  });

interface AlertRowProps {
  alert: ActiveAlert;
  canStart: boolean;
  isStarting: boolean;
  isStartDisabled: boolean;
  investigationUrl?: string;
  onStart: (alertId: string) => void;
}

const AlertRow = ({
  alert: { id, ruleName, reason, severity, startedAt },
  canStart,
  isStarting,
  isStartDisabled,
  investigationUrl,
  onStart,
}: AlertRowProps) => (
  <EuiPanel hasBorder paddingSize="m" data-test-subj="nightshiftHomepageV2ActiveAlert">
    <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIconTip
          type="bell"
          size="l"
          color={(severity && SEVERITY_COLORS[severity]) || 'subdued'}
          content={severityLabel(severity)}
          aria-label={severityLabel(severity)}
          iconProps={{ 'data-test-subj': 'nightshiftHomepageV2AlertSeverityIcon' }}
        />
      </EuiFlexItem>
      <EuiFlexItem css={{ minWidth: 0 }}>
        <EuiText size="s">
          <strong>{ruleName ?? UNNAMED_RULE}</strong>
        </EuiText>
        {reason && (
          <EuiText size="xs" color="subdued" className="eui-textTruncate" title={reason}>
            {reason}
          </EuiText>
        )}
        {startedAt && (
          <EuiText size="xs" color="subdued">
            {startedLabel(startedAt)}
          </EuiText>
        )}
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        {investigationUrl ? (
          <EuiButtonEmpty
            size="s"
            href={investigationUrl}
            data-test-subj="nightshiftHomepageV2ViewInvestigation"
          >
            {VIEW_LABEL}
          </EuiButtonEmpty>
        ) : canStart ? (
          <EuiButton
            size="s"
            fill
            iconType="productAgent"
            isLoading={isStarting}
            isDisabled={isStartDisabled}
            onClick={() => onStart(id)}
            data-test-subj="nightshiftHomepageV2StartInvestigation"
          >
            {START_LABEL}
          </EuiButton>
        ) : null}
      </EuiFlexItem>
    </EuiFlexGroup>
  </EuiPanel>
);

/** The first onboarding action: the alerts firing right now, each one click from an investigation. */
export function ActiveAlertsSection(): React.ReactElement {
  const { application, share } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const investigationLocator = share.url.locators.get<InvestigationLocatorParams>(
    NIGHTSHIFT_INVESTIGATION_LOCATOR_ID
  );
  const { data: alerts, isLoading, error } = useActiveAlerts();
  const { canStart, startInvestigation, startingAlertId, startedInvestigations } =
    useStartAlertInvestigation();

  const renderBody = () => {
    if (isLoading) {
      return (
        <EuiFlexGroup justifyContent="center">
          <EuiLoadingSpinner size="l" data-test-subj="nightshiftHomepageV2ActiveAlertsLoading" />
        </EuiFlexGroup>
      );
    }
    if (error) {
      return (
        <EuiCallOut announceOnMount color="danger" iconType="error" title={LOAD_ERROR_TITLE}>
          {getFormattedError(error).message}
        </EuiCallOut>
      );
    }
    if (!alerts?.length) {
      return (
        <EuiEmptyPrompt
          iconType="check"
          titleSize="xs"
          title={<h3>{EMPTY_TITLE}</h3>}
          body={<p>{EMPTY_BODY}</p>}
          data-test-subj="nightshiftHomepageV2ActiveAlertsEmpty"
        />
      );
    }
    return (
      <EuiFlexGroup direction="column" gutterSize="s">
        {alerts.map((alert) => {
          const investigationId = startedInvestigations[alert.id];
          return (
            <EuiFlexItem key={alert.id}>
              <AlertRow
                alert={alert}
                canStart={canManage && canStart}
                isStarting={startingAlertId === alert.id}
                isStartDisabled={startingAlertId !== undefined}
                investigationUrl={
                  investigationId
                    ? investigationLocator?.getRedirectUrl({ investigationId })
                    : undefined
                }
                onStart={startInvestigation}
              />
            </EuiFlexItem>
          );
        })}
      </EuiFlexGroup>
    );
  };

  return (
    <section data-test-subj="nightshiftHomepageV2ActiveAlerts">
      <EuiTitle size="s">
        <h2>{TITLE}</h2>
      </EuiTitle>
      <EuiText size="s" color="subdued">
        <p>{DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="m" />
      {renderBody()}
    </section>
  );
}
