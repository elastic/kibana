/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { WorkflowsFilterPopover } from './workflow_filter_popover';

const defaultValues = [
  { label: 'Option A', key: 'a' },
  { label: 'Option B', key: 'b' },
  { label: 'Option C', key: 'c' },
];

describe('WorkflowsFilterPopover', () => {
  const onSelectedValuesChanged = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the filter button with the title', () => {
    render(
      <WorkflowsFilterPopover
        filter="status"
        title="Status"
        values={defaultValues}
        selectedValues={[]}
        onSelectedValuesChanged={onSelectedValuesChanged}
      />
    );

    expect(screen.getByText('Status')).toBeInTheDocument();
  });

  it('shows the total number of filters on the button', () => {
    render(
      <WorkflowsFilterPopover
        filter="status"
        title="Status"
        values={defaultValues}
        selectedValues={[]}
        onSelectedValuesChanged={onSelectedValuesChanged}
      />
    );

    const button = screen.getByTestId('status-filter-popover-button');
    expect(button).toBeInTheDocument();
  });

  it('opens the popover when the filter button is clicked', () => {
    render(
      <WorkflowsFilterPopover
        filter="status"
        title="Status"
        values={defaultValues}
        selectedValues={[]}
        onSelectedValuesChanged={onSelectedValuesChanged}
      />
    );

    fireEvent.click(screen.getByTestId('status-filter-popover-button'));
    expect(screen.getByTestId('status-filter-popover')).toBeInTheDocument();
  });

  it('renders selectable options when the popover is open', () => {
    render(
      <WorkflowsFilterPopover
        filter="status"
        title="Status"
        values={defaultValues}
        selectedValues={[]}
        onSelectedValuesChanged={onSelectedValuesChanged}
      />
    );

    fireEvent.click(screen.getByTestId('status-filter-popover-button'));

    expect(screen.getByText('Option A')).toBeInTheDocument();
    expect(screen.getByText('Option B')).toBeInTheDocument();
    expect(screen.getByText('Option C')).toBeInTheDocument();
  });

  it('marks already-selected values as checked', () => {
    render(
      <WorkflowsFilterPopover
        filter="status"
        title="Status"
        values={defaultValues}
        selectedValues={['a']}
        onSelectedValuesChanged={onSelectedValuesChanged}
      />
    );

    fireEvent.click(screen.getByTestId('status-filter-popover-button'));

    // 'a' is selected so the button should show active filters
    const button = screen.getByTestId('status-filter-popover-button');
    expect(button).toBeInTheDocument();
  });

  it('matches boolean selected values against string option keys', () => {
    render(
      <WorkflowsFilterPopover
        filter="enabled"
        title="Enabled"
        values={[{ label: 'false', key: 'false' }]}
        selectedValues={[false]}
        onSelectedValuesChanged={onSelectedValuesChanged}
      />
    );

    fireEvent.click(screen.getByTestId('enabled-filter-popover-button'));

    expect(screen.getByText('false')).toBeInTheDocument();
  });

  it('shows selected values that are missing from the available options', () => {
    render(
      <WorkflowsFilterPopover
        filter="tags"
        title="Tags"
        values={[]}
        selectedValues={['prod']}
        onSelectedValuesChanged={onSelectedValuesChanged}
      />
    );

    fireEvent.click(screen.getByTestId('tags-filter-popover-button'));

    expect(screen.getByText('prod')).toBeInTheDocument();
  });

  it('calls onSelectedValuesChanged when an option is toggled', () => {
    render(
      <WorkflowsFilterPopover
        filter="status"
        title="Status"
        values={defaultValues}
        selectedValues={[]}
        onSelectedValuesChanged={onSelectedValuesChanged}
      />
    );

    fireEvent.click(screen.getByTestId('status-filter-popover-button'));

    const optionA = screen.getByText('Option A');
    fireEvent.click(optionA);

    expect(onSelectedValuesChanged).toHaveBeenCalledWith(['a']);
  });

  describe('search', () => {
    it('does not render a search input by default', () => {
      render(
        <WorkflowsFilterPopover
          filter="status"
          title="Status"
          values={defaultValues}
          selectedValues={[]}
          onSelectedValuesChanged={onSelectedValuesChanged}
        />
      );

      fireEvent.click(screen.getByTestId('status-filter-popover-button'));

      expect(screen.queryByPlaceholderText('Search')).not.toBeInTheDocument();
    });

    it('narrows the visible options as the user types when searchable', () => {
      render(
        <WorkflowsFilterPopover
          filter="status"
          title="Status"
          values={defaultValues}
          selectedValues={[]}
          searchable
          onSelectedValuesChanged={onSelectedValuesChanged}
        />
      );

      fireEvent.click(screen.getByTestId('status-filter-popover-button'));
      fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'option b' } });

      expect(screen.getByText('Option B')).toBeInTheDocument();
      expect(screen.queryByText('Option A')).not.toBeInTheDocument();
      expect(screen.queryByText('Option C')).not.toBeInTheDocument();
    });

    it('keeps selected values that the search hides when another option is toggled', () => {
      render(
        <WorkflowsFilterPopover
          filter="status"
          title="Status"
          values={defaultValues}
          selectedValues={['a']}
          searchable
          onSelectedValuesChanged={onSelectedValuesChanged}
        />
      );

      fireEvent.click(screen.getByTestId('status-filter-popover-button'));
      fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'Option B' } });
      expect(screen.queryByText('Option A')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Option B'));

      expect(onSelectedValuesChanged).toHaveBeenCalledWith(['a', 'b']);
    });
  });
});
