/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License, v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { coreMock } from '@kbn/core/public/mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { getAlertUtils } from './view_alert_utils';

jest.mock('@kbn/react-kibana-mount', () => ({
  toMountPoint: jest.fn(),
}));

describe('fetchAlert', () => {
  const setup = () => {
    const core = coreMock.createStart();
    const { fetchAlert } = getAlertUtils(
      false,
      { from: null, to: null },
      core.notifications.toasts,
      core,
      dataPluginMock.createStartContract(),
      dataViewPluginMocks.createStartContract()
    );

    return { core, fetchAlert };
  };

  it('encodes the rule ID as one path segment', async () => {
    const { core, fetchAlert } = setup();

    await fetchAlert('rule/one #2?');

    expect(core.http.get).toHaveBeenCalledWith('/api/alerting/rule/rule%2Fone%20%232%3F');
  });

  it.each(['', '.', '..'])('reports invalid rule ID %j without a request', async (id) => {
    const { core, fetchAlert } = setup();

    await expect(fetchAlert(id)).rejects.toThrow('Error fetching alert rule');

    expect(core.http.get).not.toHaveBeenCalled();
    expect(core.notifications.toasts.addDanger).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Error fetching alert rule' })
    );
  });
});
