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
import { readSavedGroup, type GroupBy } from './grouping';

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
      'Connector',
      'Tag',
      'Learn method',
    ]);
    expect(screen.getByTestId('nightshiftKnowledgeGroupByOption-type')).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  it("puts the choice in the URL, always, and remembers it as the person's own default", () => {
    window.localStorage.clear();
    renderControl('team', '?view=list&type=runbook');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-service'));
    expect(new URLSearchParams(location.search).get('group')).toBe('service');
    expect(new URLSearchParams(location.search).get('type')).toBe('runbook');
    expect(readSavedGroup()).toBe('service');

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-none'));
    expect(new URLSearchParams(location.search).get('group')).toBe('none');

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-team'));
    expect(new URLSearchParams(location.search).get('group')).toBe('team');
  });

  it('says only memory entries have tags, in the Tag option tooltip', () => {
    renderControl('team');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    const option = screen.getByTestId('nightshiftKnowledgeGroupByOption-tag');
    expect(
      option.getAttribute('title') ?? option.querySelector('[title]')?.getAttribute('title')
    ).toBe('Only memory entries have tags');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupByOption-tag'));
    expect(new URLSearchParams(location.search).get('group')).toBe('tag');
  });

  it('shows how many values each option has, dims one-value options and says nothing for None', () => {
    render(
      <EuiProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={['/knowledge/wiki']}>
            <GroupByControl
              group="team"
              valueCounts={{
                type: 9,
                team: 14,
                service: 1,
                confidence: 3,
                source: 5,
                connector: 4,
                tag: 7,
              }}
            />
          </MemoryRouter>
        </I18nProvider>
      </EuiProvider>
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupBy'));
    const text = (id: string) => screen.getByTestId(`nightshiftKnowledgeGroupByOption-${id}`);
    expect(text('team')).toHaveTextContent('Team14');
    expect(text('team')).not.toHaveTextContent('values');
    expect(text('service')).toHaveTextContent('Service1');
    expect(text('tag')).toHaveTextContent('Tag7');
    expect(text('none')).toHaveTextContent(/^None$/);
    expect(text('service').className).not.toEqual(text('team').className);
  });
});
