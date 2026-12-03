/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory, createPath } from 'history';
import type { LocationDescriptorObject } from 'history';
import type { MountPoint, OverlayRef, ScopedHistory } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import { i18n } from '@kbn/i18n';
import { useKibana } from './use_kibana';
import { usePageLeavePrompt, type PageLeaveChoices } from './use_page_leave_prompt';

jest.mock('./use_kibana', () => ({ useKibana: jest.fn() }));

const APP_BASE_PATH = '/app/streams';
const MAP_PATH = '/v2/unit/edge/map';
const SOURCES_PATH = '/v2/unit/edge/sources';

/**
 * Mimics core: the browser history's pathname excludes the Kibana base path and its createHref
 * adds it, while ScopedHistory strips the app scope from `location` but hands `block` callbacks
 * the parent-level location.
 */
const createScopedHistory = (kibanaBasePath: string): ScopedHistory => {
  const parent = createMemoryHistory({ initialEntries: [`${APP_BASE_PATH}${MAP_PATH}`] });
  const scoped = {
    get location() {
      return {
        ...parent.location,
        pathname: parent.location.pathname.slice(APP_BASE_PATH.length),
      };
    },
    push: (path: string) => parent.push(`${APP_BASE_PATH}${path}`),
    block: parent.block,
    createHref: (
      location: LocationDescriptorObject,
      { prependBasePath = true }: { prependBasePath?: boolean } = {}
    ) =>
      `${kibanaBasePath}${createPath({
        ...location,
        pathname: prependBasePath ? `${APP_BASE_PATH}${location.pathname}` : location.pathname,
      })}`,
  };
  return scoped as unknown as ScopedHistory;
};

type PromptProps = PageLeaveChoices & { hasUnsavedChanges: boolean };

const openModals = new Set<() => void>();

const renderPrompt = ({
  basePath = '/rs',
  ...props
}: Partial<PromptProps> & { basePath?: string } = {}) => {
  const history = createScopedHistory(basePath);
  const core = coreMock.createStart({ basePath });
  const modal = { close: jest.fn(), isOpen: false };
  // Renders what the hook mounts, and settles onClose on close like core does.
  core.overlays.openModal.mockImplementation((mount: MountPoint) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let unmount = () => {};
    act(() => {
      unmount = mount(container);
    });
    let resolveClose: () => void = () => {};
    const onClose = new Promise<void>((resolve) => {
      resolveClose = resolve;
    });
    modal.isOpen = true;
    const close = async () => {
      openModals.delete(close);
      modal.isOpen = false;
      act(() => unmount());
      container.remove();
      resolveClose();
    };
    openModals.add(close);
    modal.close.mockImplementation(close);
    return { close: modal.close, onClose } as unknown as OverlayRef;
  });
  jest
    .mocked(useKibana)
    .mockReturnValue({ appParams: { history }, core } as unknown as ReturnType<typeof useKibana>);
  const initialProps: PromptProps = {
    hasUnsavedChanges: true,
    changeCount: 2,
    newSourceNames: [],
    isSaveBlocked: false,
    reviewAndSave: jest.fn(async () => true),
    discard: jest.fn(async () => undefined),
    ...props,
  };
  const { rerender } = renderHook((hookProps: PromptProps) => usePageLeavePrompt(hookProps), {
    initialProps,
  });
  return { history, core, modal, rerender, props: initialProps };
};

describe('usePageLeavePrompt', () => {
  beforeAll(() => i18n.init({ locale: 'en', messages: {} }));
  afterEach(() => openModals.forEach((close) => close()));

  describe.each(['/rs', '/rs/s/my-space', ''])('with Kibana base path "%s"', (basePath) => {
    it('lets a push that keeps the pathname through', () => {
      const { history, core } = renderPrompt({ basePath });

      history.push(`${MAP_PATH}?mapState=(flyoutName:elasticsearch)`);

      expect(history.location.pathname).toBe(MAP_PATH);
      expect(history.location.search).toBe('?mapState=(flyoutName:elasticsearch)');
      expect(core.overlays.openModal).not.toHaveBeenCalled();
    });

    it('asks before a push to another pathname and leaves after a Discard', async () => {
      const { history, core } = renderPrompt({ basePath });

      history.push(`${SOURCES_PATH}?rangeFrom=now-15m`);

      expect(core.overlays.openModal).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ 'data-test-subj': 'streamsCanvasLeaveModal' })
      );
      expect(history.location.pathname).toBe(MAP_PATH);
      fireEvent.click(screen.getByTestId('streamsCanvasLeaveDiscard'));
      await waitFor(() =>
        expect(core.application.navigateToUrl).toHaveBeenCalledWith(
          `${basePath}${APP_BASE_PATH}${SOURCES_PATH}?rangeFrom=now-15m`,
          { state: undefined }
        )
      );
    });
  });

  it('keeps the query and the fragment of the target in order', async () => {
    const { history, core } = renderPrompt({ basePath: '/rs' });

    history.push(`${SOURCES_PATH}?source=intake#settings`);
    fireEvent.click(screen.getByTestId('streamsCanvasLeaveDiscard'));

    await waitFor(() =>
      expect(core.application.navigateToUrl).toHaveBeenCalledWith(
        `/rs${APP_BASE_PATH}${SOURCES_PATH}?source=intake#settings`,
        { state: undefined }
      )
    );
  });

  it('shows the current count and sources while the modal is open', () => {
    const { history, rerender, props } = renderPrompt({ changeCount: 1, newSourceNames: [] });

    history.push(SOURCES_PATH);
    act(() => rerender({ ...props, changeCount: 2, newSourceNames: ['Intake'] }));

    expect(screen.getByText('You have 2 unsaved changes')).toBeInTheDocument();
    expect(screen.getByTestId('streamsCanvasLeaveNewSources')).toHaveTextContent('Intake');
  });

  it('opens the review on Save and leaves once the map saved', async () => {
    let finishReview: (saved: boolean) => void = () => {};
    const reviewAndSave = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finishReview = resolve;
        })
    );
    const { history, core, modal } = renderPrompt({ reviewAndSave });

    history.push(SOURCES_PATH);
    fireEvent.click(screen.getByTestId('streamsCanvasLeaveSave'));

    expect(modal.close).toHaveBeenCalled();
    expect(reviewAndSave).toHaveBeenCalledTimes(1);
    expect(core.application.navigateToUrl).not.toHaveBeenCalled();
    finishReview(true);
    await waitFor(() => expect(core.application.navigateToUrl).toHaveBeenCalled());
  });

  it('stays on the map when the review is cancelled', async () => {
    const reviewAndSave = jest.fn(async () => false);
    const { history, core } = renderPrompt({ reviewAndSave });

    history.push(SOURCES_PATH);
    fireEvent.click(screen.getByTestId('streamsCanvasLeaveSave'));

    await waitFor(() => expect(reviewAndSave).toHaveBeenCalled());
    await Promise.resolve();
    expect(core.application.navigateToUrl).not.toHaveBeenCalled();
    expect(history.location.pathname).toBe(MAP_PATH);
  });

  it('keeps the modal open with the error when the Discard fails', async () => {
    const discard = jest.fn(async () => new Error('Distributor unreachable'));
    const { history, core, modal } = renderPrompt({ discard });

    history.push(SOURCES_PATH);
    fireEvent.click(screen.getByTestId('streamsCanvasLeaveDiscard'));

    expect(await screen.findByTestId('streamsCanvasLeaveDiscardError')).toHaveTextContent(
      'Distributor unreachable'
    );
    expect(modal.isOpen).toBe(true);
    expect(core.application.navigateToUrl).not.toHaveBeenCalled();
  });

  it('stays when the modal is closed while the Discard runs', async () => {
    let finishDiscard: () => void = () => {};
    const discard = jest.fn(
      () =>
        new Promise<undefined>((resolve) => {
          finishDiscard = () => resolve(undefined);
        })
    );
    const { history, core, modal } = renderPrompt({ discard });

    history.push(SOURCES_PATH);
    fireEvent.click(screen.getByTestId('streamsCanvasLeaveDiscard'));
    await act(() => modal.close());
    await act(async () => finishDiscard());

    expect(core.application.navigateToUrl).not.toHaveBeenCalled();
  });

  it('leaves after a re-render with new choices while the modal is open', async () => {
    const { history, core, rerender, props } = renderPrompt();

    history.push(SOURCES_PATH);
    const discard = jest.fn(async () => undefined);
    rerender({ ...props, changeCount: 3, discard });
    fireEvent.click(screen.getByTestId('streamsCanvasLeaveDiscard'));
    await waitFor(() => expect(core.application.navigateToUrl).toHaveBeenCalled());
    history.push(SOURCES_PATH);

    expect(discard).toHaveBeenCalledTimes(1);
    expect(history.location.pathname).toBe(SOURCES_PATH);
    expect(core.overlays.openModal).toHaveBeenCalledTimes(1);
  });

  it('keeps the browser prompt for reload and tab close while the map is dirty', () => {
    const { rerender, props } = renderPrompt();
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);

    rerender({ ...props, hasUnsavedChanges: false });
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
  });

  it('stops asking once the changes are gone', () => {
    const { history, core, rerender, props } = renderPrompt();

    rerender({ ...props, hasUnsavedChanges: false });
    history.push(SOURCES_PATH);

    expect(history.location.pathname).toBe(SOURCES_PATH);
    expect(core.overlays.openModal).not.toHaveBeenCalled();
  });

  it('never asks without unsaved changes', () => {
    const { history, core } = renderPrompt({ hasUnsavedChanges: false });

    history.push(SOURCES_PATH);

    expect(history.location.pathname).toBe(SOURCES_PATH);
    expect(core.overlays.openModal).not.toHaveBeenCalled();
  });
});
