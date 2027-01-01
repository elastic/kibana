/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { mockCase, mockObservables } from '../../containers/mock';
import { ObservablesUtilityBar } from './observables_utility_bar';
import { renderWithTestingProviders } from '../../common/mock';
import { useCasesFeatures } from '../../common/use_cases_features';
import { KibanaServices } from '../../common/lib/kibana';

jest.mock('../../common/use_cases_features');

const getConfigMock = jest.spyOn(KibanaServices, 'getConfig');

describe('ObservablesUtilityBar', () => {
  const props = {
    caseData: { ...mockCase, observables: mockObservables, totalObservables: 2 },
    totalObservables: 2,
    isFiltered: false,
    isEnabled: true,
    onExtractObservablesChanged: jest.fn(),
    selectedObservables: [],
    canRunWorkflow: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    getConfigMock.mockReturnValue(undefined);
  });

  it('renders correctly', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
    renderWithTestingProviders(<ObservablesUtilityBar {...props} />);

    expect(screen.getByTestId('cases-observables-limit-usage')).toHaveTextContent(
      '2 of 50 observables'
    );
    expect(screen.getByTestId('extract-observables-switch')).toBeInTheDocument();
    expect(screen.getByTestId('cases-observables-add')).toBeInTheDocument();
  });

  it('shows the matches of every page while a search or filter is set', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
    renderWithTestingProviders(
      <ObservablesUtilityBar
        {...props}
        caseData={{ ...props.caseData, totalObservables: 48 }}
        totalObservables={12}
        isFiltered
      />
    );

    expect(screen.getByTestId('cases-observables-table-results-count')).toHaveTextContent(
      'Showing 12 observables'
    );
    expect(screen.getByTestId('cases-observables-limit-usage')).toHaveTextContent(
      '48 of 50 observables'
    );
  });

  it('does not repeat the case total as matches without a search or filter', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
    renderWithTestingProviders(<ObservablesUtilityBar {...props} />);

    expect(screen.queryByTestId('cases-observables-table-results-count')).not.toBeInTheDocument();
  });

  it('counts the case observables in both stores against the limit of 10,000', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
    getConfigMock.mockReturnValue({
      observablesTypeWrites: { enabled: true },
    } as ReturnType<typeof KibanaServices.getConfig>);
    renderWithTestingProviders(
      <ObservablesUtilityBar {...props} caseData={{ ...props.caseData, totalObservables: 1_234 }} />
    );

    expect(screen.getByTestId('cases-observables-limit-usage')).toHaveTextContent(
      '1,234 of 10,000 observables'
    );
  });

  it('says when the case holds more than the limit', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
    renderWithTestingProviders(
      <ObservablesUtilityBar {...props} caseData={{ ...props.caseData, totalObservables: 63 }} />
    );

    expect(screen.getByTestId('cases-observables-limit-usage')).toHaveTextContent(
      '63 observables, over the limit of 50'
    );
  });

  it('counts the case field observables when the case has no total', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
    renderWithTestingProviders(
      <ObservablesUtilityBar {...props} caseData={{ ...props.caseData, totalObservables: null }} />
    );

    expect(screen.getByTestId('cases-observables-limit-usage')).toHaveTextContent(
      `${mockObservables.length} of 50 observables`
    );
  });

  it('does not show the usage of a case without observables', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
    renderWithTestingProviders(
      <ObservablesUtilityBar
        {...props}
        caseData={{ ...mockCase, observables: [], totalObservables: 0 }}
        totalObservables={0}
      />
    );

    expect(screen.queryByTestId('cases-observables-limit-usage')).not.toBeInTheDocument();
  });

  it('renders the filters it is given', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: true,
    });
    renderWithTestingProviders(
      <ObservablesUtilityBar {...props} filters={<div data-test-subj="observables-filters" />} />
    );

    expect(screen.getByTestId('observables-filters')).toBeInTheDocument();
  });

  it('does not render auto extract observable section without platinum+ license', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: true,
      observablesAuthorized: false,
    });
    renderWithTestingProviders(<ObservablesUtilityBar {...props} />);

    expect(screen.getByTestId('cases-observables-limit-usage')).toBeInTheDocument();
    expect(screen.getByTestId('cases-observables-add')).toBeInTheDocument();

    expect(screen.queryByTestId('extract-observables-switch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('default-observable-types-modal-body')).not.toBeInTheDocument();
  });

  it('does not render auto extract observable section when extract observables is disabled', () => {
    (useCasesFeatures as jest.Mock).mockReturnValue({
      isExtractObservablesEnabled: false,
      observablesAuthorized: true,
    });
    renderWithTestingProviders(<ObservablesUtilityBar {...props} />);

    expect(screen.getByTestId('cases-observables-limit-usage')).toBeInTheDocument();
    expect(screen.getByTestId('cases-observables-add')).toBeInTheDocument();

    expect(screen.queryByTestId('extract-observables-switch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('default-observable-types-modal-body')).not.toBeInTheDocument();
  });
});
