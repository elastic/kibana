/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import type {
  KiConnection,
  KiConnectionEnd,
} from '../../../../../../common/http_api/knowledge_indicators';
import { useKiConnections } from '../../../../hooks/use_ki_connections';
import { KiConnectionsSection } from './ki_connections_section';

const mockOpenKi = jest.fn();
const mockGetKiLinkProps = jest.fn(({ id }: { id: string }) => ({
  href: `/kd?doc=${id}`,
  onClick: mockOpenKi,
}));

jest.mock('../../../../hooks/use_selected_ki', () => ({
  useSelectedKi: () => ({ getKiLinkProps: mockGetKiLinkProps }),
}));

jest.mock('../../../../hooks/use_ki_connections', () => ({
  useKiConnections: jest.fn(),
}));

const mockUseKiConnections = jest.mocked(useKiConnections);

const connection = (
  relation: string,
  ki: KiConnectionEnd,
  relationshipTitle?: string
): KiConnection => ({
  relationship: {
    id: `rel-${relation}-${ki.id}`,
    ...(relationshipTitle !== undefined ? { title: relationshipTitle } : {}),
  },
  relation,
  direction: 'outgoing',
  ki,
});

const active = (id: string, type: string, title?: string): KiConnectionEnd => ({
  id,
  index: 'backing-1',
  status: 'active',
  type,
  ...(title !== undefined ? { title } : {}),
});

type HookResult = ReturnType<typeof useKiConnections>;

const renderSection = (result: Partial<HookResult> = {}) => {
  mockUseKiConnections.mockReturnValue({
    connections: [],
    truncated: false,
    isLoading: false,
    error: undefined,
    ...result,
  });

  return render(
    <I18nProvider>
      <EuiProvider>
        <KiConnectionsSection aiIndexId="sample-ki" kiId="ki-1" />
      </EuiProvider>
    </I18nProvider>
  );
};

describe('KiConnectionsSection', () => {
  beforeEach(() => {
    mockOpenKi.mockReset();
    mockGetKiLinkProps.mockClear();
  });

  it('asks for the connections of the open document', () => {
    renderSection();

    expect(mockUseKiConnections).toHaveBeenCalledWith({
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
    });
  });

  it('starts open and lists each group with the relation, the type and links to the other end', () => {
    renderSection({
      connections: [
        connection(
          'supplies',
          active('cat-1', 'entity.product_category', "Men's Clothing"),
          "Elitelligence supplies Men's Clothing"
        ),
        connection('supplies', active('sup-1', 'entity.supplier', 'Acme')),
      ],
    });

    const section = screen.getByTestId('contextKiConnectionsSection');
    expect(section.querySelector('button')).toHaveAttribute('aria-expanded', 'true');

    const list = screen.getByTestId('contextKiConnectionsList');
    expect(within(list).getAllByText('Supplies')).toHaveLength(2);
    expect(within(list).getByText('Product category')).toBeInTheDocument();
    expect(within(list).getByText('Supplier')).toBeInTheDocument();
    expect(screen.getAllByTestId('contextKiConnectionsGroup')).toHaveLength(2);

    const links = screen.getAllByTestId('contextKiConnectionsLink');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveTextContent("Men's Clothing");
    expect(links[0]).toHaveAttribute('href', '/kd?doc=cat-1');
    expect(links[0]).toHaveAttribute('title', "Elitelligence supplies Men's Clothing");
    expect(links[0]).toHaveAttribute('data-ebt-action', 'open_connection');
    expect(links[1]).toHaveTextContent('Acme');

    fireEvent.click(links[0]);
    expect(mockOpenKi).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('contextKiMentionsSection')).not.toBeInTheDocument();
  });

  it('falls back to the id and marks a document that is not active', () => {
    renderSection({
      connections: [
        connection('hosts', {
          id: 'svc-1',
          index: 'backing-1',
          status: 'deleted',
          type: 'entity.service',
        }),
      ],
    });

    expect(screen.getByTestId('contextKiConnectionsLink')).toHaveTextContent('svc-1');
    expect(screen.getByTestId('contextKiConnectionsStatus')).toHaveTextContent('deleted');
  });

  it('shows a document that cannot be opened as plain text', () => {
    renderSection({
      connections: [connection('hosts', { id: 'gone', title: 'Gone service' })],
    });

    expect(screen.getByText('Gone service')).toBeInTheDocument();
    expect(screen.queryByTestId('contextKiConnectionsLink')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextKiConnectionsStatus')).not.toBeInTheDocument();
  });

  it('shows the first 3 of a group and expands the rest on demand', () => {
    renderSection({
      connections: ['a', 'b', 'c', 'd', 'e'].map((id) =>
        connection('supplies', active(id, 'entity.product_category'))
      ),
    });

    expect(screen.getAllByTestId('contextKiConnectionsLink')).toHaveLength(3);
    const toggle = screen.getByTestId('contextKiConnectionsToggle');
    expect(toggle).toHaveTextContent('Show 2 more');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const listId = toggle.getAttribute('aria-controls');
    expect(listId).toEqual(expect.any(String));
    expect(document.getElementById(listId as string)).toContainElement(
      screen.getAllByTestId('contextKiConnectionsLink')[0]
    );

    fireEvent.click(toggle);
    expect(toggle).toHaveTextContent('Show less');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByTestId('contextKiConnectionsLink')).toHaveLength(5);

    fireEvent.click(screen.getByText('Show less'));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByTestId('contextKiConnectionsLink')).toHaveLength(3);
  });

  it('lists the facts about an entity in a closed Mentioned in accordion', () => {
    renderSection({
      connections: [
        connection('about', active('f1', 'fact.pricing', 'Prices rose')),
        connection('about', active('f2', 'fact.support_issue', 'Login fails')),
        connection('about', active('f3', 'fact.support_issue', 'Slow checkout')),
      ],
    });

    expect(screen.getByTestId('contextKiConnectionsEmpty')).toHaveTextContent(
      'No connections yet.'
    );

    const mentions = screen.getByTestId('contextKiMentionsSection');
    const toggle = within(mentions).getByText('Mentioned in 3 facts').closest('button');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle as HTMLButtonElement);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(mentions).getByText('Pricing')).toBeInTheDocument();
    expect(within(mentions).getByText('Support issue')).toBeInTheDocument();
    const links = screen.getAllByTestId('contextKiMentionsLink');
    expect(links.map((link) => link.textContent)).toEqual([
      'Prices rose',
      'Login fails',
      'Slow checkout',
    ]);
    expect(links[0]).toHaveAttribute('href', '/kd?doc=f1');
  });

  it('uses the singular for one mention', () => {
    renderSection({
      connections: [connection('about', active('f1', 'fact.pricing'))],
    });

    expect(
      within(screen.getByTestId('contextKiMentionsSection')).getByText('Mentioned in 1 fact')
    ).toBeInTheDocument();
  });

  it('keeps an about relationship to an entity under Connected to', () => {
    renderSection({
      connections: [connection('about', active('e1', 'entity.supplier', 'Acme'))],
    });

    expect(
      within(screen.getByTestId('contextKiConnectionsList')).getByText('About')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('contextKiMentionsSection')).not.toBeInTheDocument();
  });

  it('says when the connections were cut at the limit', () => {
    renderSection({
      connections: [connection('supplies', active('a', 'entity.product_category'))],
      truncated: true,
    });

    expect(screen.getByTestId('contextKiConnectionsTruncated')).toHaveTextContent(
      'Showing the first 100 connections.'
    );
  });

  it('shows a skeleton while loading', () => {
    renderSection({ isLoading: true });

    expect(screen.getByTestId('contextKiConnectionsLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('contextKiConnectionsEmpty')).not.toBeInTheDocument();
  });

  it('shows an error', () => {
    renderSection({ error: new Error('boom') });

    expect(screen.getByTestId('contextKiConnectionsError')).toHaveTextContent(
      'Unable to load connections.'
    );
  });

  it('says when there are no connections', () => {
    renderSection();

    expect(screen.getByTestId('contextKiConnectionsEmpty')).toHaveTextContent(
      'No connections yet.'
    );
    expect(screen.queryByTestId('contextKiConnectionsList')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextKiMentionsSection')).not.toBeInTheDocument();
  });

  it('uses a custom link resolver without requiring index on the connection end', () => {
    const onGraphOpen = jest.fn();
    const getConnectionLinkProps = jest.fn((ki: KiConnectionEnd) => {
      if (ki.id === 'gone') {
        return undefined;
      }
      return { onClick: onGraphOpen };
    });

    mockUseKiConnections.mockReturnValue({
      connections: [
        connection('supplies', { id: 'linked', title: 'Linked', type: 'entity.product_category' }),
        connection('supplies', { id: 'gone', title: 'Plain only' }),
      ],
      truncated: false,
      isLoading: false,
      error: undefined,
    });

    render(
      <I18nProvider>
        <EuiProvider>
          <KiConnectionsSection
            aiIndexId="sample-ki"
            kiId="ki-1"
            getConnectionLinkProps={getConnectionLinkProps}
          />
        </EuiProvider>
      </I18nProvider>
    );

    expect(getConnectionLinkProps).toHaveBeenCalledWith(expect.objectContaining({ id: 'linked' }));
    expect(mockGetKiLinkProps).not.toHaveBeenCalled();

    const links = screen.getAllByTestId('contextKiConnectionsLink');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent('Linked');
    expect(links[0]).not.toHaveAttribute('href');
    expect(screen.getByText('Plain only')).toBeInTheDocument();

    fireEvent.click(links[0]);
    expect(onGraphOpen).toHaveBeenCalledTimes(1);
  });
});
