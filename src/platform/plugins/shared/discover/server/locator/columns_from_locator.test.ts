/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IUiSettingsClient, SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import type { ISearchStartSearchSource, SearchSource } from '@kbn/data-plugin/common';
import { createSearchSourceMock } from '@kbn/data-plugin/common/search/search_source/mocks';
import { dataPluginMock } from '@kbn/data-plugin/server/mocks';
import type { DataView, DataViewSpec, DataViewsService } from '@kbn/data-views-plugin/common';
import { createStubDataView } from '@kbn/data-views-plugin/common/stubs';
import type { SavedSearchAttributes } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionTabAttributes } from '@kbn/saved-search-plugin/server';
import type { LocatorServicesDeps as Services } from '.';
import type { DiscoverAppLocatorParams } from '../../common';
import { DOC_HIDE_TIME_COLUMN_SETTING } from '@kbn/discover-utils';
import { columnsFromLocatorFactory } from './columns_from_locator';

const mockSavedSearchId = 'abc-test-123';
// object returned by savedObjectsClient.get in testing
const defaultSavedSearch: SavedObject<SavedSearchAttributes> = {
  type: 'search',
  id: mockSavedSearchId,
  references: [
    { id: '90943e30-9a47-11e8-b64d-95841ca0b247', name: 'testIndexRefName', type: 'index-pattern' },
  ],
  attributes: {
    title: '[Logs] Visits',
    description: '',
    columns: ['response', 'url', 'clientip', 'machine.os', 'tags'],
    sort: [['test', '134']] as unknown as [],
    kibanaSavedObjectMeta: {
      searchSourceJSON:
        '{"query":{"query":"","language":"kuery"},"filter":[],"indexRefName":"testIndexRefName"}',
    },
    tabs: [
      {
        id: 'tab-1',
        label: 'Tab 1',
        attributes: {
          columns: ['response', 'url', 'clientip', 'machine.os', 'tags'],
          sort: [['test', '134']],
          kibanaSavedObjectMeta: {
            searchSourceJSON:
              '{"query":{"query":"","language":"kuery"},"filter":[],"indexRefName":"testIndexRefName"}',
          },
        },
      },
    ],
  } as unknown as SavedSearchAttributes,
};

const coreStart = coreMock.createStart();
let uiSettingsClient: IUiSettingsClient;
let soClient: SavedObjectsClientContract;
let searchSourceStart: ISearchStartSearchSource;
let mockServices: Services;
let mockSavedSearch: SavedObject<SavedSearchAttributes>;
let mockDataView: DataView;
let dataViewsService: jest.Mocked<Pick<DataViewsService, 'get' | 'create'>>;

// mock search source belonging to the saved search
let mockSearchSource: SearchSource;

// mock params containing the discover app locator
let mockPayload: Array<{ params: DiscoverAppLocatorParams }>;

beforeAll(async () => {
  const dataStartMock = dataPluginMock.createStartContract();
  const request = httpServerMock.createKibanaRequest();
  soClient = coreStart.savedObjects.getScopedClient(request);
  uiSettingsClient = coreMock.createStart().uiSettings.asScopedToClient(soClient);
  searchSourceStart = await dataStartMock.search.searchSource.asScoped(request);

  dataViewsService = { get: jest.fn(), create: jest.fn() };

  mockServices = {
    searchSourceStart,
    savedObjects: soClient,
    uiSettings: uiSettingsClient,
    dataViewsService: dataViewsService as unknown as DataViewsService,
  };

  const soClientGet = soClient.get;
  soClient.get = jest.fn().mockImplementation((type, id) => {
    if (id === mockSavedSearchId) return mockSavedSearch;
    return soClientGet(type, id);
  });
});

beforeEach(() => {
  mockPayload = [{ params: { savedSearchId: mockSavedSearchId } }];
  mockSavedSearch = { ...defaultSavedSearch, attributes: { ...defaultSavedSearch.attributes } };

  mockDataView = createStubDataView({
    spec: {
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'testIndexRefName',
      timeFieldName: 'timestamp',
    },
  });

  mockSearchSource = createSearchSourceMock();
  mockSearchSource.setField('index', mockDataView);
  dataViewsService.get.mockReset();
  dataViewsService.create.mockReset();

  // like the real one, the index is loaded from its id, or created from its spec (the data views that are not
  // mocked are ignored)
  searchSourceStart.create = jest
    .fn()
    .mockImplementation(async (fields?: { index?: string | DataViewSpec }) => {
      const index = fields?.index;
      const dataView =
        typeof index === 'string'
          ? await dataViewsService.get(index)
          : index && (await dataViewsService.create(index));
      if (dataView) {
        mockSearchSource.setField('index', dataView);
      }
      return mockSearchSource;
    });

  const uiSettingsGet = uiSettingsClient.get;
  uiSettingsClient.get = jest.fn().mockImplementation((key: string) => {
    if (key === DOC_HIDE_TIME_COLUMN_SETTING) {
      return false; // this is the default for the real setting
    }
    return uiSettingsGet(key);
  });
});

test('with search source using columns with default time field', async () => {
  const provider = columnsFromLocatorFactory(mockServices);
  const columns = await provider(mockPayload[0].params);
  expect(columns).toEqual(['timestamp', 'response', 'url', 'clientip', 'machine.os', 'tags']);
});

test('with search source using columns without time field in the DataView', async () => {
  mockDataView = createStubDataView({
    spec: {
      id: '90943e30-9a47-11e8-b64d-95841ca0b247',
      name: 'testIndexRefName',
      timeFieldName: undefined,
    },
  });
  mockSearchSource.setField('index', mockDataView);

  const provider = columnsFromLocatorFactory(mockServices);
  const columns = await provider(mockPayload[0].params);
  expect(columns).toEqual(['response', 'url', 'clientip', 'machine.os', 'tags']);
});

test('with search source using columns when DOC_HIDE_TIME_COLUMN_SETTING is true', async () => {
  const uiSettingsGet = uiSettingsClient.get;
  uiSettingsClient.get = jest.fn().mockImplementation((key: string) => {
    if (key === DOC_HIDE_TIME_COLUMN_SETTING) {
      return true;
    }
    return uiSettingsGet(key);
  });

  const provider = columnsFromLocatorFactory(mockServices);
  const columns = await provider(mockPayload[0].params);
  expect(columns).toEqual(['response', 'url', 'clientip', 'machine.os', 'tags']);
});

test('with saved search containing ["_source"]', async () => {
  mockSavedSearch = {
    ...defaultSavedSearch,
    attributes: {
      ...defaultSavedSearch.attributes,
      tabs: [
        {
          id: 'tab-1',
          label: 'Tab 1',
          attributes: {
            columns: ['_source'],
            sort: [['test', '134']],
            kibanaSavedObjectMeta: {
              searchSourceJSON:
                '{"query":{"query":"","language":"kuery"},"filter":[],"indexRefName":"testIndexRefName"}',
            },
          } as DiscoverSessionTabAttributes,
        },
      ],
    },
  };

  const provider = columnsFromLocatorFactory(mockServices);
  const columns = await provider(mockPayload[0].params);
  expect(columns).not.toBeDefined(); // must erase the field since it can not be used for search query
});

describe('with locator params containing a dataViewId (unsaved search)', () => {
  beforeEach(() => {
    mockSearchSource.removeField('index');
    dataViewsService.get.mockResolvedValue(mockDataView);
  });

  test('uses the columns of the locator params and prepends the time field', async () => {
    const provider = columnsFromLocatorFactory(mockServices);
    const columns = await provider({ dataViewId: mockDataView.id, columns: ['response', 'url'] });
    expect(dataViewsService.get).toHaveBeenCalledWith(mockDataView.id);
    expect(columns).toEqual(['timestamp', 'response', 'url']);
  });

  test('returns undefined without columns', async () => {
    const provider = columnsFromLocatorFactory(mockServices);
    const columns = await provider({ dataViewId: mockDataView.id });
    expect(columns).toBeUndefined();
  });

  test('does not prepend the time field if the time column is hidden', async () => {
    (uiSettingsClient.get as jest.Mock).mockImplementation((key: string) =>
      key === DOC_HIDE_TIME_COLUMN_SETTING ? true : undefined
    );
    const provider = columnsFromLocatorFactory(mockServices);
    const columns = await provider({ dataViewId: mockDataView.id, columns: ['response'] });
    expect(columns).toEqual(['response']);
  });
});

test('columns of the locator params take precedence over the saved search columns', async () => {
  const provider = columnsFromLocatorFactory(mockServices);
  const columns = await provider({ savedSearchId: mockSavedSearchId, columns: ['url'] });
  expect(columns).toEqual(['timestamp', 'url']);
});

test('columns that are cleared in the locator params take precedence over the saved search columns', async () => {
  const provider = columnsFromLocatorFactory(mockServices);
  const columns = await provider({ savedSearchId: mockSavedSearchId, columns: [] });
  expect(columns).toBeUndefined();
});

test('throws without a saved search or data view reference', async () => {
  const provider = columnsFromLocatorFactory(mockServices);
  await expect(provider({ columns: ['url'] })).rejects.toThrow(
    'DiscoverAppLocatorParams must contain a saved search reference'
  );
});

test('uses the time field of an ad hoc data view', async () => {
  dataViewsService.create.mockResolvedValue(
    createStubDataView({
      spec: { id: 'ad-hoc-data-view', name: 'logs', timeFieldName: '@timestamp' },
    })
  );

  const provider = columnsFromLocatorFactory(mockServices);
  const columns = await provider({
    dataViewSpec: { id: 'ad-hoc-data-view', title: 'logs-*', timeFieldName: '@timestamp' },
    columns: ['message'],
  });

  expect(columns).toEqual(['@timestamp', 'message']);
});

describe('tabs of the Discover session', () => {
  beforeEach(() => {
    const [firstTab] = defaultSavedSearch.attributes.tabs;
    mockSavedSearch = {
      ...defaultSavedSearch,
      attributes: {
        ...defaultSavedSearch.attributes,
        tabs: [
          firstTab,
          {
            ...firstTab,
            id: 'tab-2',
            label: 'Tab 2',
            attributes: { ...firstTab.attributes, columns: ['bytes', 'host'] },
          },
        ],
      },
    };
  });

  test('uses the columns of the tab of the locator params', async () => {
    const provider = columnsFromLocatorFactory(mockServices);
    const columns = await provider({ savedSearchId: mockSavedSearchId, tab: { id: 'tab-2' } });

    expect(columns).toEqual(['timestamp', 'bytes', 'host']);
  });

  test('uses the columns of the first tab if the session does not have the tab', async () => {
    const provider = columnsFromLocatorFactory(mockServices);
    const columns = await provider({ savedSearchId: mockSavedSearchId, tab: { id: 'new' } });

    expect(columns).toEqual(['timestamp', 'response', 'url', 'clientip', 'machine.os', 'tags']);
  });
});
