/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiAccordion,
  EuiComboBox,
  EuiFormRow,
  EuiLink,
  EuiSelect,
  EuiSpacer,
  EuiTextArea,
  useGeneratedHtmlId,
} from '@elastic/eui';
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

const INDEX_NAME_LABEL = i18n.translate('xpack.webCrawler.targets.indexName', {
  defaultMessage: 'Index',
});
const INFERENCE_ENDPOINT_LABEL = i18n.translate('xpack.webCrawler.targets.inferenceEndpoint', {
  defaultMessage: 'Inference endpoint',
});
const SEED_URLS_LABEL = i18n.translate('xpack.webCrawler.targets.seedUrls', {
  defaultMessage: 'More start URLs',
});
const SITEMAP_URLS_LABEL = i18n.translate('xpack.webCrawler.targets.sitemapUrls', {
  defaultMessage: 'Sitemap URLs',
});
const FILE_EXTENSIONS_LABEL = i18n.translate('xpack.webCrawler.targets.fileExtensions', {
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
  indexManagementUrl?: string;
  existingIndices?: string[];
}

export const WebCrawlTargets = ({
  fields,
  isDisabled = false,
  compressed = false,
  indexManagementUrl,
  existingIndices = NO_INDICES,
}: WebCrawlTargetsProps) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'webCrawlTargets' });
  const [isOpen, setIsOpen] = useState(false);
  const [indexSearch, setIndexSearch] = useState('');
  const isExistingIndex =
    fields.targets.indexName !== undefined && existingIndices.includes(fields.targets.indexName);
  const display = compressed ? 'rowCompressed' : 'row';

  return (
    <EuiAccordion
      id={accordionId}
      buttonContent={i18n.translate('xpack.webCrawler.targets.title', {
        defaultMessage: 'More options',
      })}
      paddingSize="s"
      // Keep open while a field is invalid so the error stays visible
      forceState={isOpen || fields.isInvalid ? 'open' : 'closed'}
      onToggle={(isOpening) => {
        if (isOpening || !fields.isInvalid) {
          setIsOpen(isOpening);
        }
      }}
      data-test-subj="webCrawlTargets"
    >
      <EuiFormRow
        fullWidth
        display={display}
        label={INDEX_NAME_LABEL}
        helpText={
          <>
            {i18n.translate('xpack.webCrawler.targets.indexNameHelp', {
              defaultMessage:
                'Named after the site unless you change it. Crawl several sites into one index by giving them the same name.',
            })}
            {indexManagementUrl && (
              <>
                {' '}
                <EuiLink
                  href={indexManagementUrl}
                  target="_blank"
                  data-test-subj="webCrawlCreateIndexLink"
                >
                  {i18n.translate('xpack.webCrawler.targets.createIndexLink', {
                    defaultMessage: 'Create an index with your own mappings',
                  })}
                </EuiLink>
              </>
            )}
          </>
        }
        isInvalid={fields.isIndexNameInvalid}
        error={i18n.translate('xpack.webCrawler.targets.indexNameInvalid', {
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
          // A typed name counts without pressing Enter first
          onBlur={() => {
            if (indexSearch.trim() !== '') {
              fields.setIndexName(indexSearch);
            }
          }}
          customOptionText={i18n.translate('xpack.webCrawler.targets.newIndexOption', {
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
            {i18n.translate('xpack.webCrawler.targets.existingIndexBody', {
              defaultMessage:
                "The crawl adds the fields it needs to the index's mappings, and can't start if one of them is already mapped as another type.",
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
            helpText={i18n.translate('xpack.webCrawler.targets.inferenceEndpointHelp', {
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
        helpText={i18n.translate('xpack.webCrawler.targets.seedUrlsHelp', {
          defaultMessage:
            'Other pages to start from, one per line. They can be on other sites, which are then crawled too.',
        })}
        isInvalid={fields.areSeedUrlsInvalid}
        error={i18n.translate('xpack.webCrawler.targets.seedUrlsInvalid', {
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
        helpText={i18n.translate('xpack.webCrawler.targets.sitemapUrlsHelp', {
          defaultMessage: 'Sitemaps to read besides the ones the sites declare, one per line.',
        })}
        isInvalid={fields.areSitemapUrlsInvalid}
        error={i18n.translate('xpack.webCrawler.targets.sitemapUrlsInvalid', {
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
        helpText={i18n.translate('xpack.webCrawler.targets.fileExtensionsHelp', {
          defaultMessage:
            'Linked files to crawl besides web pages. An image is indexed as a description of it.',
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
    </EuiAccordion>
  );
};
