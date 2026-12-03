/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';

import { contextMiddleware } from '.';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { applyChanges, initialState } from '../lens_slice';
import type { LensAppState, LensStoreDeps } from '@kbn/lens-common';
import { mockDataPlugin, mockStoreDeps } from '../../mocks';

const storeDeps = mockStoreDeps();
const createMiddleware = (
  data: DataPublicPluginStart,
  state?: Partial<LensAppState>,
  depsOverrides?: Partial<LensStoreDeps>
) => {
  const middleware = contextMiddleware({
    ...storeDeps,
    ...depsOverrides,
    lensServices: {
      ...storeDeps.lensServices,
      data,
    },
  });
  const store = {
    getState: jest.fn(() => ({
      lens: {
        ...initialState,
        activeDatasourceId: 'formBased',
        datasourceStates: { formBased: { state: {}, isLoading: false } },
        ...state,
      },
    })),
    dispatch: jest.fn(),
  };
  const next = jest.fn();

  const invoke = (action: unknown) => middleware(store)(next)(action);

  return { store, next, invoke };
};

describe('contextMiddleware', () => {
  it.each([
    { type: 'unrelated' },
    { type: 'unrelated', payload: null },
    { type: 'unrelated', payload: 42 },
    { type: 'unrelated', payload: 'value' },
  ])('forwards actions without an object payload: %j', (action) => {
    const data = mockDataPlugin();
    storeDeps.datasourceMap.formBased.isTimeBased = () => false;
    const { next, invoke } = createMiddleware(data);

    invoke(action);

    expect(next).toHaveBeenCalledWith(action);
  });

  describe('time update', () => {
    it('does update the searchSessionId when the state changes and too much time passed', () => {
      const data = mockDataPlugin();
      storeDeps.datasourceMap.formBased.isTimeBased = () => true;
      (data.nowProvider.get as jest.Mock).mockReturnValue(new Date(Date.now() - 30000));
      (data.query.timefilter.timefilter.getTime as jest.Mock).mockReturnValue({
        from: 'now-2m',
        to: 'now',
      });
      (data.query.timefilter.timefilter.getBounds as jest.Mock).mockReturnValue({
        min: moment(Date.now() - 100000),
        max: moment(Date.now() - 30000),
      });
      const { next, invoke, store } = createMiddleware(data);
      const action = {
        type: 'lens/setExecutionContext',
        payload: {
          visualization: {
            state: {},
            activeId: 'id2',
            selectedLayerId: null,
          },
        },
      };
      invoke(action);
      expect(store.dispatch).toHaveBeenCalledWith({
        payload: {
          resolvedDateRange: {
            fromDate: 'now-2m',
            toDate: 'now',
          },
          searchSessionId: 'sessionId-1',
        },
        type: 'lens/setExecutionContext',
      });
      expect(next).toHaveBeenCalledWith(action);
    });
    it('does not update the searchSessionId when the host manages the search session', () => {
      const data = mockDataPlugin();
      storeDeps.datasourceMap.formBased.isTimeBased = () => true;
      (data.nowProvider.get as jest.Mock).mockReturnValue(new Date(Date.now() - 30000));
      (data.query.timefilter.timefilter.getTime as jest.Mock).mockReturnValue({
        from: 'now-2m',
        to: 'now',
      });
      (data.query.timefilter.timefilter.getBounds as jest.Mock).mockReturnValue({
        min: moment(Date.now() - 100000),
        max: moment(Date.now() - 30000),
      });
      const { next, invoke, store } = createMiddleware(data, undefined, {
        isSearchSessionManagedByHost: () => true,
      });
      const action = {
        type: 'lens/setExecutionContext',
        payload: { visualization: { state: {}, activeId: 'id2', selectedLayerId: null } },
      };
      invoke(action);
      expect(data.search.session.start).not.toHaveBeenCalled();
      expect(store.dispatch).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(action);
    });
    it('does not update the searchSessionId when current state is not time based', () => {
      const data = mockDataPlugin();
      storeDeps.datasourceMap.formBased.isTimeBased = () => false;
      (data.nowProvider.get as jest.Mock).mockReturnValue(new Date(Date.now() - 30000));
      (data.query.timefilter.timefilter.getTime as jest.Mock).mockReturnValue({
        from: 'now-2m',
        to: 'now',
      });
      (data.query.timefilter.timefilter.getBounds as jest.Mock).mockReturnValue({
        min: moment(Date.now() - 100000),
        max: moment(Date.now() - 30000),
      });
      const { next, invoke, store } = createMiddleware(data);
      const action = {
        type: 'lens/setExecutionContext',
        payload: {
          visualization: {
            state: {},
            activeId: 'id2',
            selectedLayerId: null,
          },
        },
      };
      invoke(action);
      expect(store.dispatch).not.toHaveBeenCalledWith({
        payload: {
          resolvedDateRange: {
            fromDate: '2021-01-10T04:00:00.000Z',
            toDate: '2021-01-10T08:00:00.000Z',
          },
          searchSessionId: 'sessionId-1',
        },
        type: 'lens/setExecutionContext',
      });
      expect(next).toHaveBeenCalledWith(action);
    });
    describe('when auto-apply is disabled', () => {
      it('only updates searchSessionId when user applies changes', () => {
        // setup
        const data = mockDataPlugin();
        storeDeps.datasourceMap.formBased.isTimeBased = () => true;
        (data.nowProvider.get as jest.Mock).mockReturnValue(new Date(Date.now() - 30000));
        (data.query.timefilter.timefilter.getTime as jest.Mock).mockReturnValue({
          from: 'now-2m',
          to: 'now',
        });
        (data.query.timefilter.timefilter.getBounds as jest.Mock).mockReturnValue({
          min: moment(Date.now() - 100000),
          max: moment(Date.now() - 30000),
        });
        const { invoke, store } = createMiddleware(data, {
          ...initialState,
          activeDatasourceId: 'formBased',
          datasourceStates: { formBased: { state: {}, isLoading: false } },
          autoApplyDisabled: true,
        });

        // setState shouldn't trigger
        const setStateAction = {
          type: 'lens/setExecutionContext',
          payload: {
            visualization: {
              state: {},
              activeId: 'id2',
              selectedLayerId: null,
            },
          },
        };
        invoke(setStateAction);
        expect(store.dispatch).not.toHaveBeenCalledWith(
          expect.objectContaining({ type: 'lens/setExecutionContext' })
        );

        // applyChanges should trigger
        const applyChangesAction = applyChanges();
        invoke(applyChangesAction);
        expect(store.dispatch).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'lens/setExecutionContext' })
        );
      });
    });
    it('does not update the searchSessionId when the state changes and too little time has passed', () => {
      const data = mockDataPlugin();
      // time range is 100,000ms ago to 300ms ago (that's a lag of .3 percent, not enough to trigger a session update)
      (data.nowProvider.get as jest.Mock).mockReturnValue(new Date(Date.now() - 300));
      (data.query.timefilter.timefilter.getTime as jest.Mock).mockReturnValue({
        from: 'now-2m',
        to: 'now',
      });
      (data.query.timefilter.timefilter.getBounds as jest.Mock).mockReturnValue({
        min: moment(Date.now() - 100000),
        max: moment(Date.now() - 300),
      });
      const { next, invoke, store } = createMiddleware(data);
      const action = {
        type: 'lens/setExecutionContext',
        payload: {
          visualization: {
            state: {},
            activeId: 'id2',
            selectedLayerId: null,
          },
        },
      };
      invoke(action);
      expect(store.dispatch).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(action);
    });
    it('does not trigger another update when the update already contains searchSessionId', () => {
      const data = mockDataPlugin();
      (data.nowProvider.get as jest.Mock).mockReturnValue(new Date(Date.now() - 30000));
      (data.query.timefilter.timefilter.getTime as jest.Mock).mockReturnValue({
        from: 'now-2m',
        to: 'now',
      });
      (data.query.timefilter.timefilter.getBounds as jest.Mock).mockReturnValue({
        min: moment(Date.now() - 100000),
        max: moment(Date.now() - 30000),
      });
      const { next, invoke, store } = createMiddleware(data);
      const action = {
        type: 'lens/setExecutionContext',
        payload: {
          visualization: {
            state: {},
            activeId: 'id2',
            selectedLayerId: null,
          },
          searchSessionId: 'searchSessionId',
        },
      };
      invoke(action);
      expect(store.dispatch).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(action);
    });

    it('does not trigger another update on active data update', () => {
      const data = mockDataPlugin();
      (data.nowProvider.get as jest.Mock).mockReturnValue(new Date(Date.now() - 30000));
      (data.query.timefilter.timefilter.getTime as jest.Mock).mockReturnValue({
        from: 'now-2m',
        to: 'now',
      });
      (data.query.timefilter.timefilter.getBounds as jest.Mock).mockReturnValue({
        min: moment(Date.now() - 100000),
        max: moment(Date.now() - 30000),
      });
      const { next, invoke, store } = createMiddleware(data);
      const action = {
        type: 'lens/onActiveDataChange',
        payload: {},
      };
      invoke(action);
      expect(store.dispatch).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(action);
    });
  });
});
