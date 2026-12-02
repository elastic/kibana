/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { BehaviorSubject, NEVER, of } from 'rxjs';
import type { AlertZeroPublicStart } from '@kbn/alertzero-plugin/public';
import { useViewTrailAction } from './use_view_trail_action';
import { VIEW_TRAIL_ACTION_ID } from '../../../../common/constants/action_ids';

const mockUseKibana = jest.fn();
jest.mock('../../../../common/lib/kibana', () => ({
  useKibana: () => mockUseKibana(),
}));

const mockOpenTrailFlyout = jest.fn();

const createAlertZero = (
  overrides: Partial<AlertZeroPublicStart> = {}
): Partial<AlertZeroPublicStart> => ({
  trailAvailable$: of(true),
  openTrailFlyout: mockOpenTrailFlyout,
  ...overrides,
});

const useKibanaWith = (alertzero: Partial<AlertZeroPublicStart> | undefined) =>
  mockUseKibana.mockReturnValue({ services: { alertzero } });

interface RenderActionOptions {
  alertId?: string;
  tags?: readonly string[];
  onMenuItemClick?: () => void;
}

/** A missing `tags` key means "a triaged alert"; an explicit `undefined` means "no tags". */
const renderAction = (options: RenderActionOptions = {}) => {
  const { alertId = 'alert-id-1', onMenuItemClick = jest.fn() } = options;
  const tags = 'tags' in options ? options.tags : ['az:false_positive'];

  return renderHook(() => useViewTrailAction({ alertId, tags, onMenuItemClick })).result.current
    .viewTrailActionItems;
};

describe('useViewTrailAction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useKibanaWith(createAlertZero());
  });

  it('returns a "View trail" item for an alert carrying an az: tag', () => {
    const items = renderAction();

    expect(items).toHaveLength(1);
    expect(items[0].key).toBe(VIEW_TRAIL_ACTION_ID);
    expect(items[0].name).toBe('View trail');
    expect(items[0]['data-test-subj']).toBe('view-trail-action');
  });

  it('matches when only one of several tags starts with az:', () => {
    expect(renderAction({ tags: ['other', 'az:escalated', 'another'] })).toHaveLength(1);
  });

  describe('availability', () => {
    it('returns no item when AlertZero is absent', () => {
      useKibanaWith(undefined);

      expect(renderAction()).toEqual([]);
    });

    it('returns no item while the trail is not available: disabled, setting off, unsupported space, subscription or capabilities', () => {
      // AlertZero folds every one of those conditions into `trailAvailable$`: it emits false for each.
      useKibanaWith(createAlertZero({ trailAvailable$: of(false) }));

      expect(renderAction()).toEqual([]);
    });

    it('returns no item while the availability is still loading', () => {
      useKibanaWith(createAlertZero({ trailAvailable$: NEVER }));

      expect(renderAction()).toEqual([]);
    });

    it('follows the availability: the item appears when it turns true and goes when it turns false', () => {
      const trailAvailable$ = new BehaviorSubject(false);
      useKibanaWith(createAlertZero({ trailAvailable$ }));
      const { result } = renderHook(() =>
        useViewTrailAction({
          alertId: 'alert-id-1',
          tags: ['az:false_positive'],
          onMenuItemClick: jest.fn(),
        })
      );
      expect(result.current.viewTrailActionItems).toEqual([]);

      act(() => trailAvailable$.next(true));
      expect(result.current.viewTrailActionItems).toHaveLength(1);

      act(() => trailAvailable$.next(false));
      expect(result.current.viewTrailActionItems).toEqual([]);
    });

    it('returns no item when the start contract has no openTrailFlyout', () => {
      useKibanaWith(createAlertZero({ openTrailFlyout: undefined }));

      expect(renderAction()).toEqual([]);
    });

    it('returns no item when the start contract has no trailAvailable$', () => {
      useKibanaWith(createAlertZero({ trailAvailable$: undefined }));

      expect(renderAction()).toEqual([]);
    });
  });

  describe('tags', () => {
    it.each([
      ['no tags', undefined],
      ['an empty list', []],
      ['tags without the prefix', ['triaged', 'false_positive']],
      ['the bare prefix word', ['az']],
      ['a prefix inside the tag', ['xaz:foo']],
      ['another case', ['AZ:x']],
      ['a leading space', [' az:x']],
    ])('returns no item for %s', (_name, tags) => {
      expect(renderAction({ tags })).toEqual([]);
    });

    it.each([
      ['a string', 'az:false_positive'],
      ['null', null],
      ['an object', { 0: 'az:x', length: 1 }],
    ])('returns no item when the tags are %s rather than an array', (_name, tags) => {
      expect(renderAction({ tags: tags as unknown as string[] })).toEqual([]);
    });

    it('ignores non-string entries in the list', () => {
      expect(renderAction({ tags: [1, null, undefined] as unknown as string[] })).toEqual([]);
      expect(renderAction({ tags: [1, 'az:x'] as unknown as string[] })).toHaveLength(1);
    });
  });

  describe('click', () => {
    it('opens the trail flyout once with the alert id and closes the menu once', () => {
      const onMenuItemClick = jest.fn();
      const [item] = renderAction({ onMenuItemClick });

      (item.onClick as () => void)();

      expect(mockOpenTrailFlyout).toHaveBeenCalledTimes(1);
      expect(mockOpenTrailFlyout).toHaveBeenCalledWith({ alertId: 'alert-id-1' });
      expect(onMenuItemClick).toHaveBeenCalledTimes(1);
    });

    it('passes the alert id through unchanged, including a long one', () => {
      const longId = `${'a1b2c3d4'.repeat(40)}/+=.-_`;
      const [item] = renderAction({ alertId: longId });

      (item.onClick as () => void)();

      expect(mockOpenTrailFlyout).toHaveBeenCalledWith({ alertId: longId });
    });

    it('does nothing until the item is clicked', () => {
      const onMenuItemClick = jest.fn();
      renderAction({ onMenuItemClick });

      expect(mockOpenTrailFlyout).not.toHaveBeenCalled();
      expect(onMenuItemClick).not.toHaveBeenCalled();
    });
  });
});
