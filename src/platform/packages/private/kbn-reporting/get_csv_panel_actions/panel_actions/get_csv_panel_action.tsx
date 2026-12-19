/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import { firstValueFrom } from 'rxjs';

import type { CoreSetup, CoreStart, NotificationsSetup } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { type SerializedSearchSourceFields } from '@kbn/data-plugin/public';
import type { PublishesSavedSearch, HasTimeRange } from '@kbn/discover-plugin/public';
import {
  loadSharingDataHelpers,
  SEARCH_EMBEDDABLE_TYPE,
  apiPublishesSavedSearch,
} from '@kbn/discover-plugin/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import { type DiscoverAppLocatorParams } from '@kbn/discover-plugin/common';
import type {
  CanAccessViewMode,
  EmbeddableApiContext,
  HasType,
  PublishesTitle,
} from '@kbn/presentation-publishing';
import {
  apiCanAccessViewMode,
  apiHasParentApi,
  apiHasType,
  apiIsOfType,
  apiPublishesTitle,
  getInheritedViewMode,
  getTitle,
  type PublishesSavedObjectId,
  type PublishesUnifiedSearch,
} from '@kbn/presentation-publishing';
import { apiPublishesESQLVariables } from '@kbn/esql-types';
import { toMountPoint } from '@kbn/react-kibana-mount';
import {
  CSV_JOB_TYPE,
  CSV_JOB_TYPE_V2,
  CSV_REPORTING_ACTION,
} from '@kbn/reporting-export-types-csv-common';
import type { SavedSearch } from '@kbn/saved-search-plugin/public';
import type { UiActionsActionDefinition as ActionDefinition } from '@kbn/ui-actions-plugin/public';
import { IncompatibleActionError } from '@kbn/ui-actions-plugin/public';
import type { ClientConfigType } from '@kbn/reporting-public/types';
import { checkLicense } from '@kbn/reporting-public/license_check';
import type { CsvSearchModeParams } from '@kbn/reporting-public/share/shared/get_search_csv_job_params';
import { getSearchCsvJobParams } from '@kbn/reporting-public/share/shared/get_search_csv_job_params';
import type { ReportingAPIClient } from '@kbn/reporting-public/reporting_api_client';
import type { LocatorParams } from '@kbn/reporting-common/types';
import { isOfAggregateQueryType } from '@kbn/es-query';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { getI18nStrings } from './strings';

export interface PanelActionDependencies {
  data: DataPublicPluginStart;
  licensing: LicensingPluginStart;
}

type StartServices = [
  Pick<
    CoreStart,
    // required for modules that render React
    | 'rendering'
    // used extensively in Reporting share panel action
    | 'application'
    | 'uiSettings'
  >,
  PanelActionDependencies,
  unknown,
];

interface Params {
  apiClient: ReportingAPIClient;
  csvConfig: ClientConfigType['csv'];
  core: CoreSetup;
  startServices$: Observable<StartServices>;
}

interface ExecutionParams {
  searchModeParams: CsvSearchModeParams;
  title: string;
}

type GetCsvActionApi = HasType &
  PublishesSavedSearch &
  CanAccessViewMode &
  HasTimeRange &
  PublishesTitle;

const compatibilityCheck = (api: EmbeddableApiContext['embeddable']): api is GetCsvActionApi => {
  return (
    apiHasType(api) &&
    apiIsOfType(api, SEARCH_EMBEDDABLE_TYPE) &&
    apiPublishesSavedSearch(api) &&
    apiCanAccessViewMode(api) &&
    Boolean((api as unknown as HasTimeRange).hasTimeRange) &&
    apiPublishesTitle(api)
  );
};

export class ReportingCsvPanelAction implements ActionDefinition<EmbeddableApiContext> {
  private isDownloading: boolean;
  public readonly type = '';
  public readonly id = CSV_REPORTING_ACTION;
  private readonly i18nStrings: ReturnType<typeof getI18nStrings>;
  private readonly notifications: NotificationsSetup;
  private readonly apiClient: ReportingAPIClient;
  private readonly startServices$: Observable<StartServices>;

  constructor({ core, apiClient, startServices$ }: Params) {
    this.isDownloading = false;
    this.apiClient = apiClient;
    this.notifications = core.notifications;
    this.startServices$ = startServices$;
    this.i18nStrings = getI18nStrings(apiClient);
  }

  public getIconType() {
    return 'document';
  }

  public getDisplayName() {
    return this.i18nStrings.generate.displayName;
  }

  public async getSharingData(savedSearch: SavedSearch) {
    const [{ uiSettings }, { data }] = await firstValueFrom(this.startServices$);
    const { getSharingData } = await loadSharingDataHelpers();
    return await getSharingData(savedSearch.searchSource, savedSearch, { uiSettings, data });
  }

  private isEsqlMode(savedSearch: SavedSearch) {
    return isOfAggregateQueryType(savedSearch.searchSource.getField('query'));
  }

  public isCompatible = async (context: EmbeddableApiContext) => {
    const { embeddable } = context;

    if (!compatibilityCheck(embeddable)) {
      return false;
    }

    const [{ application }, { licensing }] = await firstValueFrom(this.startServices$);
    const license = await firstValueFrom(licensing.license$);
    const licenseHasCsvReporting = checkLicense(license.check('reporting', 'basic')).showLinks;

    const capabilities = application.capabilities;
    // NOTE: For historical reasons capability identifier is called `downloadCsv. It can not be renamed.
    const capabilityHasCsvReporting =
      capabilities.dashboard_v2?.downloadCsv === true ||
      capabilities.reportingLegacy?.generateReport === true;
    if (!licenseHasCsvReporting || !capabilityHasCsvReporting) {
      return false;
    }

    return getInheritedViewMode(embeddable) !== 'edit';
  };

  private executeGenerate = async (params: ExecutionParams) => {
    const [{ rendering }] = await firstValueFrom(this.startServices$);
    const { searchModeParams, title } = params;
    const { reportType, decoratedJobParams } = getSearchCsvJobParams({
      apiClient: this.apiClient,
      searchModeParams,
      title,
    });

    await this.apiClient
      .createReportingJob(reportType, decoratedJobParams)
      .then((job) => {
        if (job) {
          this.notifications.toasts.addSuccess({
            title: this.i18nStrings.generate.toasts.success.title,
            text: toMountPoint(this.i18nStrings.generate.toasts.success.body, rendering),
            'data-test-subj': 'csvReportStarted',
          });
        }
      })
      .catch((error: unknown) => {
        // eslint-disable-next-line no-console
        console.error(error);
        this.notifications.toasts.addDanger({
          title: this.i18nStrings.generate.toasts.error.title,
          text: this.i18nStrings.generate.toasts.error.body,
          'data-test-subj': 'generateCsvFail',
        });
      });
  };

  private getDiscoverLocatorParamsForEsqlCSV = (
    api: PublishesSavedSearch & Partial<PublishesSavedObjectId & PublishesUnifiedSearch>,
    searchSourceFields: SerializedSearchSourceFields,
    columns: string[]
  ): DiscoverAppLocatorParams => {
    const savedObjectId = api.savedObjectId$?.getValue();

    // Read dashboard-level ES|QL variables so the reporting server can bind named params
    const esqlVariables =
      apiHasParentApi(api) && apiPublishesESQLVariables(api.parentApi)
        ? api.parentApi.esqlVariables$.getValue()
        : undefined;

    return {
      ...(savedObjectId ? { savedSearchId: savedObjectId } : {}),
      query: searchSourceFields.query,
      filters: searchSourceFields.parent?.filter, // time range filter
      columns,
      ...(esqlVariables?.length ? { esqlVariables } : {}),
    };
  };

  public execute = async (context: EmbeddableApiContext) => {
    const { embeddable } = context;

    if (!compatibilityCheck(embeddable) || !(await this.isCompatible(context))) {
      throw new IncompatibleActionError();
    }

    const savedSearch = embeddable.savedSearch$.getValue();

    if (!savedSearch || this.isDownloading) {
      return;
    }

    // By-value panels have no saved search the server could derive a title from, so always send one
    const title = getTitle(embeddable) || this.i18nStrings.generate.fallbackDiscoverTitle;

    const { columns, getSearchSource } = await this.getSharingData(savedSearch);
    const searchSource = getSearchSource({
      addGlobalTimeFilter: !embeddable.hasTimeRange(),
      absoluteTime: true,
    });

    if (this.isEsqlMode(savedSearch)) {
      return this.executeGenerate({
        title,
        searchModeParams: {
          reportType: CSV_JOB_TYPE_V2,
          locatorParams: [
            {
              id: DISCOVER_APP_LOCATOR,
              params: this.getDiscoverLocatorParamsForEsqlCSV(embeddable, searchSource, columns),
            } as LocatorParams,
          ],
        },
      });
    }

    // Non ES|QL panels still use csv_searchsource, unlike the CSV exports of the Discover UI. Moving them to
    // csv_v2 needs locator params built from the embeddable, and is tracked in
    // https://github.com/elastic/kibana/issues/151190
    return this.executeGenerate({
      title,
      searchModeParams: { reportType: CSV_JOB_TYPE, searchSource, columns },
    });
  };
}
