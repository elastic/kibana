/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { ContentListProvider } from '../../context';
import type { FindItemsResult, FindItemsParams } from '../../datasource';
import { useContentListSort } from './use_content_list_sort';
import type { SortingConfig, SortState } from './types';

describe('useContentListSort', () => {
  const mockFindItems = jest.fn(async (_params: FindItemsParams): Promise<FindItemsResult> => ({
    items: [],
    total: 0,
  }));

  const STORAGE_KEY = 'contentList:sort:test-list-listing';

  const getFeatures = ({
    initialSort,
    sorting,
    sortingDisabled,
  }: {
    initialSort?: SortState;
    sorting?: SortingConfig;
    sortingDisabled?: boolean;
  } = {}) => {
    if (sortingDisabled) {
      return { sorting: false as const };
    }
    if (sorting) {
      return { sorting };
    }
    if (initialSort) {
      return { sorting: { initialSort } };
    }
    return undefined;
  };

  const createWrapper = (options?: Parameters<typeof getFeatures>[0]) => {
    const features = getFeatures(options);
    return ({ children }: { children: React.ReactNode }) => (
      <ContentListProvider
        id="test-list"
        labels={{ entity: 'item', entityPlural: 'items' }}
        dataSource={{ findItems: mockFindItems }}
        features={features}
      >
        {children}
      </ContentListProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('initial state', () => {
    it('returns default sort (title ascending) when no initial sort specified', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper(),
      });

      expect(result.current.field).toBe('title');
      expect(result.current.direction).toBe('asc');
    });

    it('returns initial sort from features config', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper({ initialSort: { field: 'updatedAt', direction: 'desc' } }),
      });

      expect(result.current.field).toBe('updatedAt');
      expect(result.current.direction).toBe('desc');
    });

    it('falls back to the first allowed sort when initialSort is invalid', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const initialSort = { field: 'updatedAt', direction: 'asc' } as const;

      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper({
          sorting: {
            initialSort,
            fields: [
              { field: 'updatedAt', name: 'Last updated', allowedDirections: ['desc'] },
              { field: 'title', name: 'Name' },
            ],
          },
        }),
      });

      expect(result.current).toMatchObject({ field: 'updatedAt', direction: 'desc' });
      expect(warn).toHaveBeenCalledWith(
        '[ContentList] Ignoring an unregistered initialSort',
        initialSort
      );
    });

    it('returns isSupported true by default', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper(),
      });

      expect(result.current.isSupported).toBe(true);
    });

    it('returns isSupported false when sorting is disabled', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper({ sortingDisabled: true }),
      });

      expect(result.current.isSupported).toBe(false);
    });
  });

  describe('setSort', () => {
    it('updates field and direction', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper(),
      });

      act(() => {
        result.current.setSort('updatedAt', 'desc');
      });

      expect(result.current.field).toBe('updatedAt');
      expect(result.current.direction).toBe('desc');
    });

    it('updates only field when direction stays the same', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper({ initialSort: { field: 'title', direction: 'asc' } }),
      });

      act(() => {
        result.current.setSort('updatedAt', 'asc');
      });

      expect(result.current.field).toBe('updatedAt');
      expect(result.current.direction).toBe('asc');
    });

    it('updates only direction when field stays the same', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper({ initialSort: { field: 'title', direction: 'asc' } }),
      });

      act(() => {
        result.current.setSort('title', 'desc');
      });

      expect(result.current.field).toBe('title');
      expect(result.current.direction).toBe('desc');
    });

    it('leaves state and storage unchanged for an unregistered field', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      localStorage.setItem(STORAGE_KEY, 'updatedAt:desc');

      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper(),
      });

      act(() => {
        result.current.setSort('priority', 'asc');
      });

      expect(result.current).toMatchObject({ field: 'updatedAt', direction: 'desc' });
      expect(localStorage.getItem(STORAGE_KEY)).toBe('updatedAt:desc');
      expect(warn).toHaveBeenCalledWith(
        '[ContentList] Ignoring an unregistered sort passed to setSort',
        {
          field: 'priority',
          direction: 'asc',
        }
      );
    });

    it('is a no-op when sorting is disabled', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper({ sortingDisabled: true }),
      });

      const initialField = result.current.field;
      const initialDirection = result.current.direction;

      act(() => {
        result.current.setSort('updatedAt', 'desc');
      });

      // Sort should not change when disabled.
      expect(result.current.field).toBe(initialField);
      expect(result.current.direction).toBe(initialDirection);
    });

    it('can switch between registered sorts multiple times', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper(),
      });

      act(() => {
        result.current.setSort('title', 'desc');
      });

      act(() => {
        result.current.setSort('updatedAt', 'asc');
      });

      act(() => {
        result.current.setSort('updatedAt', 'desc');
      });

      expect(result.current.field).toBe('updatedAt');
      expect(result.current.direction).toBe('desc');
    });
  });

  describe('function stability', () => {
    it('provides stable setSort reference across renders', () => {
      const { result, rerender } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper(),
      });

      const firstSetSort = result.current.setSort;
      rerender();
      const secondSetSort = result.current.setSort;

      expect(firstSetSort).toBe(secondSetSort);
    });
  });

  describe('error handling', () => {
    it('throws when used outside provider', () => {
      // Suppress console.error for expected error.
      const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      expect(() => {
        renderHook(() => useContentListSort());
      }).toThrow(
        'ContentListContext is missing. Ensure your component is wrapped with ContentListProvider.'
      );

      consoleSpy.mockRestore();
    });
  });

  describe('persistence', () => {
    it('persists the sort to localStorage as `field:direction`', () => {
      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper(),
      });

      act(() => {
        result.current.setSort('updatedAt', 'asc');
      });

      expect(localStorage.getItem(STORAGE_KEY)).toBe('updatedAt:asc');
    });

    it('does not persist on mount', () => {
      renderHook(() => useContentListSort(), { wrapper: createWrapper() });

      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    });
  });

  describe('opening sort', () => {
    it('opens with the persisted sort instead of the default', () => {
      localStorage.setItem(STORAGE_KEY, 'updatedAt:asc');

      const { result } = renderHook(() => useContentListSort(), { wrapper: createWrapper() });

      expect(result.current.field).toBe('updatedAt');
      expect(result.current.direction).toBe('asc');
    });

    it('prefers the persisted sort over the configured initial sort', () => {
      localStorage.setItem(STORAGE_KEY, 'updatedAt:asc');

      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper({ initialSort: { field: 'title', direction: 'asc' } }),
      });

      expect(result.current.field).toBe('updatedAt');
      expect(result.current.direction).toBe('asc');
    });

    it('ignores a persisted direction the field does not offer', () => {
      localStorage.setItem(STORAGE_KEY, 'accessedAt:asc');

      const { result } = renderHook(() => useContentListSort(), {
        wrapper: createWrapper({
          sorting: {
            fields: [{ field: 'accessedAt', name: 'Recently viewed', allowedDirections: ['desc'] }],
            initialSort: { field: 'accessedAt', direction: 'desc' },
          },
        }),
      });

      expect(result.current.field).toBe('accessedAt');
      expect(result.current.direction).toBe('desc');
    });
  });
});
