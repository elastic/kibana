/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JobAppParamsCSV, JobAppParamsCsvV2 } from '@kbn/reporting-export-types-csv-common';
import { CSV_JOB_TYPE_V2, CSV_JOB_TYPE } from '@kbn/reporting-export-types-csv-common';
import type { SerializedSearchSourceFields } from '@kbn/data-plugin/common';
import type { LocatorParams, BaseParams } from '@kbn/reporting-common/types';
import type { ReportingAPIClient } from '../../reporting_api_client';

export type CsvSearchModeParams =
  | {
      searchSource: SerializedSearchSourceFields;
      columns: string[] | undefined;
    }
  | {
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
  // csv v2 is used when the search is described by locator params, csv v1 when it is described by a search source
  const reportType = 'locatorParams' in searchModeParams ? CSV_JOB_TYPE_V2 : CSV_JOB_TYPE;

  const commonJobParams = {
    title,
    objectType: 'search',
  };

  if ('locatorParams' in searchModeParams) {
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
    }),
  };
};
