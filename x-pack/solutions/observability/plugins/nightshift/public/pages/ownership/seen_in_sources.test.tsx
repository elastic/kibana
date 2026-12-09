/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import {
  SeenInLogos,
  SEEN_IN_MAX_LOGOS,
  SourceMultiFilter,
  orderSeenIn,
  sourceOptionsFor,
} from './seen_in_sources';

const resolve = (id: string) => ({
  id,
  name: id === 'elasticsearch' ? 'Elasticsearch data' : id,
  icon: 'plugs',
});

describe('seen in sources', () => {
  it('puts Elasticsearch data first', () => {
    expect(
      orderSeenIn([{ source: 'pd' }, { source: 'elasticsearch' }, { source: 'rootly' }]).map(
        ({ source }) => source
      )
    ).toEqual(['elasticsearch', 'pd', 'rootly']);
  });

  it('shows up to four logos and then +N', () => {
    const seenIn = ['elasticsearch', 'pd', 'rootly', 'github', 'slack', 'other'].map((source) => ({
      source,
    }));
    render(<SeenInLogos seenIn={seenIn} resolve={resolve} testSubject="seen" />);
    expect(screen.getByTestId('seen-elasticsearch')).toBeInTheDocument();
    expect(screen.queryByTestId('seen-slack')).not.toBeInTheDocument();
    expect(screen.getByTestId('seen-more')).toHaveTextContent(
      `+${seenIn.length - SEEN_IN_MAX_LOGOS}`
    );
  });

  it('counts rows per source with Elasticsearch data first', () => {
    const options = sourceOptionsFor(
      [{ sourceIds: ['pd'] }, { sourceIds: ['pd', 'elasticsearch'] }, { sourceIds: ['pd'] }],
      resolve
    );
    expect(options.map(({ value, count }) => [value, count])).toEqual([
      ['elasticsearch', 1],
      ['pd', 3],
    ]);
  });

  describe('Source multi-select', () => {
    const options = ['elasticsearch', 'pd', 'rootly'].map((value, index) => ({
      value,
      label: resolve(value).name,
      count: 3 - index,
      icon: null,
    }));
    const setup = (selected: string[]) => {
      const onChange = jest.fn();
      render(
        <SourceMultiFilter
          options={options}
          selected={selected}
          onChange={onChange}
          testSubject="src"
        />
      );
      return onChange;
    };

    it('reads Source: Any, then names one pick and shows a badge with the count for several', () => {
      setup([]);
      expect(screen.getByTestId('src')).toHaveTextContent('Source: Any');
      cleanup();
      setup(['pd']);
      expect(screen.getByTestId('src')).toHaveTextContent('Source: pd');
      cleanup();
      setup(['pd', 'rootly']);
      expect(screen.getByTestId('src')).toHaveTextContent('Source2');
    });

    it('picks sources (matching any), with a Clear link', () => {
      const onChange = setup(['pd', 'rootly']);
      fireEvent.click(screen.getByTestId('src'));
      expect(screen.queryByText('Match all selected')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('srcOption-elasticsearch'));
      expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].source).toContain(
        'elasticsearch'
      );
      fireEvent.click(screen.getByTestId('srcClear'));
      expect(onChange).toHaveBeenLastCalledWith({ source: undefined });
    });

    it('has no Clear link when nothing is picked', () => {
      setup([]);
      fireEvent.click(screen.getByTestId('src'));
      expect(screen.queryByTestId('srcClear')).not.toBeInTheDocument();
    });
  });
});
