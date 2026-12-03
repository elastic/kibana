/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { dateHistogramOperation } from '.';
import { mount, shallow } from 'enzyme';
import { EuiSwitch } from '@elastic/eui';
import { fieldFormatsServiceMock } from '@kbn/field-formats-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import type { IUiSettingsClient, HttpSetup } from '@kbn/core/public';
import type { IStorageWrapper } from '@kbn/kibana-utils-plugin/public';
import { UI_SETTINGS } from '@kbn/data-plugin/public';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { createMockedIndexPattern } from '../../mocks';
import { getFieldByNameFactory } from '../../pure_helpers';
import { act } from 'react-dom/test-utils';
import type {
  DateHistogramIndexPatternColumn,
  FormBasedLayer,
  IndexPattern,
} from '@kbn/lens-common';
import { kqlPluginMock } from '@kbn/kql/public/mocks';

const dataStart = dataPluginMock.createStartContract();
const kqlStart = kqlPluginMock.createStartContract();
const dataViewsStart = dataViewPluginMocks.createStartContract();

const indexPattern1: IndexPattern = {
  id: '1',
  title: 'Mock Indexpattern',
  timeFieldName: 'timestamp',
  hasRestrictions: false,
  fields: [
    {
      name: 'timestamp',
      displayName: 'timestampLabel',
      type: 'date',
      esTypes: ['date'],
      aggregatable: true,
      searchable: true,
    },
  ],

  getFieldByName: getFieldByNameFactory([
    {
      name: 'timestamp',
      displayName: 'timestampLabel',
      type: 'date',
      esTypes: ['date'],
      aggregatable: true,
      searchable: true,
    },
  ]),
  getFormatterForField: () => ({ convertToText: (v: unknown) => v }),
  isPersisted: true,
  spec: {},
};

const indexPattern2: IndexPattern = {
  id: '2',
  title: 'Mock Indexpattern 2',
  hasRestrictions: false,
  fields: [
    {
      name: 'other_timestamp',
      displayName: 'other_timestamp',
      type: 'date',
      esTypes: ['date'],
      aggregatable: true,
      searchable: true,
    },
  ],
  getFieldByName: getFieldByNameFactory([
    {
      name: 'other_timestamp',
      displayName: 'other_timestamp',
      type: 'date',
      esTypes: ['date'],
      aggregatable: true,
      searchable: true,
    },
  ]),
  getFormatterForField: () => ({ convertToText: (v: unknown) => v }),
  isPersisted: true,
  spec: {},
};

const uiSettingsMock = { get: jest.fn() } as unknown as IUiSettingsClient;

const uiSettingsWith = (values: Record<string, unknown>) =>
  ({ get: (key: string) => values[key] }) as unknown as IUiSettingsClient;

const defaultOptions = {
  layerId: '1',
  storage: {} as IStorageWrapper,
  uiSettings: uiSettingsMock,
  dateRange: {
    fromDate: 'now-1y',
    toDate: 'now',
  },
  data: dataStart,
  fieldFormats: fieldFormatsServiceMock.createStartContract(),
  kql: kqlStart,
  dataViews: dataViewsStart,
  http: {} as HttpSetup,
  indexPattern: indexPattern1,
  operationDefinitionMap: {},
  isFullscreen: false,
  toggleFullscreen: jest.fn(),
  setIsCloseable: jest.fn(),
};

describe('date_histogram', () => {
  let layer: FormBasedLayer;
  const InlineOptions = dateHistogramOperation.paramEditor!;

  beforeEach(() => {
    layer = {
      indexPatternId: '1',
      columnOrder: ['col1'],
      columns: {
        col1: {
          label: 'Value of timestamp',
          dataType: 'date',
          isBucketed: true,

          // Private
          operationType: 'date_histogram',
          params: {
            interval: '42w',
          },
          sourceField: 'timestamp',
        } as DateHistogramIndexPatternColumn,
      },
    };
  });

  function layerWithInterval(interval: string) {
    return {
      ...layer,
      columns: {
        ...layer.columns,
        col1: {
          ...layer.columns.col1,
          params: {
            interval,
          },
        },
      },
    } as unknown as FormBasedLayer;
  }

  describe('buildColumn', () => {
    it('should create column object with auto interval for primary time field', () => {
      const column = dateHistogramOperation.buildColumn({
        layer: { columns: {}, columnOrder: [], indexPatternId: '' },
        indexPattern: createMockedIndexPattern(),
        field: {
          name: 'timestamp',
          displayName: 'timestampLabel',
          type: 'date',
          esTypes: ['date'],
          aggregatable: true,
          searchable: true,
        },
      });
      expect(column.params.interval).toEqual('auto');
    });

    it('should create column object with auto interval for non-primary time fields', () => {
      const column = dateHistogramOperation.buildColumn({
        layer: { columns: {}, columnOrder: [], indexPatternId: '' },
        indexPattern: createMockedIndexPattern(),
        field: {
          name: 'start_date',
          displayName: 'start_date',
          type: 'date',
          esTypes: ['date'],
          aggregatable: true,
          searchable: true,
        },
      });
      expect(column.params.interval).toEqual('auto');
    });
  });

  describe('toEsAggsFn', () => {
    it('should reflect params correctly', () => {
      const esAggsFn = dateHistogramOperation.toEsAggsFn(
        layer.columns.col1 as DateHistogramIndexPatternColumn,
        'col1',
        indexPattern1,
        layer,
        uiSettingsMock,
        []
      );
      expect(esAggsFn).toEqual(
        expect.objectContaining({
          arguments: expect.objectContaining({
            interval: ['42w'],
            field: ['timestamp'],
            useNormalizedEsInterval: [true],
            drop_partials: [false],
          }),
        })
      );
    });

    it.each([
      [undefined, 100],
      [50, 100],
      [150, 150],
    ])(
      'should pick an auto interval with at most max(100, histogram:barTarget %s) buckets',
      (barTarget, maxBuckets) => {
        const autoLayer = layerWithInterval('auto');
        const esAggsFn = dateHistogramOperation.toEsAggsFn(
          autoLayer.columns.col1 as DateHistogramIndexPatternColumn,
          'col1',
          indexPattern1,
          autoLayer,
          uiSettingsWith({ [UI_SETTINGS.HISTOGRAM_BAR_TARGET]: barTarget }),
          []
        );
        expect(esAggsFn.arguments).toEqual(
          expect.objectContaining({ interval: ['auto'], auto_max_buckets: [maxBuckets] })
        );
      }
    );

    it('should not pass a bucket cap for a manual interval', () => {
      const esAggsFn = dateHistogramOperation.toEsAggsFn(
        layer.columns.col1 as DateHistogramIndexPatternColumn,
        'col1',
        indexPattern1,
        layer,
        uiSettingsMock,
        []
      );
      expect(esAggsFn.arguments).not.toHaveProperty('auto_max_buckets');
    });

    it('uses data view time field when column source field is empty', () => {
      const esAggsFn = dateHistogramOperation.toEsAggsFn(
        {
          ...(layer.columns.col1 as DateHistogramIndexPatternColumn),
          sourceField: '',
        },
        'col1',
        indexPattern1,
        layer,
        uiSettingsMock,
        []
      );

      expect(esAggsFn).toEqual(
        expect.objectContaining({
          arguments: expect.objectContaining({
            field: ['timestamp'],
          }),
        })
      );
    });

    it('should use restricted time zone and omit use normalized es interval for rollups', () => {
      const esAggsFn = dateHistogramOperation.toEsAggsFn(
        layer.columns.col1 as DateHistogramIndexPatternColumn,
        'col1',
        {
          ...indexPattern1,
          fields: [
            {
              name: 'timestamp',
              displayName: 'timestamp',
              aggregatable: true,
              searchable: true,
              type: 'date',
              aggregationRestrictions: {
                date_histogram: {
                  agg: 'date_histogram',
                  time_zone: 'UTC',
                  calendar_interval: '42w',
                },
              },
            },
          ],
          getFieldByName: getFieldByNameFactory([
            {
              name: 'timestamp',
              displayName: 'timestamp',
              aggregatable: true,
              searchable: true,
              type: 'date',
              aggregationRestrictions: {
                date_histogram: {
                  agg: 'date_histogram',
                  time_zone: 'UTC',
                  calendar_interval: '42w',
                },
              },
            },
          ]),
          getFormatterForField: () => ({ convertToText: (v: unknown) => v }),
        },
        layer,
        uiSettingsMock,
        []
      );
      expect(esAggsFn).toEqual(
        expect.objectContaining({
          arguments: expect.objectContaining({
            interval: ['42w'],
            field: ['timestamp'],
            time_zone: ['UTC'],
            useNormalizedEsInterval: [false],
            drop_partials: [false],
          }),
        })
      );
    });
  });

  describe('onFieldChange', () => {
    it('should change correctly without auto interval', () => {
      const oldColumn: DateHistogramIndexPatternColumn = {
        operationType: 'date_histogram',
        sourceField: 'timestamp',
        label: 'Date over timestamp',
        isBucketed: true,
        dataType: 'date',
        params: {
          interval: 'd',
        },
      };
      const indexPattern = createMockedIndexPattern();
      const newDateField = indexPattern.getFieldByName('start_date')!;

      const column = dateHistogramOperation.onFieldChange(oldColumn, newDateField);
      expect(column).toHaveProperty('sourceField', 'start_date');
      expect(column).toHaveProperty('params.interval', 'd');
      expect(column.label).toContain('start_date');
    });

    it('should not change interval from auto when switching to a non primary time field', () => {
      const oldColumn: DateHistogramIndexPatternColumn = {
        operationType: 'date_histogram',
        sourceField: 'timestamp',
        label: 'Date over timestamp',
        isBucketed: true,
        dataType: 'date',
        params: {
          interval: 'auto',
        },
      };
      const indexPattern = createMockedIndexPattern();
      const newDateField = indexPattern.getFieldByName('start_date')!;

      const column = dateHistogramOperation.onFieldChange(oldColumn, newDateField);
      expect(column).toHaveProperty('sourceField', 'start_date');
      expect(column).toHaveProperty('params.interval', 'auto');
      expect(column.label).toContain('start_date');
    });
  });

  describe('param editor', () => {
    it('should render current value', () => {
      const updateLayerSpy = jest.fn();
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={layer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={layer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );

      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('selectedOptions')
      ).toEqual([expect.objectContaining({ label: '42w' })]);
    });

    it('should render current value for other index pattern', () => {
      const updateLayerSpy = jest.fn();

      const secondLayer: FormBasedLayer = {
        indexPatternId: '2',
        columnOrder: ['col2'],
        columns: {
          col2: {
            label: 'Value of timestamp',
            dataType: 'date',
            isBucketed: true,

            // Private
            operationType: 'date_histogram',
            params: {
              interval: 'd',
            },
            sourceField: 'other_timestamp',
          } as DateHistogramIndexPatternColumn,
        },
      };
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={secondLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col2"
          currentColumn={secondLayer.columns.col2 as DateHistogramIndexPatternColumn}
          indexPattern={indexPattern2}
        />
      );

      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('selectedOptions')
      ).toEqual([expect.objectContaining({ key: 'd' })]);
    });

    it('should render time interval control set to auto for auto interval', () => {
      const thirdLayer: FormBasedLayer = {
        indexPatternId: '1',
        columnOrder: ['col1'],
        columns: {
          col1: {
            label: 'Value of timestamp',
            dataType: 'date',
            isBucketed: true,

            // Private
            operationType: 'date_histogram',
            params: {
              interval: 'auto',
            },
            sourceField: 'timestamp',
          } as DateHistogramIndexPatternColumn,
        },
      };

      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={thirdLayer}
          paramEditorUpdater={jest.fn()}
          columnId="col1"
          currentColumn={thirdLayer.columns.col1 as DateHistogramIndexPatternColumn}
          indexPattern={indexPattern1}
        />
      );
      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('selectedOptions')
      ).toEqual([expect.objectContaining({ key: 'auto' })]);
    });

    it('should allow switching to manual interval', () => {
      const thirdLayer: FormBasedLayer = {
        indexPatternId: '1',
        columnOrder: ['col1'],
        columns: {
          col1: {
            label: 'Value of timestamp',
            dataType: 'date',
            isBucketed: true,

            // Private
            operationType: 'date_histogram',
            params: {
              interval: 'auto',
            },
            sourceField: 'timestamp',
          } as DateHistogramIndexPatternColumn,
        },
      };

      const updateLayerSpy = jest.fn();
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={thirdLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={thirdLayer.columns.col1 as DateHistogramIndexPatternColumn}
          indexPattern={{ ...indexPattern1, timeFieldName: '@timestamp' }}
        />
      );
      instance
        .find(EuiSwitch)
        .at(1)
        .simulate('change', {
          target: { checked: true },
        });
      expect(updateLayerSpy).toHaveBeenCalled();
      const newLayer = updateLayerSpy.mock.calls[0][0](thirdLayer);
      // At most 100 weekly buckets fit in the last year.
      expect(newLayer).toHaveProperty('columns.col1.params.interval', '1w');
    });

    it('should label the auto interval in UTC for a field that forces it', () => {
      const autoLayer = layerWithInterval('auto');
      const utcIndexPattern: IndexPattern = {
        ...indexPattern1,
        getFieldByName: (name: string) => {
          const field = indexPattern1.getFieldByName(name);
          return field && { ...field, timeZone: ['UTC'] };
        },
      };
      // 100 hours from a UTC hour: 100 hourly buckets in UTC, 101 in Asia/Kolkata.
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          uiSettings={uiSettingsWith({ [UI_SETTINGS.DATEFORMAT_TZ]: 'Asia/Kolkata' })}
          dateRange={{ fromDate: '2024-01-01T00:00:00.000Z', toDate: '2024-01-05T04:00:00.000Z' }}
          layer={autoLayer}
          paramEditorUpdater={jest.fn()}
          columnId="col1"
          currentColumn={autoLayer.columns.col1 as DateHistogramIndexPatternColumn}
          indexPattern={utcIndexPattern}
        />
      );

      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('selectedOptions')
      ).toEqual([expect.objectContaining({ key: 'auto', label: 'Auto (1h)' })]);
    });

    it.each([
      [50, 'Asia/Kolkata', 'Auto (3h)'],
      [50, 'UTC', 'Auto (1h)'],
      [200, 'Asia/Kolkata', 'Auto (30m)'],
    ])(
      'should label the auto interval with at most max(100, %s) buckets in %s',
      (barTarget, timeZone, label) => {
        const autoLayer = layerWithInterval('auto');
        // 100 hours from a UTC hour: 100 hourly buckets in UTC, 101 in Asia/Kolkata.
        const instance = shallow(
          <InlineOptions
            {...defaultOptions}
            uiSettings={uiSettingsWith({
              [UI_SETTINGS.HISTOGRAM_BAR_TARGET]: barTarget,
              [UI_SETTINGS.DATEFORMAT_TZ]: timeZone,
            })}
            dateRange={{ fromDate: '2024-01-01T00:00:00.000Z', toDate: '2024-01-05T04:00:00.000Z' }}
            layer={autoLayer}
            paramEditorUpdater={jest.fn()}
            columnId="col1"
            currentColumn={autoLayer.columns.col1 as DateHistogramIndexPatternColumn}
            indexPattern={indexPattern1}
          />
        );

        expect(
          instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('selectedOptions')
        ).toEqual([expect.objectContaining({ key: 'auto', label })]);
      }
    );

    it('should allow turning off time range sync', () => {
      const thirdLayer: FormBasedLayer = {
        indexPatternId: '1',
        columnOrder: ['col1'],
        columns: {
          col1: {
            label: 'Value of timestamp',
            dataType: 'date',
            isBucketed: true,

            // Private
            operationType: 'date_histogram',
            params: {
              interval: '1h',
            },
            sourceField: 'timestamp',
          } as DateHistogramIndexPatternColumn,
        },
      };

      const updateLayerSpy = jest.fn();
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={thirdLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={thirdLayer.columns.col1 as DateHistogramIndexPatternColumn}
          indexPattern={{ ...indexPattern1, timeFieldName: undefined }}
        />
      );
      instance
        .find(EuiSwitch)
        .at(1)
        .simulate('change', {
          target: { checked: false },
        });
      expect(updateLayerSpy).toHaveBeenCalled();
      const newLayer = updateLayerSpy.mock.calls[0][0](thirdLayer);
      expect(newLayer).toHaveProperty('columns.col1.params.ignoreTimeRange', true);
    });

    it('turns off time range ignore on switching to auto interval', () => {
      const thirdLayer: FormBasedLayer = {
        indexPatternId: '1',
        columnOrder: ['col1'],
        columns: {
          col1: {
            label: 'Value of timestamp',
            dataType: 'date',
            isBucketed: true,

            // Private
            operationType: 'date_histogram',
            params: {
              interval: '1h',
              ignoreTimeRange: true,
            },
            sourceField: 'timestamp',
          } as DateHistogramIndexPatternColumn,
        },
      };

      const updateLayerSpy = jest.fn();
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={thirdLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={thirdLayer.columns.col1 as DateHistogramIndexPatternColumn}
          indexPattern={{ ...indexPattern1, timeFieldName: undefined }}
        />
      );
      (
        instance
          .find('[data-test-subj="lensDateHistogramInterval"]')
          .prop('onChange') as unknown as (v: Array<{ key: string }>) => void
      )([{ key: 'auto' }]);
      expect(updateLayerSpy).toHaveBeenCalled();
      const newLayer = updateLayerSpy.mock.calls[0][0](thirdLayer);
      expect(newLayer).toHaveProperty('columns.col1.params.ignoreTimeRange', false);
    });

    it('turns off drop partial bucket on tuning off time range ignore', () => {
      const thirdLayer: FormBasedLayer = {
        indexPatternId: '1',
        columnOrder: ['col1'],
        columns: {
          col1: {
            label: 'Value of timestamp',
            dataType: 'date',
            isBucketed: true,

            // Private
            operationType: 'date_histogram',
            params: {
              interval: '1h',
              ignoreTimeRange: true,
            },
            sourceField: 'timestamp',
          } as DateHistogramIndexPatternColumn,
        },
      };

      const updateLayerSpy = jest.fn();
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={thirdLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={thirdLayer.columns.col1 as DateHistogramIndexPatternColumn}
          indexPattern={{ ...indexPattern1, timeFieldName: 'other_timestamp' }}
        />
      );
      expect(
        instance.find('[data-test-subj="lensDropPartialIntervals"]').prop('disabled')
      ).toBeTruthy();
    });

    it('should force calendar values to 1', () => {
      const updateLayerSpy = jest.fn();
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={layer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={layer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );
      (
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('onCreateOption') as (
          s: string
        ) => void
      )('2w');
      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('isInvalid')
      ).toBeTruthy();
    });

    it('should display error if an invalid interval is specified', () => {
      const updateLayerSpy = jest.fn();
      const testLayer = layerWithInterval('4quid');
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={testLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={testLayer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );
      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('isInvalid')
      ).toBeTruthy();
    });

    it('should not display error if interval value is blank', () => {
      const updateLayerSpy = jest.fn();
      const testLayer = layerWithInterval('d');
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={testLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={testLayer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );
      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('isInvalid')
      ).toBeFalsy();
    });

    it('should display error if interval value is 0', () => {
      const updateLayerSpy = jest.fn();
      const testLayer = layerWithInterval('0d');
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={testLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={testLayer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );
      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').prop('isInvalid')
      ).toBeTruthy();
    });

    it('should update the unit', async () => {
      const updateLayerSpy = jest.fn();
      const instance = mount(
        <InlineOptions
          {...defaultOptions}
          layer={layer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={layer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );
      act(() => {
        (
          instance
            .find('[data-test-subj="lensDateHistogramInterval"]')
            .at(0)
            .prop('onCreateOption') as (s: string) => void
        )('42d');
      });
      expect(updateLayerSpy.mock.calls[0][0](layer)).toEqual(layerWithInterval('42d'));
    });

    it('should update the value', () => {
      const updateLayerSpy = jest.fn();
      const testLayer = layerWithInterval('42d');

      const instance = mount(
        <InlineOptions
          {...defaultOptions}
          layer={testLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={testLayer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );
      act(() =>
        (
          instance
            .find('[data-test-subj="lensDateHistogramInterval"]')
            .at(0)
            .prop('onCreateOption') as (s: string) => void
        )('9d')
      );
      expect(updateLayerSpy.mock.calls[0][0](layer)).toEqual(layerWithInterval('9d'));
    });

    it('syncs the local interval input when the current column interval changes externally', () => {
      const updateLayerSpy = jest.fn();
      const testLayer = layerWithInterval('42d');
      const nextLayer = layerWithInterval('1d');

      const instance = mount(
        <InlineOptions
          {...defaultOptions}
          layer={testLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={testLayer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );

      act(() => {
        instance.setProps({
          layer: nextLayer,
          currentColumn: nextLayer.columns.col1 as DateHistogramIndexPatternColumn,
        });
      });
      instance.update();

      expect(updateLayerSpy).not.toHaveBeenCalled();
      expect(
        instance.find('[data-test-subj="lensDateHistogramInterval"]').at(0).prop('selectedOptions')
      ).toEqual([expect.objectContaining({ key: '1d' })]);
    });

    it('does not normalize shorthand calendar intervals on mount', () => {
      const updateLayerSpy = jest.fn();
      const testLayer = layerWithInterval('M');

      mount(
        <InlineOptions
          {...defaultOptions}
          layer={testLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={testLayer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );

      expect(updateLayerSpy).not.toHaveBeenCalled();
    });

    it('does not re-commit equivalent shorthand intervals', () => {
      const updateLayerSpy = jest.fn();
      const testLayer = layerWithInterval('1w');

      const instance = mount(
        <InlineOptions
          {...defaultOptions}
          layer={testLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={testLayer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );

      act(() => {
        (
          instance
            .find('[data-test-subj="lensDateHistogramInterval"]')
            .at(0)
            .prop('onCreateOption') as (s: string) => void
        )('w');
      });
      instance.update();

      expect(updateLayerSpy).not.toHaveBeenCalled();
    });

    it('toggles include empty rows against the latest layer state', () => {
      const updateLayerSpy = jest.fn();
      const staleLayer = {
        indexPatternId: '1',
        columnOrder: ['col1'],
        columns: {
          col1: {
            ...(layer.columns.col1 as DateHistogramIndexPatternColumn),
            params: {
              interval: 'w',
              includeEmptyRows: true,
            },
          } as DateHistogramIndexPatternColumn,
        },
      } as FormBasedLayer;
      const currentColumn = {
        ...(staleLayer.columns.col1 as DateHistogramIndexPatternColumn),
        params: {
          ...(staleLayer.columns.col1 as DateHistogramIndexPatternColumn).params,
          interval: '1w',
        },
      } as DateHistogramIndexPatternColumn;

      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={staleLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={currentColumn}
        />
      );

      instance.find('[data-test-subj="indexPattern-include-empty-rows"]').simulate('change');

      expect(updateLayerSpy).toHaveBeenCalled();

      const latestLayer = {
        indexPatternId: '1',
        columnOrder: ['col1'],
        columns: {
          col1: {
            ...(layer.columns.col1 as DateHistogramIndexPatternColumn),
            params: {
              interval: '1w',
              includeEmptyRows: true,
            },
          } as DateHistogramIndexPatternColumn,
        },
      } as FormBasedLayer;

      const newLayer = updateLayerSpy.mock.calls[0][0](latestLayer);
      expect(newLayer).toHaveProperty('columns.col1.params.interval', '1w');
      expect(newLayer).toHaveProperty('columns.col1.params.includeEmptyRows', false);
    });

    it('should not render options if they are restricted', () => {
      const updateLayerSpy = jest.fn();

      const indexPattern = {
        ...indexPattern1,
        fields: [
          {
            ...indexPattern1.fields[0],
            aggregationRestrictions: {
              date_histogram: {
                agg: 'date_histogram',
                time_zone: 'UTC',
                calendar_interval: '1h',
              },
            },
          },
        ],
        getFieldByName: getFieldByNameFactory([
          {
            ...indexPattern1.fields[0],
            aggregationRestrictions: {
              date_histogram: {
                agg: 'date_histogram',
                time_zone: 'UTC',
                calendar_interval: '1h',
              },
            },
          },
        ]),
        getFormatterForField: () => ({ convertToText: (v: unknown) => v }),
      };

      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={layer}
          indexPattern={indexPattern}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={layer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );

      expect(instance.find('[data-test-subj="lensDateHistogramInterval"]').exists()).toBeFalsy();
    });

    it('should allow the drop of partial buckets', () => {
      const thirdLayer: FormBasedLayer = {
        indexPatternId: '1',
        columnOrder: ['col1'],
        columns: {
          col1: {
            label: 'Value of timestamp',
            dataType: 'date',
            isBucketed: true,

            // Private
            operationType: 'date_histogram',
            params: {
              interval: 'auto',
            },
            sourceField: 'timestamp',
          } as DateHistogramIndexPatternColumn,
        },
      };

      const updateLayerSpy = jest.fn();
      const instance = shallow(
        <InlineOptions
          {...defaultOptions}
          layer={thirdLayer}
          paramEditorUpdater={updateLayerSpy}
          columnId="col1"
          currentColumn={thirdLayer.columns.col1 as DateHistogramIndexPatternColumn}
        />
      );
      instance.find('[data-test-subj="lensDropPartialIntervals"]').simulate('change', {
        target: { checked: true },
      });
      expect(updateLayerSpy).toHaveBeenCalled();
      const newLayer = updateLayerSpy.mock.calls[0][0](layer);
      expect(newLayer).toHaveProperty('columns.col1.params.dropPartials', true);
    });
  });

  describe('getDefaultLabel', () => {
    it('should not throw when the source field is not located', () => {
      expect(
        dateHistogramOperation.getDefaultLabel(
          {
            label: '',
            dataType: 'date',
            isBucketed: true,
            operationType: 'date_histogram',
            sourceField: 'missing',
            params: { interval: 'auto' },
          },
          {
            col1: {
              label: '',
              dataType: 'date',
              isBucketed: true,
              operationType: 'date_histogram',
              sourceField: 'missing',
              params: { interval: 'auto' },
            } as DateHistogramIndexPatternColumn,
          },
          indexPattern1
        )
      ).toEqual('Missing field');
    });
  });
});
