/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

import type {
  FleetServerAgentComponent,
  FleetServerAgentComponentStatus,
  FleetServerAgentComponentUnit,
} from '../../../../../../../../common/types/models/agent';

const getStatusDescription = (status?: FleetServerAgentComponentStatus): string => {
  switch (status) {
    case 'STARTING':
      return i18n.translate(
        'xpack.fleet.agentDetailsIntegrations.inputStatusDescription.starting',
        {
          defaultMessage: 'Starting',
        }
      );
    case 'CONFIGURING':
      return i18n.translate(
        'xpack.fleet.agentDetailsIntegrations.inputStatusDescription.configuring',
        { defaultMessage: 'Configuring' }
      );
    case 'HEALTHY':
      return i18n.translate('xpack.fleet.agentDetailsIntegrations.inputStatusDescription.healthy', {
        defaultMessage: 'Healthy',
      });
    case 'STOPPING':
      return i18n.translate(
        'xpack.fleet.agentDetailsIntegrations.inputStatusDescription.stopping',
        {
          defaultMessage: 'Stopping',
        }
      );
    case 'STOPPED':
      return i18n.translate('xpack.fleet.agentDetailsIntegrations.inputStatusDescription.stopped', {
        defaultMessage: 'Stopped',
      });
    default:
      return i18n.translate('xpack.fleet.agentDetailsIntegrations.inputStatusDefaultDescription', {
        defaultMessage: 'Not available',
      });
  }
};

const getNoErrorDetailsDescription = (): string =>
  i18n.translate('xpack.fleet.agentDetailsIntegrations.inputStatusDescription.noErrorDetails', {
    defaultMessage: 'The agent did not report any error details.',
  });

export class InputStatusFormatter {
  public status?: FleetServerAgentComponentStatus;
  public description?: string;
  public hasError?: boolean;

  constructor(status?: FleetServerAgentComponentStatus, message?: string) {
    this.status = status;
    this.hasError = status === 'FAILED' || status === 'DEGRADED';
    // An empty message is valid (e.g. beats receivers report healthy units with message: ""),
    // so fall back to the reported status; "Not available" only when no status was reported.
    // Error callouts already show the status as their title, so say no details were reported instead.
    this.description =
      message || (this.hasError ? getNoErrorDetailsDescription() : getStatusDescription(status));
  }

  getErrorTitleFromStatus(): string | undefined {
    switch (this.status) {
      case 'FAILED':
        return i18n.translate('xpack.fleet.agentDetailsIntegrations.inputErrorTitle.failed', {
          defaultMessage: 'Failed',
        });
      case 'DEGRADED':
        return i18n.translate('xpack.fleet.agentDetailsIntegrations.inputErrorTitle.degraded', {
          defaultMessage: 'Degraded',
        });
      default:
        return;
    }
  }
}

export const getInputUnitsByPackage = (
  agentComponents: FleetServerAgentComponent[],
  inputOrPackagePolicyId: string
): FleetServerAgentComponentUnit[] => {
  const re = new RegExp(inputOrPackagePolicyId);

  return agentComponents
    .map((c) => c?.units || [])
    .flat()
    .filter((u) => !!u && u.id.match(re));
};

export const getOutputUnitsByPackage = (
  agentComponents: FleetServerAgentComponent[],
  inputOrPackagePolicyId: string
): FleetServerAgentComponentUnit[] => {
  const reId = new RegExp(inputOrPackagePolicyId);

  return agentComponents
    .filter((c) => (c.units ?? []).some((unit) => unit.id.match(reId)))
    .map((c) => c.units || [])
    .flat()
    .filter((u) => !!u && u.type === 'output');
};

export const getOutputUnitsByPackageAndInputType = (
  agentComponents: FleetServerAgentComponent[],
  inputOrPackagePolicyId: string,
  unitType: string
): FleetServerAgentComponentUnit | undefined => {
  const reId = new RegExp(inputOrPackagePolicyId);
  const reUnitType = new RegExp(unitType);

  return agentComponents
    .filter((c) => (c.units ?? []).some((unit) => unit.id.match(reId) && unit.id.match(reUnitType)))
    .map((c) => c.units || [])
    .flat()
    .find((u) => !!u && u.type === 'output');
};
