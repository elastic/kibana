/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { MemoryRouter, Route } from 'react-router-dom';
import { GroupByControl } from './group_by_control';
import type { GroupBy } from './grouping';

let location: { search: string } = { search: '' };

const renderControl = (group: GroupBy, search = '') =>
  render(
    <EuiProvider>
      <I18nProvider>
        <MemoryRouter initialEntries={[`/knowledge/wiki${search}`]}>
          <GroupByControl group={group} />
          <Route
            path="*"
            render={(props) => {
              location = props.location;
              return null;
            }}
          />
        </MemoryRouter>
      </I18nProvider>
    </EuiProvider>
  );

describe('GroupByControl', () => {
  it('shows the label and the current grouping on a button, with no native select', () => {
    const { container } = renderControl('team');
    expect(screen.getByTestId('nightshiftKnowledgeGroupBy')).toHaveTextContent('Group by: Team');
    expect(container.querySelector('select')).toBeNull();
  });

  it('opens an EUI popover list with every grouping, and None is one of them', () => {
    renderControl('type');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    expect(screen.getByTestId('nightshiftKnowledgeGroupByPanel')).toBeInTheDocument();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'None',
      'Type',
      'Team',
      'Service',
      'Confidence',
      'Source',
      'Investigation',
    ]);
    expect(screen.getByTestId('nightshiftKnowledgeGroupByOption-type')).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  it('puts the choice in the URL; Type is the default so it adds nothing, None says so', () => {
    renderControl('type', '?view=list&type=runbook');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-service'));
    expect(new URLSearchParams(location.search).get('group')).toBe('service');
    expect(new URLSearchParams(location.search).get('type')).toBe('runbook');

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-none'));
    expect(new URLSearchParams(location.search).get('group')).toBe('none');

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-type'));
    expect(new URLSearchParams(location.search).has('group')).toBe(false);
  });
});
