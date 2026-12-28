/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fieldList } from '@kbn/data-views-plugin/common';
import { DataViewSource } from '@kbn/data-source';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { buildDataViewMock } from '@kbn/discover-utils/src/__mocks__';
import { createContextAwarenessMocks } from '../../../../context_awareness/__mocks__';
import { EMPTY_CONTEXT_AWARENESS_TOOLKIT } from '../../../../context_awareness/toolkit';
import { dataViewWithTimefieldMock } from '../../../../__mocks__/data_view_with_timefield';
import {
  PROFILE_APP_STATE_DEFAULT_FIELDS,
  type ProfileAppStateDefaultField,
  type ProfileAppStateDefaultFields,
} from '../redux';
import { getProfileAppStateDefaults, getFieldsToReset } from './profile_app_state_defaults';

const emptyDataView = buildDataViewMock({
  name: 'emptyDataView',
  fields: fieldList(),
});
const dataViewSource = new DataViewSource(dataViewWithTimefieldMock);
const emptyDataViewSource = new DataViewSource(emptyDataView);
const { profilesManagerMock, scopedEbtManagerMock } = createContextAwarenessMocks();
const scopedProfilesManager = profilesManagerMock.createScopedProfilesManager({
  scopedEbtManager: scopedEbtManagerMock,
  toolkit: EMPTY_CONTEXT_AWARENESS_TOOLKIT,
});

scopedProfilesManager.resolveDataSourceProfile({});

const createProfileAppStateDefaults = (fieldsToReset: ProfileAppStateDefaultFields) => ({
  resetId: 'test',
  fieldsToReset,
  snapshotsByProfileId: {},
});

const getResetByField = (fieldsToReset: ProfileAppStateDefaultField[]) => ({
  columns: fieldsToReset.includes('columns'),
  rowHeight: fieldsToReset.includes('rowHeight'),
  breakdownField: fieldsToReset.includes('breakdownField'),
  hideChart: fieldsToReset.includes('hideChart'),
  hideTable: fieldsToReset.includes('hideTable'),
  hideSidebar: fieldsToReset.includes('hideSidebar'),
});

describe('getProfileAppStateDefaults', () => {
  describe('getPreFetchState', () => {
    it('should return expected breakdownField', () => {
      const appStateWithBreakdownField = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['breakdownField']),
        dataSource: dataViewSource,
      }).getPreFetchState();
      expect(appStateWithBreakdownField).toEqual({
        breakdownField: 'extension',
      });

      const appStateWithoutBreakdownField = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['breakdownField']),
        dataSource: emptyDataViewSource,
      }).getPreFetchState();

      expect(appStateWithoutBreakdownField).toBeUndefined();
    });

    it('should apply breakdownField from ES|QL source columns', () => {
      const appState = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['breakdownField']),
        dataSource: createMockEsqlSource([
          { name: 'extension', type: 'string', source: 'esql-result' },
        ]),
      }).getPreFetchState();

      expect(appState).toEqual({
        breakdownField: 'extension',
      });
    });

    it('should return expected hideChart', () => {
      const appStateWithHideChart = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['hideChart']),
        dataSource: dataViewSource,
      }).getPreFetchState();

      expect(appStateWithHideChart).toEqual({
        hideChart: true,
      });

      const appStateWithoutHideChart = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults('none'),
        dataSource: emptyDataViewSource,
      }).getPreFetchState();

      expect(appStateWithoutHideChart).toBeUndefined();
    });

    it('should return expected hideTable', () => {
      let appState = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['hideTable']),
        dataSource: dataViewSource,
      }).getPreFetchState();
      expect(appState).toEqual({
        hideTable: false,
      });
      appState = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults('none'),
        dataSource: dataViewSource,
      }).getPreFetchState();
      expect(appState).toEqual(undefined);
    });
  });

  describe('getPostFetchState', () => {
    it('should return expected columns', () => {
      const appStateFromDataView = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['columns']),
        dataSource: dataViewSource,
      }).getPostFetchState({
        defaultColumns: ['messsage', 'bytes'],
      });

      expect(appStateFromDataView).toEqual({
        columns: ['message', 'extension', 'bytes'],
        grid: {
          columns: {
            extension: {
              width: 200,
            },
            message: {
              width: 100,
            },
          },
        },
      });

      const esqlSource = createMockEsqlSource([
        { name: 'foo', type: 'string', source: 'esql-result' },
        { name: 'bar', type: 'string', source: 'esql-result' },
      ]);
      const appStateFromEsqlColumns = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['columns']),
        dataSource: esqlSource,
      }).getPostFetchState({
        defaultColumns: ['messsage', 'bytes'],
        dataSource: esqlSource,
      });
      expect(appStateFromEsqlColumns).toEqual({
        columns: ['foo', 'bar'],
        grid: {
          columns: {
            foo: {
              width: 300,
            },
          },
        },
      });
    });

    it('should not apply profile columns when ES|QL schema is empty', () => {
      const appState = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['columns']),
        dataSource: createMockEsqlSource([]),
      }).getPostFetchState({
        defaultColumns: ['bytes'],
      });

      expect(appState).toBeUndefined();
    });

    it('should dedup configured default columns the profile already provides', () => {
      const appState = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['columns']),
        dataSource: dataViewSource,
      }).getPostFetchState({
        defaultColumns: ['bad_column', 'message', 'bytes'],
      });

      // `message` is configured and also a profile default, so it appears once, in the profile's
      // position and keeping the profile's width. `bad_column` is not a field of the data view.
      expect(appState).toEqual({
        columns: ['message', 'extension', 'bytes'],
        grid: {
          columns: {
            extension: {
              width: 200,
            },
            message: {
              width: 100,
            },
          },
        },
      });
    });

    it('should return expected rowHeight', () => {
      const appState = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults(['rowHeight']),
        dataSource: dataViewSource,
      }).getPostFetchState({
        defaultColumns: [],
      });
      expect(appState).toEqual({
        rowHeight: 3,
      });
    });

    it('should retain Summary column from profile defaults without a stored width', async () => {
      const { profilesManagerMock: profilesManager, dataSourceProfileProviderMock } =
        createContextAwarenessMocks();

      dataSourceProfileProviderMock.profile.getDefaultAppState = jest.fn(() => () => ({
        columns: [{ name: 'message', width: 100 }, { name: '_source' }],
      }));

      const scopedProfilesManagerWithSummary = profilesManager.createScopedProfilesManager({
        scopedEbtManager: scopedEbtManagerMock,
        toolkit: EMPTY_CONTEXT_AWARENESS_TOOLKIT,
      });
      await scopedProfilesManagerWithSummary.resolveDataSourceProfile({});

      const appState = getProfileAppStateDefaults({
        scopedProfilesManager: scopedProfilesManagerWithSummary,
        profileAppStateDefaults: createProfileAppStateDefaults(['columns']),
        dataSource: dataViewSource,
      }).getPostFetchState({
        defaultColumns: [],
      });

      expect(appState).toEqual({
        columns: ['message', '_source'],
        grid: {
          columns: {
            message: {
              width: 100,
            },
          },
        },
      });
    });

    it('does not apply configured default columns when the profile omits columns', async () => {
      const { profilesManagerMock: profilesManager, dataSourceProfileProviderMock } =
        createContextAwarenessMocks();

      dataSourceProfileProviderMock.profile.getDefaultAppState = jest.fn(() => () => ({}));

      const scopedProfilesManagerWithoutColumns = profilesManager.createScopedProfilesManager({
        scopedEbtManager: scopedEbtManagerMock,
        toolkit: EMPTY_CONTEXT_AWARENESS_TOOLKIT,
      });
      await scopedProfilesManagerWithoutColumns.resolveDataSourceProfile({});

      const appState = getProfileAppStateDefaults({
        scopedProfilesManager: scopedProfilesManagerWithoutColumns,
        profileAppStateDefaults: createProfileAppStateDefaults(['columns']),
        dataSource: dataViewSource,
      }).getPostFetchState({
        defaultColumns: ['message', 'bytes'],
      });

      expect(appState).toBeUndefined();
    });

    it('should return undefined', () => {
      const appState = getProfileAppStateDefaults({
        scopedProfilesManager,
        profileAppStateDefaults: createProfileAppStateDefaults('none'),
        dataSource: dataViewSource,
      }).getPostFetchState({
        defaultColumns: [],
      });
      expect(appState).toBeUndefined();
    });
  });
});

describe('logs severity breakdown defaults', () => {
  const createLogsProfileManager = async () => {
    const { profilesManagerMock: profilesManager, dataSourceProfileProviderMock } =
      createContextAwarenessMocks();
    dataSourceProfileProviderMock.profile.getDefaultAppState = jest.fn(() => () => ({
      breakdownField: 'log.level',
      breakdownFieldFallbacks: ['severity_text'],
    }));
    const manager = profilesManager.createScopedProfilesManager({
      scopedEbtManager: scopedEbtManagerMock,
      toolkit: EMPTY_CONTEXT_AWARENESS_TOOLKIT,
    });
    await manager.resolveDataSourceProfile({});
    return manager;
  };

  const createSeverityDataViewSource = (fields: Array<[string, boolean]>) =>
    new DataViewSource(
      buildDataViewMock({
        name: 'logs',
        fields: fieldList(
          fields.map(([name, aggregatable]) => ({
            name,
            type: 'string',
            scripted: false,
            searchable: true,
            aggregatable,
          }))
        ),
      })
    );

  it.each([
    { fields: [['log.level', true]], expected: 'log.level' },
    { fields: [['severity_text', true]], expected: 'severity_text' },
    {
      fields: [
        ['log.level', true],
        ['severity_text', true],
      ],
      expected: 'log.level',
    },
    {
      fields: [
        ['log.level', false],
        ['severity_text', true],
      ],
      expected: 'severity_text',
    },
    { fields: [], expected: undefined },
  ])('chooses $expected for data view fields $fields', async ({ fields, expected }) => {
    const defaults = getProfileAppStateDefaults({
      scopedProfilesManager: await createLogsProfileManager(),
      profileAppStateDefaults: createProfileAppStateDefaults(['breakdownField']),
      dataSource: createSeverityDataViewSource(fields as Array<[string, boolean]>),
    });

    expect(defaults.getPreFetchState()?.breakdownField).toBe(expected);
  });

  it('selects OTel severity after the first ES|QL result provides its columns', async () => {
    const defaults = getProfileAppStateDefaults({
      scopedProfilesManager: await createLogsProfileManager(),
      profileAppStateDefaults: createProfileAppStateDefaults(['breakdownField']),
      dataSource: createMockEsqlSource([]),
    });

    expect(defaults.getPreFetchState()).toBeUndefined();
    expect(
      defaults.getPostFetchState({
        defaultColumns: [],
        dataSource: createMockEsqlSource(
          [{ name: 'severity_text', type: 'string', source: 'esql-result' }],
          [{ id: 'severity_text', name: 'severity_text', meta: { type: 'string' } }]
        ),
      })
    ).toEqual({ breakdownField: 'severity_text' });
  });

  it('replaces a provisional ECS breakdown when ES|QL returns only OTel severity', async () => {
    const defaults = getProfileAppStateDefaults({
      scopedProfilesManager: await createLogsProfileManager(),
      profileAppStateDefaults: createProfileAppStateDefaults(['breakdownField']),
      dataSource: createMockEsqlSource([{ name: 'log.level', type: 'string', source: 'index' }]),
    });

    expect(defaults.getPreFetchState()).toEqual({ breakdownField: 'log.level' });
    expect(
      defaults.getPostFetchState({
        defaultColumns: [],
        dataSource: createMockEsqlSource(
          [{ name: 'severity_text', type: 'string', source: 'esql-result' }],
          [{ id: 'severity_text', name: 'severity_text', meta: { type: 'string' } }]
        ),
        currentBreakdownField: 'log.level',
      })
    ).toEqual({ breakdownField: 'severity_text' });
  });

  it('clears a provisional breakdown that the ES|QL result excludes', async () => {
    const defaults = getProfileAppStateDefaults({
      scopedProfilesManager: await createLogsProfileManager(),
      profileAppStateDefaults: createProfileAppStateDefaults(['breakdownField']),
      dataSource: createMockEsqlSource([{ name: 'log.level', type: 'string', source: 'index' }]),
    });

    expect(defaults.getPreFetchState()).toEqual({ breakdownField: 'log.level' });
    expect(
      defaults.getPostFetchState({
        defaultColumns: [],
        dataSource: createMockEsqlSource(
          [{ name: 'service.name', type: 'string', source: 'esql-result' }],
          [{ id: 'service.name', name: 'service.name', meta: { type: 'string' } }]
        ),
        currentBreakdownField: 'log.level',
      })
    ).toEqual({ breakdownField: undefined });
  });

  it('does not replace a breakdown selected while ES|QL was loading', async () => {
    const defaults = getProfileAppStateDefaults({
      scopedProfilesManager: await createLogsProfileManager(),
      profileAppStateDefaults: createProfileAppStateDefaults(['breakdownField']),
      dataSource: createMockEsqlSource([]),
    });

    expect(
      defaults.getPostFetchState({
        defaultColumns: [],
        dataSource: createMockEsqlSource(
          [{ name: 'severity_text', type: 'string', source: 'esql-result' }],
          [{ id: 'severity_text', name: 'severity_text', meta: { type: 'string' } }]
        ),
        currentBreakdownField: 'service.name',
      })
    ).toBeUndefined();
  });

  it('preserves a breakdown already selected before loading', async () => {
    const defaults = getProfileAppStateDefaults({
      scopedProfilesManager: await createLogsProfileManager(),
      profileAppStateDefaults: createProfileAppStateDefaults('none'),
      dataSource: createSeverityDataViewSource([['severity_text', true]]),
      initialBreakdownField: 'service.name',
    });

    expect(defaults.getPreFetchState()).toBeUndefined();
    expect(
      defaults.getPostFetchState({ defaultColumns: [], currentBreakdownField: 'service.name' })
    ).toBeUndefined();
  });
});

describe('getFieldsToReset', () => {
  it('should return none when no fields should reset', () => {
    expect(getFieldsToReset(getResetByField([]))).toBe('none');
  });

  it('should return all when all fields should reset', () => {
    expect(getFieldsToReset(getResetByField([...PROFILE_APP_STATE_DEFAULT_FIELDS]))).toBe('all');
  });

  it('should return only selected fields', () => {
    expect(getFieldsToReset(getResetByField(['columns', 'breakdownField']))).toEqual([
      'columns',
      'breakdownField',
    ]);
  });
});
