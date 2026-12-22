/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiStepNumber,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import type { DocLinksStart } from '@kbn/core/public';
import { FormattedMessage } from '@kbn/i18n-react';
import type { QueryLogsDeployment } from '../deployment';

interface NotEnabledPromptProps {
  deployment: QueryLogsDeployment;
  docLinks: DocLinksStart;
  cloudDeploymentUrl?: string;
}

const settingName = <code>elasticsearch.querylog.enabled</code>;

const enableSettingStep = (
  <FormattedMessage
    id="xpack.queryLogs.notEnabled.enableSettingStep"
    defaultMessage="Set the {settingName} cluster setting to true."
    values={{ settingName }}
  />
);

const setupStepsByDeployment: Record<QueryLogsDeployment, React.ReactNode[]> = {
  ech: [
    <FormattedMessage
      id="xpack.queryLogs.notEnabled.echShipperStep"
      defaultMessage="Turn on Logs and metrics for this deployment to ship query logs to your log destination cluster."
    />,
    enableSettingStep,
  ],
  selfManaged: [
    enableSettingStep,
    <FormattedMessage
      id="xpack.queryLogs.notEnabled.selfManagedShipperStep"
      defaultMessage="Elasticsearch writes query logs to a file but does not index them. Use Elastic Agent or Filebeat to ship the file to this cluster."
    />,
  ],
};

const descriptionByDeployment: Record<QueryLogsDeployment, React.ReactNode> = {
  ech: (
    <FormattedMessage
      id="xpack.queryLogs.notEnabled.description"
      defaultMessage="To see query logs here, turn on log shipping for this deployment and enable query logging in Elasticsearch."
    />
  ),
  selfManaged: (
    <FormattedMessage
      id="xpack.queryLogs.notEnabled.selfManagedDescription"
      defaultMessage="Query logging is configured in Elasticsearch. Follow these steps to enable it and send query logs to this cluster."
    />
  ),
};

const features: Array<{
  id: string;
  iconType: IconType;
  title: React.ReactNode;
  body: React.ReactNode;
}> = [
  {
    id: 'sources',
    iconType: 'users',
    title: (
      <FormattedMessage
        id="xpack.queryLogs.notEnabled.sourcesFeatureTitle"
        defaultMessage="See where queries come from"
      />
    ),
    body: (
      <FormattedMessage
        id="xpack.queryLogs.notEnabled.sourcesFeatureDescription"
        defaultMessage="Break traffic down by API key, app, and client library, so you know which service is sending what."
      />
    ),
  },
  {
    id: 'problems',
    iconType: 'chartGauge',
    title: (
      <FormattedMessage
        id="xpack.queryLogs.notEnabled.problemsFeatureTitle"
        defaultMessage="Spot slow and failing searches"
      />
    ),
    body: (
      <FormattedMessage
        id="xpack.queryLogs.notEnabled.problemsFeatureDescription"
        defaultMessage="Filter to errors, slow queries, and searches that returned nothing, then open the exact request body."
      />
    ),
  },
  {
    id: 'dashboard',
    iconType: 'dashboardApp',
    title: (
      <FormattedMessage
        id="xpack.queryLogs.notEnabled.dashboardFeatureTitle"
        defaultMessage="Get a dashboard automatically"
      />
    ),
    body: (
      <FormattedMessage
        id="xpack.queryLogs.notEnabled.dashboardFeatureDescription"
        defaultMessage="A generated Query logs dashboard shows volume, latency, errors, and top queries once data arrives."
      />
    ),
  },
];

export const NotEnabledPrompt = ({
  deployment,
  docLinks,
  cloudDeploymentUrl,
}: NotEnabledPromptProps) => {
  const setupSteps = setupStepsByDeployment[deployment];

  return (
    <div data-test-subj="queryLogsNotEnabledPrompt">
      <EuiPanel color="subdued" paddingSize="l">
        <EuiFlexGroup direction="column" alignItems="center" gutterSize="m">
          <EuiFlexItem grow={false}>
            <EuiIcon type="document" size="xxl" color="subdued" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiTitle size="m">
              <h2>
                <FormattedMessage
                  id="xpack.queryLogs.notEnabled.title"
                  defaultMessage="Enable query logs"
                />
              </h2>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText textAlign="center" color="subdued">
              <p>{descriptionByDeployment[deployment]}</p>
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup justifyContent="center" gutterSize="s" responsive={false}>
              {deployment === 'ech' && cloudDeploymentUrl ? (
                <EuiFlexItem grow={false}>
                  <EuiButton
                    fill
                    href={cloudDeploymentUrl}
                    target="_blank"
                    data-test-subj="queryLogsGoToDeploymentLink"
                  >
                    <FormattedMessage
                      id="xpack.queryLogs.notEnabled.goToDeploymentLink"
                      defaultMessage="Go to deployment"
                    />
                  </EuiButton>
                </EuiFlexItem>
              ) : null}
              <EuiFlexItem grow={false}>
                <EuiButton
                  href={docLinks.links.management.queryLogs}
                  target="_blank"
                  data-test-subj="queryLogsGoToDocsLink"
                >
                  <FormattedMessage
                    id="xpack.queryLogs.notEnabled.readTheDocsLink"
                    defaultMessage="Read the guide"
                  />
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="l" />
        <EuiPanel paddingSize="m" hasBorder={true}>
          <EuiFlexGroup component="ol" direction="column" gutterSize="m">
            {setupSteps.map((step, index) => (
              <EuiFlexItem component="li" key={index}>
                <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <EuiStepNumber number={index + 1} status="incomplete" titleSize="xs" />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiText size="s">{step}</EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </EuiPanel>
      </EuiPanel>
      <EuiSpacer size="l" />
      <EuiFlexGroup gutterSize="m">
        {features.map((feature) => (
          <EuiFlexItem key={feature.id}>
            <EuiPanel paddingSize="l">
              <EuiIcon type={feature.iconType} size="l" aria-hidden={true} />
              <EuiSpacer size="m" />
              <EuiTitle size="xxs">
                <h3>{feature.title}</h3>
              </EuiTitle>
              <EuiSpacer size="s" />
              <EuiText size="s" color="subdued">
                <p>{feature.body}</p>
              </EuiText>
            </EuiPanel>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </div>
  );
};
