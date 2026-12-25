/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { useActions, useValues } from 'kea';

import {
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';

import { i18n } from '@kbn/i18n';

import { FormattedMessage } from '@kbn/i18n-react';

import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useKibanaContextForPlugin } from '../../utils/use_kibana';
import { ENTERPRISE_SEARCH_CONNECTOR_CRAWLER_SERVICE_TYPE } from '../../../common/constants';
import { CONNECTOR_DETAIL_TAB_PATH } from '../routes';
import { SyncJobs } from '../search_index/sync_jobs/sync_jobs';

import { ConnectorDetailTabId } from './connector_detail';
import { CancelSyncApiLogic } from '../../api/connector/cancel_sync_api_logic';
import { ConnectorStats } from './connector_stats';
import { StreamingSyncJobPanel } from './streaming_sync_job_panel';
import { ConnectorViewLogic } from './connector_view_logic';
import { generateEncodedPath } from '../shared/encode_path_params';
import { IndexViewLogic } from '../search_index/index_view_logic';
import { EuiButtonTo } from '../shared/react_router_helpers';
import { ConvertConnectorLogic } from '../search_index/connector/native_connector_configuration/convert_connector_logic';
import { ConvertConnectorModal } from '../shared/convert_connector_modal/convert_connector_modal';
import { docLinks } from '../shared/doc_links';
import { useAppContext } from '../../app_context';
import { ConnectorDescription } from './connector_description';
import { DESCRIPTION_LABEL } from '../connectors/translations';

export const ConnectorDetailOverview: React.FC = () => {
  const {
    services: { http },
  } = useKibanaContextForPlugin();
  const isCloud = useAppContext();
  const {
    plugins: { discover },
  } = useAppContext();
  const { indexData } = useValues(IndexViewLogic({ http }));
  const {
    connector,
    error,
    isWaitingOnAgentlessDeployment,
    connectorAgentlessPolicy,
    streamingSyncJob,
  } = useValues(ConnectorViewLogic({ http }));

  const { makeRequest: stopStreaming } = useActions(CancelSyncApiLogic);
  const { showModal } = useActions(ConvertConnectorLogic({ http }));
  const { isModalVisible } = useValues(ConvertConnectorLogic({ http }));

  return (
    <>
      {connector && (
        <>
          <EuiTitle size="xs">
            <h2>{DESCRIPTION_LABEL}</h2>
          </EuiTitle>
          <EuiSpacer size="s" />
          <ConnectorDescription connector={connector} />
          <EuiSpacer />
        </>
      )}
      {isWaitingOnAgentlessDeployment && (
        <>
          <KbnWarningCallout
            announceOnMount
            title={
              <EuiFlexGroup alignItems="center">
                <EuiFlexItem grow={false}>
                  <EuiLoadingSpinner />
                </EuiFlexItem>
                <EuiFlexItem>
                  {i18n.translate(
                    'xpack.contentConnectors.content.connectors.overview.agentlessDeploymentNotReadyCallOut.title',
                    {
                      defaultMessage: 'Provisioning infrastructure',
                    }
                  )}
                </EuiFlexItem>
              </EuiFlexGroup>
            }
            text={i18n.translate(
              'xpack.contentConnectors.content.connectors.overview.agentlessDeploymentNotReadyCallOut.description',
              {
                defaultMessage:
                  'Setting up the agentless infrastructure to run the content crawler.',
              }
            )}
          />
          <EuiSpacer />
        </>
      )}
      {error && (
        <>
          <KbnDangerCallout
            announceOnMount
            title={i18n.translate(
              'xpack.contentConnectors.content.connectors.overview.connectorErrorCallOut.title',
              {
                defaultMessage: 'Your content crawler has reported an error',
              }
            )}
            text={error}
          />
          <EuiSpacer />
        </>
      )}
      {!!connector && !connector.index_name && (
        <>
          <KbnWarningCallout
            announceOnMount
            title={i18n.translate(
              'xpack.contentConnectors.content.connectors.overview.connectorNoIndexCallOut.title',
              {
                defaultMessage: 'Content crawler has no attached index',
              }
            )}
            text={i18n.translate(
              'xpack.contentConnectors.content.connectors.overview.connectorNoIndexCallOut.description',
              {
                defaultMessage:
                  "You won't be able to start syncing until your content crawler is attached to an index.",
              }
            )}
          >
            <EuiButtonTo
              data-test-subj="contentConnectorsConnectorOverviewAttachIndexButton"
              color="warning"
              fill
              to={`${generateEncodedPath(CONNECTOR_DETAIL_TAB_PATH, {
                connectorId: connector.id,
                tabId: ConnectorDetailTabId.CONFIGURATION,
              })}#attachIndexBox`}
            >
              {i18n.translate(
                'xpack.contentConnectors.content.connectors.overview.connectorNoIndexCallOut.buttonLabel',
                {
                  defaultMessage: 'Attach index',
                }
              )}
            </EuiButtonTo>
          </KbnWarningCallout>
          <EuiSpacer />
        </>
      )}
      {!!connector?.index_name && !indexData && (
        <>
          <KbnInfoCallout
            announceOnMount
            title={i18n.translate(
              'xpack.contentConnectors.content.connectors.overview.connectorIndexDoesntExistCallOut.title',
              {
                defaultMessage: "Attached index doesn't exist",
              }
            )}
            text={
              <FormattedMessage
                id="xpack.contentConnectors.content.connectors.overview.connectorIndexDoesntExistCallOut.description"
                defaultMessage="The content crawler will create the index on its next sync, or you can manually create the index {indexName} with your desired settings and mappings."
                values={{
                  indexName: <EuiCode>{connector.index_name}</EuiCode>,
                }}
              />
            }
          />
          <EuiSpacer />
        </>
      )}
      {connector?.is_native && !isCloud && (
        <>
          {isModalVisible && <ConvertConnectorModal />}
          <KbnWarningCallout
            announceOnMount
            title={i18n.translate(
              'xpack.contentConnectors.content.connectors.overview.nativeCloudCallout.title',
              {
                defaultMessage:
                  'Elastic managed content crawlers (formerly native connectors) are no longer supported outside Elastic Cloud',
              }
            )}
            text={
              <FormattedMessage
                id="xpack.contentConnectors.content.connectors.overview.nativeCloudCallout.content"
                defaultMessage="Convert it to a {link}, to be self-hosted on your own infrastructure. Elastic managed content crawlers are available only in your Elastic Cloud deployment."
                values={{
                  link: (
                    <EuiLink
                      data-test-subj="entSearchContent-connectorDetailOverview-nativeCloudCallout-connectorClientLink"
                      data-telemetry-id="entSearchContent-connectorDetailOverview-nativeCloudCallout-connectorClientLink"
                      href={docLinks.buildConnector}
                      target="_blank"
                    >
                      {i18n.translate(
                        'xpack.contentConnectors.content.connectors.overview.nativeCloudCallout.connectorClient',
                        { defaultMessage: 'self-managed content crawler' }
                      )}
                    </EuiLink>
                  ),
                }}
              />
            }
            actionProps={{
              primary: {
                'data-test-subj':
                  'entSearchContent-connectorDetailOverview-nativeCloudCallout-convertToSelfManagedClientButton',
                onClick: () => showModal(),
                children: i18n.translate(
                  'xpack.contentConnectors.content.indices.connectors.overview.convertConnector.buttonLabel',
                  { defaultMessage: 'Convert content crawler' }
                ),
              },
            }}
          />
          <EuiSpacer />
        </>
      )}
      {connector && connector.service_type !== ENTERPRISE_SEARCH_CONNECTOR_CRAWLER_SERVICE_TYPE && (
        <ConnectorStats
          connector={connector}
          indexData={indexData || undefined}
          agentlessOverview={connectorAgentlessPolicy}
        />
      )}
      {connector && connector.service_type !== ENTERPRISE_SEARCH_CONNECTOR_CRAWLER_SERVICE_TYPE && (
        <>
          <EuiSpacer />
          <StreamingSyncJobPanel
            connector={connector}
            syncJob={streamingSyncJob}
            onStopStreaming={(syncJobId) => stopStreaming({ http, syncJobId })}
            onViewDeadLetterDocuments={
              discover?.locator
                ? (dataStream) =>
                    discover.locator?.navigate({
                      query: { esql: `FROM "${dataStream}" | SORT @timestamp DESC | LIMIT 100` },
                      timeRange: { from: 'now-7d', to: 'now' },
                    })
                : undefined
            }
          />
          <SyncJobs connector={connector} />
        </>
      )}
    </>
  );
};
