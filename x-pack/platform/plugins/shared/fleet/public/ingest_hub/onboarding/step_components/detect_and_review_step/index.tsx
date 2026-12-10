/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import type { CloudStart } from '@kbn/cloud-plugin/public';

import { pagePathGetters } from '../../../../constants/page_paths';
import { useGetPackageInfoByKeyQuery } from '../../../../hooks/use_request/epm';
import type {
  EsAssetReference,
  KibanaAssetReference,
} from '../../../../../common/types/models/epm';
import { useOnboardingFlow } from '../../onboarding_flow_context';
import { useReconciledServiceSettings } from '../service_settings_step/use_reconciled_service_settings';
import { useServiceDataDetection } from './use_service_data_detection';
import { DeploymentSummary } from './deployment_summary';
import { AgentSetupCallout } from './agent_setup_callout';
import { AWS_MAIN_PACKAGE_NAME } from '../authenticate_and_deploy_step/deploy_group_helpers';
import { InstalledContent } from './installed_content';
import { useAwsOverviewDashboardUrl } from './use_aws_overview_dashboard_url';
import { StepFooter } from '../step_footer';

interface DetectAndReviewStepProps {
  onContinue: () => void;
  onBack?: () => void;
}

export function DetectAndReviewStep({ onContinue, onBack }: DetectAndReviewStepProps) {
  const { services } = useKibana<CoreStart & { cloud?: CloudStart }>();

  const { servicesStep, awsServicesMap, deploymentMethod } = useOnboardingFlow();
  const { selectedServiceIds } = servicesStep;

  const serviceSettings = useReconciledServiceSettings();

  // Build a display name map: instanceId → name from settings, falling back to matrix name.
  const serviceNames: Record<string, string> = useMemo(() => {
    const names: Record<string, string> = {};
    for (const id of selectedServiceIds) {
      const entry = awsServicesMap?.get(id);
      names[id] = entry?.name ?? id;
    }
    // Also include instances from session storage (for duplicates with custom names).
    for (const inst of serviceSettings?.instances ?? []) {
      names[inst.instanceId] = inst.name;
    }
    return names;
  }, [selectedServiceIds, awsServicesMap, serviceSettings]);

  const { statusByInstanceId, agentInfoByServiceId, receivingCount, unverifiedCount, totalCount } =
    useServiceDataDetection();

  // Installed content — read from AWS package installation.
  const { data: awsPackageData } = useGetPackageInfoByKeyQuery('aws', undefined, { full: true });
  const installationInfo = awsPackageData?.item?.installationInfo;
  const installedKibana: KibanaAssetReference[] = installationInfo?.installed_kibana ?? [];
  const installedEs: EsAssetReference[] = installationInfo?.installed_es ?? [];

  // Resolve the href to [Metrics AWS] Overview for the "Take me to my data" button.
  const overviewHref = useAwsOverviewDashboardUrl(installationInfo);

  // Finish opens Installed integrations with the instances of a deployed package, where this
  // session is listed: the main `aws` package when the session covers it, else the first one. The
  // session is listed under every package it covers.
  const onboardingInstancesPackageName = useMemo(() => {
    const packageNames = new Set(
      selectedServiceIds.flatMap((id) => {
        const packageName = awsServicesMap?.get(id)?.packageName;
        return packageName ? [packageName] : [];
      })
    );
    return packageNames.has(AWS_MAIN_PACKAGE_NAME) || packageNames.size === 0
      ? AWS_MAIN_PACKAGE_NAME
      : [...packageNames][0];
  }, [selectedServiceIds, awsServicesMap]);
  const [installedAppPath, installedPath] = pagePathGetters.integrations_installed({
    viewInstances: onboardingInstancesPackageName,
  });
  const finishHref = services.http.basePath.prepend(`${installedAppPath}${installedPath}`);

  const hasDeployedServices = selectedServiceIds.length > 0;

  return (
    <div data-test-subj="onboardingStep-detect-and-review">
      {/* ── Step header ─────────────────────────────────────────────────────── */}
      <EuiTitle size="s">
        <h2>
          <FormattedMessage
            id="xpack.fleet.ingestHub.detectAndReviewStep.title"
            defaultMessage="Detect & Review"
          />
        </h2>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText color="subdued">
        <p>
          <FormattedMessage
            id="xpack.fleet.ingestHub.detectAndReviewStep.subtitle"
            defaultMessage="Review your deployment and the prebuilt content installed for your services — keep what you need, remove the rest."
          />
        </p>
      </EuiText>
      <EuiSpacer size="l" />

      {/* ── Agent setup callout (agent_based only) ───────────────────────── */}
      {deploymentMethod === 'agent_based' && (
        <>
          <AgentSetupCallout />
          <EuiSpacer size="l" />
        </>
      )}

      {/* ── Deployment summary ───────────────────────────────────────────── */}
      {hasDeployedServices && (
        <>
          <DeploymentSummary
            selectedServiceIds={selectedServiceIds}
            awsServicesMap={awsServicesMap}
            serviceNames={serviceNames}
            statusByInstanceId={statusByInstanceId}
            agentInfoByServiceId={agentInfoByServiceId}
            deploymentMethod={deploymentMethod}
            receivingCount={receivingCount}
            unverifiedCount={unverifiedCount}
            totalCount={totalCount}
          />
          <EuiHorizontalRule />
        </>
      )}

      {/* ── Installed content ────────────────────────────────────────────── */}
      {(installedKibana.length > 0 || installedEs.length > 0) && (
        <>
          <InstalledContent installedKibana={installedKibana} installedEs={installedEs} />
          <EuiSpacer size="l" />
        </>
      )}

      <StepFooter onBack={onBack}>
        <EuiFlexGroup gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              href={finishHref}
              onClick={onContinue}
              data-test-subj="detectAndReviewStep-finishButton"
            >
              <FormattedMessage
                id="xpack.fleet.ingestHub.detectAndReviewStep.finishButton"
                defaultMessage="Finish"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              iconType="sortRight"
              iconSide="right"
              href={overviewHref}
              onClick={onContinue}
              data-test-subj="detectAndReviewStep-continueButton"
            >
              <FormattedMessage
                id="xpack.fleet.ingestHub.detectAndReviewStep.continueButton"
                defaultMessage="Take me to my data"
              />
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </StepFooter>
    </div>
  );
}
