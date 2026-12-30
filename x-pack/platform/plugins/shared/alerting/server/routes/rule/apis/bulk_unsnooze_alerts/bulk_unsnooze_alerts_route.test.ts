/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core/server/mocks';
import type { BulkUnsnoozeAlertsRequestBodyV1 } from '../../../../../common/routes/rule/apis/bulk_snooze_unsnooze';
import { RuleTypeDisabledError } from '../../../../lib/errors/rule_type_disabled';
import { verifyApiAccess } from '../../../../lib/license_api_access';
import { licenseStateMock } from '../../../../lib/license_state.mock';
import { rulesClientMock } from '../../../../rules_client.mock';
import { mockHandlerArguments } from '../../../_mock_handler_arguments';
import { bulkUnsnoozeAlertsRoute } from './bulk_unsnooze_alerts_route';

const rulesClient = rulesClientMock.create();

jest.mock('../../../../lib/license_api_access', () => ({
  verifyApiAccess: jest.fn(),
}));

beforeEach(() => {
  jest.resetAllMocks();
});

describe('bulkUnsnoozeAlertsRoute', () => {
  const bulkUnsnoozeRequest: BulkUnsnoozeAlertsRequestBodyV1 = {
    rules: [
      {
        rule_id: 'test-rule-id',
        alert_instance_ids: ['test-instance-1', 'test-instance-2'],
      },
    ],
  };

  it('unsnoozes alerts with transformed parameters and returns formatted result', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    bulkUnsnoozeAlertsRoute(router, licenseState);

    const [config, handler] = router.post.mock.calls[0];
    expect(config.path).toBe('/internal/alerting/alerts/_bulk_unsnooze');

    rulesClient.bulkUnsnoozeAlertInstances.mockResolvedValueOnce({
      succeeded: [{ id: 'test-rule-id', alertInstanceIds: ['test-instance-1', 'test-instance-2'] }],
      errors: [],
    });

    const [context, req, res] = mockHandlerArguments(
      { rulesClient },
      { body: bulkUnsnoozeRequest },
      ['ok']
    );

    await handler(context, req, res);

    expect(verifyApiAccess).toHaveBeenCalledWith(licenseState);
    expect(rulesClient.bulkUnsnoozeAlertInstances).toHaveBeenCalledWith({
      rules: [
        {
          id: 'test-rule-id',
          alertInstanceIds: ['test-instance-1', 'test-instance-2'],
        },
      ],
    });
    expect(res.ok).toHaveBeenCalledWith({
      body: {
        succeeded: [
          { rule_id: 'test-rule-id', alert_instance_ids: ['test-instance-1', 'test-instance-2'] },
        ],
        errors: [],
      },
    });
  });

  it('handles RuleTypeDisabledError via sendResponse', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();
    bulkUnsnoozeAlertsRoute(router, licenseState);
    const [, handler] = router.post.mock.calls[0];

    rulesClient.bulkUnsnoozeAlertInstances.mockRejectedValueOnce(
      new RuleTypeDisabledError('Fail', 'license_invalid')
    );

    const [context, req, res] = mockHandlerArguments(
      { rulesClient },
      { body: bulkUnsnoozeRequest },
      ['ok', 'forbidden']
    );

    await handler(context, req, res);

    expect(res.forbidden).toHaveBeenCalledWith({ body: { message: 'Fail' } });
  });
});
