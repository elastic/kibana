/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { FormEvent } from 'react';
import {
  EuiAccordion,
  EuiButton,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  WEB_CRAWL_DEFAULT_MAX_DEPTH,
  WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
  WEB_CRAWL_MAX_DEPTH_LIMIT,
  WEB_CRAWL_MAX_DOCUMENTS_LIMIT,
} from '../../common/constants';
import type { WebCrawlInferenceEndpoint, WebCrawlStartRequest } from '../../common/types';
import {
  arePathPrefixesValid,
  isCrawlableUrl,
  toCrawlUrl,
  isIntegerInRange,
  parsePathPrefixes,
} from '../validation';
import { WebCrawlPathRules } from './web_crawl_path_rules';
import { WebCrawlTargets, useCrawlTargetFields } from './web_crawl_targets';

const INVALID_URL_MESSAGE = i18n.translate('xpack.webCrawler.panel.invalidUrlErrorMessage', {
  defaultMessage: 'Enter a valid URL, such as example.com',
});

const INVALID_MAX_DEPTH_MESSAGE = i18n.translate(
  'xpack.webCrawler.panel.invalidMaxDepthErrorMessage',
  {
    defaultMessage: 'Enter a whole number from 0 to {limit}.',
    values: { limit: WEB_CRAWL_MAX_DEPTH_LIMIT },
  }
);

const INVALID_MAX_DOCUMENTS_MESSAGE = i18n.translate(
  'xpack.webCrawler.panel.invalidMaxDocumentsErrorMessage',
  {
    defaultMessage: 'Enter a whole number from 1 to {limit}.',
    values: { limit: WEB_CRAWL_MAX_DOCUMENTS_LIMIT },
  }
);

const URL_LABEL = i18n.translate('xpack.webCrawler.panel.urlLabel', {
  defaultMessage: 'Crawl a website',
});

interface WebCrawlFormProps {
  onSubmit: (request: WebCrawlStartRequest) => void;
  isStarting: boolean;
  errorMessage?: string;
  inferenceEndpoints?: WebCrawlInferenceEndpoint[];
  existingIndices?: string[];
  documentExtractionDocsUrl?: string;
}

export const WebCrawlForm = ({
  onSubmit,
  isStarting,
  errorMessage,
  inferenceEndpoints,
  existingIndices,
  documentExtractionDocsUrl,
}: WebCrawlFormProps) => {
  const [url, setUrl] = useState('');
  const [isUrlInvalid, setIsUrlInvalid] = useState(false);
  const [maxDepth, setMaxDepth] = useState(WEB_CRAWL_DEFAULT_MAX_DEPTH);
  const [maxDocuments, setMaxDocuments] = useState(WEB_CRAWL_DEFAULT_MAX_DOCUMENTS);
  const isMaxDepthInvalid = !isIntegerInRange(maxDepth, 0, WEB_CRAWL_MAX_DEPTH_LIMIT);
  const isMaxDocumentsInvalid = !isIntegerInRange(maxDocuments, 1, WEB_CRAWL_MAX_DOCUMENTS_LIMIT);
  const [includePathsText, setIncludePathsText] = useState('');
  const [excludePathsText, setExcludePathsText] = useState('');
  const isIncludeInvalid = !arePathPrefixesValid(parsePathPrefixes(includePathsText));
  const isExcludeInvalid = !arePathPrefixesValid(parsePathPrefixes(excludePathsText));
  const hasInvalidPaths = isIncludeInvalid || isExcludeInvalid;
  const targetFields = useCrawlTargetFields({ url, inferenceEndpoints });
  const { isInvalid: hasInvalidTargets, targets } = targetFields;
  const hasNoInferenceEndpoint = targets.inferenceId === '';
  const { euiTheme } = useEuiTheme();
  const optionsId = useGeneratedHtmlId({ prefix: 'webCrawlOptions' });
  const [isOptionsOpen, setIsOptionsOpen] = useState(false);
  const hasInvalidOptions =
    isMaxDepthInvalid || isMaxDocumentsInvalid || hasInvalidPaths || hasInvalidTargets;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (hasNoInferenceEndpoint) {
      return;
    }
    const crawlUrl = toCrawlUrl(url);
    if (!isCrawlableUrl(crawlUrl)) {
      setIsUrlInvalid(true);
      return;
    }
    if (hasInvalidOptions) {
      return;
    }
    onSubmit({
      url: crawlUrl,
      maxDepth,
      maxDocuments,
      includePaths: parsePathPrefixes(includePathsText),
      excludePaths: parsePathPrefixes(excludePathsText),
      ...targets,
    });
  };

  return (
    <form onSubmit={handleSubmit} noValidate>
      <EuiPanel hasBorder paddingSize="m">
        <EuiFlexGroup gutterSize="s" responsive={false}>
          <EuiFlexItem
            grow={false}
            css={css({ inlineSize: euiTheme.components.forms.maxWidth, maxInlineSize: '100%' })}
          >
            <EuiFormRow
              fullWidth
              label={URL_LABEL}
              isInvalid={isUrlInvalid}
              error={INVALID_URL_MESSAGE}
            >
              <EuiFieldText
                fullWidth
                icon="globe"
                placeholder="https://example.com"
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setIsUrlInvalid(false);
                }}
                isInvalid={isUrlInvalid}
                disabled={isStarting}
                data-test-subj="webCrawlUrl"
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFormRow hasEmptyLabelSpace>
              <EuiButton
                type="submit"
                fill
                isLoading={isStarting}
                isDisabled={hasNoInferenceEndpoint}
                data-test-subj="webCrawlSubmit"
                data-telemetry-id="webCrawler-webCrawls-start"
              >
                {i18n.translate('xpack.webCrawler.panel.submitButtonLabel', {
                  defaultMessage: 'Crawl',
                })}
              </EuiButton>
            </EuiFormRow>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <EuiText size="xs" color="subdued" data-test-subj="webCrawlInferenceCostNote">
          <FormattedMessage
            id="xpack.webCrawler.panel.inferenceCostDescription"
            defaultMessage="Crawls fetch pages with Jina Reader by default, which may incur inference costs. {docsLink}"
            values={{
              docsLink: documentExtractionDocsUrl && (
                <EuiLink href={documentExtractionDocsUrl} target="_blank" external>
                  <FormattedMessage
                    id="xpack.webCrawler.panel.inferenceCostDescription.docsLinkText"
                    defaultMessage="Learn more about Jina Reader"
                  />
                </EuiLink>
              ),
            }}
          />
        </EuiText>
        {errorMessage && (
          <>
            <EuiSpacer size="s" />
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={errorMessage}
              data-test-subj="webCrawlStartError"
            />
          </>
        )}
      </EuiPanel>
      <EuiSpacer size="s" />
      <EuiAccordion
        id={optionsId}
        buttonContent={i18n.translate('xpack.webCrawler.panel.optionsButtonLabel', {
          defaultMessage: 'Options',
        })}
        paddingSize="s"
        // Keep open while a field is invalid so the error stays visible
        forceState={isOptionsOpen || hasInvalidOptions ? 'open' : 'closed'}
        onToggle={(isOpening) => {
          if (isOpening || !hasInvalidOptions) {
            setIsOptionsOpen(isOpening);
          }
        }}
        data-test-subj="webCrawlOptions"
      >
        <EuiFlexGroup gutterSize="s">
          <EuiFlexItem>
            <EuiFormRow
              fullWidth
              display="rowCompressed"
              isInvalid={isMaxDepthInvalid}
              error={INVALID_MAX_DEPTH_MESSAGE}
            >
              <EuiFieldNumber
                fullWidth
                compressed
                prepend={i18n.translate('xpack.webCrawler.panel.maxDepthLabel', {
                  defaultMessage: 'Max depth',
                })}
                aria-label={i18n.translate('xpack.webCrawler.panel.maxDepthAriaLabel', {
                  defaultMessage: 'Maximum depth, 0 to {limit}',
                  values: { limit: WEB_CRAWL_MAX_DEPTH_LIMIT },
                })}
                min={0}
                max={WEB_CRAWL_MAX_DEPTH_LIMIT}
                step={1}
                value={Number.isNaN(maxDepth) ? '' : maxDepth}
                onChange={(event) => setMaxDepth(event.target.valueAsNumber)}
                isInvalid={isMaxDepthInvalid}
                disabled={isStarting}
                data-test-subj="webCrawlMaxDepth"
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiFormRow
              fullWidth
              display="rowCompressed"
              isInvalid={isMaxDocumentsInvalid}
              error={INVALID_MAX_DOCUMENTS_MESSAGE}
            >
              <EuiFieldNumber
                fullWidth
                compressed
                prepend={i18n.translate('xpack.webCrawler.panel.maxDocumentsLabel', {
                  defaultMessage: 'Max pages',
                })}
                aria-label={i18n.translate('xpack.webCrawler.panel.maxDocumentsAriaLabel', {
                  defaultMessage: 'Maximum number of pages to index, 1 to {limit}',
                  values: { limit: WEB_CRAWL_MAX_DOCUMENTS_LIMIT },
                })}
                min={1}
                max={WEB_CRAWL_MAX_DOCUMENTS_LIMIT}
                step={1}
                value={Number.isNaN(maxDocuments) ? '' : maxDocuments}
                onChange={(event) => setMaxDocuments(event.target.valueAsNumber)}
                isInvalid={isMaxDocumentsInvalid}
                disabled={isStarting}
                data-test-subj="webCrawlMaxDocuments"
              />
            </EuiFormRow>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <WebCrawlPathRules
          compressed
          includePaths={includePathsText}
          excludePaths={excludePathsText}
          isIncludeInvalid={isIncludeInvalid}
          isExcludeInvalid={isExcludeInvalid}
          onIncludePathsChange={setIncludePathsText}
          onExcludePathsChange={setExcludePathsText}
          isDisabled={isStarting}
        />
        <EuiSpacer size="s" />
        <WebCrawlTargets
          compressed
          fields={targetFields}
          isDisabled={isStarting}
          existingIndices={existingIndices}
        />
      </EuiAccordion>
    </form>
  );
};
