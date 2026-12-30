/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import { EuiComboBox, EuiFormRow, EuiSelect, EuiSpacer, EuiTextArea } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  WEB_CRAWL_FILE_EXTENSIONS,
  WEB_CRAWL_MAX_INDEX_NAME_LENGTH,
  WEB_CRAWL_MAX_SEED_URLS,
  WEB_CRAWL_MAX_SITEMAP_URLS,
} from '../../common/constants';
import type { WebCrawlInferenceEndpoint, WebCrawlStartRequest } from '../../common/types';
import { getCrawlIndexName, isValidCrawlIndexName } from '../../common/crawl_index_name';
import { areUrlsValid, isCrawlableUrl, parseUrlList, toCrawlUrl } from '../validation';

const INDEX_NAME_LABEL = i18n.translate('xpack.webCrawler.targets.indexNameLabel', {
  defaultMessage: 'Index',
});
const INFERENCE_ENDPOINT_LABEL = i18n.translate('xpack.webCrawler.targets.inferenceEndpointLabel', {
  defaultMessage: 'Inference endpoint',
});
const SEED_URLS_LABEL = i18n.translate('xpack.webCrawler.targets.seedUrlsLabel', {
  defaultMessage: 'More start URLs',
});
const SITEMAP_URLS_LABEL = i18n.translate('xpack.webCrawler.targets.sitemapUrlsLabel', {
  defaultMessage: 'Sitemap URLs',
});
const FILE_EXTENSIONS_LABEL = i18n.translate('xpack.webCrawler.targets.fileExtensionsLabel', {
  defaultMessage: 'File types',
});
const FILE_EXTENSION_OPTIONS: EuiComboBoxOptionOption[] = WEB_CRAWL_FILE_EXTENSIONS.map(
  (extension) => ({ label: extension })
);

const NO_INFERENCE_ENDPOINTS: WebCrawlInferenceEndpoint[] = [];
const NO_INDICES: string[] = [];

type CrawlTargets = Pick<
  WebCrawlStartRequest,
  'indexName' | 'inferenceId' | 'seedUrls' | 'sitemapUrls' | 'fileExtensions'
>;

export interface CrawlTargetFields {
  indexName: string;
  inferenceId: string;
  inferenceEndpoints: WebCrawlInferenceEndpoint[];
  seedUrls: string;
  sitemapUrls: string;
  fileExtensions: string[];
  setIndexName: (value: string) => void;
  setInferenceId: (value: string) => void;
  setSeedUrls: (value: string) => void;
  setSitemapUrls: (value: string) => void;
  setFileExtensions: (value: string[]) => void;
  isIndexNameInvalid: boolean;
  areSeedUrlsInvalid: boolean;
  areSitemapUrlsInvalid: boolean;
  isInvalid: boolean;
  /** Empty index name = index named after the site */
  targets: Required<Omit<CrawlTargets, 'indexName'>> & Pick<CrawlTargets, 'indexName'>;
}

interface CrawlTargetFieldsOptions {
  url?: string;
  inferenceEndpoints?: WebCrawlInferenceEndpoint[];
}

export const useCrawlTargetFields = ({
  url = '',
  inferenceEndpoints = NO_INFERENCE_ENDPOINTS,
}: CrawlTargetFieldsOptions = {}): CrawlTargetFields => {
  const [typedIndexName, setIndexName] = useState<string>();
  const crawlUrl = toCrawlUrl(url);
  const suggestedIndexName = isCrawlableUrl(crawlUrl) ? getCrawlIndexName(crawlUrl) : '';
  const indexName = typedIndexName ?? suggestedIndexName;
  const [chosenInferenceId, setInferenceId] = useState<string>();
  const inferenceId = chosenInferenceId ?? inferenceEndpoints[0]?.inferenceId ?? '';
  const [seedUrls, setSeedUrls] = useState('');
  const [sitemapUrls, setSitemapUrls] = useState('');
  const [fileExtensions, setFileExtensions] = useState<string[]>([]);
  const trimmedIndexName = indexName.trim();
  const parsedSeedUrls = parseUrlList(seedUrls);
  const parsedSitemapUrls = parseUrlList(sitemapUrls);
  const isIndexNameInvalid = trimmedIndexName !== '' && !isValidCrawlIndexName(trimmedIndexName);
  const areSeedUrlsInvalid = !areUrlsValid(parsedSeedUrls, WEB_CRAWL_MAX_SEED_URLS);
  const areSitemapUrlsInvalid = !areUrlsValid(parsedSitemapUrls, WEB_CRAWL_MAX_SITEMAP_URLS);

  return {
    indexName,
    inferenceId,
    inferenceEndpoints,
    seedUrls,
    sitemapUrls,
    fileExtensions,
    setIndexName,
    setInferenceId,
    setSeedUrls,
    setSitemapUrls,
    setFileExtensions,
    isIndexNameInvalid,
    areSeedUrlsInvalid,
    areSitemapUrlsInvalid,
    isInvalid: isIndexNameInvalid || areSeedUrlsInvalid || areSitemapUrlsInvalid,
    targets: {
      indexName: trimmedIndexName === '' ? undefined : trimmedIndexName,
      inferenceId,
      seedUrls: parsedSeedUrls,
      sitemapUrls: parsedSitemapUrls,
      fileExtensions,
    },
  };
};

interface WebCrawlTargetsProps {
  fields: CrawlTargetFields;
  isDisabled?: boolean;
  compressed?: boolean;
  existingIndices?: string[];
}

export const WebCrawlTargets = ({
  fields,
  isDisabled = false,
  compressed = false,
  existingIndices = NO_INDICES,
}: WebCrawlTargetsProps) => {
  const [indexSearch, setIndexSearch] = useState('');
  const isExistingIndex =
    fields.targets.indexName !== undefined && existingIndices.includes(fields.targets.indexName);
  const display = compressed ? 'rowCompressed' : 'row';

  return (
    <>
      <EuiFormRow
        fullWidth
        display={display}
        label={INDEX_NAME_LABEL}
        isInvalid={fields.isIndexNameInvalid}
        error={i18n.translate('xpack.webCrawler.targets.indexNameInvalidErrorMessage', {
          defaultMessage:
            'Enter a valid Elasticsearch index name: lowercase, without spaces or special characters, not starting with a dot, hyphen, underscore or plus, and at most {maxLength} bytes.',
          values: { maxLength: WEB_CRAWL_MAX_INDEX_NAME_LENGTH },
        })}
      >
        <EuiComboBox
          fullWidth
          compressed={compressed}
          singleSelection={{ asPlainText: true }}
          placeholder="web-crawl-docs"
          aria-label={INDEX_NAME_LABEL}
          options={existingIndices.map((label) => ({ label }))}
          selectedOptions={fields.indexName === '' ? [] : [{ label: fields.indexName }]}
          onChange={([selected]) => fields.setIndexName(selected?.label ?? '')}
          onCreateOption={fields.setIndexName}
          onSearchChange={setIndexSearch}
          onBlur={() => {
            if (indexSearch.trim() !== '') {
              fields.setIndexName(indexSearch);
            }
          }}
          customOptionText={i18n.translate('xpack.webCrawler.targets.newIndexDropDownOptionLabel', {
            defaultMessage: 'Crawl into a new index named {searchValue}',
            values: { searchValue: '{searchValue}' },
          })}
          isInvalid={fields.isIndexNameInvalid}
          isDisabled={isDisabled}
          data-test-subj="webCrawlIndexName"
        />
      </EuiFormRow>
      {isExistingIndex && (
        <>
          <EuiSpacer size="s" />
          <KbnWarningCallout
            size="s"
            title={i18n.translate('xpack.webCrawler.targets.existingIndexTitle', {
              defaultMessage: 'This index already exists',
            })}
            data-test-subj="webCrawlExistingIndexWarning"
          >
            {i18n.translate('xpack.webCrawler.targets.existingIndexDescription', {
              defaultMessage: 'Crawling into an existing index will add fields to its mappings.',
            })}
          </KbnWarningCallout>
        </>
      )}
      {fields.inferenceEndpoints.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiFormRow
            fullWidth
            display={display}
            label={INFERENCE_ENDPOINT_LABEL}
            helpText={i18n.translate('xpack.webCrawler.targets.inferenceEndpointDescription', {
              defaultMessage: 'Fetches each page and returns its text.',
            })}
          >
            <EuiSelect
              fullWidth
              compressed={compressed}
              aria-label={INFERENCE_ENDPOINT_LABEL}
              options={fields.inferenceEndpoints.map(({ inferenceId, service }) => ({
                value: inferenceId,
                text: `${inferenceId} (${service})`,
              }))}
              value={fields.inferenceId}
              onChange={(event) => fields.setInferenceId(event.target.value)}
              disabled={isDisabled}
              data-test-subj="webCrawlInferenceEndpoint"
            />
          </EuiFormRow>
        </>
      )}
      <EuiSpacer size="s" />
      <EuiFormRow
        fullWidth
        display={display}
        label={SEED_URLS_LABEL}
        helpText={i18n.translate('xpack.webCrawler.targets.seedUrlsDescription', {
          defaultMessage:
            'Additional entry points, one per line. Entry points can be on different domains.',
        })}
        isInvalid={fields.areSeedUrlsInvalid}
        error={i18n.translate('xpack.webCrawler.targets.seedUrlsInvalidErrorMessage', {
          defaultMessage: 'Enter up to {max} valid URLs, one per line.',
          values: { max: WEB_CRAWL_MAX_SEED_URLS },
        })}
      >
        <EuiTextArea
          fullWidth
          compressed={compressed}
          rows={2}
          resize="vertical"
          placeholder="https://docs.example.com"
          aria-label={SEED_URLS_LABEL}
          value={fields.seedUrls}
          onChange={(event) => fields.setSeedUrls(event.target.value)}
          isInvalid={fields.areSeedUrlsInvalid}
          disabled={isDisabled}
          data-test-subj="webCrawlSeedUrls"
        />
      </EuiFormRow>
      <EuiSpacer size="s" />
      <EuiFormRow
        fullWidth
        display={display}
        label={SITEMAP_URLS_LABEL}
        isInvalid={fields.areSitemapUrlsInvalid}
        error={i18n.translate('xpack.webCrawler.targets.sitemapUrlsInvalidErrorMessage', {
          defaultMessage: 'Enter up to {max} valid URLs, one per line.',
          values: { max: WEB_CRAWL_MAX_SITEMAP_URLS },
        })}
      >
        <EuiTextArea
          fullWidth
          compressed={compressed}
          rows={2}
          resize="vertical"
          placeholder="https://example.com/sitemap-docs.xml"
          aria-label={SITEMAP_URLS_LABEL}
          value={fields.sitemapUrls}
          onChange={(event) => fields.setSitemapUrls(event.target.value)}
          isInvalid={fields.areSitemapUrlsInvalid}
          disabled={isDisabled}
          data-test-subj="webCrawlSitemapUrls"
        />
      </EuiFormRow>
      <EuiSpacer size="s" />
      <EuiFormRow
        fullWidth
        display={display}
        label={FILE_EXTENSIONS_LABEL}
        helpText={i18n.translate('xpack.webCrawler.targets.fileExtensionsDescription', {
          defaultMessage:
            'File types to ingest in addition to web pages. Images are indexed as descriptions.',
        })}
      >
        <EuiComboBox
          fullWidth
          compressed={compressed}
          aria-label={FILE_EXTENSIONS_LABEL}
          options={FILE_EXTENSION_OPTIONS}
          selectedOptions={fields.fileExtensions.map((extension) => ({ label: extension }))}
          onChange={(selected) => fields.setFileExtensions(selected.map(({ label }) => label))}
          isDisabled={isDisabled}
          data-test-subj="webCrawlFileExtensions"
        />
      </EuiFormRow>
    </>
  );
};
