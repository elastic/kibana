/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Rx from 'rxjs';

import type { CoreStart } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import type { SearchSource } from '@kbn/data-plugin/common';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { SEARCH_EMBEDDABLE_TYPE, type PublishesSavedSearch } from '@kbn/discover-plugin/public';
import { dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import type { LicenseCheckState } from '@kbn/licensing-types';
import { licensingMock } from '@kbn/licensing-plugin/public/mocks';
import type { EmbeddableApiContext } from '@kbn/presentation-publishing';
import { ReportingAPIClient } from '@kbn/reporting-public';
import type { ClientConfigType } from '@kbn/reporting-public/types';
import type { SavedSearch } from '@kbn/saved-search-plugin/public';
import { BehaviorSubject } from 'rxjs';
import { ReportingCsvPanelAction, type PanelActionDependencies } from './get_csv_panel_action';

const core = coreMock.createSetup();
let apiClient: ReportingAPIClient;

describe('GetCsvReportPanelAction', () => {
  let csvConfig: ClientConfigType['csv'];
  let context: EmbeddableApiContext;
  let mockLicenseState: LicenseCheckState;
  let mockSearchSource: SearchSource;
  let mockStartServicesPayload: [CoreStart, PanelActionDependencies, unknown];
  let mockStartServices$: Rx.Observable<typeof mockStartServicesPayload>;

  const mockLicense$ = () => {
    const license = licensingMock.createLicense();
    license.check = jest.fn(() => ({
      message: `check-foo state: ${mockLicenseState}`,
      state: mockLicenseState,
    }));
    return new Rx.BehaviorSubject(license);
  };

  beforeAll(() => {
    if (typeof window.URL.revokeObjectURL === 'undefined') {
      Object.defineProperty(window.URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: () => {},
      });
    }

    core.http.post.mockResolvedValue({
      job: { id: 'mock-job-id', payload: { objectType: 'search' } },
    });
  });

  beforeEach(() => {
    core.uiSettings.get.mockReturnValue('America/Los_Angeles');

    csvConfig = {
      scroll: {} as ClientConfigType['csv']['scroll'],
      maxRows: 10000,
    };

    apiClient = new ReportingAPIClient(core.http, core.uiSettings, '7.15.0');
    jest.spyOn(apiClient, 'createReportingJob');

    mockLicenseState = 'valid';

    mockStartServicesPayload = [
      {
        ...core,
        application: { capabilities: { dashboard_v2: { downloadCsv: true } } },
      } as unknown as CoreStart,
      {
        data: dataPluginMock.createStartContract(),
        licensing: { ...licensingMock.createStart(), license$: mockLicense$() },
      } as unknown as PanelActionDependencies,
      null,
    ];
    mockStartServices$ = Rx.from(Promise.resolve(mockStartServicesPayload));

    mockSearchSource = {
      createCopy: () => mockSearchSource,
      removeField: jest.fn(),
      setField: jest.fn(),
      getField: jest.fn(),
      getSerializedFields: jest.fn().mockImplementation(() => ({})),
    } as unknown as SearchSource;

    context = {
      embeddable: {
        type: SEARCH_EMBEDDABLE_TYPE,
        savedSearch$: new BehaviorSubject({ searchSource: mockSearchSource }),
        getInspectorAdapters: () => null,
        getInput: () => ({
          viewMode: 'list',
          timeRange: {
            to: 'now',
            from: 'now-7d',
          },
        }),
        hasTimeRange: () => true,
        title$: new BehaviorSubject('embeddable title'),
        hideTitle$: new BehaviorSubject(false),
        parentApi: {
          viewMode$: new BehaviorSubject('view'),
        },
      },
    } as EmbeddableApiContext;
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('translates empty embeddable context into job params', async () => {
    const panel = new ReportingCsvPanelAction({
      core,
      apiClient,
      startServices$: mockStartServices$,
      csvConfig,
      getUseCsvV2: () => false,
    });

    await Rx.firstValueFrom(mockStartServices$);

    await panel.execute(context);

    expect(apiClient.createReportingJob).toHaveBeenCalledWith('csv_searchsource', {
      browserTimezone: 'America/Los_Angeles',
      columns: [],
      objectType: 'search',
      searchSource: {},
      title: 'embeddable title',
      version: '7.15.0',
    });
  });

  it('translates embeddable context into job params', async () => {
    mockSearchSource = {
      createCopy: () => mockSearchSource,
      removeField: jest.fn(),
      setField: jest.fn(),
      getField: jest.fn((name) => (name === 'index' ? dataViewMock : undefined)),
      getSerializedFields: jest.fn().mockImplementation(() => ({ testData: 'testDataValue' })),
    } as unknown as SearchSource;
    (context.embeddable as PublishesSavedSearch).savedSearch$ = new BehaviorSubject({
      searchSource: mockSearchSource,
      columns: ['column_a', 'column_b'],
    } as unknown as SavedSearch);

    const panel = new ReportingCsvPanelAction({
      core,
      apiClient,
      startServices$: mockStartServices$,
      csvConfig,
      getUseCsvV2: () => false,
    });

    await Rx.firstValueFrom(mockStartServices$);

    await panel.execute(context);

    expect(apiClient.createReportingJob).toHaveBeenCalledWith('csv_searchsource', {
      browserTimezone: 'America/Los_Angeles',
      columns: ['column_a', 'column_b'],
      objectType: 'search',
      searchSource: { testData: 'testDataValue' },
      title: 'embeddable title',
      version: '7.15.0',
    });
  });

  it('includes esqlVariables from parent api in ES|QL CSV job params', async () => {
    const esqlMockSearchSource = {
      createCopy: () => esqlMockSearchSource,
      removeField: jest.fn(),
      setField: jest.fn(),
      getField: jest.fn((name: string) => {
        if (name === 'query') return { esql: 'FROM test | WHERE crew.id == ?crew_id' };
        return undefined;
      }),
      getSerializedFields: jest.fn().mockReturnValue({
        query: { esql: 'FROM test | WHERE crew.id == ?crew_id' },
        parent: { filter: [] },
      }),
    } as unknown as SearchSource;

    context = {
      embeddable: {
        ...(context.embeddable as object),
        savedSearch$: new BehaviorSubject({
          searchSource: esqlMockSearchSource,
          columns: [],
        } as unknown as SavedSearch),
        parentApi: {
          viewMode$: new BehaviorSubject('view'),
          esqlVariables$: new BehaviorSubject([{ key: 'crew_id', value: '123', type: 'values' }]),
        },
      },
    } as EmbeddableApiContext;

    const panel = new ReportingCsvPanelAction({
      core,
      apiClient,
      startServices$: mockStartServices$,
      csvConfig,
      getUseCsvV2: () => false,
    });

    await Rx.firstValueFrom(mockStartServices$);
    await panel.execute(context);

    expect(apiClient.createReportingJob).toHaveBeenCalledWith(
      'csv_v2',
      expect.objectContaining({
        locatorParams: expect.arrayContaining([
          expect.objectContaining({
            params: expect.objectContaining({
              esqlVariables: [{ key: 'crew_id', value: '123', type: 'values' }],
            }),
          }),
        ]),
      })
    );
  });

  it('uses a fallback title for by-value ES|QL panels without a title', async () => {
    const esqlMockSearchSource = {
      createCopy: () => esqlMockSearchSource,
      removeField: jest.fn(),
      setField: jest.fn(),
      getField: jest.fn((name: string) => {
        if (name === 'query') return { esql: 'FROM test' };
        return undefined;
      }),
      getSerializedFields: jest.fn().mockReturnValue({
        query: { esql: 'FROM test' },
        parent: { filter: [] },
      }),
    } as unknown as SearchSource;

    context = {
      embeddable: {
        ...(context.embeddable as object),
        savedSearch$: new BehaviorSubject({
          searchSource: esqlMockSearchSource,
          columns: [],
        } as unknown as SavedSearch),
        savedObjectId$: new BehaviorSubject(undefined),
        title$: new BehaviorSubject(''),
      },
    } as EmbeddableApiContext;

    const panel = new ReportingCsvPanelAction({
      core,
      apiClient,
      startServices$: mockStartServices$,
      csvConfig,
      getUseCsvV2: () => false,
    });

    await Rx.firstValueFrom(mockStartServices$);
    await panel.execute(context);

    expect(apiClient.createReportingJob).toHaveBeenCalledWith(
      'csv_v2',
      expect.objectContaining({
        title: 'Untitled Discover session',
        locatorParams: [
          expect.objectContaining({
            params: expect.not.objectContaining({ savedSearchId: expect.anything() }),
          }),
        ],
      })
    );
  });

  describe('csv_v2 for Classic panels', () => {
    const createClassicSearchSource = () => {
      const fields: Record<string, unknown> = {
        index: dataViewMock,
        query: { query: 'own: query', language: 'kuery' },
        filter: [{ meta: { key: 'own_filter' } }],
      };
      const parentFields: Record<string, unknown> = {
        query: { query: 'dashboard: query', language: 'kuery' },
        filter: [{ meta: { key: 'time_filter' } }, { meta: { key: 'dashboard_filter' } }],
      };
      const parent = {
        getField: jest.fn((name: string) => parentFields[name]),
        getParent: () => undefined,
      };
      const searchSource = {
        createCopy: () => searchSource,
        removeField: jest.fn(),
        setField: jest.fn(),
        getField: jest.fn((name: string) => fields[name]),
        getParent: () => parent,
        getSerializedFields: jest.fn().mockReturnValue({}),
      } as unknown as SearchSource;
      return searchSource;
    };

    const getLocatorParams = () => {
      const [reportType, jobParams] = (apiClient.createReportingJob as jest.Mock).mock.calls[0];
      return { reportType, locatorParams: jobParams.locatorParams };
    };

    beforeEach(() => {
      (context.embeddable as PublishesSavedSearch).savedSearch$ = new BehaviorSubject({
        searchSource: createClassicSearchSource(),
        columns: ['column_a'],
        sort: [['@timestamp', 'desc']],
      } as unknown as SavedSearch);
    });

    it('describes the state of the panel with locator params', async () => {
      const panel = new ReportingCsvPanelAction({
        core,
        apiClient,
        startServices$: mockStartServices$,
        csvConfig,
      });

      await panel.execute(context);

      const { reportType, locatorParams } = getLocatorParams();
      expect(reportType).toBe('csv_v2');
      expect(locatorParams).toHaveLength(1);
      const { id, params } = locatorParams[0];
      expect(id).toBe('DISCOVER_APP_LOCATOR');
      expect(params).toEqual(
        expect.objectContaining({
          columns: ['column_a'],
          sort: [['@timestamp', 'desc']],
          query: { query: 'own: query', language: 'kuery' },
        })
      );
      // The filters of the dashboard come first, the dashboard query is sent as a filter
      expect(params.filters.map((filter: { meta: { key?: string } }) => filter.meta.key)).toEqual([
        'time_filter',
        'dashboard_filter',
        'own_filter',
        undefined,
      ]);
      expect(params.filters[3].bool).toBeDefined();
      // The time range of the panel is in the filters of its parent
      expect(params.timeRange).toBeUndefined();
    });

    it('uses the time range of the page when the panel has none', async () => {
      (context.embeddable as { hasTimeRange: () => boolean }).hasTimeRange = () => false;
      const panel = new ReportingCsvPanelAction({
        core,
        apiClient,
        startServices$: mockStartServices$,
        csvConfig,
      });

      await panel.execute(context);

      const { params } = getLocatorParams().locatorParams[0];
      expect(params.timeRange).toBeDefined();
    });

    it('uses csv_searchsource when csv_v2 is turned off', async () => {
      const panel = new ReportingCsvPanelAction({
        core,
        apiClient,
        startServices$: mockStartServices$,
        csvConfig,
        getUseCsvV2: () => false,
      });

      await panel.execute(context);

      expect((apiClient.createReportingJob as jest.Mock).mock.calls[0][0]).toBe('csv_searchsource');
    });
  });

  it('allows csv generation for valid licenses', async () => {
    const panel = new ReportingCsvPanelAction({
      core,
      apiClient,
      startServices$: mockStartServices$,
      csvConfig,
      getUseCsvV2: () => false,
    });

    await Rx.firstValueFrom(mockStartServices$);

    await panel.execute(context);

    expect(core.http.post).toHaveBeenCalledWith('/internal/reporting/generate/csv_searchsource', {
      body: '{"jobParams":"(browserTimezone:America/Los_Angeles,columns:!(),objectType:search,searchSource:(),title:\'embeddable title\',version:\'7.15.0\')"}',
      method: 'POST',
    });
  });

  it('shows a toast when it unsuccessfully fails', async () => {
    apiClient.createReportingJob = jest.fn().mockRejectedValue('No more ram!');
    const panel = new ReportingCsvPanelAction({
      core,
      apiClient,
      startServices$: mockStartServices$,
      csvConfig,
      getUseCsvV2: () => false,
    });

    await Rx.firstValueFrom(mockStartServices$);

    await panel.execute(context);

    expect(core.notifications.toasts.addDanger).toHaveBeenCalledWith({
      'data-test-subj': 'generateCsvFail',
      text: "We couldn't generate your CSV at this time.",
      title: 'CSV report failed',
    });
  });

  it(`doesn't allow csv generation with bad licenses`, async () => {
    mockLicenseState = 'invalid';

    const plugin = new ReportingCsvPanelAction({
      core,
      apiClient,
      startServices$: mockStartServices$,
      csvConfig,
      getUseCsvV2: () => false,
    });

    await Rx.firstValueFrom(mockStartServices$);
    expect(await plugin.isCompatible(context)).toEqual(false);
  });

  it('sets a display and icon type', async () => {
    const panel = new ReportingCsvPanelAction({
      core,
      apiClient,
      startServices$: mockStartServices$,
      csvConfig,
      getUseCsvV2: () => false,
    });

    await Rx.firstValueFrom(mockStartServices$);

    expect(panel.getIconType()).toBe('document');
    expect(panel.getDisplayName()).toBe('Generate CSV report');
  });

  describe('Application UI Capabilities', () => {
    it(`doesn't allow csv generation when UI capability is not enabled`, async () => {
      mockStartServicesPayload[0].application = { capabilities: {} } as CoreStart['application'];
      const plugin = new ReportingCsvPanelAction({
        core,
        apiClient,
        startServices$: mockStartServices$,
        csvConfig,
        getUseCsvV2: () => false,
      });

      await Rx.firstValueFrom(mockStartServices$);

      expect(await plugin.isCompatible(context)).toEqual(false);
    });

    it(`allows csv generation when license is valid and UI capability is enabled`, async () => {
      const plugin = new ReportingCsvPanelAction({
        core,
        apiClient,
        startServices$: mockStartServices$,
        csvConfig,
        getUseCsvV2: () => false,
      });

      await Rx.firstValueFrom(mockStartServices$);

      expect(await plugin.isCompatible(context)).toEqual(true);
    });
  });
});
