/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { BehaviorSubject } from 'rxjs';
import { act, render, screen } from '@testing-library/react';
import type { ActionExecutionContext } from '@kbn/ui-actions-plugin/public';
import type { EmbeddableApiContext } from '@kbn/presentation-publishing';
import type { LensSerializedState } from '@kbn/lens-common';
import { getLensApiMock } from '../../react_embeddable/mocks';
import {
  createSaveToDashboardAction,
  type SaveToDashboardActionOptions,
} from './save_to_dashboard_action';
import { ACTION_SAVE_TO_DASHBOARD } from './constants';

const mockSaveModal = jest.fn((_props: unknown) => <div data-test-subj="saveModal" />);
jest.mock('../../app_plugin/shared/saved_modal_lazy', () => ({
  getSaveModalComponent: () => (props: unknown) => mockSaveModal(props),
}));
jest.mock('@kbn/react-kibana-mount', () => ({
  toMountPoint: (node: React.ReactElement) => (element: HTMLElement) => {
    const { unmount } = render(node, { container: element });
    return unmount;
  },
}));

const attributes = { title: 'chart' } as LensSerializedState['attributes'];
const timeRange = { from: 'now-15m', to: 'now' };

const getEmbeddable = () =>
  ({
    ...getLensApiMock(),
    canViewUnderlyingData$: new BehaviorSubject(true),
    timeRange$: new BehaviorSubject(undefined),
    getLegacySerializedState: () => ({ attributes }),
    parentApi: { timeRange$: new BehaviorSubject(timeRange) },
  }) as unknown as EmbeddableApiContext['embeddable'];

const toContext = (embeddable: EmbeddableApiContext['embeddable']) =>
  ({ embeddable }) as ActionExecutionContext<EmbeddableApiContext>;

describe('save to dashboard action', () => {
  const currentAppId$ = new BehaviorSubject('dataQuality');
  const createAction = (options?: SaveToDashboardActionOptions) =>
    createSaveToDashboardAction({ application: { currentAppId$ } } as never, {} as never, options);

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('has the save to dashboard id', () => {
    expect(createAction().id).toBe(ACTION_SAVE_TO_DASHBOARD);
  });

  it('is compatible with lens embeddables', async () => {
    expect(await createAction().isCompatible(toContext(getEmbeddable()))).toBe(true);
  });

  it('is incompatible with non-lens embeddables', async () => {
    expect(await createAction().isCompatible(toContext({ type: 'NOT_LENS' } as never))).toBe(false);
  });

  it('opens the save modal with the chart state and closes it', async () => {
    const onExecute = jest.fn();
    await createAction({ telemetrySource: 'chat', onExecute }).execute(toContext(getEmbeddable()));

    expect(await screen.findByTestId('saveModal')).toBeInTheDocument();
    expect(mockSaveModal).toHaveBeenCalledWith(
      expect.objectContaining({
        initialInput: { attributes },
        isSaveable: false,
        telemetrySource: 'chat',
      })
    );
    expect(onExecute).toHaveBeenCalledTimes(1);

    (mockSaveModal.mock.calls[0][0] as { onClose: () => void }).onClose();
    expect(screen.queryByTestId('saveModal')).not.toBeInTheDocument();
  });

  it('supports saving to the library, a label and a title', async () => {
    const action = createAction({
      isSaveable: true,
      displayName: 'Save visualization',
      title: 'Prefilled title',
    });

    expect(action.getDisplayName({} as never)).toBe('Save visualization');

    await action.execute(toContext(getEmbeddable()));
    await screen.findByTestId('saveModal');

    expect(mockSaveModal).toHaveBeenCalledWith(
      expect.objectContaining({
        initialInput: { attributes: { ...attributes, title: 'Prefilled title' } },
        isSaveable: true,
      })
    );
  });

  it('closes the modal when the user navigates to another app', async () => {
    await createAction().execute(toContext(getEmbeddable()));
    await screen.findByTestId('saveModal');

    act(() => currentAppId$.next('lens'));

    expect(screen.queryByTestId('saveModal')).not.toBeInTheDocument();
    currentAppId$.next('dataQuality');
  });

  it('closes the modal when the user navigates back', async () => {
    await createAction().execute(toContext(getEmbeddable()));
    await screen.findByTestId('saveModal');

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(screen.queryByTestId('saveModal')).not.toBeInTheDocument();
  });

  it('does not hand over the time range of the chart', async () => {
    await createAction().execute(toContext(getEmbeddable()));
    await screen.findByTestId('saveModal');

    expect(mockSaveModal.mock.calls[0][0]).not.toHaveProperty('initialInput.time_range');
  });
});
