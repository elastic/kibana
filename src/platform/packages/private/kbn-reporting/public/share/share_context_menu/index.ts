/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type * as Rx from 'rxjs';

import type { ApplicationStart, CoreStart } from '@kbn/core/public';
import type { ILicense } from '@kbn/licensing-types';
import type { SharingData } from '@kbn/share-plugin/public';

import type { ReportingAPIClient } from '../../reporting_api_client';
import type { ClientConfigType } from '../../types';

export type StartServices = [
  Pick<
    CoreStart,
    // required for modules that render React
    | 'rendering'
    // used extensively in Reporting share context menus and modal
    | 'notifications'
  >,
  unknown,
  unknown,
];

export interface ExportModalShareOpts {
  apiClient: ReportingAPIClient;
  startServices$: Rx.Observable<StartServices>;
  csvConfig?: ClientConfigType['csv'];
  isServerless?: boolean;
  /**
   * Returns whether Discover CSV exports use csv_v2. When false, non ES|QL exports
   * fall back to csv_searchsource. Defaults to true.
   */
  getUseCsvV2?: () => boolean;
}

export interface ScreenCaptureExportShareOpts extends Pick<
  ExportModalShareOpts,
  'apiClient' | 'startServices$'
> {
  /**
   * marks the PDF/PNG export as experimental in the export flyout
   */
  isExperimental?: boolean;
}

export interface ExportPanelShareOpts {
  apiClient: ReportingAPIClient;
  license: ILicense;
  application: ApplicationStart;
  startServices$: Rx.Observable<StartServices>;
}

export interface ReportingSharingData extends SharingData {
  reportingDisabled?: boolean;
}

export interface JobParamsProviderOptions {
  sharingData: ReportingSharingData;
  shareableUrl?: string;
  objectType: string;
  optimizedForPrinting?: boolean;
}
