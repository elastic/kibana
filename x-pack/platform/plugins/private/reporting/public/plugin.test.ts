/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */



import { BehaviorSubject } from 'rxjs';

const mockReportingCsvExportShareIntegration = jest.fn((_opts: unknown) => ({
  id: 'csvReports',
  groupId: 'export',
  getShareIntegrationConfig: jest.fn(),
}));

jest.mock('@kbn/reporting-public/share', () => ({
  getSharedComponents: jest.fn(),
  reportingCsvExportShareIntegration: mockReportingCsvExportShareIntegration,
  reportingPDFExportShareIntegration: jest.fn(),
  reportingPNGExportShareIntegration: jest.fn(),
}));

jest.mock('./management/integrations/should_register_reporting_integration', () => ({
  shouldRegisterReportingIntegration: jest.fn(() => Promise.resolve(false)),
}));

import { coreMock } from '@kbn/core/public/mocks';
import type { ReportingPublicPluginSetupDependencies } from './plugin';
import { ReportingPublicPlugin } from './plugin';
import { REPORTING_DISCOVER_CSV_V2_ENABLED } from '../common/feature_flags';

const setupPlugin = async () => {
  const initializerContext = coreMock.createPluginInitializerContext({
    csv: { maxRows: 100 },
    export_types: {
      csv: { enabled: true },
      pdf: { enabled: false },
      png: { enabled: false },
    },
  });
  const core = coreMock.createSetup();
  const coreStart = coreMock.createStart();
  const flag$ = new BehaviorSubject<boolean>(true);
  jest.mocked(coreStart.featureFlags.getBooleanValue$).mockImplementation(() => flag$);
  core.getStartServices.mockResolvedValue([coreStart, {}, {}]);

  const plugin = new ReportingPublicPlugin(initializerContext);
  plugin.setup(core, {
    home: { featureCatalogue: { register: jest.fn() } },
    management: { sections: { section: { insightsAndAlerting: { registerApp: jest.fn() } } } },
    uiActions: { addTriggerActionAsync: jest.fn() },
    screenshotMode: {},
    share: { registerShareIntegration: jest.fn() },
    actions: {},
  } as unknown as ReportingPublicPluginSetupDependencies);

  // let getStartServices() resolve and the flag subscription start
  await new Promise(process.nextTick);

  const [{ getUseCsvV2 }] = mockReportingCsvExportShareIntegration.mock.calls[0] as [
    { getUseCsvV2: () => boolean },
  ];

  return { plugin, coreStart, flag$, getUseCsvV2 };
};

describe('ReportingPublicPlugin Discover CSV v2 flag', () => {
  beforeEach(() => {
    mockReportingCsvExportShareIntegration.mockClear();
  });

  it('reads the flag with csv_v2 as the default value', async () => {
    const { coreStart } = await setupPlugin();

    expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
      REPORTING_DISCOVER_CSV_V2_ENABLED,
      true
    );
  });

  it('uses csv_v2 before the flag has emitted', () => {
    const initializerContext = coreMock.createPluginInitializerContext({
      csv: { maxRows: 100 },
      export_types: { csv: { enabled: true }, pdf: { enabled: false }, png: { enabled: false } },
    });
    const core = coreMock.createSetup();
    // start services never resolve, so the flag is never read
    core.getStartServices.mockReturnValue(new Promise(() => {}));

    new ReportingPublicPlugin(initializerContext).setup(core, {
      home: { featureCatalogue: { register: jest.fn() } },
      management: { sections: { section: { insightsAndAlerting: { registerApp: jest.fn() } } } },
      uiActions: { addTriggerActionAsync: jest.fn() },
      screenshotMode: {},
      share: { registerShareIntegration: jest.fn() },
      actions: {},
    } as unknown as ReportingPublicPluginSetupDependencies);

    const [{ getUseCsvV2 }] = mockReportingCsvExportShareIntegration.mock.calls[0] as [
      { getUseCsvV2: () => boolean },
    ];
    expect(getUseCsvV2()).toBe(true);
  });

  it('follows the flag when it is turned off and on at runtime', async () => {
    const { flag$, getUseCsvV2 } = await setupPlugin();
    expect(getUseCsvV2()).toBe(true);

    flag$.next(false);
    expect(getUseCsvV2()).toBe(false);

    flag$.next(true);
    expect(getUseCsvV2()).toBe(true);
  });

  it('stops following the flag once the plugin is stopped', async () => {
    const { plugin, flag$, getUseCsvV2 } = await setupPlugin();

    plugin.stop();
    flag$.next(false);

    expect(getUseCsvV2()).toBe(true);
  });
});
