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
  EuiButtonIcon,
  EuiCopy,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { useQuery } from '@kbn/react-query';
import type { CoreStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { AlertZeroStartDependencies } from '../../types';
import { queryKeys } from '../../query_keys';
import * as i18n from './translations';

type Services = CoreStart & AlertZeroStartDependencies;

/** The security plugin's route for creating an API key as the current user. */
const CREATE_API_KEY_PATH = '/internal/security/api_key';
const API_KEY_EXPIRATION = '90d';

type EndpointId = keyof typeof i18n.ENDPOINT_TYPES;

interface Endpoint {
  id: EndpointId;
  label: string;
  url?: string;
}

interface CreatedApiKey {
  encoded: string;
}

/** The read-only field with a copy button, used for the endpoint and a created key. */
const CopyField: React.FC<{
  value?: string;
  placeholder: string;
  label: string;
  copyLabel: string;
  icon?: string;
  'data-test-subj': string;
}> = ({ value, placeholder, label, copyLabel, icon, 'data-test-subj': dataTestSubj }) => (
  <EuiFieldText
    compressed
    fullWidth
    readOnly
    value={value ?? ''}
    placeholder={placeholder}
    aria-label={label}
    icon={icon}
    append={
      value ? (
        <EuiCopy textToCopy={value}>
          {(copy) => (
            <EuiToolTip content={copyLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="copy"
                color="text"
                aria-label={copyLabel}
                onClick={copy}
                data-test-subj={`${dataTestSubj}Copy`}
              />
            </EuiToolTip>
          )}
        </EuiCopy>
      ) : undefined
    }
    data-test-subj={dataTestSubj}
  />
);

/**
 * "Connect directly to the endpoint": the deployment's endpoints (Elasticsearch, and the managed
 * OpenTelemetry endpoint when there is one) and an API key the user can create on the spot.
 */
export const ConnectEndpointPanel: React.FC<{ onNavigate?: () => void }> = ({ onNavigate }) => {
  const {
    services: { application, cloud, docLinks, http, notifications },
  } = useKibana<Services>();
  const { euiTheme } = useEuiTheme();
  const [selectedId, setSelectedId] = useState<EndpointId>('elasticsearch');
  const [apiKey, setApiKey] = useState<CreatedApiKey>();
  const [isCreating, setIsCreating] = useState(false);

  const { data: elasticsearchUrl } = useQuery({
    queryKey: queryKeys.elasticsearchConfig.all,
    queryFn: async () => (await cloud?.fetchElasticsearchConfig())?.elasticsearchUrl ?? null,
    enabled: cloud !== undefined,
    staleTime: Infinity,
  });

  const endpoints = useMemo((): Endpoint[] => {
    const otlpUrl = cloud?.managedOtlp?.url;
    return [
      ...(otlpUrl
        ? [{ id: 'openTelemetry' as const, label: i18n.ENDPOINT_TYPES.openTelemetry, url: otlpUrl }]
        : []),
      {
        id: 'elasticsearch',
        label: i18n.ENDPOINT_TYPES.elasticsearch,
        url: elasticsearchUrl ?? undefined,
      },
    ];
  }, [cloud?.managedOtlp?.url, elasticsearchUrl]);
  const selected = endpoints.find(({ id }) => id === selectedId) ?? endpoints[0];

  const { capabilities } = application;
  const canCreateKey = capabilities.api_keys?.save === true;
  const canManageKeys = capabilities.management?.security?.api_keys === true;
  const apiKeysUrl = application.getUrlForApp('management', { path: '/security/api_keys' });

  const createKey = async () => {
    setIsCreating(true);
    try {
      const response = await http.post<CreatedApiKey>(CREATE_API_KEY_PATH, {
        body: JSON.stringify({
          name: i18n.API_KEY_NAME(new Date().toISOString().slice(0, 10)),
          expiration: API_KEY_EXPIRATION,
          metadata: {},
          role_descriptors: {},
        }),
      });
      setApiKey({ encoded: response.encoded });
    } catch (error) {
      notifications.toasts.addError(error instanceof Error ? error : new Error(String(error)), {
        title: i18n.CREATE_KEY_ERROR,
      });
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <section data-test-subj="alertZeroAddDataConnect">
      <EuiTitle size="xxs">
        <h3 css={{ fontWeight: euiTheme.font.weight.bold }}>{i18n.CONNECT_TITLE}</h3>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        <p>
          {i18n.CONNECT_DESCRIPTION}{' '}
          <EuiLink href={docLinks.links.fleet.apiKeysLearnMore} external target="_blank">
            {i18n.CONNECT_LEARN_MORE}
          </EuiLink>
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiPanel hasBorder hasShadow={false} paddingSize="l">
        <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
          <EuiFlexItem>
            <EuiTabs size="s" aria-label={i18n.CONNECT_TABS_ARIA_LABEL}>
              {endpoints.map(({ id, label }) => (
                <EuiTab
                  key={id}
                  isSelected={id === selected.id}
                  onClick={() => setSelectedId(id)}
                  data-test-subj={`alertZeroAddDataEndpointTab-${id}`}
                >
                  {label}
                </EuiTab>
              ))}
            </EuiTabs>
          </EuiFlexItem>
          {canManageKeys && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                href={apiKeysUrl}
                // Kibana routes the link itself; the host only needs to close first.
                onClick={() => onNavigate?.()}
                data-test-subj="alertZeroAddDataOpenApiKeys"
              >
                {i18n.OPEN_API_KEYS}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        <EuiFlexGroup gutterSize="m" alignItems="flexEnd" responsive={false}>
          <EuiFlexItem>
            <EuiFormRow label={i18n.ENDPOINT_LABEL} fullWidth>
              <CopyField
                value={selected.url}
                placeholder={i18n.ENDPOINT_UNAVAILABLE}
                label={i18n.ENDPOINT_LABEL}
                copyLabel={i18n.COPY_ENDPOINT}
                data-test-subj="alertZeroAddDataEndpoint"
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiFlexGroup gutterSize="s" alignItems="flexEnd" responsive={false}>
              <EuiFlexItem>
                <EuiFormRow
                  label={i18n.API_KEY_LABEL}
                  fullWidth
                  helpText={apiKey ? i18n.API_KEY_SHOWN_ONCE : undefined}
                >
                  <CopyField
                    value={apiKey?.encoded}
                    placeholder={i18n.NO_API_KEY}
                    label={i18n.API_KEY_LABEL}
                    copyLabel={i18n.COPY_API_KEY}
                    icon={apiKey ? undefined : 'lock'}
                    data-test-subj="alertZeroAddDataApiKey"
                  />
                </EuiFormRow>
              </EuiFlexItem>
              {!apiKey && (
                <EuiFlexItem grow={false}>
                  <EuiFormRow hasEmptyLabelSpace>
                    <EuiToolTip content={canCreateKey ? undefined : i18n.CREATE_KEY_NO_PERMISSION}>
                      <EuiButton
                        size="s"
                        fill
                        iconType="plus"
                        onClick={() => void createKey()}
                        isLoading={isCreating}
                        isDisabled={!canCreateKey}
                        data-test-subj="alertZeroAddDataCreateKey"
                      >
                        {i18n.CREATE_KEY}
                      </EuiButton>
                    </EuiToolTip>
                  </EuiFormRow>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
    </section>
  );
};
