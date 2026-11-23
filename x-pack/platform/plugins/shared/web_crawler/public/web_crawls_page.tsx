/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPageHeader,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  INDEX_MANAGEMENT_LOCATOR_ID,
  type IndexManagementLocatorParams,
} from '@kbn/index-management-shared-types';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { WebCrawl } from '../common/types';
import { WebCrawlForm } from './components/web_crawl_form';
import { WebCrawlNoEndpointCallout } from './components/web_crawl_no_endpoint_callout';
import { WebCrawlScheduleModal } from './components/web_crawl_schedule_modal';
import { WebCrawlsTable } from './components/web_crawls_table';
import { getTelemetryId, useWebCrawlerServices } from './context';
import { useWebCrawlInferenceEndpoints } from './hooks/use_web_crawl_inference_endpoints';
import { useWebCrawlSchedules } from './hooks/use_web_crawl_schedules';
import { useWebCrawls } from './hooks/use_web_crawls';

export const WebCrawlsPage = () => {
  const { share } = useWebCrawlerServices();
  const {
    crawls,
    isLoading,
    listErrorMessage,
    startCrawl,
    isStarting,
    startErrorMessage,
    stopCrawl,
    deleteCrawl,
    actionErrorMessage,
    isActing,
  } = useWebCrawls();
  const {
    canRead: canReadSchedules,
    canCreate: canSchedule,
    schedules,
    createSchedule,
    isCreating: isCreatingSchedule,
    createErrorMessage: scheduleErrorMessage,
    resetCreate: resetSchedule,
    getWorkflowUrl,
  } = useWebCrawlSchedules();
  const inferenceEndpoints = useWebCrawlInferenceEndpoints();
  const [scheduleTarget, setScheduleTarget] = useState<WebCrawl | 'new' | null>(null);

  const indexManagementLocator = share.url.locators.get<IndexManagementLocatorParams>(
    INDEX_MANAGEMENT_LOCATOR_ID
  );
  const indexManagementUrl = indexManagementLocator?.getRedirectUrl({ page: 'index_list' });
  const getIndexUrl = useCallback(
    (indexName: string, tab?: string) =>
      indexManagementLocator?.getRedirectUrl({ page: 'index_details', indexName, tab }),
    [indexManagementLocator]
  );
  const handleStop = useCallback(({ id }: WebCrawl) => stopCrawl(id), [stopCrawl]);
  const handleDelete = useCallback(({ id }: WebCrawl) => deleteCrawl(id), [deleteCrawl]);
  const handleCrawlAgain = useCallback(
    ({
      url,
      maxDepth,
      maxDocuments,
      includePaths,
      excludePaths,
      indexName,
      inferenceId,
      seedUrls,
      sitemapUrls,
      fileExtensions,
    }: WebCrawl) =>
      startCrawl({
        url,
        maxDepth,
        maxDocuments,
        includePaths,
        excludePaths,
        indexName,
        inferenceId,
        seedUrls,
        sitemapUrls,
        fileExtensions,
      }),
    [startCrawl]
  );
  const closeScheduleModal = () => {
    setScheduleTarget(null);
    resetSchedule();
  };

  const errorMessage = listErrorMessage ?? actionErrorMessage;
  const runningCount = crawls.filter(({ status }) => status === 'running').length;

  return (
    <div data-test-subj="webCrawlsPage">
      <EuiPageHeader
        bottomBorder
        pageTitle={i18n.translate('xpack.webCrawler.crawls.title', {
          defaultMessage: 'Web crawls',
        })}
        description={i18n.translate('xpack.webCrawler.crawls.description', {
          defaultMessage:
            'Crawl websites into indices for full-text and semantic search. Crawls of different sites run side by side.',
        })}
      />
      <EuiSpacer size="l" />
      <div>
        {inferenceEndpoints?.length === 0 && (
          <>
            <WebCrawlNoEndpointCallout />
            <EuiSpacer size="m" />
          </>
        )}
        <EuiPanel hasBorder paddingSize="m">
          <WebCrawlForm
            onSubmit={startCrawl}
            isStarting={isStarting}
            errorMessage={startErrorMessage}
            inferenceEndpoints={inferenceEndpoints}
            indexManagementUrl={indexManagementUrl}
          />
        </EuiPanel>
        <EuiSpacer size="l" />
        {errorMessage && (
          <>
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={errorMessage}
              data-test-subj="webCrawlsError"
            />
            <EuiSpacer size="m" />
          </>
        )}
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size="xs">
              <h2>
                {i18n.translate('xpack.webCrawler.crawls.crawlsTitle', {
                  defaultMessage: 'Crawls',
                })}
              </h2>
            </EuiTitle>
          </EuiFlexItem>
          {runningCount > 0 && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="primary" data-test-subj="webCrawlsRunningCount">
                {i18n.translate('xpack.webCrawler.crawls.runningCount', {
                  defaultMessage: '{runningCount} running',
                  values: { runningCount },
                })}
              </EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <WebCrawlsTable
          crawls={crawls}
          isLoading={isLoading}
          canSchedule={canSchedule}
          isActing={isActing}
          getIndexUrl={getIndexUrl}
          getWorkflowUrl={getWorkflowUrl}
          onStop={handleStop}
          onCrawlAgain={handleCrawlAgain}
          onSchedule={setScheduleTarget}
          onDelete={handleDelete}
        />
        {canReadSchedules && (
          <>
            <EuiSpacer size="l" />
            <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiTitle size="xs">
                  <h2>
                    {i18n.translate('xpack.webCrawler.crawls.schedulesTitle', {
                      defaultMessage: 'Schedules',
                    })}
                  </h2>
                </EuiTitle>
              </EuiFlexItem>
              {canSchedule && (
                <EuiFlexItem grow={false}>
                  <EuiButton
                    size="s"
                    iconType="calendar"
                    onClick={() => setScheduleTarget('new')}
                    data-test-subj="webCrawlsNewSchedule"
                    data-telemetry-id={getTelemetryId('webCrawls-newSchedule')}
                  >
                    {i18n.translate('xpack.webCrawler.crawls.newSchedule', {
                      defaultMessage: 'Schedule a crawl',
                    })}
                  </EuiButton>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
            <EuiSpacer size="s" />
            {schedules.length === 0 ? (
              <EuiText size="s" color="subdued" data-test-subj="webCrawlsNoSchedules">
                {i18n.translate('xpack.webCrawler.crawls.noSchedules', {
                  defaultMessage:
                    'No recurring crawls. Schedule one here, or use the schedule action of a crawl to repeat it.',
                })}
              </EuiText>
            ) : (
              <EuiFlexGroup
                component="ul"
                direction="column"
                gutterSize="s"
                data-test-subj="webCrawlsSchedules"
              >
                {schedules.map(({ workflowId, name, enabled }) => (
                  <EuiFlexItem component="li" key={workflowId}>
                    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                      <EuiFlexItem grow={false}>
                        <EuiLink
                          href={getWorkflowUrl(workflowId)}
                          data-telemetry-id={getTelemetryId('webCrawls-openWorkflow')}
                        >
                          {name}
                        </EuiLink>
                      </EuiFlexItem>
                      <EuiFlexItem grow={false}>
                        <EuiBadge color={enabled ? 'success' : 'hollow'}>
                          {enabled
                            ? i18n.translate('xpack.webCrawler.crawls.scheduleEnabled', {
                                defaultMessage: 'Enabled',
                              })
                            : i18n.translate('xpack.webCrawler.crawls.scheduleDisabled', {
                                defaultMessage: 'Disabled',
                              })}
                        </EuiBadge>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiFlexItem>
                ))}
              </EuiFlexGroup>
            )}
          </>
        )}
      </div>
      {scheduleTarget && (
        <WebCrawlScheduleModal
          crawl={scheduleTarget === 'new' ? undefined : scheduleTarget}
          isCreating={isCreatingSchedule}
          errorMessage={scheduleErrorMessage}
          inferenceEndpoints={inferenceEndpoints}
          indexManagementUrl={indexManagementUrl}
          onCancel={closeScheduleModal}
          onConfirm={(request) => createSchedule(request, { onSuccess: closeScheduleModal })}
        />
      )}
    </div>
  );
};
