/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { TestProvider } from './test/provider';
import { UrlSynchronizer } from './provider';
import { urlChangedAction } from './store/actions';
import type { State } from './store/state';
import { initialUiState } from './store/state';
import { of } from 'rxjs';

const mockGet = jest.fn();
const mockSet = jest.fn();
const mockChange$ = jest.fn().mockReturnValue(of({}));
jest.mock('@kbn/kibana-utils-plugin/public');
const { createKbnUrlStateStorage } = jest.requireMock('@kbn/kibana-utils-plugin/public');
jest.mock('./store/actions', () => {
  const actual = jest.requireActual('./store/actions');
  return {
    ...actual,
    // keep the action creator's `type` and `match` so reducers built from it keep working
    urlChangedAction: Object.assign(jest.fn(actual.urlChangedAction), actual.urlChangedAction),
  };
});

const urlKey = 'urlKey';

describe('UrlSynchronizer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockReset();
    mockSet.mockReset();
    mockChange$.mockReset();
    mockChange$.mockReturnValue(of({}));
  });

  it(`should not dispatch any actions or update url if urlKey isn't passed`, () => {
    const initialState: State = {
      panels: {
        byId: {
          [urlKey]: {
            right: { id: 'key1' },
            left: { id: 'key11' },
            preview: undefined,
            history: [{ lastOpen: Date.now(), panel: { id: 'key1' } }],
          },
        },
        needsSync: true,
      },
      ui: initialUiState,
    };

    render(
      <TestProvider state={initialState}>
        <UrlSynchronizer />
      </TestProvider>
    );

    expect(urlChangedAction).not.toHaveBeenCalled();
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('should update url if no panels exist', () => {
    (createKbnUrlStateStorage as jest.Mock).mockReturnValue({
      get: mockGet,
      set: mockSet,
      change$: mockChange$,
    });
    const initialState: State = {
      panels: {
        byId: {},
        needsSync: true,
      },
      ui: initialUiState,
    };

    render(
      <TestProvider urlKey={urlKey} state={initialState}>
        <UrlSynchronizer />
      </TestProvider>
    );

    expect(mockSet).toHaveBeenCalledWith('urlKey', {
      left: undefined,
      right: undefined,
      preview: [undefined],
    });
  });

  it('should dispatch action and update url with the correct value', () => {
    (createKbnUrlStateStorage as jest.Mock).mockReturnValue({
      get: jest.fn().mockReturnValue({}),
      set: mockSet,
      change$: jest.fn().mockReturnValue(of({})),
    });
    const initialState: State = {
      panels: {
        byId: {
          [urlKey]: {
            right: { id: 'key1' },
            left: { id: 'key2' },
            preview: undefined,
            history: [{ lastOpen: Date.now(), panel: { id: 'key1' } }],
          },
        },
        needsSync: true,
      },
      ui: initialUiState,
    };

    render(
      <TestProvider urlKey={urlKey} state={initialState}>
        <UrlSynchronizer />
      </TestProvider>
    );

    expect(urlChangedAction).toHaveBeenCalledWith({
      id: urlKey,
      preview: undefined,
    });
    expect(urlChangedAction).toHaveBeenCalledTimes(2);
    expect(mockSet).toHaveBeenCalled();
  });

  it('should clear panels when url state is missing', () => {
    (createKbnUrlStateStorage as jest.Mock).mockReturnValue({
      get: jest.fn().mockReturnValue(undefined),
      set: mockSet,
      change$: jest.fn().mockReturnValue(of(undefined)),
    });

    const initialState: State = {
      panels: {
        byId: {
          [urlKey]: {
            right: { id: 'key1' },
            left: { id: 'key2' },
            preview: undefined,
            history: [{ lastOpen: Date.now(), panel: { id: 'key1' } }],
          },
        },
        needsSync: false,
      },
      ui: initialUiState,
    };

    render(
      <TestProvider urlKey={urlKey} state={initialState}>
        <UrlSynchronizer />
      </TestProvider>
    );

    expect(urlChangedAction).toHaveBeenCalledWith({ id: urlKey });
    expect(urlChangedAction).toHaveBeenCalledTimes(2);
  });
});
