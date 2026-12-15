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
import { useStorageKey, useTelemetryId } from '../context';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../code_examples/languages';
import type { Language } from '../code_examples/languages';
import { useLocalStorage } from '../hooks/use_local_storage';

export type RequestView = 'api' | 'code';

interface RequestExampleProps {
  apiExample: string;
  getCodeExample: (language: Language) => string;
  view: RequestView;
  onViewChange: (view: RequestView) => void;
  testSubjPrefix: string;
  telemetryPrefix: string;
}

const LANGUAGE_STORAGE_KEY_SUFFIX = 'uploadFileSearch.language';

export const RequestExample = ({
  apiExample,
  getCodeExample,
  view,
  onViewChange,
  testSubjPrefix,
  telemetryPrefix,
}: RequestExampleProps): JSX.Element => {
  const getTelemetryId = useTelemetryId();
  const getStorageKey = useStorageKey();
  const [storedLanguage, setLanguage] = useLocalStorage<Language>(
    getStorageKey(LANGUAGE_STORAGE_KEY_SUFFIX),
    DEFAULT_LANGUAGE
  );
  const [isLanguagePopoverOpen, setIsLanguagePopoverOpen] = useState(false);

  const selectedLanguage = LANGUAGES.find(({ id }) => id === storedLanguage) ?? LANGUAGES[0];
  const isApiView = view === 'api';
  const example = isApiView ? apiExample : getCodeExample(selectedLanguage.id);

  const languageMenuItems = LANGUAGES.map(({ id, label, icon }) => (
    <EuiContextMenuItem
      key={id}
      icon={<EuiIcon type={icon} size="m" aria-hidden={true} />}
      onClick={() => {
        setLanguage(id);
        setIsLanguagePopoverOpen(false);
      }}
      data-test-subj={`${testSubjPrefix}LanguageOption-${id}`}
      data-telemetry-id={getTelemetryId(`${telemetryPrefix}-selectLanguage-${id}`)}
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
              <EuiButton id="api" data-test-subj={`${testSubjPrefix}ApiViewButton`}>
                {i18n.translate('xpack.elasticsearchHome.uploadFileSearch.apiLabel', {
                  defaultMessage: 'API',
                })}
              </EuiButton>
              <EuiButton id="code" data-test-subj={`${testSubjPrefix}CodeViewButton`}>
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
                        data-test-subj={`${testSubjPrefix}LanguagePicker`}
                        data-telemetry-id={getTelemetryId(`${telemetryPrefix}-openLanguagePicker`)}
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
                      data-test-subj={`${testSubjPrefix}CopyButton`}
                      data-telemetry-id={getTelemetryId(`${telemetryPrefix}-copyRequest`)}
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
        overflowHeight={320}
        data-test-subj={isApiView ? `${testSubjPrefix}ApiExample` : `${testSubjPrefix}CodeExample`}
      >
        {example}
      </EuiCodeBlock>
    </>
  );
};
