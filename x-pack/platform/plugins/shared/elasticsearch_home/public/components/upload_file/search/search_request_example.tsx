/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonGroup,
  EuiCodeBlock,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiPopover,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useStorageKey, useTelemetryId } from '../../../context';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../../../constants/languages';
import type { Language } from '../../../constants/languages';
import { getSearchCodeSnippet, URL_PLACEHOLDER } from '../../../constants/search_code_snippets';
import { useElasticsearchUrl } from '../../../hooks/use_elasticsearch_url';
import { useLocalStorage } from '../../../hooks/use_local_storage';
import type { SearchOption, SearchRequestBody } from './search_utils';

export type RequestView = 'api' | 'code';

interface SearchRequestExampleProps {
  index: string;
  option: SearchOption;
  field: string;
  queryText: string;
  requestBody: SearchRequestBody;
  view: RequestView;
  onViewChange: (view: RequestView) => void;
}

const LANGUAGE_STORAGE_KEY_SUFFIX = 'uploadFileSearch.language';

export const SearchRequestExample = ({
  index,
  option,
  field,
  queryText,
  requestBody,
  view,
  onViewChange,
}: SearchRequestExampleProps): JSX.Element => {
  const getTelemetryId = useTelemetryId();
  const getStorageKey = useStorageKey();
  const { url } = useElasticsearchUrl();
  const [storedLanguage, setLanguage] = useLocalStorage<Language>(
    getStorageKey(LANGUAGE_STORAGE_KEY_SUFFIX),
    DEFAULT_LANGUAGE
  );
  const [isLanguagePopoverOpen, setIsLanguagePopoverOpen] = useState(false);

  const selectedLanguage = LANGUAGES.find(({ id }) => id === storedLanguage) ?? LANGUAGES[0];

  const isApiView = view === 'api';
  const example = isApiView
    ? `POST /${index}/_search\n${JSON.stringify(requestBody, null, 2)}`
    : getSearchCodeSnippet(selectedLanguage.id, {
        elasticsearchUrl: url ?? URL_PLACEHOLDER,
        index,
        option,
        field,
        queryText,
      });

  const languageMenuItems = LANGUAGES.map(({ id, label, icon }) => (
    <EuiContextMenuItem
      key={id}
      icon={<EuiIcon type={icon} size="m" aria-hidden={true} />}
      onClick={() => {
        setLanguage(id);
        setIsLanguagePopoverOpen(false);
      }}
      data-test-subj={`elasticsearchHomeUploadFileSearchLanguageOption-${id}`}
      data-telemetry-id={getTelemetryId(`uploadFile-selectSearchLanguage-${id}`)}
    >
      {label}
    </EuiContextMenuItem>
  ));

  return (
    <>
      <EuiPanel hasBorder={false} borderRadius="none" paddingSize="s">
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonGroup
              legend={i18n.translate('xpack.elasticsearchHome.uploadFileSearch.requestViewLegend', {
                defaultMessage: 'Request view',
              })}
              variant="selection"
              idSelected={view}
              onChange={(id) => onViewChange(id === 'code' ? 'code' : 'api')}
            >
              <EuiButton id="api" data-test-subj="elasticsearchHomeUploadFileSearchApiViewButton">
                {i18n.translate('xpack.elasticsearchHome.uploadFileSearch.apiLabel', {
                  defaultMessage: 'API',
                })}
              </EuiButton>
              <EuiButton id="code" data-test-subj="elasticsearchHomeUploadFileSearchCodeViewButton">
                {i18n.translate('xpack.elasticsearchHome.uploadFileSearch.codeLabel', {
                  defaultMessage: 'Code',
                })}
              </EuiButton>
            </EuiButtonGroup>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              {!isApiView && (
                <EuiFlexItem grow={false}>
                  <EuiPopover
                    button={
                      <EuiButton
                        size="s"
                        color="text"
                        iconType="chevronSingleDown"
                        iconSide="right"
                        onClick={() => setIsLanguagePopoverOpen(!isLanguagePopoverOpen)}
                        data-test-subj="elasticsearchHomeUploadFileSearchLanguagePicker"
                        data-telemetry-id={getTelemetryId('uploadFile-openSearchLanguagePicker')}
                      >
                        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                          <EuiFlexItem grow={false}>
                            <EuiIcon type={selectedLanguage.icon} size="m" aria-hidden={true} />
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>{selectedLanguage.label}</EuiFlexItem>
                        </EuiFlexGroup>
                      </EuiButton>
                    }
                    isOpen={isLanguagePopoverOpen}
                    closePopover={() => setIsLanguagePopoverOpen(false)}
                    panelPaddingSize="none"
                    anchorPosition="downRight"
                    aria-label={i18n.translate(
                      'xpack.elasticsearchHome.uploadFileSearch.languagePickerLabel',
                      { defaultMessage: 'Select a programming language for the code example' }
                    )}
                  >
                    <EuiContextMenuPanel items={languageMenuItems} />
                  </EuiPopover>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <EuiCopy textToCopy={example}>
                  {(copy) => (
                    <EuiButton
                      size="s"
                      color="text"
                      iconType="copy"
                      onClick={copy}
                      data-test-subj="elasticsearchHomeUploadFileSearchCopyButton"
                      data-telemetry-id={getTelemetryId('uploadFile-copySearchRequest')}
                    >
                      {i18n.translate('xpack.elasticsearchHome.uploadFileSearch.copyButtonLabel', {
                        defaultMessage: 'Copy',
                      })}
                    </EuiButton>
                  )}
                </EuiCopy>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      <EuiHorizontalRule margin="none" />
      <EuiCodeBlock
        language={isApiView ? 'json' : selectedLanguage.syntax}
        lineNumbers
        transparentBackground
        paddingSize="m"
        data-test-subj={
          isApiView
            ? 'elasticsearchHomeUploadFileSearchApiExample'
            : 'elasticsearchHomeUploadFileSearchCodeExample'
        }
      >
        {example}
      </EuiCodeBlock>
    </>
  );
};
