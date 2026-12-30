/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { KeyValueFilterList } from '.';
import { expectTextsInDocument, renderWithTheme } from '../../../utils/test_helpers';
import { fireEvent } from '@testing-library/react';

describe('KeyValueFilterList', () => {
  it('hides accordion when key value list is empty', () => {
    const { container } = renderWithTheme(
      <KeyValueFilterList title="foo" keyValueList={[]} onClickFilter={jest.fn} />
    );
    expect(container).toBeEmptyDOMElement();
  });
  it('shows list of key value pairs', () => {
    const component = renderWithTheme(
      <KeyValueFilterList
        title="title"
        keyValueList={[
          { key: 'foo', value: 'foo value', isFilterable: true },
          { key: 'bar', value: 'bar value', isFilterable: true },
        ]}
        onClickFilter={jest.fn}
      />
    );
    expectTextsInDocument(component, ['title', 'foo', 'foo value', 'bar', 'bar value']);
  });
  it('shows icon and title on accordion', () => {
    const component = renderWithTheme(
      <KeyValueFilterList
        title="title"
        icon="warning"
        keyValueList={[
          { key: 'foo', value: 'foo value', isFilterable: true },
          { key: 'bar', value: 'bar value', isFilterable: true },
        ]}
        onClickFilter={jest.fn}
      />
    );
    expect(component.getByTestId('accordion_title_icon')).toBeInTheDocument();
    expectTextsInDocument(component, ['title']);
  });
  it('does not duplicate the title in the accordion button accessible name', () => {
    const component = renderWithTheme(
      <KeyValueFilterList
        title="title"
        icon="warning"
        keyValueList={[{ key: 'foo', value: 'foo value', isFilterable: true }]}
        onClickFilter={jest.fn}
      />
    );
    expect(component.getByRole('button', { name: 'title' })).toBeInTheDocument();
    expect(component.getByTestId('accordion_title_icon')).toHaveAttribute('aria-hidden', 'true');
  });
  it('hides icon and only shows title on accordion', () => {
    const component = renderWithTheme(
      <KeyValueFilterList
        title="title"
        keyValueList={[
          { key: 'foo', value: 'foo value', isFilterable: true },
          { key: 'bar', value: 'bar value', isFilterable: true },
        ]}
        onClickFilter={jest.fn}
      />
    );
    expect(component.queryAllByTestId('accordion_title_icon')).toEqual([]);
    expectTextsInDocument(component, ['title']);
  });

  it('hides filter by value option', () => {
    const component = renderWithTheme(
      <KeyValueFilterList
        title="title"
        keyValueList={[
          { key: 'foo', value: 'foo value', isFilterable: false },
          { key: 'bar', value: 'bar value', isFilterable: true },
        ]}
        onClickFilter={jest.fn}
      />
    );
    expect(component.queryAllByTestId('filter_by_foo')).toEqual([]);
    expect(component.queryAllByTestId('filter_by_bar')).toHaveLength(1);
  });
  it('returns selected key value when the filter button is clicked', () => {
    const mockFilter = jest.fn();
    const component = renderWithTheme(
      <KeyValueFilterList
        title="title"
        keyValueList={[
          { key: 'foo', value: 'foo value', isFilterable: true },
          { key: 'bar', value: 'bar value', isFilterable: true },
        ]}
        onClickFilter={mockFilter}
      />
    );

    fireEvent.click(component.getByTestId('filter_by_foo'));
    expect(mockFilter).toHaveBeenCalledWith({
      key: 'foo',
      value: 'foo value',
    });
  });
});
