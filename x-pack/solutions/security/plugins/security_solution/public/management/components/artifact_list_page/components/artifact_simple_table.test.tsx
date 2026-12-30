/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, waitFor } from '@testing-library/react';
import type { ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';
import type { Pagination } from '@elastic/eui';
import {
  type AppContextTestRender,
  createAppRootMockRenderer,
} from '../../../../common/mock/endpoint';
import { ExceptionsListItemGenerator } from '../../../../../common/endpoint/data_generators/exceptions_list_item_generator';
import { useUserPrivileges as _useUserPrivileges } from '../../../../common/components/user_privileges';
import { getEndpointAuthzInitialStateMock } from '../../../../../common/endpoint/service/authz/mocks';
import { artifactListPageLabels } from '../translations';
import { ArtifactSimpleTable, type ArtifactSimpleTableProps } from './artifact_simple_table';
import { TrustedAppsApiClient } from '../../../pages/trusted_apps/service/api_client';
import { MANAGEMENT_PAGE_SIZE_OPTIONS } from '../../../common/constants';
import {
  DISABLED_ARTIFACT_TAG,
  GLOBAL_ARTIFACT_TAG,
} from '../../../../../common/endpoint/service/artifacts';
import { buildPerPolicyTag } from '../../../../../common/endpoint/service/artifacts/utils';
import { NO_PRIVILEGE_FOR_MANAGEMENT_OF_GLOBAL_ARTIFACT_MESSAGE } from '../../../common/translations';
import type { MenuItemPropsByPolicyId } from '../../artifact_entry_card';
import { useArtifactAssignedPolicies as _useArtifactAssignedPolicies } from '../hooks/use_artifact_assigned_policies';
import {
  GLOBAL_EFFECT_SCOPE,
  POLICY_EFFECT_SCOPE,
} from '../../artifact_entry_card/components/translations';

jest.mock('../../../../common/components/user_privileges');
jest.mock('../hooks/use_artifact_assigned_policies');
const useUserPrivilegesMock = _useUserPrivileges as jest.Mock;
const useArtifactAssignedPoliciesMock = _useArtifactAssignedPolicies as jest.Mock;

describe('ArtifactSimpleTable', () => {
  const generator = new ExceptionsListItemGenerator('seed');

  let render: (
    props?: Partial<ArtifactSimpleTableProps>
  ) => ReturnType<AppContextTestRender['render']>;
  let renderResult: ReturnType<typeof render>;
  let onChange: jest.MockedFunction<ArtifactSimpleTableProps['onChange']>;
  let onAction: jest.MockedFunction<ArtifactSimpleTableProps['onAction']>;
  let item: ExceptionListItemSchema;
  let defaultProps: ArtifactSimpleTableProps;

  const pagination: Pagination = {
    pageIndex: 0,
    pageSize: 10,
    totalItemCount: 1,
    pageSizeOptions: [...MANAGEMENT_PAGE_SIZE_OPTIONS],
  };

  beforeEach(() => {
    useUserPrivilegesMock.mockReturnValue({
      endpointPrivileges: getEndpointAuthzInitialStateMock(),
    });
    useArtifactAssignedPoliciesMock.mockReturnValue({
      policies: {},
      isLoading: false,
    });

    const mockedContext = createAppRootMockRenderer();
    onChange = jest.fn();
    onAction = jest.fn();
    item = generator.generate({
      name: 'YARA rule one',
      os_types: ['windows', 'linux', 'macos'],
      updated_by: 'elastic',
      updated_at: '2025-12-05T12:51:33.000Z',
    });

    defaultProps = {
      items: [item],
      pagination,
      onChange,
      onAction,
      labels: artifactListPageLabels,
      apiClient: new TrustedAppsApiClient(mockedContext.coreStart.http),
      sortableFields: ['name', 'updated_by', 'updated_at'],
      'data-test-subj': 'testTable',
    };

    render = (props) => {
      renderResult = mockedContext.render(<ArtifactSimpleTable {...defaultProps} {...props} />);
      return renderResult;
    };
  });

  afterEach(() => {
    useUserPrivilegesMock.mockReset();
    useArtifactAssignedPoliciesMock.mockReset();
  });

  it('renders the expected columns', () => {
    render();

    const columns = renderResult.getAllByRole('columnheader');
    expect(columns.map((column) => column.textContent)).toEqual([
      'Name',
      'Policy assignment',
      'Operating systems',
      'Updated by',
      'Last updated',
      'Actions',
    ]);
  });

  it('renders the artifact name as a button', () => {
    render();

    expect(renderResult.getByRole('button', { name: 'YARA rule one' })).toBeInTheDocument();
    expect(renderResult.getByTestId('testTable-columnName')).toHaveTextContent('YARA rule one');
  });

  it('invokes onAction when the name is clicked', () => {
    render({ allowCardEditAction: false, allowCardDeleteAction: false });

    fireEvent.click(renderResult.getByTestId('testTable-columnName'));

    expect(onAction).toHaveBeenCalledWith({ type: 'view', item });
  });

  it('renders operating system badges with human-readable labels', () => {
    render();

    expect(renderResult.getByTestId('testTable-columnOs-osBadge-windows')).toHaveTextContent(
      'Windows'
    );
    expect(renderResult.getByTestId('testTable-columnOs-osBadge-linux')).toHaveTextContent('Linux');
    expect(renderResult.getByTestId('testTable-columnOs-osBadge-macos')).toHaveTextContent('Mac');
  });

  it('renders the updated by avatar and name', () => {
    render();

    expect(renderResult.getByTestId('testTable-columnUpdatedByName')).toHaveTextContent('elastic');
    expect(renderResult.getByTestId('testTable-columnUpdatedByAvatar')).toBeInTheDocument();
  });

  it('renders the last updated date in the Kibana date format', () => {
    render();

    expect(renderResult.getByTestId('testTable-columnUpdatedAt')).toHaveTextContent(
      /Dec 5, 2025 @ 12:51:33/
    );
  });

  it('does not render the enabled column by default', () => {
    render();

    expect(renderResult.queryByTestId('testTable-columnEnabled')).not.toBeInTheDocument();
  });

  it('renders the enabled column after last updated when showEnabledColumn is true', () => {
    render({ showEnabledColumn: true });

    const columns = renderResult.getAllByRole('columnheader');
    expect(columns.map((column) => column.textContent)).toEqual([
      'Name',
      'Policy assignment',
      'Operating systems',
      'Updated by',
      'Last updated',
      'Enabled',
      'Actions',
    ]);
  });

  it('renders the enabled switch on when the artifact has no disabled tag', () => {
    render({
      showEnabledColumn: true,
      items: [generator.generate({ ...item, tags: [GLOBAL_ARTIFACT_TAG] })],
    });

    expect(renderResult.getByTestId('testTable-columnEnabled')).toBeChecked();
  });

  it('renders the enabled switch off when the artifact has the disabled tag', () => {
    render({
      showEnabledColumn: true,
      items: [generator.generate({ ...item, tags: [GLOBAL_ARTIFACT_TAG, DISABLED_ARTIFACT_TAG] })],
    });

    expect(renderResult.getByTestId('testTable-columnEnabled')).not.toBeChecked();
  });

  it('disables the enabled switch when edit is not allowed', () => {
    render({
      showEnabledColumn: true,
      allowCardEditAction: false,
    });

    expect(renderResult.getByTestId('testTable-columnEnabled')).toBeDisabled();
  });

  it('shows a loading state', () => {
    render({ loading: true });

    expect(renderResult.getByTestId('testTable')).toHaveClass('euiBasicTable-loading');
  });

  it('shows an error message', () => {
    render({ error: 'Failed to load artifacts' });

    expect(renderResult.getByText('Failed to load artifacts')).toBeInTheDocument();
  });

  it('shows the empty message when there are no items', () => {
    render({ items: [], pagination: { ...pagination, totalItemCount: 0 } });

    expect(renderResult.getByTestId('testTable-noResults')).toHaveTextContent('No items found');
  });

  it('names the row actions menu button after the artifact of that row', () => {
    render();

    expect(renderResult.getByTestId('testTable-rowActions-button')).toHaveAccessibleName(
      `Open actions for ${item.name}`
    );
  });

  it('opens the row actions menu with edit and delete', async () => {
    render();

    fireEvent.click(renderResult.getByTestId('testTable-rowActions-button'));

    expect(renderResult.getByTestId('testTable-cardEditAction')).toHaveTextContent('Edit artifact');
    expect(renderResult.getByTestId('testTable-cardDeleteAction')).toHaveTextContent(
      'Delete artifact'
    );
  });

  it('invokes onAction when edit is clicked', () => {
    render();

    fireEvent.click(renderResult.getByTestId('testTable-rowActions-button'));
    fireEvent.click(renderResult.getByTestId('testTable-cardEditAction'));

    expect(onAction).toHaveBeenCalledWith({ type: 'edit', item });
  });

  it('invokes onAction when delete is clicked', () => {
    render();

    fireEvent.click(renderResult.getByTestId('testTable-rowActions-button'));
    fireEvent.click(renderResult.getByTestId('testTable-cardDeleteAction'));

    expect(onAction).toHaveBeenCalledWith({ type: 'delete', item });
  });

  it('hides the edit action when it is not allowed', () => {
    render({ allowCardEditAction: false });

    fireEvent.click(renderResult.getByTestId('testTable-rowActions-button'));

    expect(renderResult.queryByTestId('testTable-cardEditAction')).not.toBeInTheDocument();
    expect(renderResult.getByTestId('testTable-cardDeleteAction')).toBeInTheDocument();
  });

  it('hides the actions column when neither edit nor delete is allowed', () => {
    render({ allowCardEditAction: false, allowCardDeleteAction: false });

    const columns = renderResult.getAllByRole('columnheader');
    expect(columns.map((column) => column.textContent)).toEqual([
      'Name',
      'Policy assignment',
      'Operating systems',
      'Updated by',
      'Last updated',
    ]);
  });

  it('shows the missing global privilege hint on hover when the actions menu is disabled', async () => {
    useUserPrivilegesMock.mockReturnValue({
      endpointPrivileges: getEndpointAuthzInitialStateMock({ canManageGlobalArtifacts: false }),
    });
    render({
      items: [generator.generate({ ...item, tags: [GLOBAL_ARTIFACT_TAG] })],
    });

    fireEvent.mouseOver(
      renderResult.getByTestId('testTable-rowActions-button').parentElement as HTMLElement
    );

    await waitFor(() => {
      expect(renderResult.getByRole('tooltip')).toHaveTextContent(
        NO_PRIVILEGE_FOR_MANAGEMENT_OF_GLOBAL_ARTIFACT_MESSAGE
      );
    });
  });

  it('invokes onChange when pagination changes', () => {
    render({
      pagination: { ...pagination, totalItemCount: 20 },
    });

    fireEvent.click(renderResult.getByTestId('pagination-button-next'));

    expect(onChange).toHaveBeenCalledWith({ pageIndex: 1, pageSize: 10 });
  });

  it('invokes onChange with the last page when the current page is out of range', () => {
    render({ items: [], pagination: { ...pagination, pageIndex: 2, totalItemCount: 20 } });

    expect(onChange).toHaveBeenCalledWith({ pageIndex: 1, pageSize: 10 });
  });

  it('invokes onChange with sort when a sortable column header is clicked', () => {
    render();

    fireEvent.click(renderResult.getByText('Name'));

    expect(onChange).toHaveBeenCalledWith({
      pageIndex: 0,
      pageSize: 10,
      sortField: 'name',
      sortOrder: 'asc',
    });
  });

  it('marks the active sort column', () => {
    render({ sortField: 'updated_at', sortOrder: 'desc' });

    expect(renderResult.getByText('Last updated').closest('th')).toHaveAttribute(
      'aria-sort',
      'descending'
    );
  });

  it('does not mark a sort when sortField is not among sortableFields', () => {
    render({ sortField: 'os_types', sortOrder: 'desc' });

    const sortedHeaders = renderResult
      .getAllByRole('columnheader')
      .filter((column) =>
        ['ascending', 'descending'].includes(column.getAttribute('aria-sort') ?? '')
      );

    expect(sortedHeaders).toHaveLength(0);
  });

  it('does not mark a sort when sortField is the list default field', () => {
    render({ sortField: 'created_at', sortOrder: 'desc' });

    const sortedHeaders = renderResult
      .getAllByRole('columnheader')
      .filter((column) =>
        ['ascending', 'descending'].includes(column.getAttribute('aria-sort') ?? '')
      );

    expect(sortedHeaders).toHaveLength(0);
  });

  it('does not make columns sortable when sortableFields is empty', () => {
    render({ sortableFields: [] });

    fireEvent.click(renderResult.getByText('Name'));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not sort when a non-sortable column header is clicked', () => {
    render();

    fireEvent.click(renderResult.getByText('Operating systems'));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('invokes onChange with sort when the updated by column header is clicked', () => {
    render();

    fireEvent.click(renderResult.getByText('Updated by'));

    expect(onChange).toHaveBeenCalledWith({
      pageIndex: 0,
      pageSize: 10,
      sortField: 'updated_by',
      sortOrder: 'asc',
    });
  });

  describe('policy assignment column', () => {
    it('renders Global when the artifact has the global tag', () => {
      render({
        items: [generator.generate({ ...item, tags: [GLOBAL_ARTIFACT_TAG] })],
      });

      expect(renderResult.getByTestId('testTable-columnPolicyAssignment-global')).toHaveTextContent(
        GLOBAL_EFFECT_SCOPE
      );
    });

    it('renders None when the artifact is not assigned to any policy', () => {
      render({
        items: [generator.generate({ ...item, tags: [] })],
      });

      expect(renderResult.getByTestId('testTable-columnPolicyAssignment-none')).toHaveTextContent(
        POLICY_EFFECT_SCOPE(0)
      );
    });

    it('renders the first policy as a link when the user can read policies', () => {
      const policies: MenuItemPropsByPolicyId = {
        'policy-1': {
          children: 'Policy one',
          href: 'http://example/policy-1',
          target: '_blank',
          'data-test-subj': 'policyMenuItem-1',
        },
      };
      useArtifactAssignedPoliciesMock.mockReturnValue({
        policies,
        isLoading: false,
      });

      render({
        items: [generator.generate({ ...item, tags: [buildPerPolicyTag('policy-1')] })],
      });

      const firstPolicy = renderResult.getByTestId('testTable-columnPolicyAssignment-firstPolicy');
      expect(firstPolicy).toHaveTextContent('Policy one');
      expect(firstPolicy).toHaveAttribute('href', 'http://example/policy-1');
      expect(
        renderResult.queryByTestId('testTable-columnPolicyAssignment-additionalCount')
      ).not.toBeInTheDocument();
    });

    it('renders the first policy as text when the user cannot read policies', () => {
      useUserPrivilegesMock.mockReturnValue({
        endpointPrivileges: getEndpointAuthzInitialStateMock({ canReadPolicyManagement: false }),
      });
      useArtifactAssignedPoliciesMock.mockReturnValue({
        policies: {
          'policy-1': {
            children: 'Policy one',
            href: 'http://example/policy-1',
            target: '_blank',
          },
        },
        isLoading: false,
      });

      render({
        items: [generator.generate({ ...item, tags: [buildPerPolicyTag('policy-1')] })],
      });

      expect(
        renderResult.getByTestId('testTable-columnPolicyAssignment-firstPolicy')
      ).toHaveTextContent('Policy one');
      expect(
        renderResult.getByTestId('testTable-columnPolicyAssignment-firstPolicy')
      ).not.toHaveAttribute('href');
    });

    it('renders the first policy name and a count badge when assigned to multiple policies', () => {
      const policies: MenuItemPropsByPolicyId = {
        'policy-1': {
          children: 'Policy one',
          href: 'http://example/policy-1',
          'data-test-subj': 'policyMenuItem-1',
        },
        'policy-2': {
          children: 'Policy two',
          href: 'http://example/policy-2',
          'data-test-subj': 'policyMenuItem-2',
        },
        'policy-3': {
          children: 'Policy three',
          href: 'http://example/policy-3',
          'data-test-subj': 'policyMenuItem-3',
        },
      };
      useArtifactAssignedPoliciesMock.mockReturnValue({
        policies,
        isLoading: false,
      });

      render({
        items: [
          generator.generate({
            ...item,
            tags: [
              buildPerPolicyTag('policy-1'),
              buildPerPolicyTag('policy-2'),
              buildPerPolicyTag('policy-3'),
            ],
          }),
        ],
      });

      expect(
        renderResult.getByTestId('testTable-columnPolicyAssignment-firstPolicy')
      ).toHaveTextContent('Policy one');
      expect(
        renderResult.getByTestId('testTable-columnPolicyAssignment-additionalCount')
      ).toHaveTextContent('+2');
    });

    it('opens the policies popup listing all assigned policies when the count badge is clicked', async () => {
      const policies: MenuItemPropsByPolicyId = {
        'policy-1': {
          children: 'Policy one',
          href: 'http://example/policy-1',
          'data-test-subj': 'policyMenuItem-1',
        },
        'policy-2': {
          children: 'Policy two',
          href: 'http://example/policy-2',
          'data-test-subj': 'policyMenuItem-2',
        },
      };
      useArtifactAssignedPoliciesMock.mockReturnValue({
        policies,
        isLoading: false,
      });

      render({
        items: [
          generator.generate({
            ...item,
            tags: [buildPerPolicyTag('policy-1'), buildPerPolicyTag('policy-2')],
          }),
        ],
      });

      fireEvent.click(renderResult.getByTestId('testTable-columnPolicyAssignment-additionalCount'));

      expect(
        renderResult.getByTestId('testTable-columnPolicyAssignment-popupMenu-popoverPanel')
      ).toBeInTheDocument();
      expect(renderResult.getByTestId('policyMenuItem-1')).toHaveTextContent('Policy one');
      expect(renderResult.getByTestId('policyMenuItem-2')).toHaveTextContent('Policy two');
    });

    it('shows the policy id as not accessible when the policy is not in the policies map', async () => {
      render({
        items: [generator.generate({ ...item, tags: [buildPerPolicyTag('policy-unknown')] })],
      });

      const firstPolicy = renderResult.getByTestId('testTable-columnPolicyAssignment-firstPolicy');
      expect(firstPolicy).toHaveTextContent('policy-unknown');
      expect(firstPolicy).not.toHaveAttribute('href');
      expect(firstPolicy.style.color).not.toBe('');

      fireEvent.mouseOver(firstPolicy);

      await waitFor(() => {
        expect(
          renderResult.getByText('Policy is not accessible from the current space')
        ).toBeInTheDocument();
      });
    });

    it('does not show the policy as not accessible while policies are loading', async () => {
      useArtifactAssignedPoliciesMock.mockReturnValue({
        policies: {},
        isLoading: true,
      });

      render({
        items: [generator.generate({ ...item, tags: [buildPerPolicyTag('policy-1')] })],
      });

      const firstPolicy = renderResult.getByTestId('testTable-columnPolicyAssignment-firstPolicy');
      expect(firstPolicy.style.color).toBe('');

      fireEvent.mouseOver(firstPolicy);

      await waitFor(() => {
        expect(renderResult.getByRole('tooltip')).toHaveTextContent('policy-1');
      });
      expect(
        renderResult.queryByText('Policy is not accessible from the current space')
      ).not.toBeInTheDocument();
    });
  });
});
