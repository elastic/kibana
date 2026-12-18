/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';

import { ControlValuesSource, OPTIONS_LIST_CONTROL } from '@kbn/controls-constants';
import type { FilterableSource } from '@kbn/data-source';
import { openDataControlEditor } from '../controls/data_controls/open_data_control_editor';
import { dataViewsService } from '../services/kibana_services';
import {
  createDataControlOfType,
  createDataControlPanelAction,
  getFirstPersistedDataViewId,
} from './create_data_control_panel_action';

jest.mock('../controls/data_controls/open_data_control_editor', () => ({
  openDataControlEditor: jest.fn(),
}));

const getSource = (id: string, isPersisted: boolean) =>
  ({ id, isPersisted: () => isPersisted }) as unknown as FilterableSource;

const esqlSource = {
  id: 'esql-source',
  kind: 'esql',
  isPersisted: () => true,
} as unknown as FilterableSource;

const getEmbeddable = (dataSources?: FilterableSource[]) => ({
  dataSources$: new BehaviorSubject<FilterableSource[] | undefined>(dataSources),
});

describe('getFirstPersistedDataViewId', () => {
  test('returns the first persisted data view', () => {
    expect(
      getFirstPersistedDataViewId(
        getEmbeddable([getSource('persisted-1', true), getSource('persisted-2', true)])
      )
    ).toBe('persisted-1');
  });

  test('skips ad hoc data views', () => {
    expect(
      getFirstPersistedDataViewId(
        getEmbeddable([getSource('ad-hoc', false), getSource('persisted', true)])
      )
    ).toBe('persisted');
  });

  test('skips ES|QL sources', () => {
    expect(
      getFirstPersistedDataViewId(getEmbeddable([esqlSource, getSource('persisted', true)]))
    ).toBe('persisted');
  });

  test('returns undefined when only ad hoc data views are published', () => {
    expect(
      getFirstPersistedDataViewId(getEmbeddable([getSource('ad-hoc', false)]))
    ).toBeUndefined();
  });

  test('returns undefined when no data sources are published', () => {
    expect(getFirstPersistedDataViewId(getEmbeddable(undefined))).toBeUndefined();
  });

  test('returns undefined when the embeddable does not publish data sources', () => {
    expect(getFirstPersistedDataViewId({})).toBeUndefined();
  });
});

describe('createDataControlOfType', () => {
  const state = {
    values_source: ControlValuesSource.FIELD,
    data_view_id: 'myDataViewId',
    field_name: 'myFieldName',
    title: 'Custom title',
  };
  const newControl = { panelType: OPTIONS_LIST_CONTROL, serializedState: state };

  const getContainer = () => ({
    children$: new BehaviorSubject({}),
    addNewPanel: jest.fn(),
    removePanel: jest.fn(),
    replacePanel: jest.fn(),
    getChildApi: jest.fn(),
  });
  const getContainerWithPinning = () => ({
    ...getContainer(),
    addPinnedPanel: jest.fn(),
    pinPanel: jest.fn(),
    unpinPanel: jest.fn(),
    panelIsPinned: jest.fn(),
  });

  test('adds a new control as a pinned panel when the parent can pin panels', () => {
    const embeddable = getContainerWithPinning();
    createDataControlOfType(OPTIONS_LIST_CONTROL, { embeddable, state });

    expect(embeddable.addPinnedPanel).toHaveBeenCalledWith(newControl);
    expect(embeddable.addNewPanel).not.toHaveBeenCalled();
    expect(embeddable.replacePanel).not.toHaveBeenCalled();
  });

  test('adds a new control as a regular panel when the parent cannot pin panels', () => {
    const embeddable = getContainer();
    createDataControlOfType(OPTIONS_LIST_CONTROL, { embeddable, state });

    expect(embeddable.addNewPanel).toHaveBeenCalledWith(newControl, {
      displaySuccessMessage: true,
    });
    expect(embeddable.replacePanel).not.toHaveBeenCalled();
  });

  test('replaces the existing control, keeping its state, when given the ID of a control', () => {
    const embeddable = getContainerWithPinning();
    createDataControlOfType(OPTIONS_LIST_CONTROL, { embeddable, state, controlId: 'control1' });

    expect(embeddable.replacePanel).toHaveBeenCalledWith('control1', newControl);
    expect(embeddable.addPinnedPanel).not.toHaveBeenCalled();
    expect(embeddable.addNewPanel).not.toHaveBeenCalled();
  });

  test('throws when the parent is not a container', () => {
    expect(() =>
      createDataControlOfType(OPTIONS_LIST_CONTROL, { embeddable: {}, state })
    ).toThrow();
  });

  describe('with a field values source', () => {
    test('throws when the data view or the field is missing', () => {
      const embeddable = getContainerWithPinning();

      expect(() =>
        createDataControlOfType(OPTIONS_LIST_CONTROL, {
          embeddable,
          state: { ...state, field_name: undefined },
        })
      ).toThrow('Both the data view and the field must be defined in order to create a control.');
      expect(embeddable.addPinnedPanel).not.toHaveBeenCalled();
    });
  });

  describe('with an ES|QL values source', () => {
    const esqlState = {
      values_source: ControlValuesSource.ESQL,
      esql_query: 'FROM logs | STATS BY host.name',
      title: 'Custom title',
    };
    const newEsqlControl = { panelType: OPTIONS_LIST_CONTROL, serializedState: esqlState };

    test('throws when the values query is missing', () => {
      const embeddable = getContainerWithPinning();

      expect(() =>
        createDataControlOfType(OPTIONS_LIST_CONTROL, {
          embeddable,
          state: { ...esqlState, esql_query: undefined },
        })
      ).toThrow('A values query must be defined in order to create a control.');
      expect(embeddable.addPinnedPanel).not.toHaveBeenCalled();
    });

    test('adds a control that has a values query but no data view or field', () => {
      const embeddable = getContainerWithPinning();
      createDataControlOfType(OPTIONS_LIST_CONTROL, { embeddable, state: esqlState });

      expect(embeddable.addPinnedPanel).toHaveBeenCalledWith(newEsqlControl);
    });

    test('replaces the existing control when given the ID of a control', () => {
      const embeddable = getContainerWithPinning();
      createDataControlOfType(OPTIONS_LIST_CONTROL, {
        embeddable,
        state: esqlState,
        controlId: 'control1',
      });

      expect(embeddable.replacePanel).toHaveBeenCalledWith('control1', newEsqlControl);
      expect(embeddable.addPinnedPanel).not.toHaveBeenCalled();
    });
  });
});

describe('createDataControlPanelAction', () => {
  const createEmbeddable = ({
    published,
    defaultDataViewId,
  }: {
    published?: FilterableSource[];
    defaultDataViewId?: string;
  }) => ({
    addNewPanel: jest.fn(),
    ...getEmbeddable(published),
    ...(defaultDataViewId ? { getEditorConfig: () => ({ defaultDataViewId }) } : {}),
  });

  const execute = async (embeddable: ReturnType<typeof createEmbeddable>) => {
    await createDataControlPanelAction().execute({ embeddable } as never);
    return (openDataControlEditor as jest.Mock).mock.calls[0][0].initialState.data_view_id;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    dataViewsService.getDefaultDataView = jest.fn().mockResolvedValue({ id: 'default-data-view' });
  });

  it('starts from the first published data view', async () => {
    await expect(
      execute(createEmbeddable({ published: [getSource('published-data-view', true)] }))
    ).resolves.toBe('published-data-view');
  });

  it('skips a published ES|QL source, whose id is not a data view, and uses the next data view', async () => {
    await expect(
      execute(createEmbeddable({ published: [esqlSource, getSource('published-data-view', true)] }))
    ).resolves.toBe('published-data-view');
  });

  it('starts from the default data view when only ES|QL sources are published', async () => {
    await expect(execute(createEmbeddable({ published: [esqlSource] }))).resolves.toBe(
      'default-data-view'
    );
  });

  it('starts from the default data view when nothing is published', async () => {
    await expect(execute(createEmbeddable({ published: [] }))).resolves.toBe('default-data-view');
  });

  it('prefers the default data view of the editor config over a published one', async () => {
    await expect(
      execute(
        createEmbeddable({
          published: [getSource('published-data-view', true)],
          defaultDataViewId: 'configured-data-view',
        })
      )
    ).resolves.toBe('configured-data-view');
  });

  it('starts from the data view last used in the editor, over a published one', async () => {
    const embeddable = createEmbeddable({ published: [getSource('published-data-view', true)] });
    await execute(embeddable);
    const { setLastUsedDataViewId } = (openDataControlEditor as jest.Mock).mock.calls[0][0];
    setLastUsedDataViewId('last-used-data-view');
    (openDataControlEditor as jest.Mock).mockClear();

    await expect(execute(embeddable)).resolves.toBe('last-used-data-view');

    // reset the module state so later tests are not affected
    setLastUsedDataViewId(undefined);
  });
});
