/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useState } from 'react';
import moment from 'moment';
import {
  EuiBadge,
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
import {
  CLASSIC_SOURCE_LABEL,
  ELASTIC_SOURCE_ICON,
  UNIVERSAL_SOURCE_LABEL,
} from '@kbn/alerting-v2-episodes-ui/source_labels';
import { formatMetadataListDuration } from '@kbn/alerting-v2-episodes-ui/components/details/translations';
import { AlertingEpisodeGroupingTags } from '@kbn/alerting-v2-episodes-ui/components/grouping/alerting_episode_grouping_tags';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import {
  NIGHTSHIFT_INVESTIGATION_LOCATOR_ID,
  type InvestigationLocatorParams,
} from '@kbn/nightshift-investigations-plugin/common';
import { getFormattedError } from '../../../common/errors';
import { useKibana } from '../../../hooks/use_kibana';
import { getAlertDurationMs } from './active_alert_fields';
import { ActiveAlertsSearch } from './active_alerts_search';
import { canViewAlertDetails } from './can_view_alert_details';
import { type ActiveAlert, useActiveAlerts } from './use_active_alerts';
import { useStartAlertInvestigation } from './use_start_alert_investigation';

/** The details flyout pulls in the Alerting page's alert details, so it loads when one opens. */
const LazyAlertDetailsFlyout = React.lazy(async () => {
  const { AlertDetailsFlyout } = await import('./alert_details_flyout');
  return { default: AlertDetailsFlyout };
});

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

const DETAILS_LABEL = i18n.translate('xpack.nightshift.homepageV2.activeAlerts.detailsButton', {
  defaultMessage: 'View details',
});

const EMPTY_SEARCH_TITLE = i18n.translate(
  'xpack.nightshift.homepageV2.activeAlerts.emptySearchTitle',
  { defaultMessage: 'No active alerts match your search' }
);

const EMPTY_SEARCH_BODY = i18n.translate(
  'xpack.nightshift.homepageV2.activeAlerts.emptySearchBody',
  {
    defaultMessage:
      'A field that only classic or only Universal alerts have leaves the other kind out. Try a broader query.',
  }
);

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

const durationLabel = (durationMs: number) =>
  i18n.translate('xpack.nightshift.homepageV2.activeAlerts.activeFor', {
    defaultMessage: 'Active for {duration}',
    values: { duration: formatMetadataListDuration(durationMs) },
  });

const shownOfTotalLabel = (shown: number, total: number, isApproximate: boolean) =>
  i18n.translate('xpack.nightshift.homepageV2.activeAlerts.shownOfTotal', {
    defaultMessage: 'Showing {shown} of {total}{approximate}',
    values: { shown, total, approximate: isApproximate ? '+' : '' },
  });

interface AlertRowProps {
  alert: ActiveAlert;
  canStart: boolean;
  isStarting: boolean;
  isStartDisabled: boolean;
  investigationUrl?: string;
  onStart: (alertId: string) => void;
  /** Absent when the alert cannot open in the details flyout. */
  onViewDetails?: (alert: ActiveAlert) => void;
}

const AlertRow = ({
  alert,
  canStart,
  isStarting,
  isStartDisabled,
  investigationUrl,
  onStart,
  onViewDetails,
}: AlertRowProps) => {
  const { id, family, ruleName, reason, severity, startedAt, grouping } = alert;
  const durationMs = getAlertDurationMs({ durationMs: alert.durationMs, startedAt });
  return (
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
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                <strong>{ruleName ?? UNNAMED_RULE}</strong>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiBadge
                color="hollow"
                iconType={ELASTIC_SOURCE_ICON}
                data-test-subj="nightshiftHomepageV2AlertSource"
              >
                {family === 'v2' ? UNIVERSAL_SOURCE_LABEL : CLASSIC_SOURCE_LABEL}
              </EuiBadge>
            </EuiFlexItem>
            {grouping.fields.length > 0 && (
              <EuiFlexItem grow={false}>
                <AlertingEpisodeGroupingTags
                  fields={grouping.fields}
                  data={grouping.data}
                  data-test-subj="nightshiftHomepageV2AlertGrouping"
                />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
          {reason && (
            <EuiText size="xs" color="subdued" className="eui-textTruncate" title={reason}>
              {reason}
            </EuiText>
          )}
          {(startedAt || durationMs !== undefined) && (
            <EuiText size="xs" color="subdued" data-test-subj="nightshiftHomepageV2AlertTiming">
              {[
                startedAt ? startedLabel(startedAt) : undefined,
                durationMs !== undefined ? durationLabel(durationMs) : undefined,
              ]
                .filter(Boolean)
                .join(' · ')}
            </EuiText>
          )}
        </EuiFlexItem>
        {onViewDetails && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              iconType="inspect"
              onClick={() => onViewDetails(alert)}
              data-test-subj="nightshiftHomepageV2ViewAlertDetails"
            >
              {DETAILS_LABEL}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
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
};

/** The first onboarding action: the alerts firing right now, each one click from an investigation. */
export function ActiveAlertsSection(): React.ReactElement {
  const services = useKibana().services;
  const { application, share } = services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const investigationLocator = share.url.locators.get<InvestigationLocatorParams>(
    NIGHTSHIFT_INVESTIGATION_LOCATOR_ID
  );
  const [queryString, setQueryString] = useState('');
  const [detailsAlert, setDetailsAlert] = useState<ActiveAlert>();
  const { data: alerts, isLoading, error, totals } = useActiveAlerts(queryString);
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
          title={<h3>{queryString ? EMPTY_SEARCH_TITLE : EMPTY_TITLE}</h3>}
          body={<p>{queryString ? EMPTY_SEARCH_BODY : EMPTY_BODY}</p>}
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
                onViewDetails={canViewAlertDetails(alert, services) ? setDetailsAlert : undefined}
              />
            </EuiFlexItem>
          );
        })}
        {totals && totals.total > alerts.length && (
          <EuiFlexItem>
            <EuiText
              size="xs"
              color="subdued"
              data-test-subj="nightshiftHomepageV2ActiveAlertsShown"
            >
              {shownOfTotalLabel(alerts.length, totals.total, totals.isTotalApproximate)}
            </EuiText>
          </EuiFlexItem>
        )}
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
      <ActiveAlertsSearch onSearch={setQueryString} />
      <EuiSpacer size="s" />
      {renderBody()}
      {detailsAlert && (
        <Suspense fallback={null}>
          <LazyAlertDetailsFlyout alert={detailsAlert} onClose={() => setDetailsAlert(undefined)} />
        </Suspense>
      )}
    </section>
  );
}
