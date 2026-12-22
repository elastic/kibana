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
import type { ReviewItemHttp } from '../../../../../common/http_api/review_items';
import { useResolveReviewItem } from '../../../hooks/use_resolve_review_item';
import { useReviewItems } from '../../../hooks/use_review_items';
import { useReviewItemsAccess } from '../../../hooks/use_review_items_access';
import { ReviewItemsPanel } from './review_items_panel';

jest.mock('../../../hooks/use_review_items', () => ({ useReviewItems: jest.fn() }));
jest.mock('../../../hooks/use_resolve_review_item', () => ({ useResolveReviewItem: jest.fn() }));
jest.mock('../../../hooks/use_review_items_access', () => ({ useReviewItemsAccess: jest.fn() }));

const reviewItem = (overrides: Partial<ReviewItemHttp> = {}): ReviewItemHttp => ({
  id: 'p-1',
  kind: 'changed',
  reason: 'The value changed: Upgraded',
  status: 'pending',
  suggested_id: 'f-new',
  suggested_content: 'Plan is Pro, up from Basic.',
  items: [
    { id: 'f-new', title: 'Current plan', content: 'Plan is Pro.' },
    { id: 'f-old', title: 'Plan', content: 'Plan is Basic.' },
  ],
  ...overrides,
});

describe('ReviewItemsPanel', () => {
  const resolve = jest.fn();

  const renderPanel = (
    items: ReviewItemHttp[],
    { total = items.length, error }: { total?: number; error?: Error } = {}
  ) => {
    jest.mocked(useReviewItems).mockReturnValue({ items, total, isLoading: false, error });
    return render(
      <I18nProvider>
        <EuiProvider>
          <ReviewItemsPanel aiIndexId="support" />
        </EuiProvider>
      </I18nProvider>
    );
  };

  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(useReviewItemsAccess).mockReturnValue({ canShow: true, canResolve: true });
    jest.mocked(useResolveReviewItem).mockReturnValue({ resolve, sending: [] });
  });

  it('shows both facts, the suggested one and what keeping it changes it to', () => {
    renderPanel([reviewItem()]);

    expect(screen.getByText('Changed value')).toBeInTheDocument();
    expect(screen.getByText('The value changed: Upgraded')).toBeInTheDocument();
    const suggested = within(screen.getByTestId('contextReviewItemFact-f-new'));
    expect(suggested.getByText('Plan is Pro.')).toBeInTheDocument();
    expect(suggested.getByTestId('contextReviewItemSuggested')).toBeInTheDocument();
    expect(suggested.getByTestId('contextReviewItemSuggestedContent')).toHaveTextContent(
      'Plan is Pro, up from Basic.'
    );
    const other = within(screen.getByTestId('contextReviewItemFact-f-old'));
    expect(other.getByText('Plan is Basic.')).toBeInTheDocument();
    expect(other.queryByTestId('contextReviewItemSuggested')).not.toBeInTheDocument();
    expect(other.queryByTestId('contextReviewItemSuggestedContent')).not.toBeInTheDocument();
  });

  it('keeps the fact a person picks, and offers no way to dismiss', () => {
    renderPanel([reviewItem()]);

    fireEvent.click(screen.getByTestId('contextReviewItemKeep-f-old'));

    expect(resolve).toHaveBeenCalledWith({ reviewItemId: 'p-1', keepId: 'f-old' });
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
      'Keep this fact',
      'Keep this fact',
    ]);
  });

  it('turns the buttons off for a user who may not resolve review items', () => {
    jest.mocked(useReviewItemsAccess).mockReturnValue({ canShow: true, canResolve: false });

    renderPanel([reviewItem()]);

    expect(screen.getByTestId('contextReviewItemKeep-f-new')).toBeDisabled();
    expect(screen.getByTestId('contextReviewItemKeep-f-old')).toBeDisabled();
  });

  it('turns off only the buttons of the review item whose pick is being sent', () => {
    jest.mocked(useResolveReviewItem).mockReturnValue({
      resolve,
      sending: [{ reviewItemId: 'p-1', keepId: 'f-new' }],
    });

    renderPanel([reviewItem(), reviewItem({ id: 'p-2', items: [{ id: 'f-3', title: 'Other' }] })]);

    expect(screen.getByTestId('contextReviewItemKeep-f-new')).toBeDisabled();
    expect(screen.getByTestId('contextReviewItemKeep-f-old')).toBeDisabled();
    expect(screen.getByTestId('contextReviewItemKeep-f-3')).toBeEnabled();
  });

  it('titles each fact one level below the panel title', () => {
    renderPanel([reviewItem()]);

    expect(screen.getByRole('heading', { level: 2, name: 'Review items' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Current plan' })).toBeInTheDocument();
  });

  it.each([
    ['outdated', 'contextReviewItemOutdated'],
    ['resolving', 'contextReviewItemResolving'],
  ] as const)('marks a review item that is %s and turns its buttons off', (status, badge) => {
    renderPanel([reviewItem({ status })]);

    expect(screen.getByTestId(badge)).toBeInTheDocument();
    expect(screen.getByTestId('contextReviewItemKeep-f-new')).toBeDisabled();
  });

  it('says how many review items are not listed', () => {
    renderPanel([reviewItem()], { total: 60 });

    expect(screen.getByTestId('contextReviewItemsShown')).toHaveTextContent(
      'Showing 1 of 60 review items.'
    );
  });

  it('says when there is nothing to review', () => {
    renderPanel([]);

    expect(screen.getByTestId('contextReviewItemsEmpty')).toHaveTextContent('Nothing to review.');
  });

  it('shows why the review items could not be loaded', () => {
    renderPanel([], { error: new Error('Missing privilege read_proposals') });

    expect(screen.getByTestId('contextReviewItemsError')).toHaveTextContent(
      'Missing privilege read_proposals'
    );
  });
});
