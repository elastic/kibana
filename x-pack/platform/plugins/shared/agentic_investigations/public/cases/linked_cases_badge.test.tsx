/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import { SECURITY_SOLUTION_OWNER } from '@kbn/cases-plugin/common';
import { LinkedCasesBadge } from './linked_cases_badge';

const renderBadge = (
  cases: Array<{ id: string; title: string; owner: string }>,
  core = coreMock.createStart()
) => {
  core.application.getUrlForApp.mockImplementation(
    (appId, opts) => `/app/${appId}${opts?.path ?? ''}`
  );
  return {
    core,
    ...render(
      <EuiProvider colorMode="light">
        <KibanaContextProvider services={core}>
          <LinkedCasesBadge cases={cases} />
        </KibanaContextProvider>
      </EuiProvider>
    ),
  };
};

describe('LinkedCasesBadge', () => {
  it('renders nothing when there are no linked cases', () => {
    const { container } = renderBadge([]);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders a single-case badge that navigates to the case on click', () => {
    const { core } = renderBadge([
      { id: 'case-1', title: 'Suspicious login', owner: SECURITY_SOLUTION_OWNER },
    ]);

    const badge = screen.getByTestId('investigationLinkedCasesBadge');
    expect(badge).toHaveTextContent('In case');

    fireEvent.click(badge);

    expect(core.application.navigateToApp).toHaveBeenCalledWith('securitySolutionUI', {
      path: '/cases/case-1',
    });
  });

  it('renders a count badge with a popover listing all linked cases when multiple exist', () => {
    const { core } = renderBadge([
      { id: 'case-1', title: 'Case Alpha', owner: SECURITY_SOLUTION_OWNER },
      { id: 'case-2', title: 'Case Beta', owner: SECURITY_SOLUTION_OWNER },
    ]);

    const badge = screen.getByTestId('investigationLinkedCasesBadge');
    expect(badge).toHaveTextContent('2 cases');

    fireEvent.click(badge);

    const link = screen.getByTestId('investigationLinkedCaseLink-case-2');
    expect(link).toHaveTextContent('Case Beta');

    fireEvent.click(link);
    expect(core.application.navigateToApp).toHaveBeenCalledWith('securitySolutionUI', {
      path: '/cases/case-2',
    });
  });
});
