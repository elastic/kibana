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
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useTelemetryId } from '../../../context';
import type { SearchRequestBody } from './search_utils';

const REQUEST_VIEW_LEGEND = i18n.translate(
  'xpack.elasticsearchHome.uploadFileSearch.requestViewLegend',
  { defaultMessage: 'Request view' }
);

const REQUEST_VIEW_OPTIONS = [
  {
    id: 'api',
    label: i18n.translate('xpack.elasticsearchHome.uploadFileSearch.apiLabel', {
      defaultMessage: 'API',
    }),
    'data-test-subj': 'elasticsearchHomeUploadFileSearchApiViewButton',
  },
  {
    id: 'code',
    label: i18n.translate('xpack.elasticsearchHome.uploadFileSearch.codeLabel', {
      defaultMessage: 'Code',
    }),
    'data-test-subj': 'elasticsearchHomeUploadFileSearchCodeViewButton',
  },
];

const COPY_LABEL = i18n.translate('xpack.elasticsearchHome.uploadFileSearch.copyButtonLabel', {
  defaultMessage: 'Copy',
});

const CODE_COMING_SOON = i18n.translate('xpack.elasticsearchHome.uploadFileSearch.codeComingSoon', {
  defaultMessage: 'Coming soon',
});

interface SearchApiExampleProps {
  index: string;
  requestBody: SearchRequestBody;
}

export const SearchApiExample = ({ index, requestBody }: SearchApiExampleProps): JSX.Element => {
  const getTelemetryId = useTelemetryId();
  const [view, setView] = useState('api');
  const isApiView = view === 'api';
  const example = isApiView
    ? `POST /${index}/_search\n${JSON.stringify(requestBody, null, 2)}`
    : CODE_COMING_SOON;

  return (
    <>
      <EuiPanel hasBorder={false} borderRadius="none" paddingSize="s">
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonGroup
              legend={REQUEST_VIEW_LEGEND}
              variant="selection"
              idSelected={view}
              onChange={setView}
            >
              {REQUEST_VIEW_OPTIONS.map(({ id, label, 'data-test-subj': dataTestSubj }) => (
                <EuiButton key={id} id={id} data-test-subj={dataTestSubj}>
                  {label}
                </EuiButton>
              ))}
            </EuiButtonGroup>
          </EuiFlexItem>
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
                  {COPY_LABEL}
                </EuiButton>
              )}
            </EuiCopy>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      <EuiHorizontalRule margin="none" />
      <EuiCodeBlock
        language={isApiView ? 'json' : undefined}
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
