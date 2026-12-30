/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  JobAppParamsCSV,
  JobAppParamsCsvV2,
  CSV_JOB_TYPE,
} from '@kbn/reporting-export-types-csv-common';
import { CSV_JOB_TYPE_V2 } from '@kbn/reporting-export-types-csv-common';
import type { SerializedSearchSourceFields } from '@kbn/data-plugin/common';
import type { LocatorParams, BaseParams } from '@kbn/reporting-common/types';
import type { ReportingAPIClient } from '../../reporting_api_client';

/**
 * Whether Discover CSV exports use csv_v2 when nothing says otherwise, such as before the
 * `reporting.discoverCsvV2Enabled` feature flag has been read.
 */
export const DEFAULT_USE_CSV_V2 = true;

export type CsvSearchModeParams =
  | {
      reportType: typeof CSV_JOB_TYPE;
      searchSource: SerializedSearchSourceFields;
      columns: string[] | undefined;
      locatorParams?: LocatorParams[];
    }
  | {
      reportType: typeof CSV_JOB_TYPE_V2;
      locatorParams: LocatorParams[];
    };

interface GetSearchCsvJobParams {
  apiClient: ReportingAPIClient;
  searchModeParams: CsvSearchModeParams;
  title: string;
}

export const getSearchCsvJobParams = ({
  apiClient,
  searchModeParams,
  title,
}: GetSearchCsvJobParams): {
  reportType: typeof CSV_JOB_TYPE_V2 | typeof CSV_JOB_TYPE;
  decoratedJobParams: BaseParams;
} => {
  const { reportType } = searchModeParams;

  const commonJobParams = {
    title,
    objectType: 'search',
  };

  if (searchModeParams.reportType === CSV_JOB_TYPE_V2) {
    // csv v2 uses locator params

    return {
      reportType,
      decoratedJobParams: apiClient.getDecoratedJobParams<JobAppParamsCsvV2>({
        ...commonJobParams,
        locatorParams: searchModeParams.locatorParams,
      }),
    };
  }

  // csv v1 uses search source and columns
  return {
    reportType,
    decoratedJobParams: apiClient.getDecoratedJobParams<JobAppParamsCSV>({
      ...commonJobParams,
      columns: searchModeParams.columns,
      searchSource: searchModeParams.searchSource,
      ...(searchModeParams.locatorParams ? { locatorParams: searchModeParams.locatorParams } : {}),
    }),
  };
};
