/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { AppHeader, type AppHeaderMetadataItems } from '@kbn/app-header';
import type { DocLinksStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { PLUGIN_NAME } from '../../common/constants';
import type { QueryLogsDeployment } from '../deployment';

const waitingStatus: AppHeaderMetadataItems = [
  {
    type: 'health',
    label: i18n.translate('xpack.queryLogs.waiting.status', { defaultMessage: 'Waiting for data' }),
    color: 'warning',
    'data-test-subj': 'queryLogsWaitingStatus',
  },
];

const sampleRequest = String.raw`curl -H "Authorization: ApiKey $ES_API_KEY" \
  "$ES_URL/$INDEX/_search?size=0"`;

interface WaitingPromptProps {
  deployment: QueryLogsDeployment;
  docLinks: DocLinksStart;
  cloudDeploymentUrl?: string;
  onCheckAgain: () => void;
  isChecking: boolean;
  checkFailed: boolean;
}

export const WaitingPrompt = ({
  deployment,
  docLinks,
  cloudDeploymentUrl,
  onCheckAgain,
  isChecking,
  checkFailed,
}: WaitingPromptProps) => (
  <div data-test-subj="queryLogsWaitingPrompt">
    <AppHeader title={PLUGIN_NAME} spacing="flush" metadata={waitingStatus} />
    <EuiSpacer size="l" />
    <EuiPanel color="subdued" paddingSize="m">
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type="checkCircleFill" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s">
            <p>
              <strong>
                <FormattedMessage
                  id="xpack.queryLogs.waiting.loggingOn"
                  defaultMessage="Query logging is on."
                />
              </strong>{' '}
              {deployment === 'ech' ? (
                <FormattedMessage
                  id="xpack.queryLogs.waiting.echShipping"
                  defaultMessage="Check that Logs and metrics sends query logs to this deployment. If you send logs to another deployment, open Query logs there."
                />
              ) : (
                <FormattedMessage
                  id="xpack.queryLogs.waiting.selfManagedShipping"
                  defaultMessage="Check that Elastic Agent or Filebeat sends query logs to this cluster. If you send logs to another cluster, open Query logs there."
                />
              )}
            </p>
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
    <EuiSpacer size="l" />
    {checkFailed && !isChecking ? (
      <>
        <KbnDangerCallout
          announceOnMount
          title={
            <FormattedMessage
              id="xpack.queryLogs.waiting.checkError"
              defaultMessage="Unable to check for query logs."
            />
          }
        />
        <EuiSpacer size="l" />
      </>
    ) : null}
    <EuiPanel paddingSize="l">
      <EuiText textAlign="center">
        <EuiIcon type="magnify" size="xxl" color="subdued" aria-hidden={true} />
        <EuiTitle size="m">
          <h2>
            <FormattedMessage
              id="xpack.queryLogs.waiting.title"
              defaultMessage="No queries logged yet"
            />
          </h2>
        </EuiTitle>
        <p>
          <FormattedMessage
            id="xpack.queryLogs.waiting.instructions"
            defaultMessage="Run a search, then check again. New logs may not appear immediately."
          />
        </p>
        <p>
          <FormattedMessage
            id="xpack.queryLogs.waiting.requestVariables"
            defaultMessage="To try this request, set {url} to your Elasticsearch endpoint, {key} to your encoded API key, and {index} to an index the key can read."
            values={{
              url: <code>ES_URL</code>,
              key: <code>ES_API_KEY</code>,
              index: <code>INDEX</code>,
            }}
          />
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiCodeBlock language="bash" isCopyable paddingSize="m">
        {sampleRequest}
      </EuiCodeBlock>
      <EuiSpacer size="m" />
      <EuiFlexGroup justifyContent="center" gutterSize="s" wrap>
        <EuiFlexItem grow={false}>
          <EuiButton fill iconType="refresh" onClick={onCheckAgain} isLoading={isChecking}>
            <FormattedMessage
              id="xpack.queryLogs.waiting.checkAgain"
              defaultMessage="Check again"
            />
          </EuiButton>
        </EuiFlexItem>
        {deployment === 'ech' && cloudDeploymentUrl ? (
          <EuiFlexItem grow={false}>
            <EuiButton href={cloudDeploymentUrl} target="_blank">
              <FormattedMessage
                id="xpack.queryLogs.waiting.goToDeploymentLink"
                defaultMessage="Go to deployment"
              />
            </EuiButton>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem grow={false}>
          <EuiButton href={docLinks.links.management.queryLogs} target="_blank">
            <FormattedMessage
              id="xpack.queryLogs.waiting.readTheGuideLink"
              defaultMessage="Read the guide"
            />
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  </div>
);
