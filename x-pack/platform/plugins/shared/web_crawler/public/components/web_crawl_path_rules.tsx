/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFieldText, EuiFlexGroup, EuiFlexItem, EuiFormRow } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { WEB_CRAWL_MAX_PATH_RULES } from '../../common/constants';

export const INVALID_PATHS_MESSAGE = i18n.translate(
  'xpack.webCrawler.pathRules.invalidErrorMessage',
  {
    defaultMessage: 'Enter up to {max} paths that start with a /, separated by commas.',
    values: { max: WEB_CRAWL_MAX_PATH_RULES },
  }
);

interface WebCrawlPathRulesProps {
  includePaths: string;
  excludePaths: string;
  isIncludeInvalid: boolean;
  isExcludeInvalid: boolean;
  onIncludePathsChange: (value: string) => void;
  onExcludePathsChange: (value: string) => void;
  isDisabled?: boolean;
  compressed?: boolean;
}

export const WebCrawlPathRules = ({
  includePaths,
  excludePaths,
  isIncludeInvalid,
  isExcludeInvalid,
  onIncludePathsChange,
  onExcludePathsChange,
  isDisabled = false,
  compressed = false,
}: WebCrawlPathRulesProps) => {
  const display = compressed ? 'rowCompressed' : 'row';

  return (
    <EuiFlexGroup gutterSize="s">
      <EuiFlexItem>
        <EuiFormRow
          fullWidth
          display={display}
          isInvalid={isIncludeInvalid}
          error={INVALID_PATHS_MESSAGE}
        >
          <EuiFieldText
            fullWidth
            compressed={compressed}
            prepend={i18n.translate('xpack.webCrawler.pathRules.includeLabel', {
              defaultMessage: 'Only paths',
            })}
            aria-label={i18n.translate('xpack.webCrawler.pathRules.includeAriaLabel', {
              defaultMessage: 'Only crawl pages under these paths, separated by commas',
            })}
            placeholder="/docs, /blog"
            value={includePaths}
            onChange={(event) => onIncludePathsChange(event.target.value)}
            isInvalid={isIncludeInvalid}
            disabled={isDisabled}
            data-test-subj="webCrawlIncludePaths"
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiFormRow
          fullWidth
          display={display}
          isInvalid={isExcludeInvalid}
          error={INVALID_PATHS_MESSAGE}
        >
          <EuiFieldText
            fullWidth
            compressed={compressed}
            prepend={i18n.translate('xpack.webCrawler.pathRules.excludeLabel', {
              defaultMessage: 'Skip paths',
            })}
            aria-label={i18n.translate('xpack.webCrawler.pathRules.excludeAriaLabel', {
              defaultMessage: 'Do not crawl pages under these paths, separated by commas',
            })}
            placeholder="/tags, /search"
            value={excludePaths}
            onChange={(event) => onExcludePathsChange(event.target.value)}
            isInvalid={isExcludeInvalid}
            disabled={isDisabled}
            data-test-subj="webCrawlExcludePaths"
          />
        </EuiFormRow>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
