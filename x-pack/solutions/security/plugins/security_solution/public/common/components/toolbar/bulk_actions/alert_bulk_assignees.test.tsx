/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TimelineItem } from '@kbn/securitysolution-timeline-common';
import { act, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { TestProviders } from '../../../mock';
import { useGetCurrentUserProfile } from '../../user_profiles/use_get_current_user_profile';
import { useBulkGetUserProfiles } from '../../user_profiles/use_bulk_get_user_profiles';
import { useSuggestUsers } from '../../user_profiles/use_suggest_users';

import { BulkAlertAssigneesPanel } from './alert_bulk_assignees';
import { ALERT_WORKFLOW_ASSIGNEE_IDS } from '@kbn/rule-data-utils';
import { ASSIGNEES_APPLY_BUTTON_TEST_ID } from '../../assignees/test_ids';

jest.mock('../../user_profiles/use_get_current_user_profile');
jest.mock('../../user_profiles/use_bulk_get_user_profiles');
jest.mock('../../user_profiles/use_suggest_users');

const mockUserProfiles = [
  { uid: 'user-id-1', enabled: true, user: { username: 'user1' }, data: {} },
  { uid: 'user-id-2', enabled: true, user: { username: 'user2' }, data: {} },
];

const mockSuggestedUserProfiles = [
  ...mockUserProfiles,
  { uid: 'user-id-3', enabled: true, user: { username: 'user3' }, data: {} },
  { uid: 'user-id-4', enabled: true, user: { username: 'user4' }, data: {} },
];

const mockAlertsWithAssignees = [
  {
    _id: 'test-id',
    data: [
      {
        field: ALERT_WORKFLOW_ASSIGNEE_IDS,
        value: ['user-id-1', 'user-id-2'],
      },
    ],
    ecs: { _id: 'test-id' },
  },
  {
    _id: 'test-id',
    data: [
      {
        field: ALERT_WORKFLOW_ASSIGNEE_IDS,
        value: ['user-id-1', 'user-id-2'],
      },
    ],
    ecs: { _id: 'test-id' },
  },
];

const mockAlertsWithMixedAssignees = [
  mockAlertsWithAssignees[0],
  {
    _id: 'test-id-2',
    data: [
      {
        field: ALERT_WORKFLOW_ASSIGNEE_IDS,
        value: ['user-id-1'],
      },
    ],
    ecs: { _id: 'test-id-2' },
  },
];

(useGetCurrentUserProfile as jest.Mock).mockReturnValue({
  isLoading: false,
  data: mockUserProfiles[0],
});
(useBulkGetUserProfiles as jest.Mock).mockReturnValue({
  isLoading: false,
  data: mockUserProfiles,
});
(useSuggestUsers as jest.Mock).mockReturnValue({
  isLoading: false,
  data: mockSuggestedUserProfiles,
});

const renderAssigneesMenu = (
  items: TimelineItem[],
  closePopover: () => void = jest.fn(),
  onSubmit: () => Promise<void> = jest.fn(),
  setIsLoading: () => void = jest.fn()
) => {
  return render(
    <TestProviders>
      <BulkAlertAssigneesPanel
        alertItems={items}
        setIsLoading={setIsLoading}
        closePopoverMenu={closePopover}
        onSubmit={onSubmit}
      />
    </TestProviders>
  );
};

describe('BulkAlertAssigneesPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useBulkGetUserProfiles as jest.Mock).mockReturnValue({
      isLoading: false,
      data: mockUserProfiles,
    });
  });

  test('it renders', () => {
    const wrapper = renderAssigneesMenu(mockAlertsWithAssignees);

    expect(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID)).toBeInTheDocument();
    expect(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID)).toBeDisabled();
    expect(useSuggestUsers).toHaveBeenCalled();
  });

  test('it updates apply button state correctly on assignees selection', () => {
    const wrapper = renderAssigneesMenu(mockAlertsWithAssignees);

    // No changes => Apply button is disabled
    expect(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID)).toBeDisabled();

    act(() => {
      fireEvent.click(wrapper.getByText('user1'));
    });
    // Assign 'user1' => Apply button is enabled
    expect(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID)).not.toBeDisabled();

    act(() => {
      fireEvent.click(wrapper.getByText('user2'));
    });
    // Assign 'user1' & 'user2' => Apply button is enabled
    expect(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID)).not.toBeDisabled();

    act(() => {
      fireEvent.click(wrapper.getByText('user2'));
    });
    // Assign 'user1' => Apply button is enabled
    expect(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID)).not.toBeDisabled();

    act(() => {
      fireEvent.click(wrapper.getByText('user1'));
    });
    // No changes => Apply button is disabled
    expect(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID)).toBeDisabled();
  });

  test('it shows partial assignees as mixed and preserves them when adding another user', () => {
    const onSubmit = jest.fn();
    const wrapper = renderAssigneesMenu(mockAlertsWithMixedAssignees, jest.fn(), onSubmit);

    expect(wrapper.getByText('user2').closest('li')).toHaveAttribute('aria-checked', 'mixed');
    expect(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID)).toBeDisabled();

    fireEvent.click(wrapper.getByText('user3'));
    fireEvent.click(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID));

    expect(onSubmit).toHaveBeenCalledWith(
      { add: ['user-id-3'], remove: [] },
      { ids: ['test-id', 'test-id-2'] },
      expect.anything(),
      expect.anything()
    );
  });

  test('it preserves a partial assignee whose profile cannot be fetched', () => {
    (useBulkGetUserProfiles as jest.Mock).mockReturnValue({
      isLoading: false,
      data: [mockUserProfiles[0]],
    });
    const onSubmit = jest.fn();
    const wrapper = renderAssigneesMenu(mockAlertsWithMixedAssignees, jest.fn(), onSubmit);

    fireEvent.click(wrapper.getByText('user3'));
    fireEvent.click(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID));

    expect(onSubmit).toHaveBeenCalledWith(
      { add: ['user-id-3'], remove: [] },
      { ids: ['test-id', 'test-id-2'] },
      expect.anything(),
      expect.anything()
    );
  });

  test('it removes unresolved assignees when all users are cleared explicitly', () => {
    (useBulkGetUserProfiles as jest.Mock).mockReturnValue({
      isLoading: false,
      data: [mockUserProfiles[0]],
    });
    const onSubmit = jest.fn();
    const wrapper = renderAssigneesMenu(mockAlertsWithMixedAssignees, jest.fn(), onSubmit);

    fireEvent.click(wrapper.getByText('Clear filters'));
    fireEvent.click(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID));

    expect(onSubmit).toHaveBeenCalledWith(
      { add: [], remove: ['user-id-1', 'user-id-2'] },
      { ids: ['test-id', 'test-id-2'] },
      expect.anything(),
      expect.anything()
    );
  });

  test('it keeps unresolved assignees cleared when a replacement user is selected', () => {
    (useBulkGetUserProfiles as jest.Mock).mockReturnValue({
      isLoading: false,
      data: [mockUserProfiles[0]],
    });
    const onSubmit = jest.fn();
    const wrapper = renderAssigneesMenu(mockAlertsWithMixedAssignees, jest.fn(), onSubmit);

    fireEvent.click(wrapper.getByText('Clear filters'));
    fireEvent.click(wrapper.getByText('user3'));
    fireEvent.click(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID));

    expect(onSubmit).toHaveBeenCalledWith(
      { add: ['user-id-3'], remove: ['user-id-1', 'user-id-2'] },
      { ids: ['test-id', 'test-id-2'] },
      expect.anything(),
      expect.anything()
    );
  });

  test('it adds a mixed assignee to every alert when selected', () => {
    const onSubmit = jest.fn();
    const wrapper = renderAssigneesMenu(mockAlertsWithMixedAssignees, jest.fn(), onSubmit);

    fireEvent.click(wrapper.getByText('user2'));
    expect(wrapper.getByText('user2').closest('li')).toBeChecked();
    fireEvent.click(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID));

    expect(onSubmit).toHaveBeenCalledWith(
      { add: ['user-id-2'], remove: [] },
      { ids: ['test-id', 'test-id-2'] },
      expect.anything(),
      expect.anything()
    );
  });

  test('it removes a mixed assignee from every alert after selecting and deselecting them', () => {
    const onSubmit = jest.fn();
    const wrapper = renderAssigneesMenu(mockAlertsWithMixedAssignees, jest.fn(), onSubmit);

    fireEvent.click(wrapper.getByText('user2'));
    fireEvent.click(wrapper.getByText('user2'));
    fireEvent.click(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID));

    expect(onSubmit).toHaveBeenCalledWith(
      { add: [], remove: ['user-id-2'] },
      { ids: ['test-id', 'test-id-2'] },
      expect.anything(),
      expect.anything()
    );
  });

  test('it treats assignees as mixed for a query target and adds them to every matching alert', () => {
    const onSubmit = jest.fn();
    const target = { query: { match_all: {} } };
    const wrapper = render(
      <TestProviders>
        <BulkAlertAssigneesPanel
          alertItems={mockAlertsWithAssignees}
          target={target}
          setIsLoading={jest.fn()}
          closePopoverMenu={jest.fn()}
          onSubmit={onSubmit}
        />
      </TestProviders>
    );

    expect(wrapper.getByText('user1').closest('li')).toHaveAttribute('aria-checked', 'mixed');

    fireEvent.click(wrapper.getByText('user1'));
    fireEvent.click(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID));

    expect(onSubmit).toHaveBeenCalledWith(
      { add: ['user-id-1'], remove: [] },
      target,
      expect.anything(),
      expect.anything()
    );
  });

  test('it updates state correctly', () => {
    const wrapper = renderAssigneesMenu(mockAlertsWithAssignees);

    const deselectUser = (userName: string, index: number) => {
      const option = wrapper.getByText(userName).closest('li');

      expect(option).toBeInTheDocument();
      expect(option).toBeChecked();

      act(() => {
        fireEvent.click(wrapper.getByText(userName));
      });

      expect(option).toBeInTheDocument();
      expect(option).not.toBeChecked();
    };

    const selectUser = (userName: string, index = 0) => {
      const option = wrapper.getByText(userName).closest('li');

      expect(option).toBeInTheDocument();
      expect(option).not.toBeChecked();

      act(() => {
        fireEvent.click(wrapper.getByText(userName));
      });

      expect(option).toBeInTheDocument();
      expect(option).toBeChecked();
    };

    deselectUser('user1', 0);
    deselectUser('user2', 1);
    selectUser('user3', 2);
    selectUser('user4', 3);
  });

  test('it calls expected functions on submit when alerts have changed', () => {
    const mockedClosePopover = jest.fn();
    const mockedOnSubmit = jest.fn();
    const mockedSetIsLoading = jest.fn();

    const wrapper = renderAssigneesMenu(
      mockAlertsWithAssignees,
      mockedClosePopover,
      mockedOnSubmit,
      mockedSetIsLoading
    );
    act(() => {
      fireEvent.click(wrapper.getByText('user1'));
    });
    act(() => {
      fireEvent.click(wrapper.getByText('user2'));
    });
    act(() => {
      fireEvent.click(wrapper.getByText('user3'));
    });
    act(() => {
      fireEvent.click(wrapper.getByText('user4'));
    });

    act(() => {
      fireEvent.click(wrapper.getByTestId(ASSIGNEES_APPLY_BUTTON_TEST_ID));
    });
    expect(mockedClosePopover).toHaveBeenCalled();
    expect(mockedOnSubmit).toHaveBeenCalled();
    expect(mockedOnSubmit).toHaveBeenCalledWith(
      {
        add: ['user-id-4', 'user-id-3'],
        remove: ['user-id-1', 'user-id-2'],
      },
      { ids: ['test-id', 'test-id'] },
      expect.anything(), // An anonymous callback defined in the onSubmit function
      mockedSetIsLoading
    );
  });
});
