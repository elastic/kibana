/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiCodeBlock,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormAppend,
  EuiFormRow,
  EuiSpacer,
  EuiTabs,
  EuiTab,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SourceViewModel } from './types';
import { SOURCE_TYPE_CONFIG_BY_TYPE } from './source_type_config';
import { useKibana } from '../../../hooks/use_kibana';
import { toSourceType } from '../../../telemetry/unit_value_sets';
import { SourceEndpointField } from './source_endpoint_field';

export const SourceSetupInstructions = ({
  source,
  apiKey,
  showEndpointHelpText = true,
}: {
  source: SourceViewModel;
  apiKey?: string;
  showEndpointHelpText?: boolean;
}) => {
  const config = SOURCE_TYPE_CONFIG_BY_TYPE[source.type];
  const {
    services: { telemetryClient },
  } = useKibana();
  const [selectedTabId, setSelectedTabId] = useState(config.codeTabs[0]?.id);
  const selectedTab = useMemo(
    () => config.codeTabs.find((tab) => tab.id === selectedTabId) ?? config.codeTabs[0],
    [config.codeTabs, selectedTabId]
  );
  const canShowSnippet = Boolean(source.endpoint && apiKey);
  const snippet =
    source.endpoint && apiKey ? (selectedTab?.getSnippet(source.endpoint, apiKey) ?? '') : '';

  return (
    <>
      {canShowSnippet && (
        <>
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.streams.sources.sendDataUsingLabel', {
              defaultMessage: 'Send data using',
            })}
          >
            <>
              <EuiTabs size="s">
                {config.codeTabs.map((tab) => (
                  <EuiTab
                    key={tab.id}
                    isSelected={selectedTab?.id === tab.id}
                    onClick={() => setSelectedTabId(tab.id)}
                    data-test-subj={`streamsSourceSetupTab-${tab.id}`}
                  >
                    {tab.label}
                  </EuiTab>
                ))}
              </EuiTabs>
              <EuiSpacer size="s" />
              <EuiFlexGroup gutterSize="none" responsive={false}>
                <EuiFlexItem>
                  <EuiCodeBlock
                    language={selectedTab?.language ?? 'yaml'}
                    fontSize="s"
                    paddingSize="m"
                    isCopyable={false}
                    data-test-subj="streamsSourceSetupCodeBlock"
                  >
                    {snippet}
                  </EuiCodeBlock>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiCopy textToCopy={snippet}>
                    {(copy) => (
                      <EuiFormAppend
                        element="button"
                        iconLeft="copy"
                        onClick={() => {
                          telemetryClient.trackSourceCredentialsCopied({
                            source_type: toSourceType(source.type),
                            field: 'snippet',
                          });
                          copy();
                        }}
                        aria-label={i18n.translate(
                          'xpack.streams.sources.copySetupInstructionsAriaLabel',
                          {
                            defaultMessage: 'Copy setup instructions to clipboard',
                          }
                        )}
                      />
                    )}
                  </EuiCopy>
                </EuiFlexItem>
              </EuiFlexGroup>
            </>
          </EuiFormRow>
          <EuiSpacer size="m" />
        </>
      )}
      <SourceEndpointField
        sourceType={source.type}
        endpoint={source.endpoint}
        endpoints={source.endpoints}
        showHelpText={showEndpointHelpText}
      />
      {config.setupNotes && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued" data-test-subj="streamsSourceSetupNotes">
            <ul>
              {config.setupNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </EuiText>
        </>
      )}
    </>
  );
};
