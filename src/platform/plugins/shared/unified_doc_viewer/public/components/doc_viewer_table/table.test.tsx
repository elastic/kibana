/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from '@elastic/eui/es/test/rtl';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { buildDataTableRecord, KBN_DATA_GRID_ENABLED_FEATURE_FLAG_KEY } from '@kbn/discover-utils';
import { EsqlSource } from '@kbn/data-source';
import { createStubDataView } from '@kbn/data-views-plugin/common/data_view.stub';
import { Storage } from '@kbn/kibana-utils-browser';
import { generateEsHits } from '@kbn/discover-utils/src/__mocks__';
import { mockDataGridLayout } from '@kbn/discover-data-grid/mocks';
import { DocViewerTable, SHOW_ONLY_SELECTED_FIELDS, HIDE_NULL_VALUES } from './table';
import { LOCAL_STORAGE_KEY_SELECTED_FIELD_TYPES } from './table_filters';
import { mockUnifiedDocViewerServices } from '../../__mocks__';
import { setUnifiedDocViewerServices } from '../../plugin';
import { userEvent, type UserEvent } from '@testing-library/user-event';

const storage = new Storage(window.localStorage);

setUnifiedDocViewerServices(mockUnifiedDocViewerServices);

const dataView = createStubDataView({
  spec: {
    id: 'test',
    title: 'test',
    timeFieldName: '@timestamp',
    fields: {
      '@timestamp': {
        name: '@timestamp',
        type: 'date',
        esTypes: ['date'],
        aggregatable: true,
        searchable: true,
        count: 30,
        readFromDocValues: true,
        scripted: false,
        isMapped: true,
      },
      bytes: {
        name: 'bytes',
        type: 'number',
        esTypes: ['long'],
        aggregatable: true,
        searchable: true,
        count: 10,
        readFromDocValues: true,
        scripted: false,
        isMapped: true,
      },
      'extension.keyword': {
        name: 'extension.keyword',
        type: 'string',
        esTypes: ['keyword'],
        aggregatable: true,
        searchable: true,
        count: 0,
        readFromDocValues: true,
        scripted: false,
        subType: {
          multi: {
            parent: 'extension',
          },
        },
        isMapped: true,
      },
      _id: {
        name: '_id',
        type: 'string',
        esTypes: ['_id'],
        aggregatable: false,
        searchable: true,
        readFromDocValues: true,
        isMapped: true,
      },
    },
  },
});
const hit = buildDataTableRecord(generateEsHits(dataView, 1)[0], dataView);

const { featureFlags } = mockUnifiedDocViewerServices.core;

const setKbnDataGridEnabled = (isEnabled: boolean) => {
  jest
    .mocked(featureFlags.useBooleanValue)
    .mockImplementation((flagName, fallback) =>
      flagName === KBN_DATA_GRID_ENABLED_FEATURE_FLAG_KEY ? isEnabled : fallback
    );
};

const resetFeatureFlags = () => {
  jest.mocked(featureFlags.useBooleanValue).mockImplementation((_, fallback) => fallback);
};

const mockDataGridLayoutInEachTest = () => {
  let restoreLayout: () => void;

  beforeEach(() => {
    restoreLayout = mockDataGridLayout();
  });

  afterEach(() => {
    restoreLayout();
  });
};

const setupComponent = (props: Partial<React.ComponentProps<typeof DocViewerTable>> = {}) => {
  const user = userEvent.setup();

  render(
    <IntlProvider locale="en">
      <DocViewerTable dataView={dataView} hit={hit} columns={[]} {...props} />
    </IntlProvider>
  );

  return { user };
};

describe('DocViewerTable', () => {
  afterEach(() => {
    storage.clear();
  });

  describe('table cells', () => {
    mockDataGridLayoutInEachTest();

    it('should render cells', async () => {
      setupComponent();

      expect(screen.getByText('@timestamp')).toBeInTheDocument();
      expect(screen.getByText(hit.flattened['@timestamp'] as string)).toBeInTheDocument();
      expect(screen.getByText('bytes')).toBeInTheDocument();
      expect(screen.getByText(hit.flattened.bytes as string)).toBeInTheDocument();
      expect(screen.getByText('extension.keyword')).toBeInTheDocument();
      expect(screen.getByText(hit.flattened['extension.keyword'] as string)).toBeInTheDocument();
    });
  });

  describe('search', () => {
    mockDataGridLayoutInEachTest();

    beforeEach(() => {
      storage.clear();
    });

    it('should find by field name', async () => {
      const { user } = setupComponent();

      expect(screen.getByText('@timestamp')).toBeInTheDocument();
      expect(screen.getByText('bytes')).toBeInTheDocument();
      expect(screen.getByText('extension.keyword')).toBeInTheDocument();

      await user.click(screen.getByTestId('unifiedDocViewerFieldsSearchInput'));
      await user.paste('bytes');

      expect(screen.queryByText('@timestamp')).toBeNull();
      expect(screen.queryByText('bytes')).toBeInTheDocument();
      expect(screen.queryByText('extension.keyword')).toBeNull();
    });

    it('should find by field value', async () => {
      const { user } = setupComponent();

      expect(screen.getByText('@timestamp')).toBeInTheDocument();
      expect(screen.getByText('bytes')).toBeInTheDocument();
      expect(screen.getByText('extension.keyword')).toBeInTheDocument();

      await user.click(screen.getByTestId('unifiedDocViewerFieldsSearchInput'));
      await user.paste(String(hit.flattened['extension.keyword']));

      expect(screen.queryByText('@timestamp')).toBeNull();
      expect(screen.queryByText('bytes')).toBeNull();
      expect(screen.queryByText('extension.keyword')).toBeInTheDocument();
    });
  });

  describe('switch - show only selected fields', () => {
    mockDataGridLayoutInEachTest();

    describe('when there is a filter function', () => {
      it('should disable the switch if columns is empty', async () => {
        setupComponent({ filter: jest.fn() });

        expect(screen.getByTestId('unifiedDocViewerShowOnlySelectedFieldsSwitch')).toBeDisabled();
        expect(screen.getByText('@timestamp')).toBeInTheDocument();
        expect(screen.getByText('bytes')).toBeInTheDocument();
        expect(screen.getByText('extension.keyword')).toBeInTheDocument();
      });

      it('should disable the switch even if it was previously switched on', async () => {
        storage.set(SHOW_ONLY_SELECTED_FIELDS, true);

        setupComponent({ filter: jest.fn() });

        expect(screen.getByTestId('unifiedDocViewerShowOnlySelectedFieldsSwitch')).toBeDisabled();
        expect(screen.getByText('@timestamp')).toBeInTheDocument();
        expect(screen.getByText('bytes')).toBeInTheDocument();
        expect(screen.getByText('extension.keyword')).toBeInTheDocument();
      });

      it('should show only selected fields if it was previously switched on', async () => {
        storage.set(SHOW_ONLY_SELECTED_FIELDS, true);

        setupComponent({ columns: ['extension.keyword'], filter: jest.fn() });

        expect(screen.getByTestId('unifiedDocViewerShowOnlySelectedFieldsSwitch')).toBeEnabled();
        expect(screen.getByText('@timestamp')).toBeInTheDocument();
        expect(screen.queryByText('bytes')).toBeNull();
        expect(screen.getByText('extension.keyword')).toBeInTheDocument();
      });

      it('should allow toggling the switch', async () => {
        const { user } = setupComponent({ columns: ['bytes'], filter: jest.fn() });

        const showOnlySelectedFieldsSwitch = screen.getByTestId(
          'unifiedDocViewerShowOnlySelectedFieldsSwitch'
        );

        expect(showOnlySelectedFieldsSwitch).toBeEnabled();
        expect(showOnlySelectedFieldsSwitch).toHaveValue('');
        expect(screen.getByText('@timestamp')).toBeInTheDocument();
        expect(screen.getByText('bytes')).toBeInTheDocument();
        expect(screen.getByText('extension.keyword')).toBeInTheDocument();

        await user.click(showOnlySelectedFieldsSwitch);

        expect(screen.getByText('@timestamp')).toBeInTheDocument();
        expect(screen.getByText('bytes')).toBeInTheDocument();
        expect(screen.queryByText('extension.keyword')).toBeNull();
        expect(storage.get(SHOW_ONLY_SELECTED_FIELDS)).toBe(true);

        await user.click(showOnlySelectedFieldsSwitch);

        expect(screen.getByText('@timestamp')).toBeInTheDocument();
        expect(screen.getByText('bytes')).toBeInTheDocument();
        expect(screen.getByText('extension.keyword')).toBeInTheDocument();
        expect(storage.get(SHOW_ONLY_SELECTED_FIELDS)).toBe(false);
      });

      it('should show multiple selected columns plus timestamp when switch is on', async () => {
        storage.set(SHOW_ONLY_SELECTED_FIELDS, true);

        setupComponent({ columns: ['bytes', 'extension.keyword'], filter: jest.fn() });

        expect(screen.getByText('@timestamp')).toBeInTheDocument();
        expect(screen.getByText('bytes')).toBeInTheDocument();
        expect(screen.getByText('extension.keyword')).toBeInTheDocument();

        const fieldOrder = Array.from(document.querySelectorAll('.kbnDocViewer__fieldName')).map(
          (el) => el.textContent?.trim() ?? ''
        );
        // Only the three selected/timestamp fields should appear
        expect(fieldOrder).toEqual(
          expect.arrayContaining(['@timestamp', 'bytes', 'extension.keyword'])
        );
        expect(fieldOrder).toHaveLength(3);
      });

      it('should move pinned field to top when show only selected is on', async () => {
        storage.set(SHOW_ONLY_SELECTED_FIELDS, true);
        storage.set('discover:pinnedFields', { test: ['extension.keyword'] });

        setupComponent({ columns: ['bytes', 'extension.keyword'], filter: jest.fn() });

        const fieldOrder = Array.from(document.querySelectorAll('.kbnDocViewer__fieldName')).map(
          (el) => el.textContent?.trim() ?? ''
        );

        // Pinned field moves to the top of the visible list
        expect(fieldOrder[0]).toBe('extension.keyword');
        expect(fieldOrder).toContain('@timestamp');
        expect(fieldOrder).toContain('bytes');
      });

      it('should keep pinned field at top after toggling switch off', async () => {
        storage.set(SHOW_ONLY_SELECTED_FIELDS, true);
        storage.set('discover:pinnedFields', { test: ['bytes'] });

        const { user } = setupComponent({
          columns: ['bytes', 'extension.keyword'],
          filter: jest.fn(),
        });

        // Verify initial state: bytes is pinned and at the top
        let fieldOrder = Array.from(document.querySelectorAll('.kbnDocViewer__fieldName')).map(
          (el) => el.textContent?.trim() ?? ''
        );
        expect(fieldOrder[0]).toBe('bytes');

        // Toggle the switch OFF
        await user.click(screen.getByTestId('unifiedDocViewerShowOnlySelectedFieldsSwitch'));

        // After toggling OFF, bytes should still be first (pinned), and all fields visible
        fieldOrder = Array.from(document.querySelectorAll('.kbnDocViewer__fieldName')).map(
          (el) => el.textContent?.trim() ?? ''
        );
        expect(fieldOrder[0]).toBe('bytes');
        expect(fieldOrder).toContain('@timestamp');
        expect(fieldOrder).toContain('extension.keyword');
      });
    });

    describe('when there is no filter function', () => {
      it('should not render the switch', () => {
        setupComponent({ columns: ['bytes'] });

        expect(
          screen.queryByTestId('unifiedDocViewerShowOnlySelectedFieldsSwitch')
        ).not.toBeInTheDocument();
      });
    });
  });

  describe('switch - hide null values', () => {
    mockDataGridLayoutInEachTest();

    const dataViewWithNullableFields = createStubDataView({
      spec: {
        id: 'test-nullable',
        title: 'test-nullable',
        timeFieldName: '@timestamp',
        fields: {
          '@timestamp': {
            name: '@timestamp',
            type: 'date',
            esTypes: ['date'],
            aggregatable: true,
            searchable: true,
            count: 30,
            readFromDocValues: true,
            scripted: false,
            isMapped: true,
          },
          message: {
            name: 'message',
            type: 'string',
            esTypes: ['text'],
            aggregatable: false,
            searchable: true,
            count: 10,
            readFromDocValues: false,
            scripted: false,
            isMapped: true,
          },
          'optional.field': {
            name: 'optional.field',
            type: 'string',
            esTypes: ['keyword'],
            aggregatable: true,
            searchable: true,
            count: 0,
            readFromDocValues: true,
            scripted: false,
            isMapped: true,
          },
          'another.nullable': {
            name: 'another.nullable',
            type: 'number',
            esTypes: ['long'],
            aggregatable: true,
            searchable: true,
            count: 0,
            readFromDocValues: true,
            scripted: false,
            isMapped: true,
          },
        },
      },
    });

    const hitWithNullValues = buildDataTableRecord(
      {
        _index: 'test-nullable',
        _id: '1',
        _score: 1,
        _source: {
          '@timestamp': '2024-01-01T00:00:00.000Z',
          message: 'test message',
          'optional.field': null,
          'another.nullable': null,
        },
      },
      dataViewWithNullableFields
    );

    const setupNullableComponent = (
      props: Partial<React.ComponentProps<typeof DocViewerTable>> = {}
    ) => {
      const user = userEvent.setup();

      render(
        <IntlProvider locale="en">
          <DocViewerTable
            dataView={dataViewWithNullableFields}
            hit={hitWithNullValues}
            columns={[]}
            {...props}
          />
        </IntlProvider>
      );

      return { user };
    };

    beforeEach(() => {
      storage.clear();
    });

    it('should render the switch', () => {
      setupNullableComponent();

      expect(screen.getByTestId('unifiedDocViewerHideNullValuesSwitch')).toBeInTheDocument();
    });

    it('should show all fields including those with null values by default', () => {
      setupNullableComponent();

      expect(screen.getByText('@timestamp')).toBeInTheDocument();
      expect(screen.getByText('message')).toBeInTheDocument();
      expect(screen.getByText('optional.field')).toBeInTheDocument();
      expect(screen.getByText('another.nullable')).toBeInTheDocument();
    });

    it('should hide fields with null values when toggled on', async () => {
      const { user } = setupNullableComponent();

      expect(screen.getByText('@timestamp')).toBeInTheDocument();
      expect(screen.getByText('message')).toBeInTheDocument();
      expect(screen.getByText('optional.field')).toBeInTheDocument();
      expect(screen.getByText('another.nullable')).toBeInTheDocument();

      const hideNullValuesSwitch = screen.getByTestId('unifiedDocViewerHideNullValuesSwitch');
      await user.click(hideNullValuesSwitch);

      expect(screen.getByText('@timestamp')).toBeInTheDocument();
      expect(screen.getByText('message')).toBeInTheDocument();
      expect(screen.queryByText('optional.field')).toBeNull();
      expect(screen.queryByText('another.nullable')).toBeNull();
    });

    it('should persist state to localStorage', async () => {
      const { user } = setupNullableComponent();

      expect(storage.get(HIDE_NULL_VALUES)).toBeFalsy();

      const hideNullValuesSwitch = screen.getByTestId('unifiedDocViewerHideNullValuesSwitch');
      await user.click(hideNullValuesSwitch);

      expect(storage.get(HIDE_NULL_VALUES)).toBe(true);

      await user.click(hideNullValuesSwitch);

      expect(storage.get(HIDE_NULL_VALUES)).toBe(false);
    });

    it('should hide fields with null values if it was previously switched on', () => {
      storage.set(HIDE_NULL_VALUES, true);

      setupNullableComponent();

      expect(screen.getByText('@timestamp')).toBeInTheDocument();
      expect(screen.getByText('message')).toBeInTheDocument();
      expect(screen.queryByText('optional.field')).toBeNull();
      expect(screen.queryByText('another.nullable')).toBeNull();
    });
  });

  describe('ES|QL all-null columns', () => {
    mockDataGridLayoutInEachTest();

    const makeColumn = (name: string, isNull: boolean): EsqlSource['resultColumns'][number] => ({
      id: name,
      name,
      meta: { type: 'string' },
      isNull,
    });

    const setupEsqlComponent = async (nullColumnNames: string[]) => {
      const user = userEvent.setup();
      const dataSource = await EsqlSource.create({
        query: `FROM sparse-${nullColumnNames.join('-')}`,
        resultColumns: [
          makeColumn('message', false),
          ...nullColumnNames.map((name) => makeColumn(name, true)),
        ],
        timeFieldName: '@timestamp',
      });
      const esqlHit = buildDataTableRecord(
        { _id: '1', _index: 'sparse', message: 'hello' } as never,
        dataView
      );
      esqlHit.flattened = { message: 'hello' };

      render(
        <IntlProvider locale="en">
          <DocViewerTable
            dataView={dataView}
            dataSource={dataSource}
            hit={esqlHit}
            textBasedHits={[esqlHit]}
            columns={[]}
          />
        </IntlProvider>
      );

      return { user };
    };

    beforeEach(() => {
      storage.clear();
    });

    it('should list an all-null column that is missing from the row, and hide it when hiding null values', async () => {
      const { user } = await setupEsqlComponent(['empty.field']);

      expect(screen.getByText('message')).toBeInTheDocument();
      expect(screen.getByText('empty.field')).toBeInTheDocument();

      await user.click(screen.getByTestId('unifiedDocViewerHideNullValuesSwitch'));

      expect(screen.getByText('message')).toBeInTheDocument();
      expect(screen.queryByText('empty.field')).toBeNull();
    });

    it('should list an all-null column named like an Object.prototype property', async () => {
      const { user } = await setupEsqlComponent(['constructor']);

      expect(screen.getByText('constructor')).toBeInTheDocument();
      expect(screen.queryByText(/native code/)).toBeNull();

      await user.click(screen.getByTestId('unifiedDocViewerHideNullValuesSwitch'));

      expect(screen.queryByText('constructor')).toBeNull();
    });
  });

  describe('filter by field type', () => {
    mockDataGridLayoutInEachTest();

    it('should keep pinned fields visible even when their type is filtered out', () => {
      // Pre-seed: only "number" type selected, and "extension.keyword" (keyword) is pinned.
      // The data view id is "test" (see createStubDataView above).
      storage.set('discover:pinnedFields', { test: ['extension.keyword'] });
      storage.set(LOCAL_STORAGE_KEY_SELECTED_FIELD_TYPES, '["number"]');

      setupComponent();

      // bytes (number) passes the type filter → visible as a regular row
      expect(screen.getByText('bytes')).toBeInTheDocument();
      // extension.keyword (keyword) would be filtered out, but it is pinned →
      // the bypass at table.tsx:278 keeps it visible
      expect(screen.getByText('extension.keyword')).toBeInTheDocument();
      // @timestamp (date) fails the type filter and is not pinned → hidden
      expect(screen.queryByText('@timestamp')).toBeNull();
    });
  });

  describe.each([
    { renderer: 'EuiDataGrid', isKbnDataGridEnabled: false },
    { renderer: '@kbn/discover-data-grid', isKbnDataGridEnabled: true },
  ])('pinning with the $renderer renderer', ({ isKbnDataGridEnabled }) => {
    let restoreLayout = () => {};

    beforeEach(() => {
      setKbnDataGridEnabled(isKbnDataGridEnabled);
      // Only the @kbn/discover-data-grid renderer virtualizes its rows from the grid's layout.
      if (isKbnDataGridEnabled) {
        restoreLayout = mockDataGridLayout();
      }
    });

    afterEach(() => {
      restoreLayout();
      resetFeatureFlags();
    });

    it('should render pinning controls', () => {
      setupComponent({ columns: ['bytes'] });

      expect(screen.getByTestId('unifiedDocViewer_pinControl_bytes')).toBeInTheDocument();
      expect(screen.getByTestId('unifiedDocViewer_pinControlButton_bytes')).toBeInTheDocument();
    });

    it('should keep the field order, pinned fields first, when the document changes', () => {
      storage.set('discover:pinnedFields', { test: ['extension.keyword'] });
      const [firstHit, secondHit] = generateEsHits(dataView, 2).map((esHit) =>
        buildDataTableRecord(esHit, dataView)
      );
      const getFieldOrder = () =>
        Array.from(document.querySelectorAll('.kbnDocViewer__fieldName'), (element) =>
          element.textContent?.trim()
        );
      const { rerender } = render(
        <IntlProvider locale="en">
          <DocViewerTable dataView={dataView} hit={firstHit} columns={[]} />
        </IntlProvider>
      );
      const fieldOrder = getFieldOrder();

      rerender(
        <IntlProvider locale="en">
          <DocViewerTable dataView={dataView} hit={secondHit} columns={[]} />
        </IntlProvider>
      );

      expect(fieldOrder[0]).toBe('extension.keyword');
      expect(getFieldOrder()).toEqual(fieldOrder);
      expect(screen.getByText('extension.keyword_1')).toBeVisible();
    });

    describe.each([
      {
        from: 'Pin field',
        to: 'Unpin field',
        fieldInitialStatus: 'unpinned',
        before: () => storage.clear(),
      },
      {
        from: 'Unpin field',
        to: 'Pin field',
        fieldInitialStatus: 'pinned',
        before: () => storage.set('discover:pinnedFields', { [dataView.id!]: ['bytes'] }),
      },
    ])('when the field is $fieldInitialStatus', ({ from, to, before }) => {
      beforeEach(() => {
        before();
      });

      afterEach(() => {
        storage.clear();
      });

      describe('when the pinning control is clicked', () => {
        it('should toggle the field', async () => {
          const { user } = setupComponent({ columns: ['bytes'] });

          expect(screen.getByTestId('unifiedDocViewer_pinControlButton_bytes')).toHaveAttribute(
            'aria-label',
            from
          );

          await user.click(screen.getByTestId('unifiedDocViewer_pinControlButton_bytes'));

          expect(screen.getByTestId('unifiedDocViewer_pinControlButton_bytes')).toHaveAttribute(
            'aria-label',
            to
          );
        });

        it('should not focus the toggled field', async () => {
          const { user } = setupComponent({ columns: ['bytes'] });

          await user.click(screen.getByTestId('unifiedDocViewer_pinControlButton_bytes'));

          expect(document.activeElement).not.toBe(
            screen
              .getByTestId('unifiedDocViewer_pinControlButton_bytes')
              .closest('[role="gridcell"]')
          );
        });
      });

      describe('when the pinning control is focused and Enter is pressed', () => {
        it('should toggle the field and focus its new grid position', async () => {
          const { user } = setupComponent({ columns: ['bytes'] });
          const button = screen.getByTestId('unifiedDocViewer_pinControlButton_bytes');

          act(() => button.focus());
          await user.keyboard('{Enter}');

          expect(screen.getByTestId('unifiedDocViewer_pinControlButton_bytes')).toHaveAttribute(
            'aria-label',
            to
          );
          expect(document.activeElement).toBe(
            screen
              .getByTestId('unifiedDocViewer_pinControlButton_bytes')
              .closest('[role="gridcell"]')
          );
        });
      });
    });
  });

  describe('pin focus with the @kbn/discover-data-grid renderer', () => {
    // Enough fields that the grid mounts only some of their rows.
    const manyFieldsHit = buildDataTableRecord(
      {
        _index: 'test',
        _id: 'many-fields',
        _source: Object.fromEntries(
          Array.from({ length: 60 }, (_, index) => [
            `field_${String(index).padStart(2, '0')}`,
            `value_${index}`,
          ])
        ),
      },
      dataView
    );
    let restoreLayout: () => void;

    beforeEach(() => {
      setKbnDataGridEnabled(true);
      restoreLayout = mockDataGridLayout();
    });

    afterEach(() => {
      restoreLayout();
      resetFeatureFlags();
    });

    const getPinCell = (field: string) => {
      const cell = screen
        .getByTestId(`unifiedDocViewer_pinControlButton_${field}`)
        .closest('[role="gridcell"]');
      if (!(cell instanceof HTMLElement)) {
        throw new Error(`Expected the pin cell of ${field}.`);
      }
      return cell;
    };

    const getRowIndex = (cell: HTMLElement) =>
      cell.closest('[role="row"]')?.getAttribute('aria-rowindex');

    // Focuses the field's pin cell and toggles the field with Enter.
    const togglePinnedWithKeyboard = async (user: UserEvent, field: string) => {
      await user.click(getPinCell(field));
      await user.keyboard('{Enter}');
    };

    it('focuses the pin cell of a field pinned with the keyboard at the top, above the mounted rows, and announces it', async () => {
      const { user } = setupComponent({ hit: manyFieldsHit });
      const grid = screen.getByRole('grid', { name: 'Field values' });

      // user-event cannot scroll.
      act(() => {
        grid.scrollTop = 2000;
        fireEvent.scroll(grid);
      });
      expect(screen.queryByRole('rowheader', { name: /field_00/ })).toBeNull();
      await togglePinnedWithKeyboard(user, 'field_55');

      await waitFor(() => expect(getPinCell('field_55')).toHaveFocus());
      expect(getRowIndex(getPinCell('field_55'))).toBe('2');
      expect(screen.getByTestId('unifiedDocViewer_pinControlButton_field_55')).toHaveAttribute(
        'aria-label',
        'Unpin field'
      );
      expect(await screen.findByText('Pinned field field_55.')).toBeVisible();
    });

    it('focuses the pin cell of a field unpinned with the keyboard at its place, below the mounted rows, and announces it', async () => {
      storage.set('discover:pinnedFields', { test: ['field_59'] });
      const { user } = setupComponent({ hit: manyFieldsHit });
      const grid = screen.getByRole('grid', { name: 'Field values' });

      await togglePinnedWithKeyboard(user, 'field_59');

      await waitFor(() => expect(getPinCell('field_59')).toHaveFocus());
      expect(getRowIndex(getPinCell('field_59'))).toBe(grid.getAttribute('aria-rowcount'));
      expect(screen.getByTestId('unifiedDocViewer_pinControlButton_field_59')).toHaveAttribute(
        'aria-label',
        'Pin field'
      );
      expect(await screen.findByText('Unpinned field field_59.')).toBeVisible();
    });

    it('keeps focus at the position of a field unpinned out of the search results', async () => {
      storage.set('discover:pinnedFields', { test: ['field_05'] });
      const { user } = setupComponent({ hit: manyFieldsHit });
      await user.click(screen.getByTestId('unifiedDocViewerFieldsSearchInput'));
      // Matches the values of field_01 and field_10 to field_19. The search leaves pinned fields.
      await user.paste('value_1');

      await togglePinnedWithKeyboard(user, 'field_05');

      // The search hides the unpinned field, so the field now first takes focus.
      await waitFor(() => expect(getPinCell('field_01')).toHaveFocus());
      expect(getRowIndex(getPinCell('field_01'))).toBe('2');
      expect(screen.queryByTestId('unifiedDocViewer_pinControlButton_field_05')).toBeNull();
      expect(screen.queryByText('Could not find the requested grid row.')).toBeNull();
    });

    it('keeps focus on the pin button of a field pinned with the pointer', async () => {
      const { user } = setupComponent({ hit: manyFieldsHit });

      await user.click(screen.getByTestId('unifiedDocViewer_pinControlButton_field_03'));

      expect(getRowIndex(getPinCell('field_03'))).toBe('2');
      expect(screen.getByTestId('unifiedDocViewer_pinControlButton_field_03')).toHaveFocus();
    });
  });
});

describe('DocViewerTable grid renderer selector', () => {
  afterEach(() => {
    resetFeatureFlags();
    storage.clear();
  });

  // The EuiDataGrid renderer puts the test subject on a section that contains the grid, while the
  // @kbn/discover-data-grid renderer puts it on the grid element itself.
  const expectTestSubjectToContainGrid = () => {
    expect(
      within(screen.getByTestId('UnifiedDocViewerTableGrid')).getByRole('grid', {
        name: 'Field values',
      })
    ).toBeVisible();
  };

  it('renders the @kbn/discover-data-grid renderer by default', () => {
    setupComponent();

    expect(screen.getByTestId('UnifiedDocViewerTableGrid')).toBe(
      screen.getByRole('grid', { name: 'Field values' })
    );
  });

  it('renders the EuiDataGrid renderer when the feature flag is disabled', () => {
    setKbnDataGridEnabled(false);
    setupComponent();

    expectTestSubjectToContainGrid();
  });

  it('renders the @kbn/discover-data-grid renderer when the feature flag is enabled', () => {
    setKbnDataGridEnabled(true);
    setupComponent();

    expect(screen.getByTestId('UnifiedDocViewerTableGrid')).toBe(
      screen.getByRole('grid', { name: 'Field values' })
    );
  });
});
