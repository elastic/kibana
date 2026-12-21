/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonIcon,
  EuiCopy,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnSuccessCallout, KbnWarningCallout } from '@kbn/ui-callout';
import React, { Suspense, useMemo } from 'react';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../common/external_sources/external_source_connector_type_ids';
import { getExternalSourceWebhookUrl } from '../../lib/external_sources/get_external_source_webhook_url';
import { EXTERNAL_SOURCE_TYPE_LABELS } from './types';

interface CopyableFieldProps {
  label: string;
  value: string;
  helpText: React.ReactNode;
  copyAriaLabel: string;
  'data-test-subj': string;
}

const CopyableField = ({
  label,
  value,
  helpText,
  copyAriaLabel,
  'data-test-subj': dataTestSubj,
}: CopyableFieldProps) => {
  const fieldId = useGeneratedHtmlId({ prefix: dataTestSubj });

  return (
    <EuiFormRow id={fieldId} label={label} helpText={helpText} fullWidth>
      <EuiFieldText
        readOnly
        fullWidth
        value={value}
        data-test-subj={dataTestSubj}
        append={
          <EuiCopy
            textToCopy={value}
            beforeMessage={copyAriaLabel}
            tooltipProps={{ disableScreenReaderOutput: true }}
          >
            {(copy) => (
              <EuiButtonIcon
                iconType="copy"
                onClick={copy}
                aria-label={copyAriaLabel}
                data-test-subj={`${dataTestSubj}Copy`}
              />
            )}
          </EuiCopy>
        }
      />
    </EuiFormRow>
  );
};

const SourceTypeIcon = ({ type }: { type: ExternalSourceType }) => {
  const icon = ConnectorIconsMap.get(EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type]);
  if (!icon) {
    return <EuiIcon type="plugs" size="l" aria-hidden="true" />;
  }
  return (
    <Suspense fallback={<EuiIcon type="empty" size="l" aria-hidden="true" />}>
      <EuiIcon type={icon} size="l" aria-hidden="true" />
    </Suspense>
  );
};

interface IngestTokenState {
  /** The minted token; undefined until minting succeeds. */
  value: string | undefined;
  isGenerating: boolean;
  onGenerate: () => void;
}

interface ExternalSourceCredentialsProps {
  type: ExternalSourceType;
  connectorId: string;
  /** The one-time ingest token section; omitted, only the webhook URL is shown. */
  ingestToken?: IngestTokenState;
}

export const ExternalSourceCredentials = ({
  type,
  connectorId,
  ingestToken,
}: ExternalSourceCredentialsProps) => {
  const { basePath } = useService(CoreStart('http'));
  const sourceLabel = EXTERNAL_SOURCE_TYPE_LABELS[type];
  const { url, isPublicBaseUrlConfigured } = useMemo(
    () =>
      getExternalSourceWebhookUrl({
        type,
        connectorId,
        basePath,
      }),
    [type, connectorId, basePath]
  );

  return (
    <div data-test-subj="externalSourceCredentials">
      <EuiPanel color="subdued" hasShadow={false} paddingSize="m">
        <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
          <EuiFlexItem grow={false}>
            <SourceTypeIcon type={type} />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiTitle size="xs">
              <h3>{sourceLabel}</h3>
            </EuiTitle>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      <EuiSpacer size="l" />
      <EuiTitle size="s">
        <h3>
          <FormattedMessage
            id="xpack.alertingV2.externalSources.credentials.title"
            defaultMessage="Credentials"
          />
        </h3>
      </EuiTitle>
      <EuiText size="s" color="subdued">
        <p>
          <FormattedMessage
            id="xpack.alertingV2.externalSources.credentials.description"
            defaultMessage="Use these values in {source}'s webhook or notification settings."
            values={{ source: sourceLabel }}
          />
        </p>
      </EuiText>
      <EuiSpacer size="m" />

      {ingestToken?.value !== undefined && (
        <>
          <KbnSuccessCallout
            announceOnMount
            data-test-subj="externalSourceTokenCopyNow"
            title={i18n.translate('xpack.alertingV2.externalSources.credentials.copyTokenNow', {
              defaultMessage: "Copy your ingest token now. You won't be able to see it again.",
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}

      {!isPublicBaseUrlConfigured && (
        <>
          <KbnWarningCallout
            announceOnMount
            data-test-subj="externalSourcePublicBaseUrlWarning"
            title={i18n.translate(
              'xpack.alertingV2.externalSources.credentials.publicBaseUrlMissingTitle',
              { defaultMessage: 'This webhook URL is missing the Kibana host' }
            )}
          >
            <FormattedMessage
              id="xpack.alertingV2.externalSources.credentials.publicBaseUrlMissingDescription"
              defaultMessage="External tools can't send requests to a URL without a host. In kibana.yml, set server.publicBaseUrl to the URL that tools use to reach Kibana, then restart Kibana."
            />
          </KbnWarningCallout>
          <EuiSpacer size="m" />
        </>
      )}

      <CopyableField
        label={i18n.translate('xpack.alertingV2.externalSources.credentials.webhookUrl', {
          defaultMessage: 'Webhook URL',
        })}
        value={url}
        helpText={i18n.translate('xpack.alertingV2.externalSources.credentials.webhookUrlHelp', {
          defaultMessage: 'POST JSON to this URL.',
        })}
        copyAriaLabel={i18n.translate(
          'xpack.alertingV2.externalSources.credentials.copyWebhookUrl',
          { defaultMessage: 'Copy webhook URL' }
        )}
        data-test-subj="externalSourceWebhookUrl"
      />

      {ingestToken?.value !== undefined && (
        <CopyableField
          label={i18n.translate('xpack.alertingV2.externalSources.credentials.ingestToken', {
            defaultMessage: 'Ingest token',
          })}
          value={ingestToken.value}
          helpText={
            <FormattedMessage
              id="xpack.alertingV2.externalSources.credentials.ingestTokenHelp"
              defaultMessage="Authenticate with {authHeader} or the {tokenQuery} query parameter."
              values={{
                authHeader: <strong>{'Authorization: Bearer <token>'}</strong>,
                tokenQuery: <strong>token</strong>,
              }}
            />
          }
          copyAriaLabel={i18n.translate(
            'xpack.alertingV2.externalSources.credentials.copyIngestToken',
            { defaultMessage: 'Copy ingest token' }
          )}
          data-test-subj="externalSourceIngestToken"
        />
      )}

      {ingestToken !== undefined && ingestToken.value === undefined && ingestToken.isGenerating && (
        <EuiFlexGroup
          alignItems="center"
          gutterSize="s"
          responsive={false}
          data-test-subj="externalSourceTokenLoading"
        >
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="m" />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued">
              <FormattedMessage
                id="xpack.alertingV2.externalSources.credentials.generatingToken"
                defaultMessage="Generating the ingest token…"
              />
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}

      {ingestToken !== undefined &&
        ingestToken.value === undefined &&
        !ingestToken.isGenerating && (
          <KbnWarningCallout
            announceOnMount
            data-test-subj="externalSourceTokenMissing"
            title={i18n.translate('xpack.alertingV2.externalSources.credentials.noTokenTitle', {
              defaultMessage: 'No ingest token yet',
            })}
            actionProps={{
              primary: {
                children: i18n.translate(
                  'xpack.alertingV2.externalSources.credentials.generateToken',
                  { defaultMessage: 'Generate ingest token' }
                ),
                onClick: ingestToken.onGenerate,
                'data-test-subj': 'externalSourceGenerateToken',
              },
            }}
          >
            <FormattedMessage
              id="xpack.alertingV2.externalSources.credentials.noTokenDescription"
              defaultMessage="{source} cannot send events to this source until an ingest token exists. The token is shown once, so copy it when it appears."
              values={{ source: sourceLabel }}
            />
          </KbnWarningCallout>
        )}
    </div>
  );
};
