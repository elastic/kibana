/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiCopy,
  EuiFormAppend,
  EuiFormControlLayout,
  EuiFormRow,
  EuiSpacer,
  EuiText,
  EuiTextTruncate,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useKibana } from '../../../hooks/use_kibana';
import { toSourceType } from '../../../telemetry/unit_value_sets';
import type { SourceEndpoint, SourceType } from './types';

const getEndpointLabel = (id: SourceEndpoint['id']): string => {
  switch (id) {
    case 'logs':
      return i18n.translate('xpack.streams.sources.logsEndpointLabel', {
        defaultMessage: 'Logs endpoint',
      });
    case 'metrics':
      return i18n.translate('xpack.streams.sources.metricsEndpointLabel', {
        defaultMessage: 'Metrics endpoint',
      });
    case 'traces':
      return i18n.translate('xpack.streams.sources.tracesEndpointLabel', {
        defaultMessage: 'Traces endpoint',
      });
    case 'bulk':
      return i18n.translate('xpack.streams.sources.bulkEndpointLabel', {
        defaultMessage: 'Bulk endpoint',
      });
    case 'bulkTarget':
      return i18n.translate('xpack.streams.sources.bulkTargetEndpointLabel', {
        defaultMessage: 'Bulk endpoint with a target index',
      });
    default:
      return i18n.translate('xpack.streams.sources.endpointLabel', {
        defaultMessage: 'Endpoint',
      });
  }
};

export const SourceEndpointField = ({
  endpoint,
  endpoints = [],
  showHelpText = true,
  sourceType,
}: {
  sourceType: SourceType;
  endpoint?: string;
  endpoints?: SourceEndpoint[];
  showHelpText?: boolean;
}) => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { telemetryClient },
  } = useKibana();
  const endpointValueStyles = css`
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: center;
    block-size: 100%;
    padding-inline: ${euiTheme.size.m};
  `;
  const endpointUnavailableLabel = i18n.translate(
    'xpack.streams.sources.endpointUnavailableLabel',
    {
      defaultMessage: 'Endpoint unavailable',
    }
  );
  const displayedEndpoints: SourceEndpoint[] =
    endpoints.length > 0
      ? endpoints
      : [{ id: 'default', url: endpoint ?? endpointUnavailableLabel }];

  return (
    <>
      {displayedEndpoints.map(({ id, url }, index) => {
        const label = getEndpointLabel(id);
        const copyLabel = i18n.translate('xpack.streams.sources.copyNamedEndpointAriaLabel', {
          defaultMessage: 'Copy {label} to clipboard',
          values: { label },
        });
        return (
          <React.Fragment key={id}>
            {index > 0 && <EuiSpacer size="s" />}
            <EuiFormRow
              fullWidth
              label={label}
              labelType="legend"
              helpText={
                showHelpText && index === displayedEndpoints.length - 1
                  ? i18n.translate('xpack.streams.sources.endpointHelpText', {
                      defaultMessage: 'Configure your sender to push data to this address.',
                    })
                  : undefined
              }
            >
              <EuiFormControlLayout
                fullWidth
                readOnly
                isDisabled={!endpoint}
                append={
                  endpoint ? (
                    <EuiCopy textToCopy={url}>
                      {(copy) => (
                        <EuiFormAppend
                          element="button"
                          iconLeft="copy"
                          onClick={() => {
                            telemetryClient.trackSourceCredentialsCopied({
                              source_type: toSourceType(sourceType),
                              field: 'endpoint',
                            });
                            copy();
                          }}
                          data-test-subj={
                            id === 'default'
                              ? 'streamsSourceEndpointCopyButton'
                              : `streamsSourceEndpointCopyButton-${id}`
                          }
                          aria-label={copyLabel}
                        />
                      )}
                    </EuiCopy>
                  ) : undefined
                }
              >
                <EuiText size="s" css={endpointValueStyles}>
                  <EuiTextTruncate
                    truncation="middle"
                    text={url}
                    data-test-subj={
                      id === 'default'
                        ? 'streamsSourceEndpointValue'
                        : `streamsSourceEndpointValue-${id}`
                    }
                  />
                </EuiText>
              </EuiFormControlLayout>
            </EuiFormRow>
          </React.Fragment>
        );
      })}
    </>
  );
};
