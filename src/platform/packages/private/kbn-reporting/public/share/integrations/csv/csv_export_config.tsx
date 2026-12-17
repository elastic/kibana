/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { firstValueFrom } from 'rxjs';
import { i18n } from '@kbn/i18n';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { FormattedMessage } from '@kbn/i18n-react';
import type { ShareContext, ExportShare } from '@kbn/share-plugin/public';
import type { LocatorParams } from '@kbn/reporting-common/types';
import { EuiCallOut, EuiText } from '@elastic/eui';
import type { TimeRange } from '@kbn/es-query';
import type { ExportGenerationOpts } from '@kbn/share-plugin/public/types';
import { CSV_JOB_TYPE, CSV_JOB_TYPE_V2 } from '@kbn/reporting-export-types-csv-common';
import type {
  ReportingCSVSharingData,
  ReportParamsGetter,
  ReportParamsGetterOptions,
} from '../../../types';
import type { CsvSearchModeParams } from '../../shared/get_search_csv_job_params';
import { DEFAULT_USE_CSV_V2, getSearchCsvJobParams } from '../../shared/get_search_csv_job_params';
import type { ExportModalShareOpts } from '../../share_context_menu';

const toAbsoluteTimeRange = (
  locatorParams: LocatorParams[],
  absoluteTimeRange: TimeRange | undefined
): LocatorParams[] => {
  return locatorParams.map((lp) => {
    if (!absoluteTimeRange) {
      return lp;
    }

    return {
      ...lp,
      params: {
        ...lp.params,
        timeRange: absoluteTimeRange,
      },
    };
  });
};

export const getCsvReportParams: ReportParamsGetter<
  ReportParamsGetterOptions<ReportingCSVSharingData> & {
    forShareUrl?: boolean;
    useAbsoluteTime?: boolean;
    /**
     * Whether to describe the search with locator params for csv_v2 (the default) or, when false, with a
     * search source for csv_searchsource. It has no effect on ES|QL searches, which only csv_v2 supports.
     */
    useCsvV2?: boolean;
  },
  CsvSearchModeParams
> = ({
  sharingData,
  forShareUrl = false,
  useAbsoluteTime = false,
  useCsvV2 = DEFAULT_USE_CSV_V2,
}) => {
  // ES|QL is only supported by csv v2
  if (sharingData.isTextBased || useCsvV2) {
    // csv v2 uses locator params. Immediate exports use an absolute time range, so the report covers the
    // window that was on screen. Scheduled reports keep the relative time range, which is resolved
    // by the server when each run executes.
    const { locatorParams } = sharingData;

    return {
      reportType: CSV_JOB_TYPE_V2,
      locatorParams: useAbsoluteTime
        ? toAbsoluteTimeRange(locatorParams, sharingData.absoluteTimeRange)
        : locatorParams,
    };
  }

  // csv v1 uses search source and columns
  return {
    reportType: CSV_JOB_TYPE,
    columns: sharingData.columns,
    // Kept so Reporting can show the query and link back to the source app; CSV v1 itself
    // still runs from `searchSource`. Omitted when empty so it never looks like a usable locator.
    locatorParams: sharingData.locatorParams?.length
      ? useAbsoluteTime
        ? toAbsoluteTimeRange(sharingData.locatorParams, sharingData.absoluteTimeRange)
        : sharingData.locatorParams
      : undefined,
    searchSource: sharingData.getSearchSource({
      addGlobalTimeFilter: true,
      // Use absolute time only for immediate exports (useAbsoluteTime=true).
      // Scheduled reports omit useAbsoluteTime so they store relative date math,
      // which each run resolves anchored to its scheduled run time (forceNow).
      absoluteTime: useAbsoluteTime && !forShareUrl,
    }),
  };
};

/**
 * @description Returns config for the CSV export integration
 */
export const getShareMenuItems =
  ({
    apiClient,
    startServices$,
    csvConfig,
    isServerless = false,
    getUseCsvV2,
  }: ExportModalShareOpts) =>
  ({
    objectType,
    objectTypeAlias,
    sharingData,
    shareableUrlLocatorParams,
  }: ShareContext<ReportingCSVSharingData>): Awaited<
    ReturnType<ExportShare<ReportingCSVSharingData>['config']>
  > => {
    // Read when the export is built, so it follows the latest value of the flag
    const useCsvV2 = getUseCsvV2?.() ?? DEFAULT_USE_CSV_V2;

    const getSearchModeParams = ({
      forShareUrl,
      useAbsoluteTime,
    }: {
      forShareUrl?: boolean;
      useAbsoluteTime?: boolean;
    } = {}): CsvSearchModeParams =>
      getCsvReportParams({
        sharingData,
        forShareUrl,
        useAbsoluteTime,
        useCsvV2,
      });

    const generateReportingJobCSV = ({ intl }: ExportGenerationOpts) => {
      const { reportType, decoratedJobParams } = getSearchCsvJobParams({
        apiClient,
        searchModeParams: getSearchModeParams({ useAbsoluteTime: true }),
        title: sharingData.title,
      });

      return firstValueFrom(startServices$).then(([startServices]) => {
        const {
          notifications: { toasts },
          rendering,
        } = startServices;

        return apiClient
          .createReportingShareJob(reportType, decoratedJobParams)
          .then(() => {
            toasts.addSuccess({
              title: intl.formatMessage(
                {
                  id: 'reporting.share.modalContent.successfullyQueuedReportNotificationTitle',
                  defaultMessage: 'Queued report for {objectType}',
                },
                { objectType }
              ),
              text: toMountPoint(
                <FormattedMessage
                  id="reporting.share.modalContent.successfullyQueuedReportNotificationDescription"
                  defaultMessage="Track its progress in {path}."
                  values={{
                    path: (
                      <a href={apiClient.getManagementLink()}>
                        <FormattedMessage
                          id="reporting.share.publicNotifier.reportLink.reportingSectionUrlLinkLabel"
                          defaultMessage="Stack Management &gt; Reporting"
                        />
                      </a>
                    ),
                  }}
                />,
                rendering
              ),
              'data-test-subj': 'queueReportSuccess',
            });
          })
          .catch((error) => {
            toasts.addError(error, {
              title: intl.formatMessage({
                id: 'reporting.share.modalContent.notification.reportingErrorTitle',
                defaultMessage: 'Unable to create report',
              }),
              toastMessage: (
                // eslint-disable-next-line react/no-danger
                <span dangerouslySetInnerHTML={{ __html: error.body?.message }} />
              ) as unknown as string,
            });
          });
      });
    };

    const panelTitle = i18n.translate('reporting.share.contextMenu.export.csvReportsButtonLabel', {
      defaultMessage: 'Export',
    });

    const { reportType } = getSearchCsvJobParams({
      apiClient,
      searchModeParams: getSearchModeParams({ forShareUrl: true }),
      title: sharingData.title,
    });

    const getAbsoluteUrl = () => {
      const { reportType: _reportType, decoratedJobParams } = getSearchCsvJobParams({
        apiClient,
        searchModeParams: getSearchModeParams({
          forShareUrl: true,
        }),
        title: sharingData.title,
      });
      const relativePath = apiClient.getReportingPublicJobPath(_reportType, decoratedJobParams);
      return new URL(relativePath, window.location.href).toString();
    };

    return {
      name: panelTitle,
      exportType: reportType,
      label: 'CSV',
      icon: 'table',
      flyoutAriaLabel: i18n.translate('reporting.export.csv.exportFlyout.ariaLabel', {
        defaultMessage: 'Export {objectType} as CSV',
        values: {
          objectType: objectTypeAlias ?? objectType.toLocaleLowerCase(),
        },
      }),
      supportsAbsoluteTime: true,
      generateAssetExport: generateReportingJobCSV,
      helpText: (
        <FormattedMessage
          id="reporting.share.csv.reporting.helpTextCSV"
          defaultMessage="Export a CSV of this {objectType}."
          values={{ objectType }}
        />
      ),
      generateExportButtonLabel: (
        <FormattedMessage
          id="reporting.share.generateButtonLabelCSV"
          data-test-subj="generateReportButton"
          defaultMessage="Generate CSV"
        />
      ),
      copyAssetURIConfig: {
        headingText: i18n.translate('reporting.export.csv.exportFlyout.csvExportCopyUriHeading', {
          defaultMessage: 'Post URL',
        }),
        helpText: i18n.translate('reporting.export.csv.exportFlyout.csvExportCopyUriHelpText', {
          defaultMessage:
            'Allows to generate selected file format programmatically outside Kibana or in Watcher.',
        }),
        contentType: 'text',
        generateAssetURIValue: getAbsoluteUrl,
      },
      renderTotalHitsSizeWarning: (totalHits: number = 0): React.ReactNode => {
        const maxRows = csvConfig?.maxRows || 0;
        if (totalHits >= maxRows) {
          return (
            <EuiCallOut
              announceOnMount
              size="s"
              color="warning"
              title={i18n.translate('reporting.share.csv.reporting.totalHitsSizeWarning.title', {
                defaultMessage:
                  'Your requested export includes {totalHits} rows, which exceeds the max of {maxRows}.',
                values: {
                  totalHits,
                  maxRows,
                },
              })}
              iconType="warning"
            >
              <EuiText component="p" size="s">
                {!isServerless &&
                  i18n.translate('reporting.share.csv.reporting.totalHitsSizeWarning.message', {
                    defaultMessage:
                      'This limit can be configured in kibana.yml, but increasing it may impact performance.',
                  })}
              </EuiText>
            </EuiCallOut>
          );
        }
      },
    };
  };
