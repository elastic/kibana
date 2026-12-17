/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MakeLogicType } from 'kea';
import { kea } from 'kea';

import { i18n } from '@kbn/i18n';

import type {
  Connector,
  ConnectorSyncJob,
  ElasticsearchViewIndex,
  IngestionMethod,
  IngestPipelineParams,
} from '@kbn/search-connectors';

import { getStreamingSyncJobId } from '@kbn/search-connectors';

import type { HttpSetup } from '@kbn/core/public';
import type {
  CachedFetchConnectorByIdApiLogicActions,
  CachedFetchConnectorByIdApiLogicValues,
} from '../../api/connector/cached_fetch_connector_by_id_api_logic';
import { CachedFetchConnectorByIdApiLogic } from '../../api/connector/cached_fetch_connector_by_id_api_logic';

import type { GenerateConnectorApiKeyApiLogicActions } from '../../api/connector/generate_connector_api_key_api_logic';
import { GenerateConnectorApiKeyApiLogic } from '../../api/connector/generate_connector_api_key_api_logic';
import type {
  GetConnectorAgentlessPolicyApiLogicActions,
  GetConnectorAgentlessPolicyApiResponse,
} from '../../api/connector/get_connector_agentless_policy_api_logic';
import { GetConnectorAgentlessPolicyApiLogic } from '../../api/connector/get_connector_agentless_policy_api_logic';
import type { PostConnectorConfigurationActions } from '../../api/connector/update_connector_configuration_api_logic';
import { ConnectorConfigurationApiLogic } from '../../api/connector/update_connector_configuration_api_logic';
import type {
  FetchStreamingSyncJobActions,
  FetchStreamingSyncJobResponse,
} from '../../api/connector/fetch_streaming_sync_job_api_logic';
import { FetchStreamingSyncJobApiLogic } from '../../api/connector/fetch_streaming_sync_job_api_logic';
import type { InstallDeadLetterTemplateActions } from '../../api/connector/install_dead_letter_template_api_logic';
import { InstallDeadLetterTemplateApiLogic } from '../../api/connector/install_dead_letter_template_api_logic';
import type { FetchIndexActions } from '../../api/index/fetch_index_api_logic';
import { FetchIndexApiLogic } from '../../api/index/fetch_index_api_logic';

import {
  hasAdvancedFilteringFeature,
  hasBasicFilteringFeature,
  hasDocumentLevelSecurityFeature,
  hasIncrementalSyncFeature,
} from '../../utils/connector_helpers';
import { getConnectorLastSeenError, isLastSeenOld } from '../../utils/connector_status_helpers';
import {
  hasDeadLetterConfiguration,
  hasStreamingConfiguration,
} from '../../utils/streaming_helpers';
import { flashSuccessToast, toastAPIErrors } from '../shared/flash_messages';

import type { ConnectorNameAndDescriptionActions } from './connector_name_and_description_logic';
import { ConnectorNameAndDescriptionLogic } from './connector_name_and_description_logic';
import type { DeploymentLogicActions } from './deployment_logic';
import { DeploymentLogic } from './deployment_logic';
import { Status } from '../../../common/types/api';

export interface ConnectorViewActions {
  fetchConnector: CachedFetchConnectorByIdApiLogicActions['makeRequest'];
  fetchConnectorApiError: CachedFetchConnectorByIdApiLogicActions['apiError'];
  fetchConnectorApiReset: CachedFetchConnectorByIdApiLogicActions['apiReset'];
  fetchConnectorApiSuccess: CachedFetchConnectorByIdApiLogicActions['apiSuccess'];
  fetchIndex: FetchIndexActions['makeRequest'];
  fetchIndexApiError: FetchIndexActions['apiError'];
  fetchIndexApiReset: FetchIndexActions['apiReset'];
  fetchIndexApiSuccess: FetchIndexActions['apiSuccess'];
  fetchStreamingSyncJob: FetchStreamingSyncJobActions['makeRequest'];
  generateApiKeySuccess: GenerateConnectorApiKeyApiLogicActions['apiSuccess'];
  generateConfigurationSuccess: DeploymentLogicActions['generateConfigurationSuccess'];
  getConnectorAgentlessPolicy: GetConnectorAgentlessPolicyApiLogicActions['makeRequest'];
  getConnectorAgentlessPolicyApiSuccess: GetConnectorAgentlessPolicyApiLogicActions['apiSuccess'];
  installDeadLetterTemplate: InstallDeadLetterTemplateActions['makeRequest'];
  installDeadLetterTemplateError: InstallDeadLetterTemplateActions['apiError'];
  installDeadLetterTemplateSuccess: InstallDeadLetterTemplateActions['apiSuccess'];
  nameAndDescriptionApiError: ConnectorNameAndDescriptionActions['apiError'];
  nameAndDescriptionApiSuccess: ConnectorNameAndDescriptionActions['apiSuccess'];
  startConnectorPoll: CachedFetchConnectorByIdApiLogicActions['startPolling'];
  stopConnectorPoll: CachedFetchConnectorByIdApiLogicActions['stopPolling'];
  updateConnectorData: CachedFetchConnectorByIdApiLogicActions['updateConnectorData'];
  updateConnectorConfiguration: PostConnectorConfigurationActions['makeRequest'];
  updateConnectorConfigurationSuccess: PostConnectorConfigurationActions['apiSuccess'];
}

export interface ConnectorViewValues {
  connector: Connector | undefined;
  connectorData: CachedFetchConnectorByIdApiLogicValues['connectorData'];
  connectorError: string | undefined;
  connectorId: string | null;
  connectorName: string | null;
  connectorAgentlessPolicy: GetConnectorAgentlessPolicyApiResponse;
  error: string | undefined;
  fetchConnectorApiStatus: Status;
  fetchIndexApiStatus: Status;
  getConnectorAgentlessPolicyStatus: Status;
  hasAdvancedFilteringFeature: boolean;
  hasBasicFilteringFeature: boolean;
  hasDocumentLevelSecurityFeature: boolean;
  hasFilteringFeature: boolean;
  hasIncrementalSyncFeature: boolean;
  htmlExtraction: boolean | undefined;
  index: ElasticsearchViewIndex | undefined;
  indexName: string;
  ingestionMethod: IngestionMethod;
  isCanceling: boolean;
  isHiddenIndex: boolean;
  isLoading: boolean;
  isWaitingOnAgentlessDeployment: boolean;
  lastUpdated: string | null;
  pipelineData: IngestPipelineParams | undefined;
  recheckIndexLoading: boolean;
  streamingSyncJob: ConnectorSyncJob | null;
  streamingSyncJobData: FetchStreamingSyncJobResponse | undefined;
  syncTriggeredLocally: boolean; // holds local value after update so UI updates correctly
  updateConnectorConfigurationStatus: Status;
}

export interface ConnectorViewLogicProps {
  http?: HttpSetup;
}

export const ConnectorViewLogic = kea<
  MakeLogicType<ConnectorViewValues, ConnectorViewActions, ConnectorViewLogicProps>
>({
  actions: {},
  key: (props) => props.http,
  connect: {
    actions: [
      CachedFetchConnectorByIdApiLogic,
      [
        'makeRequest as fetchConnector',
        'apiSuccess as fetchConnectorApiSuccess',
        'apiError as fetchConnectorApiError',
        'apiReset as fetchConnectorApiReset',
        'startPolling as startConnectorPoll',
        'stopPolling as stopConnectorPoll',
        'updateConnectorData',
      ],
      FetchIndexApiLogic,
      [
        'makeRequest as fetchIndex',
        'apiSuccess as fetchIndexApiSuccess',
        'apiError as fetchIndexApiError',
        'apiReset as fetchIndexApiReset',
      ],
      ConnectorConfigurationApiLogic,
      [
        'makeRequest as updateConnectorConfiguration',
        'apiSuccess as updateConnectorConfigurationSuccess',
      ],
      ConnectorNameAndDescriptionLogic,
      ['apiSuccess as nameAndDescriptionApiSuccess', 'apiError as nameAndDescriptionApiError'],
      DeploymentLogic,
      ['generateConfigurationSuccess'],
      GenerateConnectorApiKeyApiLogic,
      ['apiSuccess as generateApiKeySuccess'],
      GetConnectorAgentlessPolicyApiLogic,
      [
        'makeRequest as getConnectorAgentlessPolicy',
        'apiSuccess as getConnectorAgentlessPolicySuccess',
      ],
      FetchStreamingSyncJobApiLogic,
      ['makeRequest as fetchStreamingSyncJob'],
      InstallDeadLetterTemplateApiLogic,
      [
        'makeRequest as installDeadLetterTemplate',
        'apiError as installDeadLetterTemplateError',
        'apiSuccess as installDeadLetterTemplateSuccess',
      ],
    ],
    values: [
      CachedFetchConnectorByIdApiLogic,
      ['status as fetchConnectorApiStatus', 'connectorData', 'isInitialLoading'],
      FetchIndexApiLogic,
      ['data as index', 'status as fetchIndexApiStatus'],
      ConnectorConfigurationApiLogic,
      ['status as updateConnectorConfigurationStatus'],
      GetConnectorAgentlessPolicyApiLogic,
      ['data as connectorAgentlessPolicy', 'status as getConnectorAgentlessPolicyStatus'],
      FetchStreamingSyncJobApiLogic,
      ['data as streamingSyncJobData'],
    ],
    keys: [CachedFetchConnectorByIdApiLogic, ['http'], ConnectorNameAndDescriptionLogic],
  },
  events: ({ actions, values }) => ({
    beforeUnmount: () => {
      actions.stopConnectorPoll();
      actions.fetchConnectorApiReset();
    },
  }),
  listeners: ({ actions, values, props }) => ({
    fetchConnectorApiSuccess: ({ connector }) => {
      if (!values.index && connector?.index_name) {
        actions.fetchIndex({ indexName: connector.index_name, http: props.http });
      }
      if (connector?.id && connector.is_native) {
        actions.getConnectorAgentlessPolicy({ connectorId: connector.id, http: props.http });
      }
      if (connector?.id && hasStreamingConfiguration(connector)) {
        actions.fetchStreamingSyncJob({ connectorId: connector.id, http: props.http });
      }
    },
    installDeadLetterTemplateError: (error) => {
      toastAPIErrors(error);
    },
    installDeadLetterTemplateSuccess: (result) => {
      if (result?.installed) {
        flashSuccessToast(
          i18n.translate('xpack.contentConnectors.deadLetterTemplate.installedToast.title', {
            defaultMessage: 'Installed the index template {templateName}',
            values: { templateName: result.templateName },
          })
        );
      }
    },
    generateApiKeySuccess: () => {
      if (values.connectorId) {
        actions.fetchConnector({ connectorId: values.connectorId, http: props.http });
      }
    },
    generateConfigurationSuccess: () => {
      if (values.connectorId) {
        actions.fetchConnector({ connectorId: values.connectorId, http: props.http });
      }
    },
    nameAndDescriptionApiError: () => {
      if (values.connectorId) {
        actions.fetchConnector({ connectorId: values.connectorId, http: props.http });
      }
    },
    nameAndDescriptionApiSuccess: ({ name, description }) => {
      actions.updateConnectorData({ name, description });
    },
    updateConnectorConfigurationSuccess: ({ configuration }) => {
      if (values.connectorId) {
        actions.fetchConnector({ connectorId: values.connectorId, http: props.http });
        if (configuration && hasDeadLetterConfiguration({ configuration })) {
          actions.installDeadLetterTemplate({ connectorId: values.connectorId, http: props.http });
        }
      }
    },
  }),
  path: ['content_connectors', 'content', 'connector_view_logic'],
  selectors: ({ selectors }) => ({
    connector: [
      () => [selectors.connectorData],
      (connectorData) => {
        return connectorData;
      },
    ],
    connectorError: [
      () => [selectors.connector],
      (connector: Connector | undefined) => connector?.error,
    ],
    connectorId: [() => [selectors.connector], (connector) => connector?.id],
    error: [
      () => [selectors.connector],
      (connector: Connector | undefined) =>
        connector?.error ||
        connector?.last_sync_error ||
        connector?.last_access_control_sync_error ||
        (connector && isLastSeenOld(connector) && getConnectorLastSeenError(connector)) ||
        null,
    ],
    hasAdvancedFilteringFeature: [
      () => [selectors.connector],
      (connector?: Connector) => hasAdvancedFilteringFeature(connector),
    ],
    hasBasicFilteringFeature: [
      () => [selectors.connector],
      (connector?: Connector) => hasBasicFilteringFeature(connector),
    ],
    hasDocumentLevelSecurityFeature: [
      () => [selectors.connector],
      (connector?: Connector) => hasDocumentLevelSecurityFeature(connector),
    ],
    hasFilteringFeature: [
      () => [selectors.hasAdvancedFilteringFeature, selectors.hasBasicFilteringFeature],
      (advancedFeature: boolean, basicFeature: boolean) => advancedFeature || basicFeature,
    ],

    hasIncrementalSyncFeature: [
      () => [selectors.connector],
      (connector?: Connector) => hasIncrementalSyncFeature(connector),
    ],
    htmlExtraction: [
      () => [selectors.connector],
      (connector: Connector | undefined) =>
        connector?.configuration.extract_full_html?.value ?? undefined,
    ],
    indexName: [
      () => [selectors.connector],
      (connector: Connector | undefined) => {
        return connector?.index_name || undefined;
      },
    ],
    isLoading: [
      () => [selectors.fetchConnectorApiStatus, selectors.fetchIndexApiStatus, selectors.index],
      (
        fetchConnectorApiStatus: Status,
        fetchIndexApiStatus: Status,
        index: ConnectorViewValues['index']
      ) =>
        [Status.IDLE && Status.LOADING].includes(fetchConnectorApiStatus) ||
        (index && [Status.IDLE && Status.LOADING].includes(fetchIndexApiStatus)),
    ],
    isWaitingOnAgentlessDeployment: [
      () => [selectors.connector],
      (connector: Connector) => {
        if (!connector || !connector.is_native) return false;

        const connectorNotCheckedInYet = connector.last_seen == null;

        return connectorNotCheckedInYet;
      },
    ],
    pipelineData: [
      () => [selectors.connector],
      (connector: Connector | undefined) => connector?.pipeline ?? undefined,
    ],
    streamingSyncJob: [
      () => [selectors.connector, selectors.streamingSyncJobData],
      (connector: Connector | undefined, data: FetchStreamingSyncJobResponse | undefined) => {
        const syncJob = data?.syncJob;
        if (!connector || !syncJob) {
          return null;
        }
        return syncJob.id === getStreamingSyncJobId(connector.id) ||
          syncJob.connector?.id === connector.id
          ? syncJob
          : null;
      },
    ],
  }),
});
