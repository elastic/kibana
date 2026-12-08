/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFormRow, EuiIconTip, EuiCheckbox } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import { FLEET_HOSTMETRICS_OTEL_PACKAGE, FLEET_SYSTEM_PACKAGE } from '../../../../../../common';
import { outputType } from '../../../../../../common/constants';
import { AgentPolicyPackageBadge } from '../../../components';
import { useGetOutputs } from '../../../hooks';

interface Props {
  isDisabled?: boolean;
  withSysMonitoring: boolean;
  updateSysMonitoring: (newValue: boolean) => void;
  /** Data output of the agent policy; the default data output is used when not set. */
  dataOutputId?: string | null;
}

/**
 * Whether the agent policy's data output is OTLP, in which case Fleet adds the OTel host metrics
 * input package instead of the `system` package for system monitoring.
 */
export function useIsOtlpDataOutput(dataOutputId?: string | null): boolean {
  const { data: outputsData } = useGetOutputs();
  const dataOutput = outputsData?.items.find((output) =>
    dataOutputId ? output.id === dataOutputId : output.is_default
  );

  return dataOutput?.type === outputType.Otlp;
}

/**
 * Package that Fleet adds to a new agent policy for system monitoring, depending on its data output.
 */
export function getSysMonitoringPackageName(isOtlpDataOutput: boolean): string {
  return isOtlpDataOutput ? FLEET_HOSTMETRICS_OTEL_PACKAGE : FLEET_SYSTEM_PACKAGE;
}

export const AgentPolicyFormSystemMonitoringCheckbox: React.FunctionComponent<Props> = ({
  isDisabled = false,
  withSysMonitoring,
  updateSysMonitoring,
  dataOutputId,
}) => {
  const isOtlpDataOutput = useIsOtlpDataOutput(dataOutputId);

  return (
    <EuiFormRow
      helpText={
        isOtlpDataOutput ? (
          <FormattedMessage
            id="xpack.fleet.agentPolicyForm.systemMonitoringOtlpHelpText"
            defaultMessage="This policy uses an OTLP output, so host metrics are collected with OpenTelemetry (beta). System logs are not collected."
          />
        ) : undefined
      }
    >
      <EuiCheckbox
        id="agentPolicyFormSystemMonitoringCheckbox"
        disabled={isDisabled}
        label={
          <>
            <FormattedMessage
              id="xpack.fleet.agentPolicyForm.systemMonitoringText"
              defaultMessage="Collect system logs and metrics"
            />{' '}
            <EuiIconTip
              content={
                isOtlpDataOutput ? (
                  <FormattedMessage
                    id="xpack.fleet.agentPolicyForm.systemMonitoringOtlpTooltipText"
                    defaultMessage="This will also add a {hostmetrics} integration to collect host metrics."
                    values={{
                      hostmetrics: (
                        <AgentPolicyPackageBadge
                          pkgName={FLEET_HOSTMETRICS_OTEL_PACKAGE}
                          pkgTitle={'Host Metrics OpenTelemetry Input Package'}
                        />
                      ),
                    }}
                  />
                ) : (
                  <FormattedMessage
                    id="xpack.fleet.agentPolicyForm.systemMonitoringTooltipText"
                    defaultMessage="This will also add a {system} integration to collect system logs and metrics."
                    values={{
                      system: (
                        <AgentPolicyPackageBadge
                          pkgName={FLEET_SYSTEM_PACKAGE}
                          pkgTitle={'System'}
                        />
                      ),
                    }}
                  />
                )
              }
              position="right"
              type="info"
              color="subdued"
            />
          </>
        }
        checked={withSysMonitoring}
        onChange={() => {
          updateSysMonitoring(!withSysMonitoring);
        }}
        data-test-subj="agentPolicyFormSystemMonitoringCheckbox"
      />
    </EuiFormRow>
  );
};
