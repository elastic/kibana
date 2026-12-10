/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { toScorecardPdfPath } from '../../../../common/report_routes';
import { useEnvironment } from '../../../hooks/use_environment';
import { useFormatters } from '../../../hooks/use_formatters';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useOverviewSearchParams } from '../../../hooks/use_overview_search';
import { useTimeRange } from '../../../hooks/use_time_range';
import { downloadBlob } from '../../../utils/download_blob';
import { toTimeRangeQuery } from '../../../utils/time_range_query';

const FALLBACK_FILE_NAME = 'digital-experience-scorecard.pdf';

const fileNameOf = (contentDisposition: string | null): string =>
  contentDisposition?.match(/filename="(.+)"/)?.[1] ?? FALLBACK_FILE_NAME;

/**
 * Downloads the scorecard of the application as a PDF, for the time range, environment and filters
 * the page shows. A failure is shown as a toast, so the action never fails silently.
 */
export const useDownloadScorecardPdf = (
  serviceName: string
): { download: () => Promise<void>; isDownloading: boolean } => {
  const {
    http,
    notifications: { toasts },
  } = useKibanaServices();
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const searchParams = useOverviewSearchParams();
  // The days of the PDF's periods are those the page shows, in the time zone of Kibana's settings.
  const { timeZone } = useFormatters();
  const [isDownloading, setIsDownloading] = useState(false);

  const download = useCallback(async () => {
    setIsDownloading(true);
    try {
      const query = { ...toTimeRangeQuery(timeRange, environment, timeZone), ...searchParams };
      const { response } = await http.fetch(toScorecardPdfPath(serviceName), {
        query: Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined)),
        // The body is a PDF, which the client would read as text: take the response as it is.
        asResponse: true,
        rawResponse: true,
      });
      if (!response) {
        throw new Error('The scorecard PDF has no response');
      }
      downloadBlob(await response.blob(), fileNameOf(response.headers.get('content-disposition')));
    } catch (error) {
      toasts.addError(error instanceof Error ? error : new Error(String(error)), {
        title: i18n.translate('xpack.digitalExperience.reports.scorecard.downloadPdfError', {
          defaultMessage: 'Could not download the scorecard PDF',
        }),
      });
    } finally {
      setIsDownloading(false);
    }
  }, [environment, http, searchParams, serviceName, timeRange, timeZone, toasts]);

  return { download, isDownloading };
};
