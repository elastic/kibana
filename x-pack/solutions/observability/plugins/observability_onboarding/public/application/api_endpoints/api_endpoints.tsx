/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiCallOut,
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useIsWithinBreakpoints,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { ObservabilityOnboardingAppServices } from '../..';
import { ApiEndpointId } from '../../../common/api_endpoints';
import { LogoIcon } from '../shared/logo_icon';
import { ApiKeyField } from './api_key_field';
import { EndpointField } from './endpoint_field';
import { useApiEndpoints, type ResolvedApiEndpoint } from './use_api_endpoints';
import { useApiKeys } from './use_api_keys';
import { useIngestReceiptToast } from './use_ingest_receipt_toast';
import { SecurityCallout } from './security_callout';
import { useSecurityCalloutDismissal } from './use_security_callout_dismissal';

const DIRECT_ENDPOINTS_DOCS_LINK = 'https://ela.st/connect-deployment-endpoints';
const MANAGED_INPUTS_DOCS_LINK = 'https://ela.st/managed-inputs';
const MANAGED_BULK_DOCS_LINK =
  'https://www.elastic.co/docs/reference/managed-inputs/elasticsearch-bulk';

const API_ENDPOINTS_SECTION_ID = 'apiEndpoints';
const TITLE_ID = `${API_ENDPOINTS_SECTION_ID}Title`;

/**
 * Reads the endpoint the onboarding locator asked for, from the Endpoints tab
 * link: `/endpoints?endpoint=<id>`.
 */
function useRequestedEndpointId() {
  const { search } = useLocation();
  return new URLSearchParams(search).get('endpoint') ?? undefined;
}

export interface ApiEndpointsProps {
  /** Heading tag for the section title. Defaults to `h3`, V2 passes `h2`. */
  titleTag?: 'h2' | 'h3';
  /** Rule above the section, separating it from content above. Defaults to `true`. */
  showTopRule?: boolean;
  stacked?: boolean;
}

export const ApiEndpoints = ({
  titleTag: TitleTag = 'h3',
  showTopRule = true,
  stacked = false,
}: ApiEndpointsProps) => {
  const {
    services: { share, application },
  } = useKibana<ObservabilityOnboardingAppServices>();
  const isMobile = useIsWithinBreakpoints(['xs', 's', 'm']);

  const { colorMode, euiTheme } = useEuiTheme();
  const { endpoints, managedBulkUrl, isLoading, isError, isForbidden } = useApiEndpoints();
  const {
    encodedApiKeys,
    apiKeyIds,
    keyCreatedBeforeByEndpointId,
    creatingEndpointId,
    createApiKey,
  } = useApiKeys();
  useIngestReceiptToast(apiKeyIds);
  const { dismissedByEndpointId, dismissCallout } = useSecurityCalloutDismissal();
  const canCreateApiKey = Boolean(application.capabilities.api_keys?.save);
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | undefined>(undefined);
  const [apiKeysManagementUrl, setApiKeysManagementUrl] = useState<string | undefined>(undefined);
  const requestedEndpointId = useRequestedEndpointId();

  useEffect(() => {
    const locator = share.url.locators.get('MANAGEMENT_APP_LOCATOR');
    locator?.getUrl({ sectionId: 'security', appId: 'api_keys' }).then(setApiKeysManagementUrl);
  }, [share.url.locators]);

  const visibleEndpoints = stacked
    ? endpoints
        .filter(
          ({ id, url }) =>
            isLoading || url || (id === ApiEndpointId.Elasticsearch && managedBulkUrl)
        )
        .sort(
          (left, right) =>
            Number(left.id === ApiEndpointId.Elasticsearch) -
            Number(right.id === ApiEndpointId.Elasticsearch)
        )
    : endpoints;
  const linkedEndpoint = visibleEndpoints.find(({ id }) => id === requestedEndpointId);
  const linkedEndpointId = linkedEndpoint?.id;
  useEffect(() => {
    if (stacked && !isLoading && linkedEndpointId) {
      const heading = document.getElementById(`endpoint-${linkedEndpointId}`);
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: 'start' });
    }
  }, [stacked, isLoading, linkedEndpointId]);

  const selectedEndpoint =
    endpoints.find((endpoint) => endpoint.id === selectedEndpointId) ??
    linkedEndpoint ??
    endpoints[0];

  if (!selectedEndpoint) {
    return null;
  }

  const showDeepLinkUnavailable =
    Boolean(requestedEndpointId) &&
    !isLoading &&
    !linkedEndpoint &&
    selectedEndpointId === undefined;

  const renderRows = (endpoint: ResolvedApiEndpoint) => {
    const isElasticsearch = endpoint.id === ApiEndpointId.Elasticsearch;
    const managedBulkLabel = i18n.translate(
      'xpack.observability_onboarding.apiEndpoints.managedBulkEndpointLabel',
      { defaultMessage: 'Managed bulk endpoint' }
    );
    const rows = [
      {
        id: endpoint.id,
        usesInlineApiKey: !isElasticsearch,
        url: endpoint.url,
        label: isElasticsearch
          ? i18n.translate(
              'xpack.observability_onboarding.apiEndpoints.elasticsearchEndpointLabel',
              {
                defaultMessage: 'Elasticsearch endpoint',
              }
            )
          : endpoint.fieldLabel,
        description: isElasticsearch && (
          <FormattedMessage
            id="xpack.observability_onboarding.apiEndpoints.elasticsearchEndpointDescription"
            defaultMessage="Use this for search, index management, or the full {bulk} API."
            values={{ bulk: <EuiCode>{'_bulk'}</EuiCode> }}
          />
        ),
        dataTestSubjSuffix:
          (stacked && !isElasticsearch) || endpoint.fieldLabel ? `-${endpoint.id}` : '',
      },
    ];
    if (isElasticsearch && managedBulkUrl) {
      rows.push({
        id: ApiEndpointId.Elasticsearch,
        usesInlineApiKey: true,
        url: managedBulkUrl,
        label: managedBulkLabel,
        description: (
          <FormattedMessage
            id="xpack.observability_onboarding.apiEndpoints.managedBulkEndpointDescription"
            defaultMessage="Use this for {bulk} {create} actions targeting {logs}, {metrics}, or {traces} data streams. Managed bulk acknowledges accepted writes immediately and buffers them for asynchronous indexing to absorb spikes and reduce HTTP 429 responses. {docs}"
            values={{
              bulk: <EuiCode>{'_bulk'}</EuiCode>,
              create: <EuiCode>{'create'}</EuiCode>,
              logs: <EuiCode>{'logs-*'}</EuiCode>,
              metrics: <EuiCode>{'metrics-*'}</EuiCode>,
              traces: <EuiCode>{'traces-*'}</EuiCode>,
              docs: (
                <EuiLink
                  href={MANAGED_BULK_DOCS_LINK}
                  target="_blank"
                  external
                  data-test-subj="observabilityOnboardingManagedBulkDocs"
                >
                  <FormattedMessage
                    id="xpack.observability_onboarding.apiEndpoints.managedBulkDocsLinkText"
                    defaultMessage="Managed bulk docs"
                  />
                </EuiLink>
              ),
            }}
          />
        ),
        dataTestSubjSuffix: '-managedBulk',
      });
    }
    return (
      <>
        {isElasticsearch && endpoint.url && managedBulkUrl && (
          <>
            <EuiSpacer size="s" />
            <EuiText size="s" color="subdued">
              <p>
                <FormattedMessage
                  id="xpack.observability_onboarding.apiEndpoints.elasticsearchEndpointsIntro"
                  defaultMessage="There are two ways to send data to Elasticsearch. The Elasticsearch endpoint connects directly and returns per-item bulk results without going through the managed ingest buffer. The Managed bulk endpoint supports {bulk} and related APIs for ingestion."
                  values={{
                    bulk: <EuiCode>{'_bulk'}</EuiCode>,
                  }}
                />
              </p>
            </EuiText>
          </>
        )}
        {rows.map(
          ({ id, url, label, description, dataTestSubjSuffix, usesInlineApiKey }, index) => (
            <React.Fragment key={dataTestSubjSuffix}>
              {index > 0 && <EuiHorizontalRule margin="m" />}
              {usesInlineApiKey && (
                <SecurityCallout
                  wasKeyCreatedBefore={Boolean(keyCreatedBeforeByEndpointId[id])}
                  hasApiKey={Boolean(encodedApiKeys[id])}
                  isDismissed={Boolean(dismissedByEndpointId[id])}
                  onDismiss={() => dismissCallout(id)}
                />
              )}
              <EuiSpacer size="m" />
              <EuiFlexGroup
                direction={isMobile ? 'column' : 'row'}
                gutterSize="s"
                responsive={false}
              >
                <EuiFlexItem>
                  <EndpointField
                    url={url}
                    isLoading={isLoading}
                    label={label}
                    dataTestSubjSuffix={dataTestSubjSuffix}
                  />
                </EuiFlexItem>
                {usesInlineApiKey ? (
                  <EuiFlexItem>
                    <ApiKeyField
                      encodedApiKey={encodedApiKeys[id]}
                      isCreating={creatingEndpointId === id}
                      canCreate={canCreateApiKey}
                      wasKeyCreatedBefore={Boolean(keyCreatedBeforeByEndpointId[id])}
                      onCreate={() => createApiKey(id)}
                      dataTestSubjSuffix={dataTestSubjSuffix}
                      ariaLabel={
                        label
                          ? i18n.translate(
                              'xpack.observability_onboarding.apiEndpoints.endpointApiKeyAriaLabel',
                              { defaultMessage: 'API key for {label}', values: { label } }
                            )
                          : undefined
                      }
                      isDisabled={creatingEndpointId !== undefined && creatingEndpointId !== id}
                    />
                  </EuiFlexItem>
                ) : canCreateApiKey && apiKeysManagementUrl && url ? (
                  <EuiFlexItem
                    grow={false}
                    css={css`
                      align-self: ${isMobile ? 'stretch' : 'end'};
                    `}
                  >
                    <EuiButton
                      size="s"
                      href={apiKeysManagementUrl}
                      data-test-subj="observabilityOnboardingCreateElasticsearchApiKey"
                    >
                      <FormattedMessage
                        id="xpack.observability_onboarding.apiEndpoints.createElasticsearchApiKey"
                        defaultMessage="Create an Elasticsearch API key in Kibana"
                      />
                    </EuiButton>
                  </EuiFlexItem>
                ) : null}
              </EuiFlexGroup>
              {description && (
                <>
                  <EuiSpacer size="s" />
                  <EuiText size="s" color="subdued">
                    <p>{description}</p>
                  </EuiText>
                </>
              )}
            </React.Fragment>
          )
        )}
      </>
    );
  };

  const selectedEndpointUsesManagedInput = selectedEndpoint.usesManagedInput;
  const openInApiKeysLabel = i18n.translate(
    'xpack.observability_onboarding.apiEndpoints.openInApiKeys',
    { defaultMessage: 'Open in API keys' }
  );
  const learnMoreLink = (
    <EuiLink
      href={
        selectedEndpointUsesManagedInput ? MANAGED_INPUTS_DOCS_LINK : DIRECT_ENDPOINTS_DOCS_LINK
      }
      target="_blank"
      external
      data-test-subj="observabilityOnboardingApiEndpointsLearnMore"
    >
      {i18n.translate('xpack.observability_onboarding.apiEndpoints.learnMore', {
        defaultMessage: 'Learn more',
      })}
    </EuiLink>
  );

  const alerts = (
    <>
      {(isError || isForbidden) && (
        <>
          <EuiSpacer size="m" />
          <EuiCallOut
            announceOnMount
            color="warning"
            iconType="warning"
            size="s"
            title={
              isForbidden
                ? i18n.translate(
                    'xpack.observability_onboarding.apiEndpoints.noViewPermissionTitle',
                    {
                      defaultMessage:
                        "You don't have permission to view endpoint details. Contact your administrator.",
                    }
                  )
                : i18n.translate('xpack.observability_onboarding.apiEndpoints.fetchErrorTitle', {
                    defaultMessage:
                      'Could not load endpoint details. Refresh the page to try again.',
                  })
            }
            data-test-subj={
              isForbidden
                ? 'observabilityOnboardingApiEndpointsNoViewPermission'
                : 'observabilityOnboardingApiEndpointsFetchError'
            }
          />
        </>
      )}
      {showDeepLinkUnavailable && (
        <>
          <EuiSpacer size="m" />
          <EuiCallOut
            announceOnMount
            color="primary"
            iconType="info"
            size="s"
            title={i18n.translate(
              'xpack.observability_onboarding.apiEndpoints.deepLinkUnavailableTitle',
              {
                defaultMessage: "The endpoint in your link isn't available for this project.",
              }
            )}
            data-test-subj="observabilityOnboardingApiEndpointsDeepLinkUnavailable"
          />
        </>
      )}
    </>
  );

  if (stacked) {
    return (
      <section id={API_ENDPOINTS_SECTION_ID} aria-labelledby={TITLE_ID}>
        <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" gutterSize="s">
          <EuiTitle size="s">
            <TitleTag id={TITLE_ID}>
              <FormattedMessage
                id="xpack.observability_onboarding.apiEndpoints.title"
                defaultMessage="Connect to an endpoint"
              />
            </TitleTag>
          </EuiTitle>
          {canCreateApiKey && (
            <EuiLink
              href={apiKeysManagementUrl}
              data-test-subj="observabilityOnboardingApiEndpointsOpenInApiKeys"
            >
              {openInApiKeysLabel}
            </EuiLink>
          )}
        </EuiFlexGroup>
        <EuiSpacer size="xs" />
        <EuiText size="s" color="subdued">
          <p>
            <FormattedMessage
              id="xpack.observability_onboarding.apiEndpoints.stackedSubtitle"
              defaultMessage="URLs for clients and services to send data to Elastic."
            />
          </p>
        </EuiText>
        {alerts}
        <EuiSpacer size="m" />
        <EuiFlexGroup direction="column" gutterSize="m">
          {visibleEndpoints.map((endpoint) => (
            <EuiPanel key={endpoint.id} hasShadow={false} hasBorder paddingSize="l">
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <LogoIcon
                  logo={colorMode === 'DARK' ? (endpoint.darkLogo ?? endpoint.logo) : endpoint.logo}
                  euiIconType={endpoint.euiIconType}
                  size="m"
                />
                <EuiTitle size="xs">
                  <h3
                    id={`endpoint-${endpoint.id}`}
                    tabIndex={-1}
                    css={css`
                      scroll-margin-block-start: ${euiTheme.size.xxl};
                    `}
                  >
                    {endpoint.label}
                  </h3>
                </EuiTitle>
              </EuiFlexGroup>
              {renderRows(endpoint)}
            </EuiPanel>
          ))}
        </EuiFlexGroup>
      </section>
    );
  }

  return (
    <>
      {showTopRule && <EuiHorizontalRule margin="xl" />}
      <section id={API_ENDPOINTS_SECTION_ID} aria-labelledby={TITLE_ID}>
        <EuiTitle size="s">
          <TitleTag id={TITLE_ID}>
            {i18n.translate('xpack.observability_onboarding.apiEndpoints.title', {
              defaultMessage: 'Connect to an endpoint',
            })}
          </TitleTag>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiText size="s" color="subdued">
          <p>
            {selectedEndpointUsesManagedInput ? (
              <FormattedMessage
                id="xpack.observability_onboarding.apiEndpoints.managedInputsSubtitle"
                defaultMessage="Send data to your deployment's managed inputs, using an API key. {learnMoreLink}"
                values={{ learnMoreLink }}
              />
            ) : (
              <FormattedMessage
                id="xpack.observability_onboarding.apiEndpoints.subtitle"
                defaultMessage="Access your deployment's endpoints and API keys directly. {learnMoreLink}"
                values={{ learnMoreLink }}
              />
            )}
          </p>
        </EuiText>
        <EuiSpacer size="l" />
        <EuiPanel hasShadow={false} hasBorder paddingSize="l">
          <EuiFlexGroup
            gutterSize="s"
            direction={isMobile ? 'column' : 'row'}
            responsive={false}
            alignItems={isMobile ? undefined : 'center'}
          >
            <EuiFlexItem>
              <EuiTabs bottomBorder={false} size="s">
                {endpoints.map((endpoint) => (
                  <EuiTab
                    key={endpoint.id}
                    isSelected={endpoint.id === selectedEndpoint.id}
                    onClick={() => setSelectedEndpointId(endpoint.id)}
                    prepend={
                      <LogoIcon
                        logo={
                          colorMode === 'DARK'
                            ? (endpoint.darkLogo ?? endpoint.logo)
                            : endpoint.logo
                        }
                        euiIconType={endpoint.euiIconType}
                        size="m"
                      />
                    }
                    data-test-subj={`observabilityOnboardingApiEndpointTab-${endpoint.id}`}
                  >
                    {endpoint.label}
                  </EuiTab>
                ))}
              </EuiTabs>
            </EuiFlexItem>
            {!isMobile && canCreateApiKey && (
              <EuiLink
                href={apiKeysManagementUrl}
                data-test-subj="observabilityOnboardingApiEndpointsOpenInApiKeys"
              >
                {openInApiKeysLabel}
              </EuiLink>
            )}
          </EuiFlexGroup>
          {alerts}
          {renderRows(selectedEndpoint)}
          {isMobile && canCreateApiKey && (
            <>
              <EuiSpacer size="m" />
              <EuiButton
                size="s"
                href={apiKeysManagementUrl}
                fullWidth
                data-test-subj="observabilityOnboardingApiEndpointsOpenInApiKeys"
              >
                {openInApiKeysLabel}
              </EuiButton>
            </>
          )}
        </EuiPanel>
      </section>
    </>
  );
};
