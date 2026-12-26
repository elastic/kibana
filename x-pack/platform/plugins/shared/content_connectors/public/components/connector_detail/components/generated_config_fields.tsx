/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef, useState } from 'react';
import type { ComponentProps } from 'react';

import {
  EuiButtonIcon,
  EuiCode,
  EuiConfirmModal,
  EuiCopy,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnSuccessCallout } from '@kbn/ui-callout';

import { i18n } from '@kbn/i18n';

import type { Connector } from '@kbn/search-connectors';
import { useKibanaContextForPlugin } from '../../../utils/use_kibana';

import type { ApiKey } from '../../../api/connector/generate_connector_api_key_api_logic';
import { CONNECTOR_DETAIL_PATH } from '../../routes';
import { ConnectorViewIndexLink } from '../../shared/connector_view_search_indices_details/connector_view_search_indices_details';
import { generateEncodedPath } from '../../shared/encode_path_params';
import { EuiLinkTo } from '../../shared/react_router_helpers';
import { MANAGE_API_KEYS_URL } from '../../../../common/constants';

const ConfirmModal: React.FC<{
  focusTrapProps?: ComponentProps<typeof EuiConfirmModal>['focusTrapProps'];
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ onCancel, onConfirm, focusTrapProps }) => {
  const confirmModalTitleId = useGeneratedHtmlId();

  return (
    <EuiConfirmModal
      aria-labelledby={confirmModalTitleId}
      title={i18n.translate(
        'xpack.contentConnectors.content.indices.configurationConnector.apiKey.confirmModal.title',
        {
          defaultMessage: 'Generate an Elasticsearch API key',
        }
      )}
      titleProps={{ id: confirmModalTitleId }}
      onCancel={onCancel}
      onConfirm={onConfirm}
      cancelButtonText={i18n.translate(
        'xpack.contentConnectors.content.indices.configurationConnector.apiKey.confirmModal.cancelButton.label',
        {
          defaultMessage: 'Cancel',
        }
      )}
      confirmButtonText={i18n.translate(
        'xpack.contentConnectors.content.indices.configurationConnector.apiKey.confirmModal.confirmButton.label',
        {
          defaultMessage: 'Generate API key',
        }
      )}
      defaultFocusedButton="confirm"
      focusTrapProps={focusTrapProps}
    >
      {i18n.translate(
        'xpack.contentConnectors.content.indices.configurationConnector.apiKey.confirmModal.description',
        {
          defaultMessage:
            'Generating a new API key will invalidate the previous key. Are you sure you want to generate a new API key? This can not be undone.',
        }
      )}
    </EuiConfirmModal>
  );
};

export interface GeneratedConfigFieldsProps {
  apiKey?: ApiKey;
  connector: Connector;
  generateApiKey?: () => void;
  isGenerateLoading: boolean;
}

export const GeneratedConfigFields: React.FC<GeneratedConfigFieldsProps> = ({
  apiKey,
  connector,
  generateApiKey,
  isGenerateLoading,
}) => {
  const {
    services: { http },
  } = useKibanaContextForPlugin();
  const generateButtonRef = useRef<HTMLButtonElement>(null);
  const refreshButtonRef = useRef<HTMLButtonElement>(null);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const refreshButtonClick = () => {
    setIsModalVisible(true);
  };
  const onCancel = () => {
    setIsModalVisible(false);
  };

  const onConfirm = () => {
    if (generateApiKey) generateApiKey();
    setIsModalVisible(false);
  };

  const showApiKeyInfoForSelfManagedConnector = !connector.is_native;
  const showApiKeyBanner = showApiKeyInfoForSelfManagedConnector && apiKey?.encoded;

  return (
    <>
      {isModalVisible && (
        <ConfirmModal
          onCancel={onCancel}
          onConfirm={onConfirm}
          focusTrapProps={{
            returnFocus: () => {
              if (generateButtonRef.current) {
                generateButtonRef.current.focus();
                return false;
              }
              if (refreshButtonRef.current) {
                refreshButtonRef.current.focus();
                return false;
              }
              return true;
            },
          }}
        />
      )}
      <>
        <EuiFlexGrid columns={3} alignItems="center" gutterSize="s">
          <EuiFlexItem>
            <EuiFlexGroup responsive={false} gutterSize="xs">
              <EuiFlexItem grow={false}>
                <EuiIcon type="check" aria-hidden={true} />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="s">
                  <p>
                    {i18n.translate(
                      'xpack.contentConnectors.connectorDeployment.connectorCreatedFlexItemLabel',
                      { defaultMessage: 'Content crawler created' }
                    )}
                  </p>
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiLinkTo
              data-test-subj="contentConnectorsGeneratedConfigFieldsConnectorNameLink"
              external
              target="_blank"
              to={generateEncodedPath(CONNECTOR_DETAIL_PATH, {
                connectorId: connector.id,
              })}
            >
              {connector.name}
            </EuiLinkTo>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiFlexGroup
              responsive={false}
              gutterSize="xs"
              justifyContent="flexEnd"
              alignItems="center"
            >
              <EuiFlexItem grow={false}>
                <EuiLinkTo
                  data-test-subj="contentConnectorsGeneratedConfigFieldsConnectorIdLink"
                  external
                  target="_blank"
                  to={generateEncodedPath(CONNECTOR_DETAIL_PATH, {
                    connectorId: connector.id,
                  })}
                >
                  {connector.id}
                </EuiLinkTo>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiCopy textToCopy={connector.id}>
                  {(copy) => (
                    <EuiToolTip
                      content={i18n.translate(
                        'xpack.contentConnectors.connectorDeployment.copyConnectorId',
                        { defaultMessage: 'Copy content crawler ID' }
                      )}
                      disableScreenReaderOutput
                    >
                      <EuiButtonIcon
                        size="xs"
                        data-test-subj="enterpriseSearchConnectorDeploymentButton"
                        iconType="copy"
                        onClick={copy}
                        aria-label={i18n.translate(
                          'xpack.contentConnectors.connectorDeployment.copyConnectorId',
                          { defaultMessage: 'Copy content crawler ID' }
                        )}
                      />
                    </EuiToolTip>
                  )}
                </EuiCopy>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiFlexGroup responsive={false} gutterSize="xs">
              <EuiFlexItem grow={false}>
                <EuiIcon type="check" aria-hidden={true} />
              </EuiFlexItem>
              <EuiFlexItem>
                {i18n.translate(
                  'xpack.contentConnectors.connectorDeployment.indexCreatedFlexItemLabel',
                  { defaultMessage: 'Index created' }
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
          <EuiFlexItem>
            {connector.index_name && (
              <ConnectorViewIndexLink indexName={connector.index_name} target />
            )}
          </EuiFlexItem>
          <EuiFlexItem />
          {showApiKeyInfoForSelfManagedConnector && (
            <>
              <EuiFlexItem>
                <EuiFlexGroup responsive={false} gutterSize="xs">
                  <EuiFlexItem grow={false}>
                    <EuiIcon type="check" aria-hidden={true} />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    {i18n.translate(
                      'xpack.contentConnectors.connectorDeployment.apiKeyCreatedFlexItemLabel',
                      { defaultMessage: 'API key created' }
                    )}
                    {apiKey?.encoded && ` *`}
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiLink
                  data-test-subj="enterpriseSearchConnectorDeploymentLink"
                  href={http.basePath.prepend(MANAGE_API_KEYS_URL)}
                  external
                  target="_blank"
                >
                  {apiKey?.name}
                </EuiLink>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiFlexGroup
                  responsive={false}
                  gutterSize="xs"
                  justifyContent="flexEnd"
                  alignItems="center"
                >
                  {apiKey?.encoded ? (
                    <EuiFlexItem>
                      <EuiCopy textToCopy={apiKey?.encoded}>
                        {(copy) => (
                          <EuiFlexGroup responsive={false} alignItems="center" gutterSize="xs">
                            <EuiFlexItem>
                              <EuiCode>{apiKey?.encoded}</EuiCode>
                            </EuiFlexItem>
                            {generateApiKey && (
                              <EuiFlexItem grow={false}>
                                <EuiToolTip
                                  content={i18n.translate(
                                    'xpack.contentConnectors.connectorDeployment.refreshAPIKey',
                                    { defaultMessage: 'Refresh an Elasticsearch API key' }
                                  )}
                                  disableScreenReaderOutput
                                >
                                  <EuiButtonIcon
                                    data-test-subj="enterpriseSearchGeneratedConfigFieldsButton"
                                    size="xs"
                                    iconType="refresh"
                                    buttonRef={refreshButtonRef}
                                    isLoading={isGenerateLoading}
                                    onClick={refreshButtonClick}
                                    disabled={!connector.index_name}
                                    aria-label={i18n.translate(
                                      'xpack.contentConnectors.connectorDeployment.refreshAPIKey',
                                      { defaultMessage: 'Refresh an Elasticsearch API key' }
                                    )}
                                  />
                                </EuiToolTip>
                              </EuiFlexItem>
                            )}
                            <EuiFlexItem grow={false}>
                              <EuiToolTip
                                content={i18n.translate(
                                  'xpack.contentConnectors.connectorDeployment.copyIndexName',
                                  { defaultMessage: 'Copy index name' }
                                )}
                                disableScreenReaderOutput
                              >
                                <EuiButtonIcon
                                  size="xs"
                                  data-test-subj="enterpriseSearchConnectorDeploymentButton"
                                  iconType="copy"
                                  onClick={copy}
                                  aria-label={i18n.translate(
                                    'xpack.contentConnectors.connectorDeployment.copyIndexName',
                                    { defaultMessage: 'Copy index name' }
                                  )}
                                />
                              </EuiToolTip>
                            </EuiFlexItem>
                          </EuiFlexGroup>
                        )}
                      </EuiCopy>
                    </EuiFlexItem>
                  ) : (
                    generateApiKey && (
                      <EuiFlexItem grow={false}>
                        <EuiToolTip
                          content={i18n.translate(
                            'xpack.contentConnectors.connectorDeployment.generateAPIKey',
                            { defaultMessage: 'Generate an Elasticsearch API key' }
                          )}
                          disableScreenReaderOutput
                        >
                          <EuiButtonIcon
                            data-test-subj="enterpriseSearchGeneratedConfigFieldsButton"
                            size="xs"
                            iconType="refresh"
                            buttonRef={generateButtonRef}
                            isLoading={isGenerateLoading}
                            onClick={refreshButtonClick}
                            disabled={!connector.index_name}
                            aria-label={i18n.translate(
                              'xpack.contentConnectors.connectorDeployment.generateAPIKey',
                              { defaultMessage: 'Generate an Elasticsearch API key' }
                            )}
                          />
                        </EuiToolTip>
                      </EuiFlexItem>
                    )
                  )}
                </EuiFlexGroup>
              </EuiFlexItem>
            </>
          )}
        </EuiFlexGrid>
        {showApiKeyBanner && (
          <>
            <EuiSpacer size="m" />
            <KbnSuccessCallout
              announceOnMount
              size="s"
              title={i18n.translate(
                'xpack.contentConnectors.connectorDeployment.generatedConfigCallout',
                {
                  defaultMessage: `You'll only see this API key once, so save it somewhere safe. We don't store your API keys, so if you lose a key you'll need to generate a replacement`,
                }
              )}
            />
          </>
        )}
      </>
    </>
  );
};
