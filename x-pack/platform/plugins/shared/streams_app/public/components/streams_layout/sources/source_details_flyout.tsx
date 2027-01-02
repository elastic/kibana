/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiConfirmModal,
  EuiDescriptionList,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { FormattedDate, FormattedMessage } from '@kbn/i18n-react';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { SOURCE_TYPES_WITH_STATS } from '../../stream_management/data_management/stream_detail_canvas/nodes/source_stats_status';
import type { SourceViewModel } from './types';
import { SOURCE_TYPE_CONFIG_BY_TYPE } from './source_type_config';
import { SourceSetupInstructions } from './source_setup_instructions';
import { RevealedApiKeyCallout } from './revealed_api_key_callout';
import { FlyoutPanel } from '../destinations/flyout_panel';
import { SourceRequestsSection } from './source_requests_section';
import type { SourcesController } from './sources_context';
import { DeleteSourcesConfirmation } from './delete_sources_confirmation';
import type { SourceApiKeyPrivilegeFailure } from './source_api_keys';

const SOURCE_DETAILS_FLYOUT_WIDTH = 640;
const SOURCE_DETAILS_FLYOUT_MIN_WIDTH = 384;

const getSourceApiKeyPrivilegeHint = (
  failure: SourceApiKeyPrivilegeFailure,
  sourceId: string
): string => {
  if (failure === 'cluster') {
    return i18n.translate('xpack.streams.sources.missingApiKeyClusterPrivilegeHint', {
      defaultMessage:
        "Your account can't create API keys. Ask an admin for the manage_own_api_key privilege.",
    });
  }
  if (failure === 'index') {
    return i18n.translate('xpack.streams.sources.missingSourceIndexPrivilegeHint', {
      defaultMessage:
        "Your account can't create keys for this source. Ask an admin for the write and auto_configure index privileges on all indices.",
    });
  }
  return i18n.translate('xpack.streams.sources.missingSourceWritePrivilegeHint', {
    defaultMessage:
      "Your account can't create keys for this source. Ask an admin for the write privilege of the streams application on source:{sourceId}, or on source:* for every source.",
    values: { sourceId },
  });
};

interface SourceDetailsFlyoutProps {
  sources: Pick<
    SourcesController,
    | 'deleteSource'
    | 'generateApiKey'
    | 'deleteApiKey'
    | 'revealedApiKey'
    | 'apiKeyPrivileges'
    | 'apiKeyError'
    | 'isGeneratingApiKey'
    | 'isLoadingApiKeys'
  >;
  source: SourceViewModel;
  onClose: () => void;
  onDelete?: (sourceId: string) => void;
  isDeleteDisabled?: boolean;
  isUnsaved?: boolean;
  /** Hides API key management and deletion for users without the V2 manage privilege. */
  readOnly?: boolean;
}

export const SourceDetailsFlyout = ({
  sources,
  source,
  onClose,
  onDelete,
  isDeleteDisabled = false,
  isUnsaved = false,
  readOnly = false,
}: SourceDetailsFlyoutProps) => {
  const {
    deleteSource,
    generateApiKey,
    deleteApiKey,
    revealedApiKey,
    apiKeyPrivileges,
    apiKeyError,
    isGeneratingApiKey,
    isLoadingApiKeys,
  } = sources;
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [apiKeyPendingDeletion, setApiKeyPendingDeletion] = useState<string>();
  const sourceTypeConfig = SOURCE_TYPE_CONFIG_BY_TYPE[source.type];
  const sourceName = source.name?.trim() || source.id;
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'streamsSourceDetailsTitle' });
  const deleteApiKeyTitleId = useGeneratedHtmlId({ prefix: 'streamsDeleteApiKeyTitle' });
  const deleteApiKeyLabel = i18n.translate('xpack.streams.sources.deleteApiKeyAriaLabel', {
    defaultMessage: 'Delete API key',
  });

  const destinationLinks = useMemo(
    () =>
      source.destinations.length > 0
        ? source.destinations.map((destination) => ({
            title: destination,
            description: i18n.translate('xpack.streams.sources.destinationLinkDescription', {
              defaultMessage: 'Destination',
            }),
          }))
        : [
            {
              title: i18n.translate('xpack.streams.sources.noDestinationsTitle', {
                defaultMessage: 'No destinations connected',
              }),
              description: i18n.translate('xpack.streams.sources.noDestinationsDescription', {
                defaultMessage: 'Connect this source from the map to route data.',
              }),
            },
          ],
    [source.destinations]
  );

  return (
    <>
      <EuiFlyout
        ownFocus
        aria-labelledby={flyoutTitleId}
        onClose={onClose}
        size={SOURCE_DETAILS_FLYOUT_WIDTH}
        resizable
        minWidth={SOURCE_DETAILS_FLYOUT_MIN_WIDTH}
        data-test-subj="streamsSourceDetailsFlyout"
      >
        <EuiFlyoutHeader hasBorder>
          <EuiTitle size="s">
            <h2 id={flyoutTitleId}>{sourceName}</h2>
          </EuiTitle>
          <EuiText size="s" color="subdued">
            {sourceTypeConfig.label}
          </EuiText>
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          {!isUnsaved && SOURCE_TYPES_WITH_STATS.includes(source.type) && (
            <>
              <SourceRequestsSection sourceId={source.id} />
              <EuiSpacer size="l" />
            </>
          )}
          <FlyoutPanel
            title={i18n.translate('xpack.streams.sources.flyout.configurationTitle', {
              defaultMessage: 'Configuration',
            })}
            data-test-subj="streamsSourceConfigurationPanel"
          >
            <EuiTitle size="xxs">
              <h4>
                {i18n.translate('xpack.streams.sources.destinationsTitle', {
                  defaultMessage: 'Destinations',
                })}
              </h4>
            </EuiTitle>
            <EuiSpacer size="s" />
            <EuiDescriptionList compressed listItems={destinationLinks} />
            <EuiSpacer size="m" />
            {isUnsaved ? (
              <EuiText size="s" color="subdued" data-test-subj="streamsSourceUnsavedHint">
                {i18n.translate('xpack.streams.sources.saveMapToGetEndpointAndKey', {
                  defaultMessage:
                    "Save the map to see this source's endpoint and generate an API key.",
                })}
              </EuiText>
            ) : (
              <SourceSetupInstructions
                source={source}
                apiKey={revealedApiKey?.encoded}
                showEndpointHelpText={false}
              />
            )}
            {!readOnly && !isUnsaved && (
              <>
                <EuiSpacer size="m" />
                {apiKeyError && (
                  <>
                    <KbnDangerCallout
                      announceOnMount
                      title={i18n.translate('xpack.streams.sources.apiKeyOperationFailedTitle', {
                        defaultMessage: 'Could not update API keys',
                      })}
                      text={apiKeyError}
                    />
                    <EuiSpacer size="m" />
                  </>
                )}
                {revealedApiKey && (
                  <>
                    <RevealedApiKeyCallout
                      apiKey={revealedApiKey.encoded}
                      sourceType={source.type}
                    />
                    <EuiSpacer size="m" />
                  </>
                )}
                <EuiTitle size="xxs">
                  <h4>
                    {i18n.translate('xpack.streams.sources.apiKeysTitle', {
                      defaultMessage: 'API key',
                    })}
                  </h4>
                </EuiTitle>
                <EuiSpacer size="s" />
                {isLoadingApiKeys ? (
                  <EuiLoadingSpinner
                    size="m"
                    aria-label={i18n.translate('xpack.streams.sources.loadingApiKeysLabel', {
                      defaultMessage: 'Loading API keys',
                    })}
                  />
                ) : source.apiKeys.length === 0 ? (
                  <EuiText size="s" color="subdued" data-test-subj="streamsSourceNoApiKeys">
                    {i18n.translate('xpack.streams.sources.noApiKeysDescription', {
                      defaultMessage: 'No API keys have been generated for this source.',
                    })}
                  </EuiText>
                ) : (
                  <EuiFlexGroup direction="column" gutterSize="s">
                    {source.apiKeys.map((apiKey) => (
                      <EuiFlexItem key={apiKey.id}>
                        <EuiPanel hasShadow={false} hasBorder paddingSize="s">
                          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                            <EuiFlexItem grow={false}>
                              <EuiIcon type="key" color="subdued" aria-hidden={true} />
                            </EuiFlexItem>
                            <EuiFlexItem>
                              <EuiText size="xs" color="subdued">
                                <FormattedMessage
                                  id="xpack.streams.sources.apiKeyCreatedLabel"
                                  defaultMessage="Key generated on {createdAt}"
                                  values={{
                                    createdAt: (
                                      <FormattedDate
                                        value={new Date(apiKey.createdAt)}
                                        month="short"
                                        day="2-digit"
                                        year="numeric"
                                      />
                                    ),
                                  }}
                                />
                              </EuiText>
                            </EuiFlexItem>
                            <EuiFlexItem grow={false}>
                              <EuiButtonEmpty
                                color="danger"
                                flush="right"
                                size="xs"
                                aria-label={deleteApiKeyLabel}
                                onClick={() => setApiKeyPendingDeletion(apiKey.id)}
                              >
                                {i18n.translate('xpack.streams.sources.deleteApiKeyButtonLabel', {
                                  defaultMessage: 'Delete',
                                })}
                              </EuiButtonEmpty>
                            </EuiFlexItem>
                          </EuiFlexGroup>
                        </EuiPanel>
                      </EuiFlexItem>
                    ))}
                  </EuiFlexGroup>
                )}
                <EuiSpacer size="s" />
                <EuiButton
                  size="s"
                  isLoading={isGeneratingApiKey || isLoadingApiKeys}
                  isDisabled={!source.endpoint || apiKeyPrivileges?.canCreate === false}
                  onClick={() => generateApiKey(source.id)}
                  data-test-subj="streamsSourceGenerateApiKeyButton"
                >
                  {i18n.translate('xpack.streams.sources.generateKeyButtonLabel', {
                    defaultMessage: 'Generate key',
                  })}
                </EuiButton>
                {apiKeyPrivileges && !apiKeyPrivileges.canCreate && (
                  <>
                    <EuiSpacer size="s" />
                    <EuiText
                      size="s"
                      color="subdued"
                      data-test-subj="streamsSourceApiKeyPrivilegeHint"
                    >
                      {getSourceApiKeyPrivilegeHint(apiKeyPrivileges.failure, source.id)}
                    </EuiText>
                  </>
                )}
              </>
            )}
          </FlyoutPanel>
        </EuiFlyoutBody>
        {!readOnly && (
          <EuiFlyoutFooter>
            <EuiButton
              color="danger"
              isDisabled={isDeleteDisabled}
              onClick={() => setIsConfirmingDelete(true)}
              data-test-subj="streamsSourceDeleteButton"
            >
              {i18n.translate('xpack.streams.sources.deleteSourceButtonLabel', {
                defaultMessage: 'Delete source',
              })}
            </EuiButton>
          </EuiFlyoutFooter>
        )}
      </EuiFlyout>
      {isConfirmingDelete && (
        <DeleteSourcesConfirmation
          count={1}
          mapRemovalName={onDelete ? sourceName : undefined}
          onCancel={() => setIsConfirmingDelete(false)}
          onConfirm={() => {
            (onDelete ?? deleteSource)(source.id);
            setIsConfirmingDelete(false);
            onClose();
          }}
        />
      )}
      {apiKeyPendingDeletion && (
        <EuiConfirmModal
          aria-labelledby={deleteApiKeyTitleId}
          title={i18n.translate('xpack.streams.sources.deleteApiKeyConfirmTitle', {
            defaultMessage: 'Delete API key?',
          })}
          titleProps={{ id: deleteApiKeyTitleId }}
          onCancel={() => setApiKeyPendingDeletion(undefined)}
          onConfirm={() => {
            deleteApiKey(source.id, apiKeyPendingDeletion);
            setApiKeyPendingDeletion(undefined);
          }}
          cancelButtonText={i18n.translate('xpack.streams.sources.deleteCancelButtonLabel', {
            defaultMessage: 'Cancel',
          })}
          confirmButtonText={i18n.translate(
            'xpack.streams.sources.deleteApiKeyConfirmButtonLabel',
            {
              defaultMessage: 'Delete API key',
            }
          )}
          buttonColor="danger"
          defaultFocusedButton="confirm"
          data-test-subj="streamsDeleteApiKeyConfirmation"
        >
          <p>
            {i18n.translate('xpack.streams.sources.deleteApiKeyConfirmDescription', {
              defaultMessage: 'Applications using this key will no longer be able to send data.',
            })}
          </p>
        </EuiConfirmModal>
      )}
    </>
  );
};
