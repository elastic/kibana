/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PerformRuleUpgradeRequestBody } from '../../../../../../common/api/detection_engine/prebuilt_rules';
import { requestContextMock } from '../../../routes/__mocks__/request_context';
import { requestMock } from '../../../routes/__mocks__/request';
import { responseMock } from '../../../routes/__mocks__/response_factory';
import { createPrebuiltRuleAssetsClient } from '../../logic/rule_assets/prebuilt_rule_assets_client';
import { createPrebuiltRuleObjectsClient } from '../../logic/rule_objects/prebuilt_rule_objects_client';
import { createPrebuiltRuleAssetsClient as createAssetsMock } from '../../logic/rule_assets/__mocks__/prebuilt_rule_assets_client';
import { createPrebuiltRuleObjectsClient as createObjectsMock } from '../../logic/rule_objects/__mocks__/prebuilt_rule_objects_client';
import { performRuleUpgradeHandler } from './perform_rule_upgrade_handler';

jest.mock('../../logic/rule_assets/prebuilt_rule_assets_client', () => ({
  createPrebuiltRuleAssetsClient: jest.fn(),
}));
jest.mock('../../logic/rule_objects/prebuilt_rule_objects_client', () => ({
  createPrebuiltRuleObjectsClient: jest.fn(),
}));

// This guards mutation scope independently of the browser's review filter.
describe.each(['MERGED', 'TARGET'] as const)('Update all %s status filter', (pickVersion) => {
  it.each([true, false, undefined])('resolves installed rules with enabled=%s', async (enabled) => {
    const { context, clients } = requestContextMock.createTools();
    clients.detectionRulesClient.getRuleCustomizationStatus.mockReturnValue({
      isRulesCustomizationEnabled: true,
    });
    const assets = createAssetsMock();
    const objects = createObjectsMock();
    jest.mocked(createPrebuiltRuleAssetsClient).mockReturnValue(assets);
    jest.mocked(createPrebuiltRuleObjectsClient).mockReturnValue(objects);
    jest.mocked(assets.fetchLatestVersions).mockResolvedValue([]);
    jest.mocked(objects.fetchInstalledRuleVersions).mockResolvedValue([]);
    const response = responseMock.create();
    const body = PerformRuleUpgradeRequestBody.parse({
      mode: 'ALL_RULES',
      pick_version: pickVersion,
      dry_run: true,
      filter: enabled === undefined ? undefined : { enabled },
    });

    await performRuleUpgradeHandler(
      requestContextMock.convertContext(context),
      requestMock.create({ body }),
      response,
      clients.logger
    );

    expect(objects.fetchInstalledRuleVersions).toHaveBeenCalledWith({
      kqlFilter: enabled === undefined ? undefined : `alert.attributes.enabled: ${enabled}`,
    });
    expect(response.ok).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          summary: { total: 0, skipped: 0, succeeded: 0, failed: 0 },
        }),
      })
    );
  });
});
