/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { OBSERVABLE_TYPE_IPV4 } from '../../../../common/constants';
import { basicCase } from '../../../containers/mock';
import { createObservablesListMock } from '../../observables/use_observables_list.mock';
import { CaseViewObservables } from './case_view_observables';
import { renderWithTestingProviders } from '../../../common/mock';
import { useCasesFeatures } from '../../../common/use_cases_features';

jest.mock('../../../common/use_cases_features');

describe('Case View Page observables tab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
  });

  it('should render the utility bar for the observables table', async () => {
    renderWithTestingProviders(
      <CaseViewObservables
        caseData={{ ...basicCase, totalObservables: 2 }}
        list={createObservablesListMock()}
        onUpdateField={jest.fn()}
      />
    );

    // The list has rows, so only the utility bar offers to add one.
    expect((await screen.findAllByTestId('cases-observables-add')).length).toBe(1);
    expect(screen.getByTestId('cases-observables-limit-usage')).toHaveTextContent(
      '2 of 50 observables'
    );
  });

  it('should render the observable table', async () => {
    renderWithTestingProviders(
      <CaseViewObservables
        caseData={basicCase}
        list={createObservablesListMock()}
        onUpdateField={jest.fn()}
      />
    );

    expect(await screen.findByTestId('cases-observables-table')).toBeInTheDocument();
  });

  it('calls onUpdateField with the new (not stale) extractObservables value when toggled', async () => {
    const onUpdateField = jest.fn();
    renderWithTestingProviders(
      <CaseViewObservables
        caseData={{ ...basicCase, settings: { ...basicCase.settings, extractObservables: false } }}
        list={createObservablesListMock()}
        onUpdateField={onUpdateField}
      />
    );

    const toggle = await screen.findByTestId('extract-observables-switch');
    await userEvent.click(toggle);

    expect(onUpdateField).toHaveBeenCalledWith({
      key: 'settings',
      value: { ...basicCase.settings, extractObservables: true },
    });
  });

  it('counts every observable of the case when nothing filters the list', () => {
    renderWithTestingProviders(
      <CaseViewObservables
        caseData={{ ...basicCase, totalObservables: 120 }}
        list={createObservablesListMock({ total: 2 })}
        onUpdateField={jest.fn()}
      />
    );

    expect(screen.getByTestId('case-view-attachment-badge-observables')).toHaveTextContent('120');
  });

  it('counts the matches while searching', () => {
    renderWithTestingProviders(
      <CaseViewObservables
        caseData={{ ...basicCase, totalObservables: 120 }}
        list={createObservablesListMock({ total: 2 })}
        searchTerm="10.0"
        onUpdateField={jest.fn()}
      />
    );

    expect(screen.getByTestId('case-view-attachment-badge-observables')).toHaveTextContent('2');
  });

  it('counts the matches while filtering by type', () => {
    renderWithTestingProviders(
      <CaseViewObservables
        caseData={{ ...basicCase, totalObservables: 120 }}
        list={createObservablesListMock({ total: 2, selectedTypeKeys: [OBSERVABLE_TYPE_IPV4.key] })}
        onUpdateField={jest.fn()}
      />
    );

    expect(screen.getByTestId('case-view-attachment-badge-observables')).toHaveTextContent('2');
  });
});
