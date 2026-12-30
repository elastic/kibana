/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildDataTableRecord } from '@kbn/discover-utils';
import type { EsHitRecord } from '@kbn/discover-utils';
import { TABLE_TAB_CONTENT_TEST_ID, TABLE_TAB_SEARCH_INPUT_TEST_ID } from './test_ids';
import {
  TABLE_TAB_SETTING_BUTTON_TEST_ID,
  TABLE_TAB_SETTING_HIDE_ALERT_FIELDS_TEST_ID,
  TABLE_TAB_SETTING_HIDE_EMPTY_FIELDS_TEST_ID,
  TABLE_TAB_SETTING_HIGHLIGHTED_FIELDS_ONLY_TEST_ID,
} from '../../../shared/components/test_ids';
import { TableId, tableDefaults } from '@kbn/securitysolution-data-table';
import { TableTab } from './table_tab';
import { noopCellActionRenderer } from '../../../shared/components/cell_actions';
import { useDeepEqualSelector } from '../../../../common/hooks/use_selector';
import { useRuleWithFallback } from '../../../../detection_engine/rule_management/logic/use_rule_with_fallback';
import { useHighlightedFields } from '../hooks/use_highlighted_fields';
import { FLYOUT_STORAGE_KEYS } from '../constants/local_storage';
import { TimelineId } from '../../../../../common/types/timeline';
import { timelineDefaults } from '../../../../timelines/store/defaults';
import type { ColumnsProvider } from '../utils/table_tab_columns';
import { FLYOUT_TYPE } from '../../../../common/lib/telemetry';

const FIELD_NAME_ICON_TEST_ID = 'tableFieldNameIcon';

const mockGet = jest.fn();
const mockSet = jest.fn();

jest.mock('../../../../common/lib/kibana', () => {
  const original = jest.requireActual('../../../../common/lib/kibana');
  return {
    ...original,
    useKibana: () => ({
      services: {
        storage: { get: mockGet, set: mockSet },
      },
    }),
    useUiSetting: () => false,
  };
});

jest.mock('../../../../data_view_manager/hooks/use_browser_fields', () => ({
  useBrowserFields: () => ({}),
}));

jest.mock('../../../../data_view_manager/hooks/use_security_default_data_view', () => ({
  useSecurityDefaultDataView: () => undefined,
}));

jest.mock('../../../../data_view_manager/hooks/use_data_view', () => ({
  useDataView: () => ({ dataView: {}, status: 'ready' }),
}));

jest.mock('../../../../detection_engine/rule_management/logic/use_rule_with_fallback', () => ({
  useRuleWithFallback: jest.fn(() => ({ rule: undefined })),
}));

jest.mock('@kbn/entity-store/public', () => ({
  FF_ENABLE_ENTITY_STORE_V2: 'securitySolution:enableEntityStoreV2',
  useEntityStoreEuidApi: () => null,
}));

jest.mock('../../../shared/hooks/use_entity_from_store', () => ({
  useEntityFromStore: () => ({
    entity: null,
    entityRecord: null,
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  }),
}));

jest.mock('../../../../common/hooks/use_selector', () => ({
  useDeepEqualSelector: jest.fn(() => []),
}));

jest.mock('../hooks/use_highlighted_fields', () => ({
  useHighlightedFields: jest.fn(() => ({})),
}));

const mockGetTableTabColumns = jest.fn();
jest.mock('../utils/table_tab_columns', () => ({
  getTableTabColumns: (args: unknown) => {
    mockGetTableTabColumns(args);
    const ReactLib = jest.requireActual('react');
    return [
      {
        field: 'field',
        name: 'Field',
        render: (field: string) =>
          ReactLib.createElement(
            'span',
            null,
            ReactLib.createElement('span', { 'data-test-subj': FIELD_NAME_ICON_TEST_ID }),
            field
          ),
      },
      {
        field: 'values',
        name: 'Value',
        render: (values: string[] | string) =>
          ReactLib.createElement('span', null, Array.isArray(values) ? values.join(', ') : values),
      },
    ];
  },
}));

// An alert document so the "hide alert fields" setting is available. `fields` is populated (as it
// is on real hits) because the table derives its rows from the ES `fields` via
// `getTimelineFieldsDataFromHit`.
const hit = buildDataTableRecord({
  _id: 'test-id',
  _index: 'test-index',
  fields: {
    'event.kind': ['signal'],
    'kibana.alert.workflow_status': ['open'],
  },
  _source: {
    event: { kind: 'signal' },
    kibana: { alert: { workflow_status: 'open' } },
  },
} as EsHitRecord);

type ColumnsProviderArgs = Parameters<ColumnsProvider>[0];
const lastColumnsArgs = (): ColumnsProviderArgs => {
  const { calls } = mockGetTableTabColumns.mock;
  return calls[calls.length - 1][0];
};
const lastStoredState = () => {
  const { calls } = mockSet.mock;
  return calls[calls.length - 1][1];
};

describe('<TableTab />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockReturnValue(undefined);
    (useDeepEqualSelector as jest.Mock).mockImplementation(() => []);
    (useRuleWithFallback as jest.Mock).mockReturnValue({ rule: undefined });
    (useHighlightedFields as jest.Mock).mockReturnValue({});
  });

  it('should render table component', () => {
    const { getByTestId } = render(
      <TableTab
        hit={hit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    expect(getByTestId(TABLE_TAB_CONTENT_TEST_ID)).toBeInTheDocument();
    expect(getByTestId(TABLE_TAB_SETTING_BUTTON_TEST_ID)).toBeInTheDocument();
  });

  it('should render the column headers and a field/value pair', () => {
    const { getAllByTestId, getByText } = render(
      <TableTab
        hit={hit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    expect(getByText('Field')).toBeInTheDocument();
    expect(getByText('Value')).toBeInTheDocument();
    expect(getByText('kibana.alert.workflow_status')).toBeInTheDocument();
    expect(getByText('open')).toBeInTheDocument();
    expect(getAllByTestId(FIELD_NAME_ICON_TEST_ID).length).toBeGreaterThan(0);
  });

  it('should filter the table correctly', async () => {
    const { getByTestId, queryByText } = render(
      <TableTab
        hit={hit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    await userEvent.type(getByTestId(TABLE_TAB_SEARCH_INPUT_TEST_ID), 'nomatch');
    expect(queryByText('kibana.alert.workflow_status')).not.toBeInTheDocument();
    expect(queryByText('open')).not.toBeInTheDocument();
  });

  it('should fetch the table state from local storage', async () => {
    mockGet.mockReturnValue({
      pinnedFields: [],
      showHighlightedFields: true,
      hideEmptyFields: false,
      hideAlertFields: true,
    });

    const { getByTestId } = render(
      <TableTab
        hit={hit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    const settingsButton = getByTestId(TABLE_TAB_SETTING_BUTTON_TEST_ID).querySelector('button');
    expect(settingsButton).not.toBeNull();
    await act(async () => {
      await userEvent.click(settingsButton as HTMLButtonElement);
    });

    expect(screen.getByTestId(TABLE_TAB_SETTING_HIGHLIGHTED_FIELDS_ONLY_TEST_ID)).toBeChecked();
    expect(screen.getByTestId(TABLE_TAB_SETTING_HIDE_EMPTY_FIELDS_TEST_ID)).not.toBeChecked();
    expect(screen.getByTestId(TABLE_TAB_SETTING_HIDE_ALERT_FIELDS_TEST_ID)).toBeChecked();
  });

  it('should default and persist the table state when nothing is stored', () => {
    render(
      <TableTab
        hit={hit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    expect(mockGet).toHaveBeenCalledWith(FLYOUT_STORAGE_KEYS.TABLE_TAB_STATE);
    expect(mockSet).toHaveBeenCalledWith(FLYOUT_STORAGE_KEYS.TABLE_TAB_STATE, {
      pinnedFields: [],
      showHighlightedFields: false,
      hideEmptyFields: false,
      hideAlertFields: false,
    });
  });

  it('should pin and unpin fields and persist the result', () => {
    mockGet.mockReturnValue({
      pinnedFields: ['host.name'],
      showHighlightedFields: false,
      hideEmptyFields: true,
      hideAlertFields: false,
    });
    render(
      <TableTab
        hit={hit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    act(() => {
      lastColumnsArgs().onTogglePinned('kibana.alert.workflow_status', 'pin');
    });
    expect(lastStoredState()).toEqual({
      pinnedFields: ['host.name', 'kibana.alert.workflow_status'],
      showHighlightedFields: false,
      hideEmptyFields: true,
      hideAlertFields: false,
    });

    act(() => {
      lastColumnsArgs().onTogglePinned('host.name', 'unpin');
    });
    expect(lastStoredState()).toEqual(
      expect.objectContaining({ pinnedFields: ['kibana.alert.workflow_status'] })
    );
  });

  it('should look up the rule from the alert rule uuid and pass its investigation fields', () => {
    (useRuleWithFallback as jest.Mock).mockReturnValue({
      rule: { investigation_fields: { field_names: ['user.name'] } },
    });
    const alertHit = buildDataTableRecord({
      _id: 'alert-id',
      _index: 'test-index',
      fields: { 'event.kind': ['signal'], 'kibana.alert.rule.uuid': ['rule-uuid'] },
    } as EsHitRecord);

    render(
      <TableTab
        hit={alertHit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    expect(useRuleWithFallback).toHaveBeenCalledWith('rule-uuid');
    expect(useHighlightedFields).toHaveBeenCalledWith({
      hit: alertHit,
      investigationFields: ['user.name'],
    });
    expect(lastColumnsArgs()).toEqual(
      expect.objectContaining({ ruleId: 'rule-uuid', eventId: alertHit.id, scopeId: '' })
    );
  });

  it('should look up the rule from the legacy signal rule id for non-alert documents', () => {
    const eventHit = buildDataTableRecord({
      _id: 'event-id',
      _index: 'test-index',
      fields: { 'event.kind': ['event'], 'signal.rule.id': ['legacy-rule-id'] },
    } as EsHitRecord);

    render(
      <TableTab
        hit={eventHit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    expect(useRuleWithFallback).toHaveBeenCalledWith('legacy-rule-id');
    expect(useHighlightedFields).toHaveBeenCalledWith({ hit: eventHit, investigationFields: [] });
  });

  it('should highlight the rows of highlighted fields only', () => {
    (useHighlightedFields as jest.Mock).mockReturnValue({
      'kibana.alert.workflow_status': { values: ['open'] },
    });
    const { getByTestId } = render(
      <TableTab
        hit={hit}
        renderCellActions={noopCellActionRenderer}
        flyoutType={FLYOUT_TYPE.DOCUMENT}
      />
    );

    expect(
      getByTestId('flyout-table-row-kibana.alert.workflow_status').style.backgroundColor
    ).not.toBe('');
    expect(getByTestId('flyout-table-row-event.kind').style.backgroundColor).toBe('');
  });

  describe('column headers and link values', () => {
    const linkHit = buildDataTableRecord({
      _id: 'test-id',
      _index: 'test-index',
      fields: { 'host.name': ['my-host'], 'host.id': ['host-id-1'] },
    } as EsHitRecord);
    const columns = [{ id: 'host.name', linkField: 'host.id' }, { id: 'user.name' }];

    const renderWithState = (scopeId: string, state: unknown) => {
      let selected: unknown;
      (useDeepEqualSelector as jest.Mock).mockImplementation((selector) => {
        selected = selector(state);
        return selected;
      });
      render(
        <TableTab
          hit={linkHit}
          scopeId={scopeId}
          renderCellActions={noopCellActionRenderer}
          flyoutType={FLYOUT_TYPE.DOCUMENT}
        />
      );
      return () => selected;
    };

    it('should read the column headers of a timeline scope', () => {
      const selected = renderWithState(TimelineId.active, {
        timeline: { timelineById: { [TimelineId.active]: { columns } } },
      });

      expect(selected()).toEqual(columns);
      const { getLinkValue } = lastColumnsArgs();
      expect(getLinkValue('host.name')).toBe('host-id-1');
      expect(getLinkValue('user.name')).toBeNull();
      expect(getLinkValue('unknown.field')).toBeNull();
    });

    it('should read the column headers of a data table scope', () => {
      const selected = renderWithState(TableId.alertsOnAlertsPage, {
        dataTable: { tableById: { [TableId.alertsOnAlertsPage]: { columns } } },
      });

      expect(selected()).toEqual(columns);
      expect(lastColumnsArgs().getLinkValue('host.name')).toBe('host-id-1');
    });

    it('should fall back to the timeline defaults for a timeline that is not in the store', () => {
      const selected = renderWithState(TimelineId.active, { timeline: { timelineById: {} } });
      expect(selected()).toEqual(timelineDefaults.columns);
    });

    it('should fall back to the table defaults for an unknown scope', () => {
      const selected = renderWithState('unknown-scope', {});
      expect(selected()).toEqual(tableDefaults.columns);
    });

    it('should return null when the link field has no value on the document', () => {
      renderWithState(TimelineId.active, {
        timeline: {
          timelineById: { [TimelineId.active]: { columns: [{ id: 'a', linkField: 'missing' }] } },
        },
      });
      expect(lastColumnsArgs().getLinkValue('a')).toBeNull();
    });
  });
});
