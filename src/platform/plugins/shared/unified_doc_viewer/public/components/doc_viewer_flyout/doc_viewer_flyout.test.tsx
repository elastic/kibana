/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { type ForwardedRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EuiFlyoutProps } from '@elastic/eui';
import { render as renderWithEuiProvider } from '@elastic/eui/es/test/rtl';
import { mockDataGridLayout } from '@kbn/discover-data-grid/mocks';
import { buildDataTableRecord, KBN_DATA_GRID_ENABLED_FEATURE_FLAG_KEY } from '@kbn/discover-utils';
import { dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import { DocViewsRegistry } from '@kbn/unified-doc-viewer';
import { mockUnifiedDocViewerServices } from '../../__mocks__';
import { setUnifiedDocViewerServices } from '../../plugin';
import { DocViewerTable } from '../doc_viewer_table/table';
import { UnifiedDocViewerFlyout, type UnifiedDocViewerFlyoutProps } from './doc_viewer_flyout';
import { useDocViewerFlyoutId } from './doc_viewer_flyout_id_context';

jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  const react = jest.requireActual('react');
  const OriginalFlyout = actual.EuiFlyout;

  return {
    ...actual,
    EuiFlyout: react.forwardRef((props: EuiFlyoutProps, ref: ForwardedRef<HTMLDivElement>) => (
      <OriginalFlyout {...props} ref={ref}>
        {props.flyoutMenuProps && (
          <actual.EuiFlyoutMenu {...props.flyoutMenuProps} hideCloseButton />
        )}
        {props.children}
      </OriginalFlyout>
    )),
  };
});

const buildHit = ({ id, message }: { id: string; message: string }) =>
  buildDataTableRecord(
    {
      _id: id,
      _index: 'logs-test-default',
      _source: {
        '@timestamp': '2023-01-01T00:00:00.000Z',
        message,
      },
    },
    dataViewMock
  );

const createUnifiedDocViewerServices = () => {
  const registry = new DocViewsRegistry();

  registry.add({
    id: 'test_doc_view',
    title: 'Test view',
    order: 10,
    render: () => <div data-test-subj="docViewerFlyoutTestView">Test view</div>,
  });

  return { ...mockUnifiedDocViewerServices, unifiedDocViewer: { registry } };
};

let unifiedDocViewerServices = createUnifiedDocViewerServices();

const buildProps = (
  overrides: Partial<UnifiedDocViewerFlyoutProps> = {}
): UnifiedDocViewerFlyoutProps => ({
  services: {
    toastNotifications: unifiedDocViewerServices.toasts,
    chrome: unifiedDocViewerServices.core.chrome,
  },
  isEsqlQuery: false,
  columns: [],
  hit: buildHit({ id: 'default-hit', message: 'default message' }),
  hits: undefined,
  dataView: dataViewMock,
  setExpandedDoc: jest.fn(),
  onClose: jest.fn(),
  onAddColumn: jest.fn(),
  onRemoveColumn: jest.fn(),
  ...overrides,
});

describe('UnifiedDocViewerFlyout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    unifiedDocViewerServices = createUnifiedDocViewerServices();
    setUnifiedDocViewerServices(unifiedDocViewerServices);
  });

  it('uses the refreshed hit from hits and shows pagination when the current hit is found', () => {
    const staleHit = buildHit({ id: 'shared-hit', message: 'stale message' });
    const unrelatedHit = buildHit({ id: 'other-hit', message: 'other message' });
    const refreshedHit = buildHit({ id: 'shared-hit', message: 'fresh message' });

    render(
      <UnifiedDocViewerFlyout
        {...buildProps({
          hit: staleHit,
          hits: [unrelatedHit, refreshedHit],
          renderCustomHeader: ({ hit }) => (
            <div data-test-subj="docViewerFlyoutHeaderHit" data-message={hit.raw._source?.message}>
              Header
            </div>
          ),
        })}
      />
    );

    expect(screen.getByTestId('docViewerFlyoutHeaderHit')).toHaveAttribute(
      'data-message',
      'fresh message'
    );
    expect(screen.getByTestId('docViewerFlyoutNavigation')).toBeInTheDocument();
    expect(screen.getByTestId('docViewerFlyoutNavigationPage-1')).toBeInTheDocument();
  });

  it('falls back to the provided hit and hides pagination when the current hit is missing', () => {
    const staleHit = buildHit({ id: 'shared-hit', message: 'stale message' });
    const unrelatedHit = buildHit({ id: 'other-hit', message: 'other message' });
    const secondUnrelatedHit = buildHit({ id: 'third-hit', message: 'third message' });

    render(
      <UnifiedDocViewerFlyout
        {...buildProps({
          hit: staleHit,
          hits: [unrelatedHit, secondUnrelatedHit],
          renderCustomHeader: ({ hit }) => (
            <div data-test-subj="docViewerFlyoutHeaderHit" data-message={hit.raw._source?.message}>
              Header
            </div>
          ),
        })}
      />
    );

    expect(screen.getByTestId('docViewerFlyoutHeaderHit')).toHaveAttribute(
      'data-message',
      'stale message'
    );
    expect(screen.queryByTestId('docViewerFlyoutNavigation')).not.toBeInTheDocument();
  });

  it('renders trailing actions in the flyout menu', async () => {
    const user = userEvent.setup();
    const onClick = jest.fn();
    const trailingAction = {
      iconType: 'share' as const,
      'aria-label': 'Copy link to this document',
      toolTipContent: 'Copy link to this document',
      onClick,
    };

    render(
      <UnifiedDocViewerFlyout
        {...buildProps({
          flyoutMenuTrailingActions: [trailingAction],
        })}
      />
    );

    const shareButton = await screen.findByRole('button', {
      name: 'Copy link to this document',
    });

    await user.click(shareButton);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('provides its flyout id to the content it renders', () => {
    const HeaderWithFlyoutId = () => (
      <div data-test-subj="docViewerFlyoutHeaderFlyoutId" data-flyout-id={useDocViewerFlyoutId()} />
    );

    render(
      <UnifiedDocViewerFlyout
        {...buildProps({ renderCustomHeader: () => <HeaderWithFlyoutId /> })}
      />
    );

    expect(
      screen.getByTestId('docViewerFlyoutHeaderFlyoutId').getAttribute('data-flyout-id')
    ).toMatch(/^docViewerFlyout/);
  });

  it('restores focus to the trigger element asynchronously after unmount', () => {
    jest.useFakeTimers();
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    try {
      trigger.focus();

      const { unmount } = render(<UnifiedDocViewerFlyout {...buildProps()} />);

      // Move focus away from the trigger while the flyout is open
      trigger.blur();
      expect(document.activeElement).not.toBe(trigger);

      unmount();

      // Focus should not be restored synchronously inside passive unmount cleanup
      // (otherwise Escape keyup lands on the trigger under createRoot)
      expect(document.activeElement).not.toBe(trigger);

      act(() => {
        jest.runAllTimers();
      });

      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
      jest.useRealTimers();
    }
  });

  describe('document pinning behavior', () => {
    it('should update active page when hits reorder and the pinned doc is still present', () => {
      const pinnedHit = buildHit({ id: 'pinned-hit', message: 'pinned message' });
      const otherHits = [
        buildHit({ id: 'hit-1', message: 'hit 1' }),
        buildHit({ id: 'hit-2', message: 'hit 2' }),
        buildHit({ id: 'hit-3', message: 'hit 3' }),
        buildHit({ id: 'hit-4', message: 'hit 4' }),
      ];
      const initialHits = [pinnedHit, ...otherHits];
      const reorderedHits = [...otherHits, pinnedHit];

      const { rerender } = render(
        <UnifiedDocViewerFlyout {...buildProps({ hit: pinnedHit, hits: initialHits })} />
      );

      expect(screen.getByTestId('docViewerFlyoutNavigation')).toBeInTheDocument();
      expect(screen.getByTestId('docViewerFlyoutNavigationPage-0')).toBeInTheDocument();

      rerender(<UnifiedDocViewerFlyout {...buildProps({ hit: pinnedHit, hits: reorderedHits })} />);

      expect(screen.getByTestId('docViewerFlyoutNavigation')).toBeInTheDocument();
      expect(screen.getByTestId('docViewerFlyoutNavigationPage-4')).toBeInTheDocument();
    });

    it('should hide navigation and show stale doc when hits change to exclude the pinned doc', () => {
      const pinnedHit = buildHit({ id: 'pinned-hit', message: 'pinned message' });
      const otherHits = [
        buildHit({ id: 'hit-1', message: 'hit 1' }),
        buildHit({ id: 'hit-2', message: 'hit 2' }),
      ];

      const renderHeader = ({ hit }: { hit: { raw: { _source?: Record<string, unknown> } } }) => (
        <div data-test-subj="docViewerFlyoutHeaderHit" data-message={hit.raw._source?.message}>
          Header
        </div>
      );

      const { rerender } = render(
        <UnifiedDocViewerFlyout
          {...buildProps({
            hit: pinnedHit,
            hits: [pinnedHit, ...otherHits],
            renderCustomHeader: renderHeader,
          })}
        />
      );

      expect(screen.getByTestId('docViewerFlyoutNavigation')).toBeInTheDocument();

      rerender(
        <UnifiedDocViewerFlyout
          {...buildProps({ hit: pinnedHit, hits: otherHits, renderCustomHeader: renderHeader })}
        />
      );

      expect(screen.getByTestId('docViewerFlyoutHeaderHit')).toHaveAttribute(
        'data-message',
        'pinned message'
      );
      expect(screen.queryByTestId('docViewerFlyoutNavigation')).not.toBeInTheDocument();
    });

    it('should hide navigation when exactly one result exists', () => {
      const pinnedHit = buildHit({ id: 'pinned-hit', message: 'pinned message' });

      render(<UnifiedDocViewerFlyout {...buildProps({ hit: pinnedHit, hits: [pinnedHit] })} />);

      expect(screen.queryByTestId('docViewerFlyoutNavigation')).not.toBeInTheDocument();
    });
  });
  describe('with the fields table rendered by @kbn/discover-data-grid', () => {
    const { featureFlags } = mockUnifiedDocViewerServices.core;
    let restoreLayout: () => void;

    beforeEach(() => {
      restoreLayout = mockDataGridLayout();
      jest
        .mocked(featureFlags.useBooleanValue)
        .mockImplementation((flagName, fallback) =>
          flagName === KBN_DATA_GRID_ENABLED_FEATURE_FLAG_KEY ? true : fallback
        );
      const registry = new DocViewsRegistry();
      registry.add({
        id: 'doc_view_table',
        title: 'Table',
        order: 10,
        render: (props) => <DocViewerTable {...props} />,
      });
      setUnifiedDocViewerServices({ ...unifiedDocViewerServices, unifiedDocViewer: { registry } });
    });

    afterEach(() => {
      restoreLayout();
      jest.mocked(featureFlags.useBooleanValue).mockImplementation((_, fallback) => fallback);
    });

    it("keeps the keys pressed in a cell's details from paging or closing the flyout", async () => {
      const user = userEvent.setup();
      const hit = buildHit({ id: 'first-hit', message: 'first message' });
      const props = buildProps({
        hit,
        hits: [hit, buildHit({ id: 'second-hit', message: 'second message' })],
      });
      // The fields table needs the EUI theme.
      renderWithEuiProvider(<UnifiedDocViewerFlyout {...props} />);

      await user.click(await screen.findByRole('gridcell', { name: 'first message' }));
      await user.keyboard('{Enter}');
      // The details are portalled out of the grid. EUI's test build has no focus trap to move focus
      // into them.
      const details = screen.getByRole('dialog', { name: 'Cell details' });
      act(() => details.focus());

      await user.keyboard('{ArrowRight}');

      expect(props.setExpandedDoc).not.toHaveBeenCalled();

      await user.keyboard('{Escape}');

      expect(details).not.toBeInTheDocument();
      expect(props.onClose).not.toHaveBeenCalled();
    });
  });
});
