/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiIcon,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  HealthArea,
  HealthCheck,
  HealthStatus,
  HealthSummary,
} from '@kbn/nightshift-investigations-plugin/common/health';
import { getWorstHealthStatus } from '@kbn/nightshift-investigations-plugin/common/health';
import { useRepairAutomation } from '../../data/automations/use_automations';

export const HEALTH_STATUS_COLOR: Record<HealthStatus, string> = {
  healthy: 'success',
  warning: 'warning',
  error: 'danger',
  unverified: 'hollow',
};

const STATUS_ICON: Record<HealthStatus, string> = {
  healthy: 'checkCircle',
  warning: 'warning',
  error: 'crossCircle',
  unverified: 'question',
};

const STATUS_LABELS: Record<HealthStatus, string> = {
  healthy: i18n.translate('xpack.nightshift.health.status.healthy', {
    defaultMessage: 'Healthy',
  }),
  warning: i18n.translate('xpack.nightshift.health.status.warning', {
    defaultMessage: 'Warning',
  }),
  error: i18n.translate('xpack.nightshift.health.status.error', { defaultMessage: 'Error' }),
  unverified: i18n.translate('xpack.nightshift.health.status.unverified', {
    defaultMessage: 'Unverified',
  }),
};

const AREA_ORDER: HealthArea[] = [
  'infrastructure',
  'automations',
  'model',
  'connectors',
  'alert_triggers',
  'detection',
];

const AREA_LABELS: Record<HealthArea, string> = {
  infrastructure: i18n.translate('xpack.nightshift.health.area.infrastructure', {
    defaultMessage: 'Infrastructure',
  }),
  automations: i18n.translate('xpack.nightshift.health.area.automations', {
    defaultMessage: 'Automations',
  }),
  model: i18n.translate('xpack.nightshift.health.area.model', { defaultMessage: 'Model' }),
  connectors: i18n.translate('xpack.nightshift.health.area.connectors', {
    defaultMessage: 'Connectors',
  }),
  alert_triggers: i18n.translate('xpack.nightshift.health.area.alertTriggers', {
    defaultMessage: 'Alert triggers',
  }),
  detection: i18n.translate('xpack.nightshift.health.area.detection', {
    defaultMessage: 'Detection',
  }),
};

const title = i18n.translate('xpack.nightshift.health.flyoutTitle', {
  defaultMessage: 'Nightshift health',
});
const repairLabel = i18n.translate('xpack.nightshift.health.repair', { defaultMessage: 'Repair' });
const repairHelp = i18n.translate('xpack.nightshift.health.repairHelp', {
  defaultMessage: 'Recreates the missing workflow. The automation stays paused.',
});

const getAreaDescription = (
  area: HealthArea,
  areaChecks: HealthCheck[],
  summary: HealthSummary | undefined
): string | undefined => {
  const isHealthy = areaChecks.every(({ status }) => status === 'healthy');
  switch (area) {
    case 'infrastructure':
      return isHealthy
        ? i18n.translate('xpack.nightshift.health.description.infrastructure', {
            defaultMessage: 'The service account, agent and workflows are in place.',
          })
        : undefined;
    case 'automations': {
      if (!summary) return undefined;
      if (summary.enabledAutomations === 0) {
        return i18n.translate('xpack.nightshift.health.description.noAutomations', {
          defaultMessage: 'No enabled automations to check.',
        });
      }
      const failing = new Set(areaChecks.filter(isProblem).map(({ automationId }) => automationId))
        .size;
      return i18n.translate('xpack.nightshift.health.description.automations', {
        defaultMessage:
          '{working} of {enabled} enabled automations are set up and working. {paused} paused.',
        values: {
          working: Math.max(summary.enabledAutomations - failing, 0),
          enabled: summary.enabledAutomations,
          paused: summary.automations - summary.enabledAutomations,
        },
      });
    }
    case 'model':
      return isHealthy
        ? i18n.translate('xpack.nightshift.health.description.model', {
            defaultMessage: 'The model resolves and its connector has credentials.',
          })
        : undefined;
    case 'connectors':
      if (summary?.connectorReferences === 0) {
        return i18n.translate('xpack.nightshift.health.description.noConnectors', {
          defaultMessage: 'No enabled automation uses a connector.',
        });
      }
      return isHealthy && summary
        ? i18n.translate('xpack.nightshift.health.description.connectors', {
            defaultMessage:
              '{count, plural, one {# connector} other {# connectors}} used by automations exist and have credentials.',
            values: { count: summary.connectorReferences },
          })
        : undefined;
    case 'alert_triggers':
      if (summary?.alertTriggeredAutomations === 0) {
        return i18n.translate('xpack.nightshift.health.description.noAlertTriggers', {
          defaultMessage: 'No enabled automation starts from an alert.',
        });
      }
      return isHealthy && summary
        ? i18n.translate('xpack.nightshift.health.description.alertTriggers', {
            defaultMessage:
              '{count, plural, one {# alert-triggered automation matches} other {# alert-triggered automations match}} an active rule.',
            values: { count: summary.alertTriggeredAutomations },
          })
        : undefined;
    default:
      return undefined;
  }
};

const isProblem = ({ status }: HealthCheck) => status !== 'healthy';

interface HealthFlyoutProps {
  checks: HealthCheck[];
  isComplete: boolean;
  summary?: HealthSummary;
  checkedAt?: number;
  canRepair: boolean;
  onRepaired: () => void;
  onClose: () => void;
}

export function HealthFlyout({
  checks,
  isComplete,
  summary,
  checkedAt,
  canRepair,
  onRepaired,
  onClose,
}: HealthFlyoutProps) {
  const repair = useRepairAutomation();

  return (
    <EuiFlyout onClose={onClose} size="s" aria-labelledby="nightshiftHealthFlyoutTitle">
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id="nightshiftHealthFlyoutTitle">{title}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody data-test-subj="nightshiftHealthFlyout">
        {checkedAt ? (
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.nightshift.health.checkedAt', {
              defaultMessage: 'Last checked at {time}',
              values: { time: new Date(checkedAt).toLocaleTimeString() },
            })}
          </EuiText>
        ) : null}
        {AREA_ORDER.map((area) => {
          const areaChecks = checks.filter((check) => check.area === area);
          if (areaChecks.length === 0 && !(isComplete && area !== 'detection')) return null;
          const areaProblems = areaChecks.filter(isProblem);
          const healthyCount = areaChecks.length - areaProblems.length;
          const areaStatus = getWorstHealthStatus(areaChecks);
          const description = getAreaDescription(area, areaChecks, summary);
          return (
            <div key={area} data-test-subj={`nightshiftHealthArea-${area}`}>
              <EuiSpacer size="m" />
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiIcon
                    type={STATUS_ICON[areaStatus]}
                    color={
                      HEALTH_STATUS_COLOR[areaStatus] === 'hollow'
                        ? 'subdued'
                        : HEALTH_STATUS_COLOR[areaStatus]
                    }
                    title={STATUS_LABELS[areaStatus]}
                    data-test-subj={`nightshiftHealthAreaStatus-${area}-${areaStatus}`}
                  />
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiTitle size="xs">
                    <h3>{AREA_LABELS[area]}</h3>
                  </EuiTitle>
                </EuiFlexItem>
              </EuiFlexGroup>
              {description && (
                <EuiText
                  size="s"
                  color="subdued"
                  data-test-subj={`nightshiftHealthAreaDescription-${area}`}
                >
                  {description}
                </EuiText>
              )}
              {areaProblems.map(({ item, reason, status, fix, automationId }) => (
                <div key={automationId ?? `${item}-${reason}`}>
                  <EuiSpacer size="s" />
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiBadge color={HEALTH_STATUS_COLOR[status]}>
                        {STATUS_LABELS[status]}
                      </EuiBadge>
                    </EuiFlexItem>
                    <EuiFlexItem>
                      <EuiText size="s">
                        <strong>{item}</strong> {reason}
                      </EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                  {fix === 'repair' && automationId && canRepair && (
                    <>
                      <EuiSpacer size="xs" />
                      <EuiText size="xs" color="subdued">
                        {repairHelp}
                      </EuiText>
                      <EuiButton
                        size="s"
                        isLoading={repair.isLoading && repair.variables?.id === automationId}
                        onClick={() =>
                          repair.mutate({ id: automationId, name: item }, { onSuccess: onRepaired })
                        }
                        data-test-subj={`nightshiftHealthRepairButton-${automationId}`}
                      >
                        {repairLabel}
                      </EuiButton>
                    </>
                  )}
                </div>
              ))}
              {healthyCount > 0 && (
                <EuiText size="s" color="subdued">
                  {i18n.translate('xpack.nightshift.health.healthyCount', {
                    defaultMessage: '{count} healthy',
                    values: { count: healthyCount },
                  })}
                </EuiText>
              )}
            </div>
          );
        })}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
}
