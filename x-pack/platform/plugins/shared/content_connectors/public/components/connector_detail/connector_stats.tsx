/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { ReactNode } from 'react';
import React, { useMemo } from 'react';

import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCode,
  EuiCopy,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIcon,
  EuiLink,
  EuiSplitPanel,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import type { Filter } from '@kbn/es-query';
import { FILTERS, FilterStateStore } from '@kbn/es-query';
import type { Connector, ElasticsearchIndex } from '@kbn/search-connectors';
import { ConnectorStatus } from '@kbn/search-connectors';
import { useKibanaContextForPlugin } from '../../utils/use_kibana';

import type { GetConnectorAgentlessPolicyApiResponse } from '../../api/connector/get_connector_agentless_policy_api_logic';
import {
  CONNECTOR_DETAIL_TAB_PATH,
  CONNECTOR_INTEGRATION_DETAIL_PATH,
  FLEET_AGENT_DETAIL_PATH,
  FLEET_POLICY_DETAIL_PATH,
} from '../routes';
import {
  connectorStatusToColor,
  connectorStatusToText,
} from '../../utils/connector_status_helpers';

import { AgentlessConnectorStatusBadge } from './agentless_status_badge';
import { ConnectorDetailTabId } from './connector_detail';
import { generateEncodedPath } from '../shared/encode_path_params';
import { useAppContext } from '../../app_context';
import { showsAgentlessResourcesInFleet } from '../../utils/agentless_resources';
import { EuiButtonEmptyTo, EuiButtonTo } from '../shared/react_router_helpers';

export interface ConnectorStatsProps {
  connector: Connector;
  indexData?: ElasticsearchIndex;
  agentlessOverview?: GetConnectorAgentlessPolicyApiResponse;
}

export interface StatCardProps {
  content: ReactNode;
  footer: ReactNode;
  title: string;
}

export const StatCard: React.FC<StatCardProps> = ({ title, content, footer }) => {
  return (
    <EuiSplitPanel.Outer hasShadow={false} hasBorder grow>
      <EuiSplitPanel.Inner>
        <EuiFlexGroup direction="column" gutterSize="s">
          <EuiFlexItem grow={false}>
            <EuiTitle size="xxxs">
              <h4>{title}</h4>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{content}</EuiFlexItem>
        </EuiFlexGroup>
      </EuiSplitPanel.Inner>
      <EuiSplitPanel.Inner grow={false} color="subdued">
        {footer}
      </EuiSplitPanel.Inner>
    </EuiSplitPanel.Outer>
  );
};

const seeDocumentsLabel = i18n.translate(
  'xpack.contentConnectors.connectorStats.seeDocumentsTextLabel',
  {
    defaultMessage: 'See documents',
  }
);

const pipelinesLabel = i18n.translate('xpack.contentConnectors.connectorStats.managePipelines', {
  defaultMessage: 'Manage pipelines',
});

const configureLabel = i18n.translate('xpack.contentConnectors.connectorStats.configureLink', {
  defaultMessage: 'Configure',
});

const noAgentLabel = i18n.translate('xpack.contentConnectors.connectorStats.noAgentFound', {
  defaultMessage: 'No agent found',
});

const noPolicyLabel = i18n.translate('xpack.contentConnectors.connectorStats.noPolicyFound', {
  defaultMessage: 'No policy found',
});

const LOGS_DATA_VIEW_ID = 'logs-*';

const buildLogsPhraseFilter = (key: string, value: string): Filter => ({
  meta: {
    alias: null,
    disabled: false,
    index: LOGS_DATA_VIEW_ID,
    key,
    negate: false,
    params: { query: value },
    type: FILTERS.PHRASE,
  },
  query: { match_phrase: { [key]: value } },
  $state: { store: FilterStateStore.APP_STATE },
});

export const ConnectorStats: React.FC<ConnectorStatsProps> = ({
  connector,
  indexData,
  agentlessOverview,
}) => {
  const {
    connectorTypes,
    plugins: { discover },
  } = useAppContext();
  const {
    services: { http },
  } = useKibanaContextForPlugin();
  // TODO service_type === "" is considered unknown/custom connector multiple places replace all of them with a better solution
  const CUSTOM_CONNECTOR = useMemo(
    () => connectorTypes.filter(({ serviceType }) => serviceType === ''),
    [connectorTypes]
  );
  const connectorDefinition =
    connectorTypes.find((c) => c.serviceType === connector.service_type) || CUSTOM_CONNECTOR[0];

  const columns = connector.is_native ? 2 : 3;

  const showFleetLinks = useMemo(() => showsAgentlessResourcesInFleet(), []);
  const agnetlessPolicyExists = !!agentlessOverview?.policy;
  const agentlessAgentExists = !!agentlessOverview?.agent;

  const navigateToDiscoverPayload = agentlessAgentExists
    ? {
        dataViewId: LOGS_DATA_VIEW_ID,
        filters: [
          buildLogsPhraseFilter('labels.connector_id', connector.id),
          buildLogsPhraseFilter('elastic_agent.id', agentlessOverview.agent.id),
        ],
        timeRange: {
          from: 'now-6h',
          to: 'now',
        },
        columns: ['message', 'log.level', 'labels.sync_job_id'],
      }
    : {};

  return (
    <EuiFlexGrid columns={columns} direction="row">
      <EuiFlexItem>
        <StatCard
          title={i18n.translate('xpack.contentConnectors.connectorStats.h4.connectorLabel', {
            defaultMessage: 'Content crawler',
          })}
          content={
            <EuiFlexGroup
              gutterSize="m"
              responsive={false}
              alignItems="center"
              justifyContent="spaceBetween"
            >
              {connectorDefinition && connectorDefinition.iconPath && (
                <EuiFlexItem grow={false}>
                  <EuiIcon type={connectorDefinition.iconPath} size="xl" aria-hidden={true} />
                </EuiFlexItem>
              )}
              <EuiFlexItem>
                <EuiText>
                  <p>{connectorDefinition?.name ?? '-'}</p>
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiBadge color={connectorStatusToColor(connector)}>
                  {connectorStatusToText(connector)}
                </EuiBadge>
              </EuiFlexItem>
            </EuiFlexGroup>
          }
          footer={
            <EuiFlexGroup alignItems="center" justifyContent="spaceBetween">
              <EuiFlexItem grow={false}>
                <EuiFlexGroup alignItems="center" gutterSize="xs">
                  <EuiFlexItem grow={false}>
                    <EuiText size="s">
                      <FormattedMessage
                        id="xpack.contentConnectors.connectors.connectorStats.connectorIdLabel"
                        defaultMessage="ID: {connectorId}"
                        values={{
                          connectorId: <EuiCode>{connector.id}</EuiCode>,
                        }}
                      />
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiCopy textToCopy={connector.id}>
                      {(copy) => (
                        <EuiToolTip
                          content={i18n.translate(
                            'xpack.contentConnectors.connectorStats.copyConnectorIdButton',
                            {
                              defaultMessage: 'Copy content crawler ID',
                            }
                          )}
                          disableScreenReaderOutput
                        >
                          <EuiButtonIcon
                            onClick={copy}
                            color="text"
                            iconType="copy"
                            aria-label={i18n.translate(
                              'xpack.contentConnectors.connectorStats.copyConnectorIdButton',
                              {
                                defaultMessage: 'Copy content crawler ID',
                              }
                            )}
                            data-test-subj="copyConnectorIdButton"
                          />
                        </EuiToolTip>
                      )}
                    </EuiCopy>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                {[ConnectorStatus.CONNECTED, ConnectorStatus.CONFIGURED].includes(
                  connector.status
                ) && connector.index_name ? (
                  <EuiButtonEmptyTo
                    data-test-subj="contentConnectorsConnectorStatsConfigureEmptyButton"
                    size="s"
                    to={generateEncodedPath(CONNECTOR_DETAIL_TAB_PATH, {
                      connectorId: connector.id,
                      tabId: ConnectorDetailTabId.CONFIGURATION,
                    })}
                  >
                    {configureLabel}
                  </EuiButtonEmptyTo>
                ) : (
                  <EuiButtonTo
                    data-test-subj="contentConnectorsConnectorStatsConfigureButton"
                    color="primary"
                    size="s"
                    fill
                    to={generateEncodedPath(CONNECTOR_DETAIL_TAB_PATH, {
                      connectorId: connector.id,
                      tabId: ConnectorDetailTabId.CONFIGURATION,
                    })}
                  >
                    {configureLabel}
                  </EuiButtonTo>
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
          }
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <StatCard
          title={i18n.translate('xpack.contentConnectors.connectorStats.indexTitle', {
            defaultMessage: 'Attached index',
          })}
          content={
            connector.index_name ? (
              indexData ? (
                <EuiFlexGroup justifyContent="spaceBetween">
                  <EuiFlexItem grow={false}>
                    <EuiBadge>{connector.index_name}</EuiBadge>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    {/* TODO: Are we not getting the real Index health status?  */}
                    <EuiHealth color="success">
                      <EuiText size="s">
                        {i18n.translate('xpack.contentConnectors.conectors.indexHealth', {
                          defaultMessage: 'Healthy',
                        })}
                      </EuiText>
                    </EuiHealth>
                  </EuiFlexItem>
                </EuiFlexGroup>
              ) : (
                <EuiText size="s" color="warning">
                  {i18n.translate('xpack.contentConnectors.connectorStats.indexDoesntExistLabel', {
                    defaultMessage: "Index doesn't exist",
                  })}
                </EuiText>
              )
            ) : (
              <EuiText size="s" color="danger">
                {i18n.translate('xpack.contentConnectors.connectorStats.noIndexLabel', {
                  defaultMessage: 'No index attached yet',
                })}
              </EuiText>
            )
          }
          footer={
            <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
              <EuiFlexItem>
                <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <EuiIcon type="documents" aria-hidden={true} />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiText size="s">
                      <p>
                        {i18n.translate('xpack.contentConnectors.connectorStats.p.DocumentsLabel', {
                          defaultMessage: '{documentAmount} Documents',
                          values: {
                            documentAmount: indexData?.count ?? 0,
                          },
                        })}
                      </p>
                    </EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonEmptyTo
                  data-test-subj="contentConnectorsConnectorStatsSeeDocumentsButton"
                  isDisabled={!(connector.index_name && indexData)}
                  size="s"
                  to={generateEncodedPath(CONNECTOR_DETAIL_TAB_PATH, {
                    connectorId: connector.id,
                    tabId: ConnectorDetailTabId.DOCUMENTS,
                  })}
                >
                  {seeDocumentsLabel}
                </EuiButtonEmptyTo>
              </EuiFlexItem>
            </EuiFlexGroup>
          }
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <StatCard
          title={i18n.translate('xpack.contentConnectors.connectorStats.pipelinesTitle', {
            defaultMessage: 'Pipelines',
          })}
          content={
            connector.pipeline ? (
              <EuiFlexGroup>
                <EuiFlexItem grow={false}>
                  <EuiBadge>{connector.pipeline.name}</EuiBadge>
                </EuiFlexItem>
              </EuiFlexGroup>
            ) : (
              i18n.translate('xpack.contentConnectors.connectorStats.noPipelineText', {
                defaultMessage: 'None',
              })
            )
          }
          footer={
            <EuiFlexGroup justifyContent="flexEnd">
              <EuiFlexItem grow={false}>
                <EuiLink
                  data-test-subj="contentConnectorsConnectorStatsLink"
                  target={'_blank'}
                  external={false}
                  href={http.basePath.prepend(
                    `/app/management/ingest/ingest_pipelines?pipeline=${connector.pipeline?.name}`
                  )}
                >
                  {pipelinesLabel}
                </EuiLink>
              </EuiFlexItem>
            </EuiFlexGroup>
          }
        />
      </EuiFlexItem>
      {connector.is_native && (
        <EuiFlexItem>
          <StatCard
            title={i18n.translate('xpack.contentConnectors.connectorStats.integrationTitle', {
              defaultMessage: 'Integration',
            })}
            content={
              <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    data-test-subj="contentConnectorsConnectorStatsElasticConnectorsButton"
                    isDisabled={!connector.service_type}
                    iconType="plugs"
                    color="text"
                    href={http.basePath.prepend(
                      generateEncodedPath(CONNECTOR_INTEGRATION_DETAIL_PATH, {
                        serviceType: connector.service_type || '',
                      })
                    )}
                  >
                    Elastic Content Crawlers
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  {agentlessAgentExists ? (
                    <AgentlessConnectorStatusBadge status={agentlessOverview?.agent.status} />
                  ) : (
                    <EuiBadge color="warning">{noAgentLabel}</EuiBadge>
                  )}
                </EuiFlexItem>
              </EuiFlexGroup>
            }
            footer={
              <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    data-test-subj="connectorStatsViewLogsButton"
                    aria-label={i18n.translate(
                      'xpack.contentConnectors.connectorStats.viewLogsButtonLabel',
                      { defaultMessage: 'View logs' }
                    )}
                    disabled={!agentlessAgentExists}
                    iconType="discoverApp"
                    onClick={() => {
                      discover?.locator?.navigate(navigateToDiscoverPayload);
                    }}
                  >
                    {i18n.translate('xpack.contentConnectors.connectorStats.viewLogsButtonLabel', {
                      defaultMessage: 'View logs',
                    })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  {agentlessAgentExists && showFleetLinks && (
                    <EuiButtonEmpty
                      data-test-subj="contentConnectorsConnectorStatsHostOverviewButton"
                      isDisabled={!agentlessOverview || !agentlessOverview.agent.id}
                      size="s"
                      href={http.basePath.prepend(
                        generateEncodedPath(FLEET_AGENT_DETAIL_PATH, {
                          agentId: agentlessOverview.agent.id,
                        })
                      )}
                    >
                      {i18n.translate('xpack.contentConnectors.connectorStats.hostOverview', {
                        defaultMessage: 'Host overview',
                      })}
                    </EuiButtonEmpty>
                  )}
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  {!agnetlessPolicyExists ? (
                    <EuiText size="s" color="warning">
                      {noPolicyLabel}
                    </EuiText>
                  ) : showFleetLinks ? (
                    <EuiButtonEmpty
                      data-test-subj="contentConnectorsConnectorStatsManagePolicyButton"
                      isDisabled={!agentlessOverview || !agentlessOverview.policy.id}
                      size="s"
                      href={http.basePath.prepend(
                        generateEncodedPath(FLEET_POLICY_DETAIL_PATH, {
                          policyId: agentlessOverview.policy.id,
                        })
                      )}
                    >
                      {i18n.translate('xpack.contentConnectors.connectorStats.managePolicy', {
                        defaultMessage: 'Manage policy',
                      })}
                    </EuiButtonEmpty>
                  ) : null}
                </EuiFlexItem>
              </EuiFlexGroup>
            }
          />
        </EuiFlexItem>
      )}
    </EuiFlexGrid>
  );
};
