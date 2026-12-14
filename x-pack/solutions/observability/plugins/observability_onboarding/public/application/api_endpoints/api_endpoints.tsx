/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiCallOut,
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
  useIsWithinBreakpoints,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { ObservabilityOnboardingAppServices } from '../..';
import { ApiEndpointId } from '../../../common/api_endpoints';
import { LogoIcon } from '../shared/logo_icon';
import { ApiKeyField } from './api_key_field';
import { EndpointField } from './endpoint_field';
import { MoreEndpointsPopover } from './more_endpoints_popover';
import { useApiEndpoints } from './use_api_endpoints';
import { useApiKeys } from './use_api_keys';
import { useIngestReceiptToast } from './use_ingest_receipt_toast';
import { SecurityCallout } from './security_callout';
import { useSecurityCalloutDismissal } from './use_security_callout_dismissal';

const DIRECT_ENDPOINTS_DOCS_LINK = 'https://ela.st/connect-deployment-endpoints';
const MANAGED_INPUTS_DOCS_LINK = 'https://ela.st/managed-inputs';

const API_ENDPOINTS_SECTION_ID = 'apiEndpoints';
const TITLE_ID = `${API_ENDPOINTS_SECTION_ID}Title`;

/**
 * Reads the deep link params set by the onboarding locator:
 * `?section=apiEndpoints[&endpoint=<id>]`.
 */
function useDeepLinkParams() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const isSectionRequested = params.get('section') === API_ENDPOINTS_SECTION_ID;
  return {
    isSectionRequested,
    requestedEndpointId: isSectionRequested ? params.get('endpoint') ?? undefined : undefined,
  };
}

export interface ApiEndpointsProps {
  /** Heading tag for the section title. Defaults to `h3`, V2 passes `h2`. */
  titleTag?: 'h2' | 'h3';
}

export const ApiEndpoints = ({ titleTag: TitleTag = 'h3' }: ApiEndpointsProps) => {
  const {
    services: { share, application },
  } = useKibana<ObservabilityOnboardingAppServices>();
  const isMobile = useIsWithinBreakpoints(['xs', 's', 'm']);

  const { endpoints, popoverEndpoints, isLoading, isError, isForbidden } = useApiEndpoints();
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
  const { isSectionRequested, requestedEndpointId } = useDeepLinkParams();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const hasFocusedFromDeepLink = useRef(false);
  const hasEndpoints = endpoints.length > 0;

  useEffect(() => {
    if (!isSectionRequested || !hasEndpoints || hasFocusedFromDeepLink.current) {
      return;
    }
    hasFocusedFromDeepLink.current = true;
    titleRef.current?.scrollIntoView?.({ block: 'start' });
    titleRef.current?.focus({ preventScroll: true });
  }, [isSectionRequested, hasEndpoints]);

  useEffect(() => {
    const locator = share.url.locators.get('MANAGEMENT_APP_LOCATOR');
    locator?.getUrl({ sectionId: 'security', appId: 'api_keys' }).then(setApiKeysManagementUrl);
  }, [share.url.locators]);

  if (endpoints.length === 0) {
    return null;
  }

  // A deep-linked endpoint selects its tab, or the tab that lists it (vendor endpoints).
  const deepLinkedTab = requestedEndpointId
    ? endpoints.find(
        (endpoint) =>
          endpoint.id === requestedEndpointId ||
          endpoint.additionalEndpoints.some((vendor) => vendor.id === requestedEndpointId)
      )
    : undefined;
  const isDeepLinkedEndpointInPopover = popoverEndpoints.some(
    (vendor) => vendor.id === requestedEndpointId
  );
  const showDeepLinkUnavailable =
    Boolean(requestedEndpointId) &&
    !deepLinkedTab &&
    !isDeepLinkedEndpointInPopover &&
    selectedEndpointId === undefined;

  const selectedEndpoint =
    endpoints.find((endpoint) => endpoint.id === selectedEndpointId) ??
    deepLinkedTab ??
    endpoints[0];
  const isManagedBulkEndpoint =
    selectedEndpoint.id === ApiEndpointId.Elasticsearch && selectedEndpoint.usesManagedInput;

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

  return (
    <>
      <EuiHorizontalRule margin="xl" />
      <section id={API_ENDPOINTS_SECTION_ID} aria-labelledby={TITLE_ID}>
        <EuiTitle size="s">
          <TitleTag id={TITLE_ID} ref={titleRef} tabIndex={-1}>
            {i18n.translate('xpack.observability_onboarding.apiEndpoints.title', {
              defaultMessage: 'Connect directly to the endpoint',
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
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
                <EuiFlexItem grow={false}>
                  <EuiTabs bottomBorder={false}>
                    {endpoints.map((endpoint) => (
                      <EuiTab
                        key={endpoint.id}
                        isSelected={endpoint.id === selectedEndpoint.id}
                        onClick={() => setSelectedEndpointId(endpoint.id)}
                        prepend={
                          <LogoIcon
                            logo={endpoint.logo}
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
                <EuiFlexItem grow={false}>
                  <MoreEndpointsPopover
                    vendors={popoverEndpoints}
                    encodedApiKeys={encodedApiKeys}
                    keyCreatedBeforeByEndpointId={keyCreatedBeforeByEndpointId}
                    creatingEndpointId={creatingEndpointId}
                    canCreateApiKey={canCreateApiKey}
                    isLoading={isLoading}
                    onCreateApiKey={createApiKey}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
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
                    : i18n.translate(
                        'xpack.observability_onboarding.apiEndpoints.fetchErrorTitle',
                        {
                          defaultMessage:
                            'Could not load endpoint details. Refresh the page to try again.',
                        }
                      )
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
                color="primary"
                iconType="info"
                size="s"
                title={i18n.translate(
                  'xpack.observability_onboarding.apiEndpoints.deepLinkUnavailableTitle',
                  {
                    defaultMessage:
                      "The endpoint in your link isn't available for this project. Choose one of the endpoints above.",
                  }
                )}
                data-test-subj="observabilityOnboardingApiEndpointsDeepLinkUnavailable"
              />
            </>
          )}
          <SecurityCallout
            wasKeyCreatedBefore={Boolean(keyCreatedBeforeByEndpointId[selectedEndpoint.id])}
            hasApiKey={Boolean(encodedApiKeys[selectedEndpoint.id])}
            isDismissed={Boolean(dismissedByEndpointId[selectedEndpoint.id])}
            onDismiss={() => dismissCallout(selectedEndpoint.id)}
          />
          <EuiSpacer size="m" />
          <EuiFlexGroup direction={isMobile ? 'column' : 'row'} gutterSize="s" responsive={false}>
            <EuiFlexItem>
              <EndpointField
                url={selectedEndpoint.url}
                isLoading={isLoading}
                label={
                  isManagedBulkEndpoint
                    ? i18n.translate(
                        'xpack.observability_onboarding.apiEndpoints.managedBulkEndpointLabel',
                        { defaultMessage: 'Managed bulk endpoint' }
                      )
                    : undefined
                }
                helpText={
                  isManagedBulkEndpoint
                    ? i18n.translate(
                        'xpack.observability_onboarding.apiEndpoints.managedBulkEndpointHelpText',
                        {
                          defaultMessage:
                            'Bulk writes to logs, metrics and traces. Accepted into a queue, then indexed, so data can take a moment to appear.',
                        }
                      )
                    : undefined
                }
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <ApiKeyField
                encodedApiKey={encodedApiKeys[selectedEndpoint.id]}
                isCreating={creatingEndpointId === selectedEndpoint.id}
                canCreate={canCreateApiKey}
                wasKeyCreatedBefore={Boolean(keyCreatedBeforeByEndpointId[selectedEndpoint.id])}
                onCreate={() => createApiKey(selectedEndpoint.id)}
                isDisabled={
                  creatingEndpointId !== undefined && creatingEndpointId !== selectedEndpoint.id
                }
              />
            </EuiFlexItem>
          </EuiFlexGroup>
          {selectedEndpoint.additionalEndpoints.map((vendor) => (
            <React.Fragment key={vendor.id}>
              <EuiSpacer size="m" />
              <EuiHorizontalRule margin="none" />
              <EuiSpacer size="m" />
              <EuiFlexGroup
                direction={isMobile ? 'column' : 'row'}
                gutterSize="s"
                responsive={false}
              >
                <EuiFlexItem>
                  <EndpointField
                    url={vendor.url}
                    isLoading={isLoading}
                    label={vendor.fieldLabel}
                    dataTestSubjSuffix={`-${vendor.id}`}
                  />
                </EuiFlexItem>
                <EuiFlexItem>
                  <ApiKeyField
                    encodedApiKey={encodedApiKeys[vendor.id]}
                    isCreating={creatingEndpointId === vendor.id}
                    canCreate={canCreateApiKey}
                    wasKeyCreatedBefore={Boolean(keyCreatedBeforeByEndpointId[vendor.id])}
                    onCreate={() => createApiKey(vendor.id)}
                    dataTestSubjSuffix={`-${vendor.id}`}
                    ariaLabel={i18n.translate(
                      'xpack.observability_onboarding.apiEndpoints.vendorApiKeyAriaLabel',
                      { defaultMessage: '{vendor} API key', values: { vendor: vendor.cardTitle } }
                    )}
                    isDisabled={
                      creatingEndpointId !== undefined && creatingEndpointId !== vendor.id
                    }
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            </React.Fragment>
          ))}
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
