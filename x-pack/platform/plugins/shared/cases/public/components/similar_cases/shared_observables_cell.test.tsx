/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { OBSERVABLE_TYPE_HOSTNAME, OBSERVABLE_TYPE_IPV4 } from '../../../common/constants';
import type { SimilarCaseUI } from '../../../common/ui/types';
import { renderWithTestingProviders } from '../../common/mock';
import { mockCase } from '../../containers/mock';
import { SharedObservablesCell } from './shared_observables_cell';

const TEST_SUBJ = 'similar-cases-table-column-similarities';

const ip = (value: string) => ({
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  typeLabel: OBSERVABLE_TYPE_IPV4.label,
  value,
});

const host = (value: string) => ({
  typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
  typeLabel: OBSERVABLE_TYPE_HOSTNAME.label,
  value,
});

const similarCase = (similarities: SimilarCaseUI['similarities']): SimilarCaseUI => ({
  ...mockCase,
  similarities,
});

describe('SharedObservablesCell', () => {
  const onOpen = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows an empty value when the case shares no observables', () => {
    renderWithTestingProviders(
      <SharedObservablesCell similarCase={similarCase({ observables: [] })} onOpen={onOpen} />
    );

    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByTestId(`${TEST_SUBJ}-open`)).not.toBeInTheDocument();
  });

  it('counts one shared observable in the singular', () => {
    renderWithTestingProviders(
      <SharedObservablesCell
        similarCase={similarCase({ observables: [ip('10.0.0.8')], totalObservables: 1 })}
        onOpen={onOpen}
      />
    );

    expect(screen.getByTestId(`${TEST_SUBJ}-open`)).toHaveTextContent('1 shared observable');
  });

  it('counts every shared observable, past the listed ones', () => {
    renderWithTestingProviders(
      <SharedObservablesCell
        similarCase={similarCase({ observables: [ip('10.0.0.8')], totalObservables: 4353 })}
        onOpen={onOpen}
      />
    );

    expect(screen.getByTestId(`${TEST_SUBJ}-open`)).toHaveTextContent('4,353 shared observables');
  });

  it('counts the listed observables when the server returns no total', () => {
    renderWithTestingProviders(
      <SharedObservablesCell
        similarCase={similarCase({ observables: [ip('10.0.0.8'), host('ws-1')] })}
        onOpen={onOpen}
      />
    );

    expect(screen.getByTestId(`${TEST_SUBJ}-open`)).toHaveTextContent('2 shared observables');
  });

  it('previews the first three values', () => {
    renderWithTestingProviders(
      <SharedObservablesCell
        similarCase={similarCase({
          observables: [ip('10.0.0.8'), host('ws-1'), ip('10.0.0.9'), host('ws-2')],
          totalObservables: 4,
        })}
        onOpen={onOpen}
      />
    );

    const preview = screen.getByTestId(`${TEST_SUBJ}-preview`);
    expect(preview).toHaveTextContent('10.0.0.8, ws-1, 10.0.0.9');
    expect(preview).toHaveAttribute('title', '10.0.0.8, ws-1, 10.0.0.9');
  });

  it('opens the shared observables of its case', async () => {
    const theCase = similarCase({ observables: [ip('10.0.0.8')], totalObservables: 1 });
    renderWithTestingProviders(<SharedObservablesCell similarCase={theCase} onOpen={onOpen} />);

    await userEvent.click(screen.getByTestId(`${TEST_SUBJ}-open`));

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(theCase);
  });
});
