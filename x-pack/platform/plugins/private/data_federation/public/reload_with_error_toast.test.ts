/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notificationServiceMock } from '@kbn/core/public/mocks';

import { reloadWithErrorToast } from './reload_with_error_toast';

describe('reloadWithErrorToast', () => {
  it('reloads without a toast when the reload succeeds', async () => {
    const { toasts } = notificationServiceMock.createStartContract();
    const reload = jest.fn().mockResolvedValue(undefined);

    await reloadWithErrorToast(reload, toasts, 'Could not refresh');

    expect(reload).toHaveBeenCalledTimes(1);
    expect(toasts.addDanger).not.toHaveBeenCalled();
  });

  it('shows a danger toast with the error message instead of rejecting when the reload fails', async () => {
    const { toasts } = notificationServiceMock.createStartContract();
    const reload = jest.fn().mockRejectedValue(new Error('Network down'));

    await expect(
      reloadWithErrorToast(reload, toasts, 'Could not refresh')
    ).resolves.toBeUndefined();

    expect(toasts.addDanger).toHaveBeenCalledWith({
      title: 'Could not refresh',
      text: 'Network down',
    });
  });
});
