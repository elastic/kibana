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
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  HealthArea,
  HealthCheck,
  HealthStatus,
} from '@kbn/nightshift-investigations-plugin/common/health';
import { useRepairAutomation } from '../../data/automations/use_automations';

export const HEALTH_STATUS_COLOR: Record<HealthStatus, string> = {
  healthy: 'success',
  warning: 'warning',
  error: 'danger',
  unverified: 'hollow',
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
const allPassed = i18n.translate('xpack.nightshift.health.allPassed', {
  defaultMessage: 'All checks passed',
});
const repairLabel = i18n.translate('xpack.nightshift.health.repair', { defaultMessage: 'Repair' });
const repairHelp = i18n.translate('xpack.nightshift.health.repairHelp', {
  defaultMessage: 'Recreates the missing workflow. The automation stays paused.',
});

const isProblem = ({ status }: HealthCheck) => status !== 'healthy';

interface HealthFlyoutProps {
  checks: HealthCheck[];
  isComplete: boolean;
  canRepair: boolean;
  onRepaired: () => void;
  onClose: () => void;
}

export function HealthFlyout({
  checks,
  isComplete,
  canRepair,
  onRepaired,
  onClose,
}: HealthFlyoutProps) {
  const repair = useRepairAutomation();
  const problems = checks.filter(isProblem);

  return (
    <EuiFlyout onClose={onClose} size="s" aria-labelledby="nightshiftHealthFlyoutTitle">
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id="nightshiftHealthFlyoutTitle">{title}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody data-test-subj="nightshiftHealthFlyout">
        {isComplete && problems.length === 0 && <EuiText size="s">{allPassed}</EuiText>}
        {AREA_ORDER.map((area) => {
          const areaChecks = checks.filter((check) => check.area === area);
          if (areaChecks.length === 0) return null;
          const areaProblems = areaChecks.filter(isProblem);
          const healthyCount = areaChecks.length - areaProblems.length;
          return (
            <div key={area} data-test-subj={`nightshiftHealthArea-${area}`}>
              <EuiSpacer size="m" />
              <EuiTitle size="xs">
                <h3>{AREA_LABELS[area]}</h3>
              </EuiTitle>
              {areaProblems.map(({ item, reason, status, fix, automationId }) => (
                <div key={automationId ?? `${item}-${reason}`}>
                  <EuiSpacer size="s" />
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiBadge color={HEALTH_STATUS_COLOR[status]}>{status}</EuiBadge>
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
