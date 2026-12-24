/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBasicTable } from '@elastic/eui';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { ThreeWayDiffConflict } from '../../../../../../common/api/detection_engine';
import { getRulesSchemaMock } from '../../../../../../common/api/detection_engine/model/rule_schema/rule_response_schema.mock';
import type { RuleUpgradeState } from '../../../../rule_management/model/prebuilt_rule_upgrade';
import { TestProviders } from '../../../../../common/mock';
import { usePrebuiltRulesUpgrade } from '../../../../rule_management/hooks/use_prebuilt_rules_upgrade';
import { usePrebuiltRulesStatus } from '../../../../rule_management/logic/prebuilt_rules/use_prebuilt_rules_status';
import { usePrebuiltRulesCustomizationStatus } from '../../../../rule_management/logic/prebuilt_rules/use_prebuilt_rules_customization_status';
import {
  UpgradePrebuiltRulesTableContextProvider,
  useUpgradePrebuiltRulesTableContext,
} from './upgrade_prebuilt_rules_table_context';
import { UpgradePrebuiltRulesTableFilters } from './upgrade_prebuilt_rules_table_filters';
import { useUpgradePrebuiltRulesTableColumns } from './use_upgrade_prebuilt_rules_table_columns';

jest.mock('../../../../rule_management/hooks/use_prebuilt_rules_upgrade');
jest.mock('../../../../rule_management/logic/prebuilt_rules/use_prebuilt_rules_status');
jest.mock(
  '../../../../rule_management/logic/prebuilt_rules/use_prebuilt_rules_customization_status'
);
jest.mock('../../../../../common/components/user_privileges');
jest.mock('../../../../../common/lib/kibana');

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <TestProviders>
    <UpgradePrebuiltRulesTableContextProvider>{children}</UpgradePrebuiltRulesTableContextProvider>
  </TestProviders>
);

const rows: RuleUpgradeState[] = [true, false].map((enabled) => ({
  id: String(enabled),
  rule_id: String(enabled),
  version: 2,
  revision: 0,
  current_rule: { ...getRulesSchemaMock(), enabled, name: `Installed ${enabled}` },
  target_rule: { ...getRulesSchemaMock(), enabled: !enabled },
  diff: {
    num_fields_with_updates: 0,
    num_fields_with_conflicts: 0,
    num_fields_with_non_solvable_conflicts: 0,
    fields: {},
  },
  has_base_version: true,
  conflict: ThreeWayDiffConflict.NONE,
  fieldsUpgradeState: {},
  hasUnresolvedConflicts: false,
  hasNonSolvableUnresolvedConflicts: false,
}));

const StatusTable = () => {
  const columns = useUpgradePrebuiltRulesTableColumns();
  return <EuiBasicTable tableCaption="Rule updates" items={rows} columns={columns} />;
};

const FilterHarness = () => {
  const { state, actions } = useUpgradePrebuiltRulesTableContext();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          actions.setPagination({ page: 3, perPage: 1 });
          actions.setFilterOptions({ tags: ['keep'] });
        }}
      >
        {'Later page'}
      </button>
      <output>
        {JSON.stringify({
          filters: state.filterOptions,
          page: state.pagination.page,
          perPage: state.pagination.perPage,
        })}
      </output>
      <UpgradePrebuiltRulesTableFilters />
    </>
  );
};

describe('Rule Updates installed status', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(usePrebuiltRulesStatus)
      .mockReturnValue({} as ReturnType<typeof usePrebuiltRulesStatus>);
    jest
      .mocked(usePrebuiltRulesCustomizationStatus)
      .mockReturnValue({ isRulesCustomizationEnabled: false });
    jest.mocked(usePrebuiltRulesUpgrade).mockReturnValue({
      ruleUpgradeStates: rows,
      loadingRules: [],
      upgradeReviewResponse: {
        total: 7,
        page: 1,
        per_page: 20,
        rules: [],
        stats: {
          tags: [],
          num_rules_to_upgrade_total: 7,
          num_rules_with_conflicts: 0,
          num_rules_with_non_solvable_conflicts: 0,
        },
      },
      aiSearchError: undefined,
      isFetched: true,
      isLoading: false,
      isFetching: false,
      isRefetching: false,
      isInitializingPrebuiltRulesPackage: false,
      lastUpdated: 0,
      rulePreviewFlyout: null,
      confirmLegacyMlJobsUpgradeModal: null,
      upgradeConflictsModal: null,
      openRulePreview: jest.fn(),
      reFetchRules: jest.fn(),
      upgradeRules: jest.fn(),
      upgradeAllRules: jest.fn(),
      upgradeRulesToTarget: jest.fn(),
      upgradeAllRulesToTarget: jest.fn(),
      getSelectedRulesCustomizationCounts: jest.fn(),
      fetchAllRulesCustomizationCounts: jest.fn(),
    });
  });

  it('shows read-only installed status immediately after the rule name, not the target status', () => {
    render(<StatusTable />, { wrapper });
    const headers = screen.getAllByRole('columnheader');
    expect(headers[1]).toHaveTextContent('State');
    const tableRows = screen.getAllByRole('row').slice(1);
    expect(within(tableRows[0]).getAllByRole('cell')[1]).toHaveTextContent('Enabled');
    expect(within(tableRows[1]).getAllByRole('cell')[1]).toHaveTextContent('Disabled');
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('defaults to all and toggles enabled, disabled and all without losing other filters or page size', () => {
    render(<FilterHarness />, { wrapper });
    const enabled = screen.getByRole('button', { name: 'Enabled rules' });
    const disabled = screen.getByRole('button', { name: 'Disabled rules' });
    expect(enabled).toHaveAttribute('aria-pressed', 'false');
    expect(disabled).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Later page' }));
    fireEvent.click(enabled);
    expect(screen.getByRole('status')).toHaveTextContent(
      '{"filters":{"tags":["keep"],"enabled":true},"page":1,"perPage":1}'
    );
    fireEvent.click(disabled);
    expect(screen.getByRole('status')).toHaveTextContent(
      '{"filters":{"tags":["keep"],"enabled":false},"page":1,"perPage":1}'
    );
    fireEvent.click(disabled);
    expect(screen.getByRole('status')).toHaveTextContent(
      '{"filters":{"tags":["keep"]},"page":1,"perPage":1}'
    );
  });

  it.each(['asc', 'desc'] as const)(
    'forwards status sort %s and pagination to the full-dataset query',
    (order) => {
      const { result } = renderHook(() => useUpgradePrebuiltRulesTableContext(), { wrapper });
      expect(usePrebuiltRulesUpgrade).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sort: { field: 'updated_at', order: 'asc' },
          filterOptions: expect.objectContaining({ enabled: undefined }),
        })
      );
      act(() => {
        result.current.actions.setSortingOptions({ field: 'current_rule.enabled', order });
        result.current.actions.setPagination({ page: 2, perPage: 1 });
      });
      expect(usePrebuiltRulesUpgrade).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sort: { field: 'enabled', order },
          pagination: { page: 2, perPage: 1 },
        })
      );
      expect(result.current.state.pagination.total).toBe(7);
    }
  );
});
