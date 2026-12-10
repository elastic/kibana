/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, screen } from '@testing-library/react';
import React from 'react';
import { listKiTestAiIndex, renderListKiWithProviders } from './test_helpers';
import { KnowledgeDocumentsPanel } from '../knowledge_documents_panel';
import { LIST_KI_SEARCH_DEBOUNCE_MS } from './list_ki_search_box';

const mockUseKiTypeCounts = jest.fn();

jest.mock('../../../hooks/use_ki_type_counts', () => ({
  useKiTypeCounts: (args: unknown) => mockUseKiTypeCounts(args),
}));

describe('ListKiFiltersRow', () => {
  beforeEach(() => {
    mockUseKiTypeCounts.mockReturnValue({
      data: { types: [{ type: 'fact.glossary', count: 1 }], truncated: false },
      isLoading: false,
      isFetching: false,
      isPreviousData: false,
      isError: false,
      error: null,
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('renders search, status and sort, and no Type button (the tree replaces it)', () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);

    expect(screen.getByTestId('contextListKiSearchBox')).toHaveAttribute('placeholder', 'Search');
    expect(screen.getByTestId('contextListKiStatusFilter')).toHaveValue('active');
    expect(screen.getByTestId('contextListKiSortSelect')).toHaveValue('updated');
    expect(screen.queryByTestId('contextListKiTypeFilters')).not.toBeInTheDocument();
  });

  it('requests expired documents for the Expired status', () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);
    fireEvent.change(screen.getByTestId('contextListKiStatusFilter'), {
      target: { value: 'expired' },
    });

    expect(screen.getByTestId('contextListKiStatusFilter')).toHaveValue('expired');
    expect(mockUseKiTypeCounts).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: ['expired'] })
    );
  });

  it('keeps the sort choice in the sort select', () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);
    expect(screen.getByTestId('contextListKiSortSelect')).toHaveValue('updated');

    fireEvent.change(screen.getByTestId('contextListKiSortSelect'), {
      target: { value: 'title' },
    });

    expect(screen.getByTestId('contextListKiSortSelect')).toHaveValue('title');
  });

  it('requests every status for All statuses', () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);
    fireEvent.change(screen.getByTestId('contextListKiStatusFilter'), {
      target: { value: 'all' },
    });
    expect(mockUseKiTypeCounts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: ['active', 'deleted', 'verification_failed', 'expired'],
      })
    );
  });

  it('counts every type of active documents by default, without a search', () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);
    expect(mockUseKiTypeCounts).toHaveBeenLastCalledWith(
      expect.objectContaining({ aiIndexId: 'sample-ki', status: ['active'], query: undefined })
    );
  });

  it('submits search on Enter', () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);
    const searchBox = screen.getByTestId('contextListKiSearchBox');
    fireEvent.change(searchBox, { target: { value: 'refund' } });
    fireEvent.keyDown(searchBox, { key: 'Enter', code: 'Enter' });
    expect(mockUseKiTypeCounts).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'refund' })
    );
  });

  it('searches after a short pause while typing', () => {
    jest.useFakeTimers();
    try {
      renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);
      fireEvent.change(screen.getByTestId('contextListKiSearchBox'), {
        target: { value: 'refund' },
      });
      expect(mockUseKiTypeCounts).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: undefined })
      );
      act(() => {
        jest.advanceTimersByTime(LIST_KI_SEARCH_DEBOUNCE_MS);
      });
      expect(mockUseKiTypeCounts).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: 'refund' })
      );
    } finally {
      jest.useRealTimers();
    }
  });
});
