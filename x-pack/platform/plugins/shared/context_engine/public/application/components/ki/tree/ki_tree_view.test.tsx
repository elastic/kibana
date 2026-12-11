/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import type { AiIndexDreamingConfig } from '../../../../../common/dreaming';
import type {
  GetKiResponse,
  KiListItem,
  ListKiTypeCountsResponse,
  ListKisResponse,
} from '../../../../../common/http_api/knowledge_indicators';
import { listKiTestAiIndex, renderListKiWithProviders } from '../list/test_helpers';
import { KiTreeView } from './ki_tree_view';

const mockListKiTypeCounts = jest.fn();
const mockListKis = jest.fn();
const mockGetKi = jest.fn();
const mockUseAiIndexDreaming = jest.fn();

jest.mock('../../../api/knowledge_indicators', () => ({
  ...jest.requireActual('../../../api/knowledge_indicators'),
  listKiTypeCounts: (...args: unknown[]) => mockListKiTypeCounts(...args),
  listKis: (...args: unknown[]) => mockListKis(...args),
  getKi: (...args: unknown[]) => mockGetKi(...args),
}));

jest.mock('../../../hooks/use_memory_enabled', () => ({
  useMemoryEnabled: () => true,
}));

jest.mock('../../../hooks/use_ai_index_dreaming', () => ({
  useAiIndexDreaming: (...args: unknown[]) => mockUseAiIndexDreaming(...args),
}));

const INDEX = 'ai-index-idx-sample-ki';

const DREAMING_WITH_ENTITIES: AiIndexDreamingConfig = {
  enabled: true,
  facts: [{ type: 'telemetry_location' }, { type: 'component_behavior' }],
  entities: { nodes: [{ type: 'service' }, { type: 'alert' }] },
};

const TYPE_COUNTS: ListKiTypeCountsResponse = {
  types: [
    { type: 'memory.relationship', count: 120 },
    { type: 'fact.component_behavior', count: 66 },
    { type: 'fact.telemetry_location', count: 37 },
    { type: 'entity.alert', count: 35 },
    { type: 'entity.service', count: 18 },
  ],
  truncated: false,
};

const makeKis = (type: string, count: number, prefix = type): KiListItem[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i + 1}`,
    index: INDEX,
    type,
    title: `${prefix} ${i + 1}`,
    status: 'active',
  }));

const listResponse = (kis: KiListItem[], total = kis.length): ListKisResponse => ({
  kis,
  total,
  summary: { total, counts_by_type: [] },
});

const kiResponse = (id: string, type: string): GetKiResponse => ({
  id,
  document: { id, type, title: `${type} doc`, content: 'Body' },
});

const renderView = (initialPath?: string) =>
  renderListKiWithProviders(
    <KiTreeView aiIndex={listKiTestAiIndex} viewMode="list" onViewModeChange={jest.fn()} />,
    initialPath ? { initialPath } : {}
  );

const getTypeItem = (type: string) => screen.getByTestId(`contextKiTreeType-${type}`);
const getTypeRow = (type: string) =>
  within(getTypeItem(type)).getAllByTestId('contextKiTreeTypeRow')[0];

describe('KiTreeView', () => {
  beforeEach(() => {
    mockUseAiIndexDreaming.mockReturnValue({
      dreaming: DREAMING_WITH_ENTITIES,
      workflowIds: [],
      isLoading: false,
      isError: false,
    });
    mockListKiTypeCounts.mockResolvedValue(TYPE_COUNTS);
    mockListKis.mockImplementation(
      (_http: unknown, { type, size }: { type: string; size: number }) => {
        const count = TYPE_COUNTS.types.find((entry) => entry.type === type)?.count ?? 0;
        return Promise.resolve(listResponse(makeKis(type, Math.min(size, count)), count));
      }
    );
    mockGetKi.mockImplementation((_http: unknown, { kiId }: { kiId: string }) =>
      Promise.resolve(kiResponse(kiId, 'entity.service'))
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('opens on Entities and Facts with every type closed and no documents loaded', async () => {
    renderView();

    const tree = await screen.findByRole('tree', { name: 'Knowledge documents' });
    const entities = screen.getByTestId('contextKiTreeGroup-entity');
    const facts = screen.getByTestId('contextKiTreeGroup-fact');

    expect(entities).toHaveAttribute('aria-expanded', 'true');
    expect(facts).toHaveAttribute('aria-expanded', 'true');
    expect(within(entities).getAllByTestId('contextKiTreeGroupCount')[0]).toHaveTextContent('53');
    expect(within(facts).getAllByTestId('contextKiTreeGroupCount')[0]).toHaveTextContent('103');
    // Config order, not count order.
    expect(
      within(entities)
        .getAllByRole('treeitem')
        .map((item) => item.getAttribute('data-test-subj'))
    ).toEqual(['contextKiTreeType-entity.service', 'contextKiTreeType-entity.alert']);
    expect(getTypeItem('entity.service')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('contextKiTreeTypeCount')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextKiTreeGroup-other')).not.toBeInTheDocument();
    expect(within(tree).queryByText(/relationship/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('contextListKiHeaderCount')).toHaveTextContent('156');
    expect(screen.queryByTestId('contextListKiTiles')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextKiViewerPlaceholder')).toBeInTheDocument();
    expect(mockListKis).not.toHaveBeenCalled();
    expect(mockListKiTypeCounts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ aiIndexId: 'sample-ki', status: ['active'] })
    );
  });

  it('loads the documents of a type when it opens, a page at a time', async () => {
    renderView();
    await screen.findByRole('tree');

    fireEvent.click(getTypeRow('fact.telemetry_location'));

    expect(getTypeItem('fact.telemetry_location')).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() =>
      expect(
        within(getTypeItem('fact.telemetry_location')).getAllByTestId('contextKiTreeDoc')
      ).toHaveLength(25)
    );
    expect(mockListKis).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'fact.telemetry_location',
        size: 25,
        status: ['active'],
        sort: 'updated',
      })
    );
    expect(mockListKis).toHaveBeenCalledTimes(1);

    const showMore = within(getTypeItem('fact.telemetry_location')).getByTestId(
      'contextKiTreeShowMore'
    );
    expect(showMore).toHaveTextContent('Show 12 more');

    fireEvent.click(showMore);

    await waitFor(() =>
      expect(
        within(getTypeItem('fact.telemetry_location')).getAllByTestId('contextKiTreeDoc')
      ).toHaveLength(37)
    );
    expect(mockListKis).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'fact.telemetry_location', size: 50 })
    );
    expect(
      within(getTypeItem('fact.telemetry_location')).queryByTestId('contextKiTreeShowMore')
    ).not.toBeInTheDocument();
  });

  it('highlights the selected document and shows where it sits above its title', async () => {
    const { history } = renderView();
    await screen.findByRole('tree');

    fireEvent.click(getTypeRow('entity.service'));
    const docs = await within(getTypeItem('entity.service')).findAllByTestId('contextKiTreeDoc');
    fireEvent.click(docs[1]);

    expect(history.location.pathname).toBe(`/ai_index/sample-ki/knowledge_documents/${INDEX}`);
    expect(history.location.search).toBe('?doc=entity.service-2');
    await waitFor(() => expect(docs[1]).toHaveAttribute('aria-selected', 'true'));
    expect(docs[0]).toHaveAttribute('aria-selected', 'false');
    expect(await screen.findByTestId('contextKiViewerBreadcrumb')).toHaveTextContent(
      'Entities / Service'
    );
    expect(screen.queryByTestId('contextKiViewerPlaceholder')).not.toBeInTheDocument();
  });

  it('opens the type of a deep-linked document and highlights it', async () => {
    renderView(`/ai_index/sample-ki/knowledge_documents/${INDEX}?doc=entity.service-3`);

    await waitFor(() =>
      expect(getTypeItem('entity.service')).toHaveAttribute('aria-expanded', 'true')
    );
    const docs = await within(getTypeItem('entity.service')).findAllByTestId('contextKiTreeDoc');
    expect(docs[2]).toHaveAttribute('aria-selected', 'true');
    expect(getTypeItem('entity.alert')).toHaveAttribute('aria-expanded', 'false');
  });

  it('has no Entities group when the AI index has no entity documents', async () => {
    mockListKiTypeCounts.mockResolvedValue({
      types: TYPE_COUNTS.types.filter(({ type }) => !type.startsWith('entity.')),
      truncated: false,
    });
    renderView();

    await screen.findByRole('tree');
    expect(screen.queryByTestId('contextKiTreeGroup-entity')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextKiTreeGroup-fact')).toBeInTheDocument();
    expect(screen.getByTestId('contextListKiHeaderCount')).toHaveTextContent('103');
  });

  it('still lists entity documents when the dreaming config has no entity types', async () => {
    mockUseAiIndexDreaming.mockReturnValue({
      dreaming: { enabled: false },
      workflowIds: [],
      isLoading: false,
      isError: false,
    });
    renderView();

    await screen.findByRole('tree');
    expect(screen.getByTestId('contextKiTreeGroup-entity')).toBeInTheDocument();
    expect(screen.getByTestId('contextListKiHeaderCount')).toHaveTextContent('156');
  });

  it('opens a collapsed group when a search matches its types', async () => {
    renderView();
    await screen.findByRole('tree');
    fireEvent.click(
      within(screen.getByTestId('contextKiTreeGroup-entity')).getAllByTestId(
        'contextKiTreeGroupRow'
      )[0]
    );
    expect(screen.getByTestId('contextKiTreeGroup-entity')).toHaveAttribute(
      'aria-expanded',
      'false'
    );

    mockListKiTypeCounts.mockResolvedValue({
      types: [{ type: 'entity.service', count: 2 }],
      truncated: false,
    });
    const searchBox = screen.getByTestId('contextListKiSearchBox');
    fireEvent.change(searchBox, { target: { value: 'checkout' } });
    fireEvent.keyDown(searchBox, { key: 'Enter', code: 'Enter' });

    await waitFor(() =>
      expect(screen.getByTestId('contextKiTreeGroup-entity')).toHaveAttribute(
        'aria-expanded',
        'true'
      )
    );
    await waitFor(() =>
      expect(mockListKis).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'entity.service', query: 'checkout' })
      )
    );
  });

  it('lists types outside Entities and Facts in their own group', async () => {
    mockListKiTypeCounts.mockResolvedValue({
      types: [
        { type: 'runbook', count: 4 },
        { type: 'playbook', count: 2 },
      ],
      truncated: false,
    });
    renderView();

    const other = await screen.findByTestId('contextKiTreeGroup-other');
    expect(within(other).getAllByTestId('contextKiTreeGroupCount')[0]).toHaveTextContent('6');
    expect(screen.queryByTestId('contextKiTreeGroup-entity')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextKiTreeGroup-fact')).not.toBeInTheDocument();
  });

  it('narrows the tree to the matching types while searching, and resets when cleared', async () => {
    renderView();
    await screen.findByRole('tree');

    mockListKiTypeCounts.mockImplementation((_http: unknown, { query }: { query?: string }) =>
      Promise.resolve(
        query === 'latency'
          ? {
              types: [
                { type: 'entity.service', count: 2 },
                { type: 'fact.telemetry_location', count: 1 },
              ],
              truncated: false,
            }
          : TYPE_COUNTS
      )
    );
    mockListKis.mockImplementation(
      (_http: unknown, { type, query }: { type: string; query?: string }) =>
        Promise.resolve(
          listResponse(
            makeKis(type, query ? (type === 'entity.service' ? 2 : 1) : 5, `${type}-match`)
          )
        )
    );

    const searchBox = screen.getByTestId('contextListKiSearchBox');
    fireEvent.change(searchBox, { target: { value: 'latency' } });
    fireEvent.keyDown(searchBox, { key: 'Enter', code: 'Enter' });

    await waitFor(() =>
      expect(screen.queryByTestId('contextKiTreeType-entity.alert')).not.toBeInTheDocument()
    );
    expect(getTypeItem('entity.service')).toHaveAttribute('aria-expanded', 'true');
    expect(getTypeItem('fact.telemetry_location')).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() =>
      expect(within(getTypeItem('entity.service')).getAllByTestId('contextKiTreeDoc')).toHaveLength(
        2
      )
    );
    expect(mockListKis).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'entity.service', query: 'latency' })
    );
    expect(mockListKiTypeCounts).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ query: 'latency', status: ['active'] })
    );

    fireEvent.change(searchBox, { target: { value: '' } });
    fireEvent.keyDown(searchBox, { key: 'Enter', code: 'Enter' });

    await waitFor(() => expect(getTypeItem('entity.alert')).toBeInTheDocument());
    expect(getTypeItem('entity.service')).toHaveAttribute('aria-expanded', 'false');
    expect(getTypeItem('fact.telemetry_location')).toHaveAttribute('aria-expanded', 'false');
  });

  it('loads documents for a new search only once its matching types are known', async () => {
    const countsFor: Record<string, ListKiTypeCountsResponse> = {
      latency: { types: [{ type: 'entity.service', count: 2 }], truncated: false },
      timeout: { types: [{ type: 'entity.alert', count: 1 }], truncated: false },
    };
    let releaseTimeoutCounts: () => void = () => {};
    mockListKiTypeCounts.mockImplementation((_http: unknown, { query }: { query?: string }) => {
      if (query === 'timeout') {
        return new Promise((resolve) => {
          releaseTimeoutCounts = () => resolve(countsFor.timeout);
        });
      }
      return Promise.resolve(query ? countsFor[query] : TYPE_COUNTS);
    });
    mockListKis.mockImplementation((_http: unknown, { type }: { type: string }) =>
      Promise.resolve(listResponse(makeKis(type, 1)))
    );
    renderView();
    await screen.findByRole('tree');

    const searchBox = screen.getByTestId('contextListKiSearchBox');
    fireEvent.change(searchBox, { target: { value: 'latency' } });
    fireEvent.keyDown(searchBox, { key: 'Enter', code: 'Enter' });
    await waitFor(() =>
      expect(within(getTypeItem('entity.service')).getAllByTestId('contextKiTreeDoc')).toHaveLength(
        1
      )
    );
    expect(mockListKis).toHaveBeenCalledTimes(1);

    fireEvent.change(searchBox, { target: { value: 'timeout' } });
    fireEvent.keyDown(searchBox, { key: 'Enter', code: 'Enter' });
    await waitFor(() =>
      expect(mockListKiTypeCounts).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ query: 'timeout' })
      )
    );
    // The previous answer's open type is not asked again with the new search text.
    expect(mockListKis).toHaveBeenCalledTimes(1);

    releaseTimeoutCounts();
    const alert = await screen.findByTestId('contextKiTreeType-entity.alert');
    await within(alert).findAllByTestId('contextKiTreeDoc');
    expect(mockListKis).toHaveBeenCalledTimes(2);
    expect(mockListKis).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'entity.alert', query: 'timeout' })
    );
  });

  it('offers to clear the filters when nothing matches', async () => {
    renderView();
    await screen.findByRole('tree');
    mockListKiTypeCounts.mockResolvedValue({ types: [], truncated: false });

    fireEvent.change(screen.getByTestId('contextListKiStatusFilter'), {
      target: { value: 'expired' },
    });

    expect(await screen.findByTestId('contextListKiNoResults')).toBeInTheDocument();
    expect(mockListKiTypeCounts).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ status: ['expired'] })
    );
  });

  it('shows an empty prompt when the AI index has no documents', async () => {
    mockListKiTypeCounts.mockResolvedValue({ types: [], truncated: false });
    renderView();

    expect(await screen.findByTestId('contextListKiEmpty')).toBeInTheDocument();
    expect(screen.queryByRole('tree')).not.toBeInTheDocument();
  });

  it('shows an error when the types cannot be loaded', async () => {
    mockListKiTypeCounts.mockRejectedValue(new Error('boom'));
    renderView();

    expect(await screen.findByTestId('contextListKiError')).toBeInTheDocument();
  });

  it('offers a retry when the documents of a type cannot be loaded', async () => {
    mockListKis.mockRejectedValueOnce(new Error('boom'));
    renderView();
    await screen.findByRole('tree');

    fireEvent.click(getTypeRow('entity.alert'));

    const retry = await within(getTypeItem('entity.alert')).findByTestId('contextKiTreeRetry');
    fireEvent.click(retry);

    await waitFor(() =>
      expect(within(getTypeItem('entity.alert')).getAllByTestId('contextKiTreeDoc')).toHaveLength(
        25
      )
    );
  });
});
