/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPageHeader,
  EuiSpacer,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  INDEX_MANAGEMENT_LOCATOR_ID,
  type IndexManagementLocatorParams,
} from '@kbn/index-management-shared-types';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { WebCrawlForm } from './components/web_crawl_form';
import { WebCrawlNoEndpointCallout } from './components/web_crawl_no_endpoint_callout';
import {
  WebCrawlScheduleFlyout,
  type WebCrawlScheduleFlyoutTarget,
} from './components/web_crawl_schedule_flyout';
import { WebCrawlSchedulesTable } from './components/web_crawl_schedules_table';
import { WebCrawlsTable } from './components/web_crawls_table';
import { useWebCrawlIndices } from './hooks/use_web_crawl_indices';
import { useWebCrawlInferenceEndpoints } from './hooks/use_web_crawl_inference_endpoints';
import { useWebCrawlSchedules } from './hooks/use_web_crawl_schedules';
import { useWebCrawls } from './hooks/use_web_crawls';
import type { WebCrawlSchedule } from '../common/types';
import type { WebCrawlerServices } from './types';

export const WebCrawlsPage = () => {
  const { docLinks, share } = useKibana<WebCrawlerServices>().services;
  const {
    crawls,
    isLoading,
    listErrorMessage,
    startCrawl,
    isStarting,
    startErrorMessage,
    stopCrawl,
    deleteCrawl,
    crawlAgain,
    actionErrorMessage,
    isActing,
    expectCrawl,
  } = useWebCrawls();
  const {
    isAvailable: isSchedulingAvailable,
    schedules,
    isLoading: isLoadingSchedules,
    listErrorMessage: schedulesListErrorMessage,
    createSchedule,
    updateSchedule,
    isSaving: isSavingSchedule,
    saveErrorMessage: scheduleSaveErrorMessage,
    resetSave: resetScheduleSave,
    setScheduleEnabled,
    runSchedule,
    deleteSchedule,
    isActing: isActingSchedule,
    actionErrorMessage: scheduleActionErrorMessage,
    canCreate: canCreateSchedule,
    canEdit: canEditSchedule,
    canRun: canRunSchedule,
    canDelete: canDeleteSchedule,
    getWorkflowUrl,
  } = useWebCrawlSchedules();
  const { endpoints: inferenceEndpoints, errorMessage: endpointsErrorMessage } =
    useWebCrawlInferenceEndpoints();
  const existingIndices = useWebCrawlIndices();
  const [scheduleFlyout, setScheduleFlyout] = useState<WebCrawlScheduleFlyoutTarget | null>(null);

  const indexManagementLocator = share.url.locators.get<IndexManagementLocatorParams>(
    INDEX_MANAGEMENT_LOCATOR_ID
  );
  const getIndexUrl = (indexName: string, tab?: string) =>
    indexManagementLocator?.getRedirectUrl({ page: 'index_details', indexName, tab });
  const closeScheduleFlyout = () => {
    setScheduleFlyout(null);
    resetScheduleSave();
  };

  // Enabling a schedule starts its first crawl right away
  const onScheduleSaved = ({ enabled }: WebCrawlSchedule) => {
    closeScheduleFlyout();
    if (enabled) {
      expectCrawl();
    }
  };

  const errorMessage = listErrorMessage ?? endpointsErrorMessage ?? actionErrorMessage;
  const schedulesErrorMessage = schedulesListErrorMessage ?? scheduleActionErrorMessage;
  const runningIndexNames = new Set(
    crawls.filter(({ status }) => status === 'running').map(({ indexName }) => indexName)
  );
  const runningCount = crawls.filter(({ status }) => status === 'running').length;

  return (
    <div data-test-subj="webCrawlsPage">
      <EuiPageHeader
        bottomBorder
        pageTitle={i18n.translate('xpack.webCrawler.crawls.pageTitle', {
          defaultMessage: 'Web crawls',
        })}
        description={i18n.translate('xpack.webCrawler.crawls.pageDescription', {
          defaultMessage: 'Crawl public websites into indices for full-text and semantic search.',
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
        <WebCrawlForm
          onSubmit={startCrawl}
          isStarting={isStarting}
          errorMessage={startErrorMessage}
          inferenceEndpoints={inferenceEndpoints}
          existingIndices={existingIndices}
          documentExtractionDocsUrl={`${docLinks.links.enterpriseSearch.elasticInferenceService}#document-extraction-on-eis`}
        />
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
                {i18n.translate('xpack.webCrawler.crawls.runningCountLabel', {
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
          canSchedule={isSchedulingAvailable && canCreateSchedule}
          isActing={isActing}
          getIndexUrl={getIndexUrl}
          getWorkflowUrl={getWorkflowUrl}
          onStop={({ id }) => stopCrawl(id)}
          onCrawlAgain={crawlAgain}
          onSchedule={(crawl) => setScheduleFlyout({ mode: 'create', crawl })}
          onDelete={({ id }) => deleteCrawl(id)}
        />
        {(isSchedulingAvailable || schedulesErrorMessage) && (
          <>
            <EuiSpacer size="l" />
            <EuiTitle size="xs">
              <h2>
                {i18n.translate('xpack.webCrawler.crawls.schedulesTitle', {
                  defaultMessage: 'Schedules',
                })}
              </h2>
            </EuiTitle>
            <EuiSpacer size="s" />
            {schedulesErrorMessage && (
              <>
                <KbnDangerCallout
                  size="s"
                  title={schedulesErrorMessage}
                  data-test-subj="webCrawlsSchedulesError"
                />
                <EuiSpacer size="s" />
              </>
            )}
            {isSchedulingAvailable && (
              <WebCrawlSchedulesTable
                schedules={schedules}
                isLoading={isLoadingSchedules}
                isActing={isActingSchedule}
                canEdit={canEditSchedule}
                canRun={canRunSchedule}
                canDelete={canDeleteSchedule}
                runningIndexNames={runningIndexNames}
                getIndexUrl={getIndexUrl}
                onEdit={(schedule) => setScheduleFlyout({ mode: 'edit', schedule })}
                onRun={({ id }) => runSchedule(id, expectCrawl)}
                onToggleEnabled={({ id, enabled }) =>
                  setScheduleEnabled(id, !enabled, enabled ? undefined : expectCrawl)
                }
                onDelete={({ id }) => deleteSchedule(id)}
              />
            )}
          </>
        )}
      </div>
      {scheduleFlyout && (
        <WebCrawlScheduleFlyout
          key={
            scheduleFlyout.mode === 'edit'
              ? `edit:${scheduleFlyout.schedule.id}`
              : `create:${scheduleFlyout.crawl.id}`
          }
          target={scheduleFlyout}
          isSaving={isSavingSchedule}
          errorMessage={scheduleSaveErrorMessage}
          onClose={closeScheduleFlyout}
          onCreate={(request) => createSchedule(request, { onSuccess: onScheduleSaved })}
          onUpdate={(id, request) =>
            updateSchedule({ id, request }, { onSuccess: onScheduleSaved })
          }
        />
      )}
    </div>
  );
};
