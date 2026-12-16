/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { getNodeId } from '../helpers';
import { packTypeLayout } from '../graph/layout/pack_layout';
import { DiscoveryBreadcrumbs } from './discovery_breadcrumbs';

const layout = packTypeLayout([
  { type: `${FACT_TYPE_PREFIX}query`, count: 6 },
  { type: `${FACT_TYPE_PREFIX}policy`, count: 2 },
  { type: `${ENTITY_TYPE_PREFIX}user`, count: 4 },
]);

const factGroupId = getNodeId('group', 'fact');
const factQueryTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);

const renderBreadcrumbs = ({
  focus,
  onFocusChange = jest.fn(),
}: {
  focus: string | undefined;
  onFocusChange?: (next: string | undefined) => void;
}) =>
  render(
    <I18nProvider>
      <DiscoveryBreadcrumbs layout={layout} focus={focus} onFocusChange={onFocusChange} />
    </I18nProvider>
  );

describe('DiscoveryBreadcrumbs', () => {
  it('shows only All at the root focus and it is not clickable', () => {
    renderBreadcrumbs({ focus: undefined });

    expect(screen.getByTestId('contextDiscoveryGraphBreadcrumbs')).toHaveTextContent('All');
    expect(screen.queryByRole('button', { name: 'All' })).not.toBeInTheDocument();
  });

  it('shows All, the group, and the type at a type focus with only the type not clickable', () => {
    renderBreadcrumbs({ focus: factQueryTypeId });

    expect(screen.getByTestId('contextDiscoveryGraphBreadcrumbs')).toHaveTextContent('All');
    expect(screen.getByTestId('contextDiscoveryGraphBreadcrumbs')).toHaveTextContent('Facts');
    expect(screen.getByTestId('contextDiscoveryGraphBreadcrumbs')).toHaveTextContent('query');
    expect(screen.getByRole('button', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Facts' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'query' })).not.toBeInTheDocument();
  });

  it('marks only the last crumb as the current page', () => {
    renderBreadcrumbs({ focus: factQueryTypeId });

    const currentCrumbs = screen
      .getByTestId('contextDiscoveryGraphBreadcrumbs')
      .querySelectorAll('[aria-current="page"]');

    expect(currentCrumbs).toHaveLength(1);
    expect(currentCrumbs[0]).toHaveTextContent('query');
  });

  it('does not call onFocusChange when the current crumb is clicked', () => {
    const onFocusChange = jest.fn();
    renderBreadcrumbs({ focus: factQueryTypeId, onFocusChange });

    fireEvent.click(screen.getByText('query'));

    expect(onFocusChange).not.toHaveBeenCalled();
  });

  it('exposes the navigation landmark with its accessible name', () => {
    renderBreadcrumbs({ focus: undefined });

    expect(screen.getByRole('navigation', { name: 'Discovery graph navigation' })).toBeVisible();
  });

  it('capitalizes the group and type crumbs like the list view', () => {
    renderBreadcrumbs({ focus: factQueryTypeId });

    expect(screen.getByText('Facts')).toHaveStyle({ textTransform: 'capitalize' });
    expect(screen.getByText('query')).toHaveStyle({ textTransform: 'capitalize' });
  });

  it('keeps every crumb visible on a narrow window', () => {
    const originalWidth = window.innerWidth;
    window.innerWidth = 500;

    renderBreadcrumbs({ focus: factQueryTypeId });
    window.innerWidth = originalWidth;

    expect(screen.getByRole('button', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Facts' })).toBeInTheDocument();
    expect(screen.getByText('query')).toBeInTheDocument();
  });

  it('caps the width of the current crumb and keeps its full text as the title', () => {
    renderBreadcrumbs({ focus: factQueryTypeId });

    const currentCrumb = screen
      .getByTestId('contextDiscoveryGraphBreadcrumbs')
      .querySelector('[aria-current="page"]');

    expect(currentCrumb).toHaveAttribute('title', 'query');
    expect(currentCrumb?.className).toMatch(/isTruncated(?!Last)/);
  });

  it('calls onFocusChange with undefined when All is clicked', () => {
    const onFocusChange = jest.fn();
    renderBreadcrumbs({ focus: factQueryTypeId, onFocusChange });

    fireEvent.click(screen.getByRole('button', { name: 'All' }));

    expect(onFocusChange).toHaveBeenCalledWith(undefined);
  });

  it('calls onFocusChange with the group node id when the group crumb is clicked', () => {
    const onFocusChange = jest.fn();
    renderBreadcrumbs({ focus: factQueryTypeId, onFocusChange });

    fireEvent.click(screen.getByRole('button', { name: 'Facts' }));

    expect(onFocusChange).toHaveBeenCalledWith(factGroupId);
  });
});
