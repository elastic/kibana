/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  createTabItem,
  extractEsqlVariables,
  getSerializedSearchSourceDataViewDetails,
  parseControlGroupJson,
} from './utils';
import { type TabState } from './types';
import { getTabStateMock } from './__mocks__/internal_state.mocks';
import { ESQLVariableType, EsqlControlType } from '@kbn/esql-types';
import { ESQL_CONTROL } from '@kbn/controls-constants';
import type { ControlPanelState, ControlPanelsState } from '@kbn/control-group-renderer';
import { dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import type { DataViewListItem, DataViewSpec } from '@kbn/data-views-plugin/public';
import type { OptionsListESQLControlState } from '@kbn/controls-schemas';

const createMockTabState = (id: string, label: string): TabState => getTabStateMock({ id, label });

describe('createTabItem', () => {
  it('should create a tab with default label when no tabs exist', () => {
    const result = createTabItem([]);
    expect(result.label).toBe('Untitled');
  });

  it('should create a tab with default label when no tabs with default label exist', () => {
    const tabs = [
      createMockTabState('tab1', 'Custom Label'),
      createMockTabState('tab2', 'Another Tab'),
    ];

    const result = createTabItem(tabs);
    expect(result.label).toBe('Untitled');
  });

  it('should create a tab with number 2 when one default tab exists', () => {
    const tabs = [createMockTabState('tab1', 'Untitled')];

    const result = createTabItem(tabs);
    expect(result.label).toBe('Untitled 2');
  });

  it('should create a tab with incremented number when multiple default tabs exist', () => {
    const tabs = [
      createMockTabState('tab1', 'Untitled'),
      createMockTabState('tab2', 'Untitled 2'),
      createMockTabState('tab3', 'Untitled 5'),
    ];

    const result = createTabItem(tabs);
    expect(result.label).toBe('Untitled 6');
  });

  it('should ignore non-matching tab labels', () => {
    const tabs = [
      createMockTabState('tab1', 'Untitled'),
      createMockTabState('tab2', 'Almost Untitled 2'), // This shouldn't match
      createMockTabState('tab3', 'UntitledX'), // This shouldn't match
    ];

    const result = createTabItem(tabs);
    expect(result.label).toBe('Untitled 2');
  });
});

describe('getSerializedSearchSourceDataViewDetails', () => {
  it('should return undefined when serializedSearchSource has no index', () => {
    const result = getSerializedSearchSourceDataViewDetails({}, [dataViewMock as DataViewListItem]);
    expect(result).toBeUndefined();
  });

  it('should return undefined when index does not match any data view ID', () => {
    const result = getSerializedSearchSourceDataViewDetails({ index: 'non-existent-id' }, [
      dataViewMock as DataViewListItem,
    ]);
    expect(result).toBeUndefined();
  });

  it('should return data view details when index matches a data view ID', () => {
    const result = getSerializedSearchSourceDataViewDetails({ index: dataViewMock.id }, [
      dataViewMock as DataViewListItem,
    ]);
    expect(result).toEqual({
      id: dataViewMock.id,
      timeFieldName: dataViewMock.timeFieldName,
    });
  });

  it('should return data view details when index is an ad hoc data view spec', () => {
    const dataViewSpec: DataViewSpec = {
      id: 'spec-id',
      timeFieldName: 'spec-time-field',
    };
    const result = getSerializedSearchSourceDataViewDetails({ index: dataViewSpec }, []);
    expect(result).toEqual({
      id: dataViewSpec.id,
      timeFieldName: dataViewSpec.timeFieldName,
    });
  });
});

describe('extractEsqlVariables', () => {
  const createMockESQLControlPanel = (
    variableName: string,
    variableType: ESQLVariableType,
    selectedOptions: string[],
    singleSelect: boolean = true,
    order: number = 0
  ): ControlPanelState<OptionsListESQLControlState> => ({
    type: ESQL_CONTROL,
    order,
    variable_name: variableName,
    variable_type: variableType,
    selected_options: selectedOptions,
    single_select: singleSelect,
    available_options: selectedOptions,
    title: `Control for ${variableName}`,
    width: 'medium',
    grow: false,
    control_type: EsqlControlType.STATIC_VALUES,
  });

  it('should extract the "Any" value from a control that allows it and has no selection', () => {
    const panels: ControlPanelsState<OptionsListESQLControlState> = {
      panel1: {
        ...createMockESQLControlPanel('anyVar', ESQLVariableType.VALUES, []),
        allow_any: true,
      },
      panel2: createMockESQLControlPanel('emptyVar', ESQLVariableType.VALUES, []),
    };

    expect(extractEsqlVariables(panels)).toEqual([
      {
        key: 'anyVar',
        type: ESQLVariableType.VALUES,
        value: '__ANY__',
        meta: { allowsAny: true },
      },
      { key: 'emptyVar', type: ESQLVariableType.VALUES, value: '' },
    ]);
  });

  it('should skip the panels that are not ES|QL controls', () => {
    const esqlPanel = createMockESQLControlPanel('myVar', ESQLVariableType.VALUES, ['option1']);
    const panels = {
      panel1: { ...esqlPanel, type: 'optionsListControl' },
      panel2: esqlPanel,
    } as ControlPanelsState<OptionsListESQLControlState>;

    expect(extractEsqlVariables(panels)).toEqual([
      { key: 'myVar', type: ESQLVariableType.VALUES, value: 'option1' },
    ]);
  });

  it('should extract variables from control panels', () => {
    const panels: ControlPanelsState<OptionsListESQLControlState> = {
      panel1: createMockESQLControlPanel(
        'myVar',
        ESQLVariableType.VALUES,
        ['option1', 'option2'],
        true
      ),
      panel2: createMockESQLControlPanel(
        'multiVar',
        ESQLVariableType.MULTI_VALUES,
        ['1', '2', '3'],
        false,
        1
      ),
    };

    const result = extractEsqlVariables(panels);
    expect(result).toEqual([
      {
        key: 'myVar',
        type: ESQLVariableType.VALUES,
        value: 'option1',
      },
      {
        key: 'multiVar',
        type: ESQLVariableType.MULTI_VALUES,
        value: [1, 2, 3],
      },
    ]);
  });

  it('should extract variables from legacy parsed control panels', () => {
    const panels = parseControlGroupJson(
      JSON.stringify({
        panel1: {
          ...createMockESQLControlPanel('legacyVar', ESQLVariableType.VALUES, ['legacyValue']),
          type: 'esqlControl',
        },
      })
    );

    expect(panels.panel1?.type).toBe(ESQL_CONTROL);
    expect(extractEsqlVariables(panels)).toEqual([
      {
        key: 'legacyVar',
        type: ESQLVariableType.VALUES,
        value: 'legacyValue',
      },
    ]);
  });
});

describe('parseControlGroupJson', () => {
  it('should normalize legacy esqlControl panel types', () => {
    expect(
      parseControlGroupJson(
        JSON.stringify({
          panel1: {
            type: 'esqlControl',
            variable_name: 'legacyVar',
          },
          panel2: {
            type: 'options_list_control',
          },
        })
      )
    ).toEqual({
      panel1: {
        type: ESQL_CONTROL,
        control_type: EsqlControlType.VALUES_FROM_QUERY,
        esql_query: '',
        selected_options: [],
        single_select: true,
        variable_name: 'legacyVar',
      },
      panel2: {
        type: 'options_list_control',
      },
    });
  });

  it('should convert a pre 9.4 camelCase control and keep its layout', () => {
    const panels = parseControlGroupJson(
      JSON.stringify({
        'service-control': {
          order: 2,
          type: 'esqlControl',
          width: 'small',
          grow: true,
          controlType: EsqlControlType.STATIC_VALUES,
          availableOptions: ['api', 'web'],
          selectedOptions: ['api'],
          singleSelect: true,
          variableName: 'service',
          variableType: ESQLVariableType.VALUES,
          title: 'Service',
        },
      })
    );

    expect(panels).toEqual({
      'service-control': {
        order: 2,
        type: ESQL_CONTROL,
        width: 'small',
        grow: true,
        control_type: EsqlControlType.STATIC_VALUES,
        available_options: ['api', 'web'],
        selected_options: ['api'],
        single_select: true,
        variable_name: 'service',
        variable_type: ESQLVariableType.VALUES,
        title: 'Service',
      },
    });
    expect(extractEsqlVariables(panels)).toEqual([
      { key: 'service', type: ESQLVariableType.VALUES, value: 'api' },
    ]);
  });

  it('should return an empty object for invalid JSON', () => {
    expect(parseControlGroupJson('{')).toEqual({});
  });
});
