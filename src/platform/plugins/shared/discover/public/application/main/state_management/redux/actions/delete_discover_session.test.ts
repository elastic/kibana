/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import { createDiscoverSessionMock } from '@kbn/saved-search-plugin/common/mocks';
import { createDiscoverServicesMock } from '../../../../../__mocks__/services';
import { getDiscoverInternalStateMock } from '../../../../../__mocks__/discover_state.mock';
import { getPersistedTabMock } from '../__mocks__/internal_state.mocks';
import { internalStateActions } from '..';

const setup = async ({ isSaved = true }: { isSaved?: boolean } = {}) => {
  const services = createDiscoverServicesMock();
  const toolkit = getDiscoverInternalStateMock({
    services,
    persistedDataViews: [dataViewMock],
  });
  const persistedDiscoverSession = createDiscoverSessionMock({
    id: 'test-session',
    title: 'Test Session',
    tabs: [getPersistedTabMock({ tabId: 'test-tab', dataView: dataViewMock, services })],
  });

  await toolkit.initializeTabs({
    persistedDiscoverSession: isSaved ? persistedDiscoverSession : undefined,
  });
  await toolkit.initializeSingleTab({ tabId: toolkit.getCurrentTab().id });

  return { toolkit, services };
};

describe('deleteDiscoverSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should delete the session, forget it, and start a new session', async () => {
    const { toolkit, services } = await setup();

    await toolkit.internalState.dispatch(internalStateActions.deleteDiscoverSession()).unwrap();

    expect(services.discoverSessionService.delete).toHaveBeenCalledWith('test-session');
    expect(services.chrome.recentlyAccessed.remove).toHaveBeenCalledWith('test-session');
    expect(services.urlTracker.setTrackedUrl).toHaveBeenCalledWith('/');
    expect(services.application.navigateToApp).toHaveBeenCalledWith('discover');
  });

  it('should reject and keep the session when deleting fails', async () => {
    const { toolkit, services } = await setup();
    const initialPersisted = toolkit.internalState.getState().persistedDiscoverSession;

    jest
      .mocked(services.discoverSessionService.delete)
      .mockRejectedValueOnce(new Error('Delete failed'));

    await expect(
      toolkit.internalState.dispatch(internalStateActions.deleteDiscoverSession()).unwrap()
    ).rejects.toHaveProperty('message', 'Delete failed');

    expect(toolkit.internalState.getState().persistedDiscoverSession).toBe(initialPersisted);
    expect(services.chrome.recentlyAccessed.remove).not.toHaveBeenCalled();
    expect(services.urlTracker.setTrackedUrl).not.toHaveBeenCalled();
    expect(services.application.navigateToApp).not.toHaveBeenCalled();
  });

  it('should do nothing when the session has never been saved', async () => {
    const { toolkit, services } = await setup({ isSaved: false });

    await toolkit.internalState.dispatch(internalStateActions.deleteDiscoverSession()).unwrap();

    expect(services.discoverSessionService.delete).not.toHaveBeenCalled();
    expect(services.application.navigateToApp).not.toHaveBeenCalled();
  });
});
