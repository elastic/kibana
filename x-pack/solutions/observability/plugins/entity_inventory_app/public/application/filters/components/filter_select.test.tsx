/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import baseUserEvent from '@testing-library/user-event';
import { FilterSelect } from './filter_select';

const userEvent = baseUserEvent.setup({ pointerEventsCheck: 0 });

const TEST_SUBJ = 'testFilter';

const toOptions = (names: string[]) => names.map((name) => ({ name, label: name }));

const renderFilterSelect = (props: Partial<React.ComponentProps<typeof FilterSelect>> = {}) => {
  const onChange = jest.fn();
  render(
    <FilterSelect
      label="Cloud provider"
      options={toOptions(['aws', 'azure', 'gcp'])}
      selected={[]}
      onChange={onChange}
      ebt={{ element: 'testElement' }}
      data-test-subj={TEST_SUBJ}
      {...props}
    />
  );
  return { onChange };
};

const openList = () => userEvent.click(screen.getByTestId(TEST_SUBJ));

describe('FilterSelect with a limit of selected values', () => {
  const limitProps = {
    options: toOptions(['aws', 'azure', 'gcp']),
    maxSelected: 2,
  };

  it('disables the options that are not selected once the limit is reached', async () => {
    renderFilterSelect({ ...limitProps, selected: ['aws', 'azure'] });

    await openList();

    expect(screen.getByRole('option', { name: 'gcp' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('option', { name: 'aws' })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    );
  });

  it('does not select another value at the limit', async () => {
    const { onChange } = renderFilterSelect({ ...limitProps, selected: ['aws', 'azure'] });

    await openList();
    await userEvent.click(screen.getByRole('option', { name: 'gcp' }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('lets the user unselect a value at the limit', async () => {
    const { onChange } = renderFilterSelect({ ...limitProps, selected: ['aws', 'azure'] });

    await openList();
    await userEvent.click(screen.getByRole('option', { name: 'aws' }));

    expect(onChange).toHaveBeenCalledWith(['azure']);
  });

  it('leaves the options enabled below the limit', async () => {
    const { onChange } = renderFilterSelect({ ...limitProps, selected: ['aws'] });

    await openList();
    await userEvent.click(screen.getByRole('option', { name: 'gcp' }));

    expect(screen.getByRole('option', { name: 'gcp' })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    );
    expect(onChange).toHaveBeenCalledWith(['aws', 'gcp']);
  });

  it('does not limit a single selection', async () => {
    const { onChange } = renderFilterSelect({
      ...limitProps,
      maxSelected: 1,
      singleSelection: true,
      selected: ['aws'],
    });

    await openList();
    await userEvent.click(screen.getByRole('option', { name: 'azure' }));

    expect(onChange).toHaveBeenCalledWith(['azure']);
  });
});

describe('FilterSelect', () => {
  describe('single selection with an all option', () => {
    const singleSelectProps = { label: 'Type', allLabel: 'All types', singleSelection: true };

    it('shows the all label when nothing is selected', () => {
      renderFilterSelect(singleSelectProps);

      expect(screen.getByTestId(TEST_SUBJ)).toHaveTextContent('All types');
    });

    it('shows the selected option instead of the all label', () => {
      renderFilterSelect({
        ...singleSelectProps,
        selected: ['aws'],
        options: [{ name: 'aws', label: 'AWS' }],
      });

      expect(screen.getByTestId(TEST_SUBJ)).toHaveTextContent('AWS');
    });

    it('selects an option', async () => {
      const { onChange } = renderFilterSelect(singleSelectProps);

      await openList();
      await userEvent.click(screen.getByRole('option', { name: 'azure' }));

      expect(onChange).toHaveBeenCalledWith(['azure']);
    });

    it('does not report a selection that did not change', async () => {
      const { onChange } = renderFilterSelect({ ...singleSelectProps, selected: ['aws'] });

      await openList();
      await userEvent.click(screen.getByRole('option', { name: 'aws' }));

      expect(onChange).not.toHaveBeenCalled();
    });

    it('clears the selection when the all option is selected', async () => {
      const { onChange } = renderFilterSelect({ ...singleSelectProps, selected: ['aws'] });

      await openList();
      await userEvent.click(screen.getByRole('option', { name: 'All types' }));

      expect(onChange).toHaveBeenCalledWith([]);
    });

    it('does not show the number of options', () => {
      renderFilterSelect(singleSelectProps);

      expect(screen.getByTestId(TEST_SUBJ)).not.toHaveTextContent('3');
    });
  });

  describe('multiple selection', () => {
    it('shows the label and the number of options', () => {
      renderFilterSelect();

      expect(screen.getByTestId(TEST_SUBJ)).toHaveTextContent('Cloud provider');
      expect(screen.getByTestId(TEST_SUBJ)).toHaveTextContent('3');
    });

    it('shows the number given instead of the number of options listed', () => {
      renderFilterSelect({ badge: 42 });

      expect(screen.getByTestId(TEST_SUBJ)).toHaveTextContent('42');
      expect(screen.getByTestId(TEST_SUBJ)).not.toHaveTextContent('3');
    });

    it('shows a text, such as a number with a plus, when nothing is selected', () => {
      renderFilterSelect({ badge: '9,999+' });

      expect(screen.getByTestId(TEST_SUBJ)).toHaveTextContent('9,999+');
    });

    it('replaces the text with the number of selected values', () => {
      renderFilterSelect({ badge: '9,999+', selected: ['aws'] });

      expect(screen.getByTestId(TEST_SUBJ)).not.toHaveTextContent('9,999+');
      expect(screen.getByTestId(TEST_SUBJ)).toHaveTextContent('1');
    });

    it('shows no number when it is told to hide it', () => {
      renderFilterSelect({ badge: null });

      expect(screen.getByTestId(TEST_SUBJ)).not.toHaveTextContent('3');
    });

    it('does not show the number of options while loading', () => {
      renderFilterSelect({ isLoading: true });

      expect(screen.getByTestId(TEST_SUBJ)).not.toHaveTextContent('3');
    });

    it('removes an option from the selection', async () => {
      const { onChange } = renderFilterSelect({ selected: ['aws', 'azure'] });

      await openList();
      await userEvent.click(screen.getByRole('option', { name: 'aws' }));

      expect(onChange).toHaveBeenCalledWith(['azure']);
    });

    it('clears the selection with the all option', async () => {
      const { onChange } = renderFilterSelect({ allLabel: 'All providers', selected: ['aws'] });

      await openList();
      await userEvent.click(screen.getByRole('option', { name: 'All providers' }));

      expect(onChange).toHaveBeenCalledWith([]);
    });

    it('selects an option named like the all option when there is no all option', async () => {
      const { onChange } = renderFilterSelect({
        options: toOptions(['aws', '__all__']),
        selected: ['aws'],
      });

      await openList();
      await userEvent.click(screen.getByRole('option', { name: '__all__' }));

      expect(onChange).toHaveBeenCalledWith(['aws', '__all__']);
    });

    it('adds an option to the selection', async () => {
      const { onChange } = renderFilterSelect({ selected: ['aws'] });

      await openList();
      await userEvent.click(screen.getByRole('option', { name: 'gcp' }));

      expect(onChange).toHaveBeenCalledWith(['aws', 'gcp']);
    });
  });

  describe('clearing the selection', () => {
    const CLEAR = `${TEST_SUBJ}Clear`;

    it('clears all the selected values', async () => {
      const { onChange } = renderFilterSelect({ selected: ['aws', 'azure'] });
      await openList();

      await userEvent.click(screen.getByTestId(CLEAR));

      expect(onChange).toHaveBeenCalledWith([]);
    });

    it('keeps the button, disabled, when nothing is selected, so the list does not move', async () => {
      renderFilterSelect();

      await openList();

      expect(screen.getByTestId(CLEAR)).toBeDisabled();
    });

    it('moves the focus to the search box after clearing, so the keyboard user keeps their place', async () => {
      renderFilterSelect({ selected: ['aws'] });
      await openList();

      await userEvent.click(screen.getByTestId(CLEAR));

      expect(screen.getByPlaceholderText('Search')).toHaveFocus();
    });

    it('enables the button when a value is selected', async () => {
      renderFilterSelect({ selected: ['aws'] });

      await openList();

      expect(screen.getByTestId(CLEAR)).toBeEnabled();
    });

    it('does not offer to clear in a single selection list, which has its all option', async () => {
      renderFilterSelect({ singleSelection: true, allLabel: 'All', selected: ['aws'] });

      await openList();

      expect(screen.queryByTestId(CLEAR)).not.toBeInTheDocument();
    });

    it('clears also the selected values that the search hides', async () => {
      const { onChange } = renderFilterSelect({
        selected: ['aws', 'gcp'],
        onSearchChange: jest.fn(),
      });
      await openList();
      await userEvent.type(screen.getByPlaceholderText('Search'), 'az');

      await userEvent.click(screen.getByTestId(CLEAR));

      expect(onChange).toHaveBeenCalledWith([]);
    });

    it('tracks the click with the action, the element and the detail', async () => {
      renderFilterSelect({
        selected: ['aws'],
        ebt: { element: 'testElement', detail: 'cloud.provider' },
      });
      await openList();

      const button = screen.getByTestId(CLEAR);

      expect(button).toHaveAttribute('data-ebt-action', 'clearFilterSelection');
      expect(button).toHaveAttribute('data-ebt-element', 'testElement');
      expect(button).toHaveAttribute('data-ebt-detail', 'cloud.provider');
    });

    it('shows the hint under the list and the button above it', async () => {
      renderFilterSelect({ selected: ['aws'], hint: 'Showing the first 3 values.' });
      await openList();

      expect(screen.getByTestId(CLEAR)).toBeInTheDocument();
      expect(screen.getByTestId(`${TEST_SUBJ}Hint`)).toHaveTextContent(
        'Showing the first 3 values.'
      );
    });
  });

  describe('hint', () => {
    it('shows the hint under the list', async () => {
      renderFilterSelect({ hint: 'Showing the first 3 values.' });

      await openList();

      expect(screen.getByTestId(`${TEST_SUBJ}Hint`)).toHaveTextContent(
        'Showing the first 3 values.'
      );
    });

    it('shows no hint by default', async () => {
      renderFilterSelect();

      await openList();

      expect(screen.queryByTestId(`${TEST_SUBJ}Hint`)).not.toBeInTheDocument();
    });
  });

  describe('search', () => {
    const SEARCH_BOX = () => screen.getByPlaceholderText('Search');
    const typeSearch = (text: string) => userEvent.type(SEARCH_BOX(), text);

    it('reports the text typed in the search box', async () => {
      const onSearchChange = jest.fn();
      renderFilterSelect({ onSearchChange });

      await openList();
      await typeSearch('az');

      expect(onSearchChange).toHaveBeenLastCalledWith('az');
    });

    it('keeps filtering the listed options while the text is typed', async () => {
      renderFilterSelect({ onSearchChange: jest.fn() });

      await openList();
      await typeSearch('az');

      expect(screen.getByRole('option', { name: /^azure/ })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'aws' })).not.toBeInTheDocument();
    });

    it('says that no value matches the search', async () => {
      renderFilterSelect({ onSearchChange: jest.fn() });
      await openList();

      await typeSearch('zzz');

      expect(screen.getAllByText('No values match the search.').length).toBeGreaterThan(0);
    });

    it('hides a selected value that does not match the search, and shows it again when the search is cleared', async () => {
      renderFilterSelect({ selected: ['other'], onSearchChange: jest.fn() });
      await openList();
      expect(screen.getByRole('option', { name: 'other' })).toBeInTheDocument();

      await typeSearch('az');

      expect(screen.queryByRole('option', { name: 'other' })).not.toBeInTheDocument();
      expect(screen.getByRole('option', { name: /^azure/ })).toBeInTheDocument();

      await userEvent.clear(SEARCH_BOX());

      expect(screen.getByRole('option', { name: /^other/ })).toBeInTheDocument();
    });

    it('keeps a selected value that matches the search, checked', async () => {
      renderFilterSelect({ selected: ['azure'], onSearchChange: jest.fn() });
      await openList();

      await typeSearch('az');

      expect(screen.getByRole('option', { name: /^azure/, checked: true })).toBeInTheDocument();
    });

    it('clears the search when the list is closed', async () => {
      const onSearchChange = jest.fn();
      renderFilterSelect({ onSearchChange });
      await openList();
      await typeSearch('az');

      await openList();

      expect(onSearchChange).toHaveBeenLastCalledWith('');
    });

    it('clears the search when a value is chosen in a single selection list', async () => {
      const onSearchChange = jest.fn();
      renderFilterSelect({ singleSelection: true, allLabel: 'All', onSearchChange });
      await openList();
      await typeSearch('az');

      await userEvent.click(screen.getByRole('option', { name: /^azure/ }));

      expect(onSearchChange).toHaveBeenLastCalledWith('');
    });

    it('works without a search handler', async () => {
      render(
        <FilterSelect
          label="Cloud provider"
          options={toOptions(['aws', 'azure', 'gcp'])}
          selected={[]}
          onChange={jest.fn()}
          ebt={{ element: 'testElement' }}
          data-test-subj={TEST_SUBJ}
        />
      );

      await openList();
      await typeSearch('az');

      expect(screen.getByRole('option', { name: /^azure/ })).toBeInTheDocument();
    });
  });

  describe('error', () => {
    it('shows the error message in the list', async () => {
      renderFilterSelect({ errorMessage: 'The values could not be loaded' });

      await openList();

      expect(screen.getByText('The values could not be loaded')).toBeInTheDocument();
    });

    it('keeps the selected options so they can be removed', async () => {
      const { onChange } = renderFilterSelect({
        options: [],
        selected: ['aws'],
        errorMessage: 'The values could not be loaded',
      });

      await openList();

      expect(screen.getByText('The values could not be loaded')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('option', { name: 'aws' }));

      expect(onChange).toHaveBeenCalledWith([]);
    });
  });

  describe('selection', () => {
    it('keeps a selected value that is not in the list', async () => {
      const { onChange } = renderFilterSelect({ selected: ['other'] });

      await openList();
      await userEvent.click(screen.getByRole('option', { name: 'gcp' }));

      expect(onChange).toHaveBeenCalledWith(['other', 'gcp']);
    });
  });

  describe('invalid options', () => {
    it('does not list an invalid option that is no longer selected', async () => {
      renderFilterSelect({
        options: toOptions(['aws']),
        invalidOptions: ['azure'],
        selected: [],
      });

      await openList();

      expect(screen.queryByRole('option', { name: 'azure' })).not.toBeInTheDocument();
    });

    it('lists them before the other options and lets the user remove them', async () => {
      const { onChange } = renderFilterSelect({
        options: toOptions(['aws']),
        invalidOptions: ['azure'],
        selected: ['azure'],
      });

      await openList();
      const options = screen.getAllByRole('option');

      expect(options[0]).toHaveTextContent('azure');
      expect(options[1]).toHaveTextContent('aws');

      await userEvent.click(options[0]);

      expect(onChange).toHaveBeenCalledWith([]);
    });
  });
});
