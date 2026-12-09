/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiFilterGroup, EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { LearnedInFilter } from './learned_in_filter';
import { useLearnedInRuns } from '../knowledge/wiki/use_learned_in';

jest.mock('../knowledge/wiki/use_learned_in', () => ({
  ...jest.requireActual('../knowledge/wiki/use_learned_in'),
  useLearnedInRuns: jest.fn(),
}));

const run = (
  kind: 'investigation' | 'scan' | 'chat',
  id: string,
  label: string,
  count: number
) => ({
  kind,
  id,
  label,
  at: '2026-12-09T10:00:00.000Z',
  count,
  counts: { wiki: 0, teams: 0, services: count },
  created: count,
});

/** Seven investigations and three scans: the dropdown lists five of the first, all of the second. */
const RUNS = [
  ...Array.from({ length: 7 }, (_, index) =>
    run('investigation', `inv-${index}`, `Investigation ${index}`, index + 1)
  ),
  run('scan', 'scan-1', 'GitHub scan · 9 Dec', 140),
  run('scan', 'scan-2', 'Rootly scan · 8 Dec', 20),
  run('scan', 'scan-3', 'PagerDuty scan · 7 Dec', 12),
];

const setup = (props: Partial<React.ComponentProps<typeof LearnedInFilter>> = {}) => {
  const onChange = jest.fn();
  render(
    <EuiProvider>
      <I18nProvider>
        <EuiFilterGroup>
          <LearnedInFilter
            runIds={[]}
            kinds={[]}
            onChange={onChange}
            testSubject="learned"
            {...props}
          />
        </EuiFilterGroup>
      </I18nProvider>
    </EuiProvider>
  );
  return onChange;
};

beforeEach(() => {
  jest.mocked(useLearnedInRuns).mockImplementation(
    ({ query } = {}) =>
      ({
        data: {
          runs: query ? RUNS.filter((r) => r.label.toLowerCase().includes(query)) : RUNS,
          total: RUNS.length,
        },
        isFetching: false,
      }) as never
  );
});

describe('LearnedInFilter', () => {
  it('lists the kinds, then the five most recent runs of each, each with its entry count', () => {
    setup();
    fireEvent.click(screen.getByTestId('learned'));
    // Kind totals come from the runs when the caller gives none: 1+...+7, and 140 + 20 + 12.
    expect(screen.getByTestId('learnedOption-kind:investigation')).toHaveTextContent('28');
    expect(screen.getByTestId('learnedOption-kind:scan')).toHaveTextContent('172');
    expect(screen.getByTestId('learnedHeading-heading-scan')).toHaveTextContent('Recent scans');
    expect(screen.getByTestId('learnedOption-run:inv-4')).toBeInTheDocument();
    expect(screen.queryByTestId('learnedOption-run:inv-5')).not.toBeInTheDocument();
    expect(screen.getByTestId('learnedOption-run:scan-1')).toHaveTextContent('140');
  });

  it('prefers the counts of the list it narrows', () => {
    setup({ kindCounts: { scan: 9, investigation: 0 } });
    fireEvent.click(screen.getByTestId('learned'));
    expect(screen.getByTestId('learnedOption-kind:scan')).toHaveTextContent('9');
    expect(screen.queryByTestId('learnedOption-kind:investigation')).not.toBeInTheDocument();
  });

  it('reports kinds and runs separately when they are picked', () => {
    const onChange = setup({ runIds: ['inv-1'] });
    fireEvent.click(screen.getByTestId('learned'));
    fireEvent.click(screen.getByTestId('learnedOption-kind:scan'));
    expect(onChange).toHaveBeenLastCalledWith(['inv-1'], ['scan']);
    fireEvent.click(screen.getByTestId('learnedOption-run:inv-1'));
    expect(onChange).toHaveBeenLastCalledWith([], []);
  });

  it('names a picked run the list does not hold, and clears everything', () => {
    const onChange = setup({
      runIds: ['gone'],
      labelOfRun: (id) => (id === 'gone' ? 'An old investigation' : undefined),
    });
    expect(screen.getByTestId('learned')).toHaveTextContent('Learned in: An old investigation');
    fireEvent.click(screen.getByTestId('learned'));
    fireEvent.click(screen.getByTestId('learnedClear'));
    expect(onChange).toHaveBeenCalledWith([], []);
  });

  it('searches on the server, and while searching shows runs of every kind with their kind', async () => {
    setup();
    fireEvent.click(screen.getByTestId('learned'));
    fireEvent.change(screen.getByTestId('learnedSearch'), { target: { value: 'scan' } });
    await waitFor(() =>
      expect(useLearnedInRuns).toHaveBeenCalledWith(expect.objectContaining({ query: 'scan' }))
    );
    await waitFor(() =>
      expect(screen.queryByTestId('learnedOption-kind:scan')).not.toBeInTheDocument()
    );
    // All three scans, even though only five runs of a kind are listed without a search.
    expect(screen.getByTestId('learnedOption-run:scan-3')).toHaveTextContent('PagerDuty scan');
    expect(screen.getByTestId('learnedOption-run:scan-3')).toHaveTextContent('Scan');
  });
});
