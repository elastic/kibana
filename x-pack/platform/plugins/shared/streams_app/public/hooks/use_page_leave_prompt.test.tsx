/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory, createPath } from 'history';
import type { LocationDescriptorObject } from 'history';
import { EMPTY } from 'rxjs';
import { createActor, createMachine, waitFor as waitForState } from 'xstate';
import type { MountPoint, OverlayRef, ScopedHistory } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import { i18n } from '@kbn/i18n';
import { createKbnUrlStateStorage, type IKbnUrlStateStorage } from '@kbn/kibana-utils-browser';
import { STREAMS_DEFAULT_UNIT_ID, UNIT_CHANGED_CODE } from '@kbn/streams-plugin/common';
import { createStreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import { createDefaultUnit, type Unit } from '../services/unit_repository';
import {
  getUnitSources,
  withUnitSources,
} from '../components/streams_layout/sources/source_models';
import type { DestinationApiKeyGenerationDeps } from '../components/streams_layout/destinations/destination_api_keys';
import {
  getUnitDestinations,
  withUnitDestinations,
} from '../components/streams_layout/destinations/destination_models';
import type { destinationsStateMachine } from '../components/streams_layout/destinations/state_machines/destinations_state_machine';
import type { sourcesStateMachine } from '../components/streams_layout/sources/state_machines/sources_state_machine';
import {
  canvasStateMachine,
  createCanvasMachineImplementations,
} from '../components/stream_management/data_management/stream_detail_canvas/state_management/canvas_state_machine';
import { defaultCanvasUrlState } from '../components/stream_management/data_management/stream_detail_canvas/state_management/types';
import { discardBeforeLeaving } from '../components/stream_management/data_management/stream_detail_canvas/state_management/wait_for_unit_settled';
import {
  CanvasStateContextProvider,
  useCanvasCanWatchSavedUnit,
  useCanvasEvents,
  useCanvasIsReloading,
  useCanvasIsSaving,
  useCanvasPersistedUnit,
  useCanvasSaveConflict,
  useCanvasSaveError,
  useCanvasUnitChanges,
} from '../components/stream_management/data_management/stream_detail_canvas/state_management/use_canvas_state';
import {
  useUnitReload,
  useUnitReview,
} from '../components/stream_management/data_management/stream_detail_canvas/use_unit_review';
import { useKibana } from './use_kibana';
import { usePageLeavePrompt, type PageLeaveChoices } from './use_page_leave_prompt';

jest.mock('./use_kibana', () => ({ useKibana: jest.fn() }));

const APP_BASE_PATH = '/app/streams';
const MAP_PATH = '/v2/unit/edge/map';
const SOURCES_PATH = '/v2/unit/edge/sources';

// Mimics core: pathnames exclude the Kibana base path, which createHref adds. ScopedHistory
// strips the app scope from `location` but not from the location `block` callbacks get.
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

const mockKibana = (basePath: string) => {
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
  return { history, core, modal };
};

const renderPrompt = ({
  basePath = '/rs',
  ...props
}: Partial<PromptProps> & { basePath?: string } = {}) => {
  const { history, core, modal } = mockKibana(basePath);
  const initialProps: PromptProps = {
    hasUnsavedChanges: true,
    changeCount: 2,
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

      history.push(`${SOURCES_PATH}?rangeFrom=now-15m#settings`);

      expect(core.overlays.openModal).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ 'data-test-subj': 'streamsCanvasLeaveModal' })
      );
      expect(history.location.pathname).toBe(MAP_PATH);
      fireEvent.click(screen.getByTestId('streamsCanvasLeaveDiscard'));
      await waitFor(() =>
        expect(core.application.navigateToUrl).toHaveBeenCalledWith(
          `${basePath}${APP_BASE_PATH}${SOURCES_PATH}?rangeFrom=now-15m#settings`,
          { state: undefined }
        )
      );
    });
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
    expect(screen.getByText('You have 2 unsaved changes')).toBeInTheDocument();
    expect(screen.getByTestId('streamsCanvasLeaveDiscard')).toBeInTheDocument();
    expect(screen.getByTestId('streamsCanvasLeaveSave')).toBeInTheDocument();
    expect(screen.queryByTestId('streamsCanvasLeaveConfirm')).not.toBeInTheDocument();
    expect(modal.isOpen).toBe(true);
    expect(core.application.navigateToUrl).not.toHaveBeenCalled();
  });

  describe('a Discard after a Save with no answer that reloads the saved draft', () => {
    const saved = createDefaultUnit();
    const draft = withUnitSources(saved, [
      ...getUnitSources(saved),
      { id: 'intake', type: 'otlp', supported_telemetry: ['logs'] },
    ]);

    const startCanvasWithLostSave = async () => {
      const load = jest.fn(async (): Promise<Unit> => saved);
      const implementations = createCanvasMachineImplementations({
        core: coreMock.createStart(),
        urlStateStorageContainer: {
          get: () => undefined,
          set: jest.fn(),
        } as unknown as IKbnUrlStateStorage,
        apiKeyGenerationDeps: {
          streamsRepositoryClient: { fetch: jest.fn() },
          unitId: STREAMS_DEFAULT_UNIT_ID,
        } as unknown as DestinationApiKeyGenerationDeps,
        timeState: {
          timeRange: { from: 'now-15m', to: 'now' },
          asAbsoluteTimeRange: {
            from: '2026-01-01T00:00:00.000Z',
            to: '2026-01-01T00:15:00.000Z',
            mode: 'absolute',
          },
          start: Date.parse('2026-01-01T00:00:00.000Z'),
          end: Date.parse('2026-01-01T00:15:00.000Z'),
        },
        timeState$: EMPTY,
        loadUnitDefinition: load,
        persistUnitDefinition: jest.fn(async () => {
          throw new TypeError('Failed to fetch');
        }),
        createHistoryRef: { current: { record: jest.fn(), reset: jest.fn() } },
      });
      const idle = createMachine({ initial: 'idle', states: { idle: {} } });
      const canvas = createActor(
        canvasStateMachine.provide({
          ...implementations,
          actors: {
            ...implementations.actors,
            sourcesMachine: idle as unknown as typeof sourcesStateMachine,
            destinationsMachine: idle as unknown as typeof destinationsStateMachine,
          },
        }),
        { input: defaultCanvasUrlState }
      ).start();
      await waitForState(canvas, (state) => state.matches({ ready: { unit: 'ready' } }));
      canvas.send({ type: 'unit.stage', unitDefinition: draft });
      canvas.send({ type: 'unit.save' });
      await waitForState(canvas, (state) => state.matches({ ready: { unit: 'saveFailed' } }));
      load.mockResolvedValueOnce(canvas.getSnapshot().context.nextUnit);
      const discardUnit = () => {
        canvas.send({ type: 'unit.discard' });
        return true;
      };
      return { canvas, discard: () => discardBeforeLeaving(canvas, discardUnit) };
    };

    const discardFromLeaveModal = async () => {
      const { canvas, discard } = await startCanvasWithLostSave();
      const prompt = renderPrompt({ changeCount: 1, discard });
      prompt.history.push(SOURCES_PATH);
      fireEvent.click(screen.getByTestId('streamsCanvasLeaveDiscard'));
      await screen.findByText('The saved Map has changed');
      return { canvas, ...prompt };
    };

    it('explains the saved Map and offers only to stay or leave', async () => {
      const { canvas, core } = await discardFromLeaveModal();

      expect(
        screen.getByText(
          'The saved Map is not the one you started from. Your last save may have gone through, or someone else saved changes. The Map now shows the saved version.'
        )
      ).toBeInTheDocument();
      expect(screen.getByTestId('streamsCanvasLeaveStay')).toBeInTheDocument();
      expect(screen.getByTestId('streamsCanvasLeaveConfirm')).toHaveTextContent('Leave');
      expect(screen.queryByText(/unsaved change/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('streamsCanvasLeaveDiscardError')).not.toBeInTheDocument();
      expect(screen.queryByTestId('streamsCanvasLeaveDiscard')).not.toBeInTheDocument();
      expect(screen.queryByTestId('streamsCanvasLeaveSave')).not.toBeInTheDocument();
      expect(core.application.navigateToUrl).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('streamsCanvasLeaveConfirm'));
      expect(core.application.navigateToUrl).toHaveBeenCalledWith(
        `/rs${APP_BASE_PATH}${SOURCES_PATH}`,
        { state: undefined }
      );
      canvas.stop();
    });

    it('closes without leaving on Stay on map', async () => {
      const { canvas, core, modal } = await discardFromLeaveModal();

      fireEvent.click(screen.getByTestId('streamsCanvasLeaveStay'));

      expect(modal.isOpen).toBe(false);
      expect(core.application.navigateToUrl).not.toHaveBeenCalled();
      canvas.stop();
    });
  });

  describe('a leave review whose Save finds the saved Map changed', () => {
    const R2 = '2'.repeat(64);
    const saved = createDefaultUnit();
    const edited = withUnitDestinations(saved, [
      ...getUnitDestinations(saved),
      { id: 'archive', type: 'elasticsearch', supported_telemetry: ['logs'] },
    ]);
    const conflictError = () =>
      Object.assign(new Error('Conflict'), {
        name: 'HttpFetchError',
        request: {},
        body: {
          statusCode: 409,
          error: 'Conflict',
          message: 'The saved Map has changed. Reload the page and try again.',
          attributes: { data: { code: UNIT_CHANGED_CODE, current_revision: R2 } },
        },
      });

    // The Map's review, reload and leave prompt, wired to the canvas like the Map page does.
    const useMapLeave = () => {
      const { service, changeUnitConnection, saveUnit, discardUnit, reloadUnit } =
        useCanvasEvents();
      const hasUnsavedChanges = useCanvasUnitChanges().length > 0;
      const isSaving = useCanvasIsSaving();
      const isReloading = useCanvasIsReloading();
      const saveConflict = useCanvasSaveConflict();
      const saveError = useCanvasSaveError();
      const savedUnit = useCanvasPersistedUnit();
      const isIdle = useCanvasCanWatchSavedUnit();
      const review = useUnitReview({
        saveUnit,
        isSaving,
        hasUnsavedChanges,
        savedUnit,
        saveConflict,
        saveError,
        discardBeforeLeaving: () => discardBeforeLeaving(service, discardUnit),
      });
      const reload = useUnitReload({
        hasUnsavedChanges,
        isReloading,
        reloadUnit,
        closeReview: review.closeReview,
      });
      usePageLeavePrompt({
        hasUnsavedChanges,
        changeCount: 1,
        reviewAndSave: review.reviewBeforeLeaving,
        discard: review.leaveDiscard,
      });
      return { review, reload, changeUnitConnection, hasUnsavedChanges, isIdle };
    };

    const renderMapLeave = async (persist: jest.Mock) => {
      const { history, core } = mockKibana('/rs');
      core.http.fetch.mockResolvedValue({ destinations: {} });
      const load = jest.fn(async (): Promise<Unit> => saved);
      const wrapper = ({ children }: React.PropsWithChildren) => (
        <CanvasStateContextProvider
          core={core}
          urlStateStorageContainer={createKbnUrlStateStorage({
            history: createMemoryHistory(),
            useHash: false,
          })}
          apiKeyGenerationDeps={{
            streamsRepositoryClient: createStreamsRepositoryClient(core),
            unitId: STREAMS_DEFAULT_UNIT_ID,
          }}
          timeState={{
            timeRange: { from: 'now-15m', to: 'now' },
            asAbsoluteTimeRange: {
              from: '2026-01-01T00:00:00.000Z',
              to: '2026-01-01T00:15:00.000Z',
              mode: 'absolute',
            },
            start: Date.parse('2026-01-01T00:00:00.000Z'),
            end: Date.parse('2026-01-01T00:15:00.000Z'),
          }}
          timeState$={EMPTY}
          loadUnitDefinition={load}
          persistUnitDefinition={persist}
        >
          {children}
        </CanvasStateContextProvider>
      );
      const { result } = renderHook(useMapLeave, { wrapper });
      await waitFor(() => expect(result.current.isIdle).toBe(true));
      act(() => result.current.changeUnitConnection(edited));
      return { result, history, core, load };
    };

    const leaveWithRefusedSave = async () => {
      const persist = jest.fn(async (unit: Unit) => unit);
      persist.mockRejectedValueOnce(conflictError());
      const { result, history, core, load } = await renderMapLeave(persist);

      history.push(SOURCES_PATH);
      fireEvent.click(screen.getByTestId('streamsCanvasLeaveSave'));
      expect(result.current.review.isReviewOpen).toBe(true);
      act(() => result.current.review.saveFromReview());
      await waitFor(() =>
        expect(result.current.review.refusedConflict).toEqual({ currentRevision: R2 })
      );
      return { result, core, load, persist };
    };

    it('stays on the map after the refusal and leaves once Save anyway lands', async () => {
      const { result, core, persist } = await leaveWithRefusedSave();

      expect(result.current.review.isReviewOpen).toBe(true);
      expect(result.current.review.reviewSaveError).toBeUndefined();
      expect(persist).toHaveBeenCalledTimes(1);
      expect(core.application.navigateToUrl).not.toHaveBeenCalled();

      const { refusedConflict } = result.current.review;
      if (refusedConflict === undefined) {
        throw new Error('Expected the refused Save to keep its conflict');
      }
      act(() => result.current.review.saveAnywayFromReview(refusedConflict));

      await waitFor(() =>
        expect(core.application.navigateToUrl).toHaveBeenCalledWith(
          `/rs${APP_BASE_PATH}${SOURCES_PATH}`,
          { state: undefined }
        )
      );
      expect(persist).toHaveBeenCalledTimes(2);
      expect(persist.mock.calls[1]).toEqual([edited, undefined, { confirmedRevision: R2 }]);
    });

    it('stays on the map with the draft when Reload is cancelled or its load fails', async () => {
      const { result, core, load, persist } = await leaveWithRefusedSave();

      act(() => result.current.reload.requestReload());
      expect(result.current.review.isReviewOpen).toBe(false);
      expect(result.current.reload.isReloadConfirmOpen).toBe(true);
      act(() => result.current.reload.cancelReload());
      expect(result.current.reload.isReloadConfirmOpen).toBe(false);
      expect(result.current.hasUnsavedChanges).toBe(true);

      load.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      act(() => result.current.reload.requestReload());
      act(() => result.current.reload.confirmReload());
      await waitFor(() => expect(result.current.reload.isReloadConfirmOpen).toBe(false));

      expect(load).toHaveBeenCalledTimes(2);
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(persist).toHaveBeenCalledTimes(1);
      expect(core.application.navigateToUrl).not.toHaveBeenCalled();
    });
  });

  describe('a Discard from the leave modal while a Save from the leave review has no answer yet', () => {
    const R2 = '2'.repeat(64);
    const saved = createDefaultUnit();
    const edited = withUnitDestinations(saved, [
      ...getUnitDestinations(saved),
      { id: 'archive', type: 'elasticsearch', supported_telemetry: ['logs'] },
    ]);

    const useMapLeave = () => {
      const { service, changeUnitConnection, saveUnit, discardUnit } = useCanvasEvents();
      const hasUnsavedChanges = useCanvasUnitChanges().length > 0;
      const isSaving = useCanvasIsSaving();
      const saveConflict = useCanvasSaveConflict();
      const saveError = useCanvasSaveError();
      const savedUnit = useCanvasPersistedUnit();
      const isIdle = useCanvasCanWatchSavedUnit();
      const review = useUnitReview({
        saveUnit,
        isSaving,
        hasUnsavedChanges,
        savedUnit,
        saveConflict,
        saveError,
        discardBeforeLeaving: () => discardBeforeLeaving(service, discardUnit),
      });
      usePageLeavePrompt({
        hasUnsavedChanges,
        changeCount: 1,
        reviewAndSave: review.reviewBeforeLeaving,
        discard: review.leaveDiscard,
      });
      return { review, changeUnitConnection, hasUnsavedChanges, isSaving, isIdle };
    };

    // Saves from the leave review, then asks to leave again and chooses Discard while the PUT waits.
    const discardWhileSaving = async () => {
      const { history, core } = mockKibana('/rs');
      core.http.fetch.mockResolvedValue({ destinations: {} });
      let answer: { resolve: (unit: Unit) => void; reject: (error: Error) => void } | undefined;
      const persist = jest.fn(
        (unit: Unit) =>
          new Promise<Unit>((resolve, reject) => {
            answer = { resolve: () => resolve(unit), reject };
          })
      );
      const wrapper = ({ children }: React.PropsWithChildren) => (
        <CanvasStateContextProvider
          core={core}
          urlStateStorageContainer={createKbnUrlStateStorage({
            history: createMemoryHistory(),
            useHash: false,
          })}
          apiKeyGenerationDeps={{
            streamsRepositoryClient: createStreamsRepositoryClient(core),
            unitId: STREAMS_DEFAULT_UNIT_ID,
          }}
          timeState={{
            timeRange: { from: 'now-15m', to: 'now' },
            asAbsoluteTimeRange: {
              from: '2026-01-01T00:00:00.000Z',
              to: '2026-01-01T00:15:00.000Z',
              mode: 'absolute',
            },
            start: Date.parse('2026-01-01T00:00:00.000Z'),
            end: Date.parse('2026-01-01T00:15:00.000Z'),
          }}
          timeState$={EMPTY}
          loadUnitDefinition={async () => saved}
          persistUnitDefinition={persist}
        >
          {children}
        </CanvasStateContextProvider>
      );
      const { result } = renderHook(useMapLeave, { wrapper });
      await waitFor(() => expect(result.current.isIdle).toBe(true));
      act(() => result.current.changeUnitConnection(edited));

      history.push(SOURCES_PATH);
      fireEvent.click(screen.getByTestId('streamsCanvasLeaveSave'));
      act(() => result.current.review.saveFromReview());
      await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
      history.push(SOURCES_PATH);
      fireEvent.click(await screen.findByTestId('streamsCanvasLeaveDiscard'));
      await screen.findByTestId('streamsCanvasLeaveDiscardError');
      return { result, core, persist, answer: () => answer };
    };

    it('answers busy and keeps the review, its Save and the draft', async () => {
      const { result, core } = await discardWhileSaving();

      expect(screen.getByTestId('streamsCanvasLeaveDiscardError')).toHaveTextContent(
        'The map is busy. Try again in a moment.'
      );
      expect(result.current.isSaving).toBe(true);
      expect(result.current.review.isReviewOpen).toBe(true);
      expect(result.current.review.reviewSaveStarted).toBe(true);
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(core.application.navigateToUrl).not.toHaveBeenCalled();
    });

    it('shows the refusal of a late unit_changed and keeps the draft', async () => {
      const { result, core, answer } = await discardWhileSaving();

      act(() =>
        answer()?.reject(
          Object.assign(new Error('Conflict'), {
            name: 'HttpFetchError',
            request: {},
            body: {
              statusCode: 409,
              error: 'Conflict',
              message: 'The saved Map has changed. Reload the page and try again.',
              attributes: { data: { code: UNIT_CHANGED_CODE, current_revision: R2 } },
            },
          })
        )
      );

      await waitFor(() =>
        expect(result.current.review.refusedConflict).toEqual({ currentRevision: R2 })
      );
      expect(result.current.review.isReviewOpen).toBe(true);
      expect(result.current.review.reviewSaveError).toBeUndefined();
      expect(result.current.hasUnsavedChanges).toBe(true);
      expect(core.application.navigateToUrl).not.toHaveBeenCalled();
    });

    it('does not leave when the Save lands after the refused Discard', async () => {
      const { result, core, answer } = await discardWhileSaving();

      act(() => answer()?.resolve(edited));

      await waitFor(() => expect(result.current.hasUnsavedChanges).toBe(false));
      await waitFor(() => expect(result.current.review.isReviewOpen).toBe(false));
      expect(core.application.navigateToUrl).not.toHaveBeenCalled();
    });
  });

  it('leaves after a re-render with new choices while the modal is open', async () => {
    const { history, core, rerender, props } = renderPrompt();

    history.push(SOURCES_PATH);
    const discard = jest.fn(async () => undefined);
    rerender({ ...props, changeCount: 3, discard });
    expect(screen.getByText('You have 3 unsaved changes')).toBeInTheDocument();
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
});
