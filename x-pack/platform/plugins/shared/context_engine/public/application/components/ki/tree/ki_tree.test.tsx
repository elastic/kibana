/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React, { useState } from 'react';
import type { KiListItem } from '../../../../../common/http_api/knowledge_indicators';
import type { SelectedKi } from '../../../hooks/use_selected_ki';
import type { KiTypeGroupId } from '../shared/ki_type_groups';
import { KiTree } from './ki_tree';
import type { KiTreeGroupNode, KiTreeTypeNode } from './use_ki_tree';

const doc = (id: string, overrides: Partial<KiListItem> = {}): KiListItem => ({
  id,
  index: 'idx',
  type: 'entity.service',
  title: id,
  status: 'active',
  ...overrides,
});

const typeNode = (overrides: Partial<KiTreeTypeNode>): KiTreeTypeNode => ({
  type: 'entity.service',
  label: 'Service',
  count: 2,
  isExpanded: false,
  docs: undefined,
  isLoading: false,
  isLoadingMore: false,
  isError: false,
  nextPageCount: 0,
  isCapReached: false,
  ...overrides,
});

const SERVICE_DOCS = [doc('search'), doc('ingest')];

/** Holds the open state like the real hook, so keyboard toggles show up in the DOM. */
const StatefulTree = ({
  onSelectKi = jest.fn(),
  onShowMore = jest.fn(),
  selectedKi,
  serviceOverrides = {},
}: {
  onSelectKi?: (ki: KiListItem) => void;
  onShowMore?: (type: string) => void;
  selectedKi?: SelectedKi;
  serviceOverrides?: Partial<KiTreeTypeNode>;
}) => {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<KiTypeGroupId>>(new Set());
  const [openTypes, setOpenTypes] = useState<Set<string>>(new Set());
  const toggle = <T,>(set: Set<T>, value: T) => {
    const next = new Set(set);
    if (next.has(value)) {
      next.delete(value);
    } else {
      next.add(value);
    }
    return next;
  };
  const tree: KiTreeGroupNode[] = [
    {
      id: 'entity',
      label: 'Entities',
      description: 'The services, hosts, people and teams that facts mention',
      count: 37,
      isExpanded: !collapsedGroups.has('entity'),
      types: [
        typeNode({
          isExpanded: openTypes.has('entity.service'),
          docs: openTypes.has('entity.service') ? SERVICE_DOCS : undefined,
          ...serviceOverrides,
        }),
        typeNode({
          type: 'entity.alert',
          label: 'Alert',
          count: 35,
          isExpanded: openTypes.has('entity.alert'),
        }),
      ],
    },
    {
      id: 'fact',
      label: 'Facts',
      description: 'What agents learned in conversations',
      count: 1,
      isExpanded: !collapsedGroups.has('fact'),
      types: [typeNode({ type: 'fact.glossary', label: 'Glossary', count: 1 })],
    },
  ];
  return (
    <KiTree
      tree={tree}
      selectedKi={selectedKi}
      onSelectKi={onSelectKi}
      onToggleGroup={(id) => setCollapsedGroups((current) => toggle(current, id))}
      onToggleType={(type) => setOpenTypes((current) => toggle(current, type))}
      onShowMore={onShowMore}
      discoverHref="/app/discover"
    />
  );
};

const renderTree = (props: React.ComponentProps<typeof StatefulTree> = {}) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <StatefulTree {...props} />
      </EuiProvider>
    </I18nProvider>
  );

const item = (testSubj: string) => screen.getByTestId(testSubj);
const focus = (element: HTMLElement) => act(() => element.focus());
const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });

describe('KiTree', () => {
  it('uses tree roles, levels and aria-expanded', () => {
    renderTree();

    const tree = screen.getByRole('tree', { name: 'Knowledge documents' });
    const levels = within(tree)
      .getAllByRole('treeitem')
      .map((element) => element.getAttribute('aria-level'));
    expect(levels).toEqual(['1', '2', '2', '1', '2']);
    expect(item('contextKiTreeGroup-entity')).toHaveAttribute('aria-expanded', 'true');
    expect(item('contextKiTreeType-entity.service')).toHaveAttribute('aria-expanded', 'false');
    expect(within(tree).getAllByRole('group').length).toBeGreaterThan(0);
    expect(screen.getByRole('treeitem', { name: 'Service' })).toBe(
      item('contextKiTreeType-entity.service')
    );
    expect(screen.queryByTestId('contextKiTreeTypeCount')).not.toBeInTheDocument();
  });

  it('heads each group with its name, its total and a line on what it holds', () => {
    renderTree();

    const entities = item('contextKiTreeGroup-entity');
    expect(entities).toHaveAccessibleName('Entities 37 documents');
    expect(entities).toHaveAccessibleDescription(
      'The services, hosts, people and teams that facts mention'
    );
    expect(within(entities).getAllByTestId('contextKiTreeGroupCount')[0]).toHaveTextContent('37');
  });

  it('keeps a single tab stop, on the first item until another is focused', () => {
    renderTree();

    const focusable = screen
      .getAllByRole('treeitem')
      .filter((element) => element.getAttribute('tabindex') === '0');
    expect(focusable).toEqual([item('contextKiTreeGroup-entity')]);
  });

  it('moves with the arrow keys, Home and End, and opens and closes items', () => {
    renderTree();
    focus(item('contextKiTreeGroup-entity'));

    press('ArrowDown');
    expect(item('contextKiTreeType-entity.service')).toHaveFocus();
    expect(item('contextKiTreeType-entity.service')).toHaveAttribute('tabindex', '0');

    // Right opens a closed type, then moves into it.
    press('ArrowRight');
    expect(item('contextKiTreeType-entity.service')).toHaveAttribute('aria-expanded', 'true');
    expect(item('contextKiTreeType-entity.service')).toHaveFocus();
    press('ArrowRight');
    expect(screen.getAllByTestId('contextKiTreeDoc')[0]).toHaveFocus();

    // Left on a document goes back to its type; left on an open type closes it.
    press('ArrowLeft');
    expect(item('contextKiTreeType-entity.service')).toHaveFocus();
    press('ArrowLeft');
    expect(item('contextKiTreeType-entity.service')).toHaveAttribute('aria-expanded', 'false');

    press('End');
    expect(item('contextKiTreeType-fact.glossary')).toHaveFocus();
    press('Home');
    expect(item('contextKiTreeGroup-entity')).toHaveFocus();

    // Left on an open group closes it, and arrow down skips its hidden types.
    press('ArrowLeft');
    expect(item('contextKiTreeGroup-entity')).toHaveAttribute('aria-expanded', 'false');
    press('ArrowDown');
    expect(item('contextKiTreeGroup-fact')).toHaveFocus();
  });

  it('opens a type with Enter and selects a document with Enter or Space', () => {
    const onSelectKi = jest.fn();
    renderTree({ onSelectKi });
    focus(item('contextKiTreeType-entity.service'));

    press('Enter');
    expect(item('contextKiTreeType-entity.service')).toHaveAttribute('aria-expanded', 'true');

    press('ArrowDown');
    press('Enter');
    expect(onSelectKi).toHaveBeenLastCalledWith(SERVICE_DOCS[0]);

    press('ArrowDown');
    press(' ');
    expect(onSelectKi).toHaveBeenLastCalledWith(SERVICE_DOCS[1]);
  });

  it('marks the selected document and makes it the tab stop', () => {
    renderTree({
      selectedKi: { kiId: 'ingest', index: 'idx' },
      serviceOverrides: { isExpanded: true, docs: SERVICE_DOCS },
    });

    const [first, second] = screen.getAllByTestId('contextKiTreeDoc');
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(first).toHaveAttribute('aria-selected', 'false');
    expect(second).toHaveAttribute('tabindex', '0');
  });

  it('selects a document on click, without toggling its type', () => {
    const onSelectKi = jest.fn();
    renderTree({ onSelectKi, serviceOverrides: { isExpanded: true, docs: SERVICE_DOCS } });

    fireEvent.click(within(screen.getAllByTestId('contextKiTreeDoc')[0]).getByText('search'));

    expect(onSelectKi).toHaveBeenCalledWith(SERVICE_DOCS[0]);
    expect(item('contextKiTreeType-entity.service')).toHaveAttribute('aria-expanded', 'true');
  });

  it('loads the next page from the "Show more" item, by click or keyboard', () => {
    const onShowMore = jest.fn();
    renderTree({
      onShowMore,
      serviceOverrides: { isExpanded: true, docs: SERVICE_DOCS, count: 40, nextPageCount: 25 },
    });

    const showMore = item('contextKiTreeShowMore');
    expect(showMore).toHaveAccessibleName('Show 25 more');
    fireEvent.click(showMore);
    expect(onShowMore).toHaveBeenCalledWith('entity.service');

    focus(showMore);
    press('Enter');
    expect(onShowMore).toHaveBeenCalledTimes(2);
  });

  it('shows a spinner on the type row, and no placeholder rows, while its first page loads', () => {
    renderTree({ serviceOverrides: { isExpanded: true, docs: undefined, isLoading: true } });

    const type = item('contextKiTreeType-entity.service');
    expect(
      within(within(type).getByTestId('contextKiTreeTypeLoading')).getByRole('progressbar')
    ).toHaveAccessibleName('Loading documents');
    expect(within(type).queryAllByRole('treeitem')).toHaveLength(0);
    expect(within(type).queryByRole('group')).not.toBeInTheDocument();
  });

  it('points to Discover when a type has more documents than the list can page through', () => {
    renderTree({
      serviceOverrides: { isExpanded: true, docs: SERVICE_DOCS, count: 500, isCapReached: true },
    });

    const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
    const cap = item('contextKiTreeCapReached');
    expect(cap).toHaveAccessibleName('Showing the first 100 of this type. Open in Discover');

    fireEvent.click(cap);
    focus(cap);
    press('Enter');

    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(openSpy).toHaveBeenCalledWith('/app/discover', '_blank', 'noopener,noreferrer');
    openSpy.mockRestore();
  });
});
