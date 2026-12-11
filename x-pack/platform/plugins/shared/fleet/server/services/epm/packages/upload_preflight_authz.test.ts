/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';

import { KibanaAssetType } from '../../../types';
import { FleetUnauthorizedError } from '../../../errors';
import { appContextService } from '../../app_context';
import { traverseArchiveEntries } from '../archive';
import { filterAssetPathForParseAndVerifyArchive, parseAndVerifyArchive } from '../archive/parse';

import {
  checkUploadPackageAssetPrivileges,
  collectArchiveSignals,
  parsePackageAndCollectSignals,
  buildRequiredActions,
} from './upload_preflight_authz';

jest.mock('../../app_context', () => ({
  appContextService: {
    getSecurity: jest.fn(),
    getConfig: jest.fn(),
    getInternalUserSOClientForSpaceId: jest.fn(),
  },
}));

jest.mock('../archive', () => ({
  getPathParts: jest.requireActual('../archive').getPathParts,
  traverseArchiveEntries: jest.fn(),
}));

jest.mock('./streaming_packages', () => ({
  PACKAGES_TO_INSTALL_WITH_STREAMING: ['security_detection_engine'],
}));

jest.mock('../archive/parse', () => ({
  filterAssetPathForParseAndVerifyArchive: jest.fn().mockReturnValue(false),
  parseAndVerifyArchive: jest.fn().mockReturnValue({ name: 'mock-package', version: '1.0.0' }),
}));

const mockRequest = {} as KibanaRequest;
const mockSpaceId = 'default';
const mockArchiveBuffer = Buffer.from('fake-archive');
const mockContentType = 'application/zip';

function makeAssetBuffer(attributes: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify({ type: 'security-rule', attributes }));
}

function mockTraverseEntries(entries: Array<{ path: string; buffer?: Buffer }>) {
  (traverseArchiveEntries as jest.Mock).mockImplementation(
    async (_buf: Buffer, _type: string, onEntry: any, readBuffer?: (path: string) => boolean) => {
      for (const entry of entries) {
        const shouldRead = readBuffer ? readBuffer(entry.path) : false;
        await onEntry({ path: entry.path, buffer: shouldRead ? entry.buffer : undefined });
      }
    }
  );
}

function makeSecurity(hasAllRequested: boolean, missingPrivileges: string[] = []) {
  const kibanaPrivileges = missingPrivileges.map((p) => ({ privilege: p, authorized: false }));
  return {
    authz: {
      actions: {
        api: {
          get: (name: string) => `api:${name}`,
        },
        ui: {
          get: (...parts: string[]) => `ui:${parts.join('/')}`,
        },
      },
      checkPrivilegesWithRequest: jest.fn().mockReturnValue({
        atSpaces: jest.fn().mockResolvedValue({
          hasAllRequested,
          privileges: { kibana: kibanaPrivileges },
        }),
      }),
    },
  };
}

// Security whose checks succeed only when every requested action is within `granted`.
function makeSecurityGranting(granted: string[]) {
  const security = makeSecurity(true);
  security.authz.checkPrivilegesWithRequest = jest.fn().mockReturnValue({
    atSpaces: jest
      .fn()
      .mockImplementation(async (_spaces: string[], req: { kibana: string[] }) => ({
        hasAllRequested: req.kibana.every((a) => granted.includes(a)),
        privileges: { kibana: [] },
      })),
  });
  return security;
}

function makeSavedObjectsClient(
  rules: Array<{ id: string; attributes?: Record<string, unknown>; error?: object }> = []
) {
  return {
    bulkGet: jest.fn().mockResolvedValue({
      saved_objects: rules.map((r) => ({
        id: r.id,
        type: 'security-rule',
        references: [],
        attributes: r.attributes ?? {},
        ...(r.error ? { error: r.error } : {}),
      })),
    }),
  };
}

const mockSavedObjectsClient = makeSavedObjectsClient() as any;

describe('collectArchiveSignals', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns empty signals for archives with no gated asset types', async () => {
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/dashboard/my-dashboard.json' },
      { path: 'mypackage-1.0.0/kibana/visualization/my-viz.json' },
      { path: 'mypackage-1.0.0/elasticsearch/index_template/my-template.json' },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.gatedTypesFound.size).toBe(0);
    expect(signals.hasMlSecurityRules).toBe(false);
  });

  it('detects security_rule as gated type', async () => {
    mockTraverseEntries([{ path: 'mypackage-1.0.0/kibana/security_rule/my-rule.json' }]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.gatedTypesFound.has('security_rule' as any)).toBe(true);
    expect(signals.hasMlSecurityRules).toBe(false);
  });

  it('reads buffer for security_rule paths to detect ML rules', async () => {
    const mlRuleBuffer = makeAssetBuffer({
      type: 'machine_learning',
      machine_learning_job_id: 'my-job',
    });
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/security_rule/my-rule.json', buffer: mlRuleBuffer },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.hasMlSecurityRules).toBe(true);
  });

  it('does not set hasMlSecurityRules for non-ML security_rule', async () => {
    const queryRuleBuffer = makeAssetBuffer({ type: 'query', query: 'event.action: *' });
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/security_rule/my-rule.json', buffer: queryRuleBuffer },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.gatedTypesFound.has('security_rule' as any)).toBe(true);
    expect(signals.hasMlSecurityRules).toBe(false);
  });

  it('does not read buffers for non-security_rule kibana assets', async () => {
    mockTraverseEntries([
      {
        path: 'mypackage-1.0.0/kibana/security_ai_prompt/my-prompt.json',
        buffer: Buffer.from('{}'),
      },
    ]);

    await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    // 4th argument to traverseArchiveEntries is the readBuffer predicate
    const readBufferFn = (traverseArchiveEntries as jest.Mock).mock.calls[0][3]!;
    expect(readBufferFn('mypackage-1.0.0/kibana/security_ai_prompt/my-prompt.json')).toBe(false);
    expect(readBufferFn('mypackage-1.0.0/kibana/security_rule/my-rule.json')).toBe(true);
  });

  it('does not gate other kibana asset types (osquery, ml_module, csp, slo, alerting)', async () => {
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/osquery_saved_query/my-query.json' },
      { path: 'mypackage-1.0.0/kibana/osquery_pack_asset/my-pack.json' },
      { path: 'mypackage-1.0.0/kibana/ml_module/my-module.json' },
      { path: 'mypackage-1.0.0/kibana/csp_rule_template/my-rule.json' },
      { path: 'mypackage-1.0.0/kibana/slo_template/my-slo.json' },
      { path: 'mypackage-1.0.0/kibana/alerting_rule_template/my-alert.json' },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.gatedTypesFound.size).toBe(0);
  });
});

describe('parsePackageAndCollectSignals — signal collection parity with collectArchiveSignals', () => {
  // These tests use the production entry point (parsePackageAndCollectSignals) so that any drift
  // between the two scanning paths is caught by the same test matrix as collectArchiveSignals.
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns empty signals for archives with no gated asset types', async () => {
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/dashboard/my-dashboard.json' },
      { path: 'mypackage-1.0.0/elasticsearch/index_template/my-template.json' },
    ]);

    const { archiveSignals } = await parsePackageAndCollectSignals(
      mockArchiveBuffer,
      mockContentType
    );

    expect(archiveSignals.gatedTypesFound.size).toBe(0);
    expect(archiveSignals.hasMlSecurityRules).toBe(false);
    expect(archiveSignals.incomingRuleIds).toEqual([]);
  });

  it('detects security_rule and collects incomingRuleIds', async () => {
    const ruleBuffer = Buffer.from(
      JSON.stringify({ id: 'rule-abc', attributes: { type: 'query' } })
    );
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/security_rule/my-rule.json', buffer: ruleBuffer },
    ]);

    const { archiveSignals } = await parsePackageAndCollectSignals(
      mockArchiveBuffer,
      mockContentType
    );

    expect(archiveSignals.gatedTypesFound.has('security_rule' as any)).toBe(true);
    expect(archiveSignals.incomingRuleIds).toEqual(['rule-abc']);
    expect(archiveSignals.hasMlSecurityRules).toBe(false);
  });

  it('does not retain security_rule buffers in the assets map handed to the archive parser', async () => {
    const manifestPath = 'mypackage-1.0.0/manifest.yml';
    const rulePath = 'mypackage-1.0.0/kibana/security_rule/my-rule.json';
    (filterAssetPathForParseAndVerifyArchive as jest.Mock).mockImplementation(
      (path: string) => path === manifestPath
    );
    mockTraverseEntries([
      { path: manifestPath, buffer: Buffer.from('name: mypackage') },
      { path: rulePath, buffer: makeAssetBuffer({ rule_id: 'rule-abc', type: 'query' }) },
    ]);

    const { archiveSignals } = await parsePackageAndCollectSignals(
      mockArchiveBuffer,
      mockContentType
    );

    // The rule is still seen for signal collection...
    expect(archiveSignals.gatedTypesFound.has('security_rule' as any)).toBe(true);
    // ...but only metadata is kept for the parser, so memory does not grow with the rule count.
    const [paths, assetsMap] = (parseAndVerifyArchive as jest.Mock).mock.calls.at(-1)!;
    expect(paths).toEqual([manifestPath, rulePath]);
    expect(Object.keys(assetsMap)).toEqual([manifestPath]);

    (filterAssetPathForParseAndVerifyArchive as jest.Mock).mockReturnValue(false);
  });

  it('sets hasMlSecurityRules for ML security_rule', async () => {
    const mlBuffer = makeAssetBuffer({
      type: 'machine_learning',
      machine_learning_job_id: 'job-1',
    });
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/security_rule/ml-rule.json', buffer: mlBuffer },
    ]);

    const { archiveSignals } = await parsePackageAndCollectSignals(
      mockArchiveBuffer,
      mockContentType
    );

    expect(archiveSignals.hasMlSecurityRules).toBe(true);
  });
});

describe('buildRequiredActions', () => {
  const security = makeSecurity(true);

  it('accepts Security write access through the current or the legacy feature for security_rule', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([KibanaAssetType.securityRule]),
      hasMlSecurityRules: false,
    };

    const { all, anyOf } = buildRequiredActions(signals, security as any);
    expect(anyOf).toEqual(['ui:siemV2/crud', 'ui:siem/crud']);
    expect(all).toEqual([]);
  });

  it('adds ml:canCreateJob when hasMlSecurityRules is true', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([KibanaAssetType.securityRule]),
      hasMlSecurityRules: true,
    };

    const { all, anyOf } = buildRequiredActions(signals, security as any);
    expect(anyOf).toEqual(['ui:siemV2/crud', 'ui:siem/crud']);
    expect(all).toContain('api:ml:canCreateJob');
  });

  it('does not add ml:canCreateJob for non-ML security_rule', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([KibanaAssetType.securityRule]),
      hasMlSecurityRules: false,
    };

    expect(buildRequiredActions(signals, security as any).all).not.toContain('api:ml:canCreateJob');
  });

  it('returns elasticAssistant for security_ai_prompt without an any-of requirement', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([KibanaAssetType.securityAIPrompt]),
      hasMlSecurityRules: false,
    };

    const { all, anyOf } = buildRequiredActions(signals, security as any);
    expect(all).toContain('api:elasticAssistant');
    expect(anyOf).toEqual([]);
  });

  it('accumulates actions for both gated types', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([
        KibanaAssetType.securityRule,
        KibanaAssetType.securityAIPrompt,
      ]),
      hasMlSecurityRules: true,
    };

    const { all, anyOf } = buildRequiredActions(signals, security as any);
    expect(anyOf).toEqual(['ui:siemV2/crud', 'ui:siem/crud']);
    expect(all).toContain('api:elasticAssistant');
    expect(all).toContain('api:ml:canCreateJob');
  });
});

describe('checkUploadPackageAssetPrivileges', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSavedObjectsClient.bulkGet.mockResolvedValue({ saved_objects: [] });
  });

  it('allows upload when archive contains no gated asset types', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    await expect(
      checkUploadPackageAssetPrivileges({
        request: mockRequest,
        archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
        spaceId: mockSpaceId,
        pkgName: 'mypackage',
        installation: undefined,
        savedObjectsClient: mockSavedObjectsClient,
      })
    ).resolves.toEqual([]);

    expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
  });

  it('checks Security write access (v2 or legacy v1) for non-ML security_rule package', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation: undefined,
      savedObjectsClient: mockSavedObjectsClient,
    });

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({ kibana: expect.arrayContaining(['ui:siemV2/crud']) })
    );
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({ kibana: expect.not.arrayContaining(['api:ml:canCreateJob']) })
    );
  });

  it('checks Security write access (v2 or legacy v1) + ml:canCreateJob for ML security_rule package', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: true,
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation: undefined,
      savedObjectsClient: mockSavedObjectsClient,
    });

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({
        kibana: expect.arrayContaining(['ui:siemV2/crud', 'api:ml:canCreateJob']),
      })
    );
  });

  it('throws FleetUnauthorizedError when caller lacks ml:canCreateJob for ML rule package', async () => {
    const security = makeSecurity(false, ['api:ml:canCreateJob']);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    await expect(
      checkUploadPackageAssetPrivileges({
        request: mockRequest,
        archiveSignals: {
          gatedTypesFound: new Set([KibanaAssetType.securityRule]),
          hasMlSecurityRules: true,
        },
        spaceId: mockSpaceId,
        pkgName: 'mypackage',
        installation: undefined,
        savedObjectsClient: mockSavedObjectsClient,
      })
    ).rejects.toThrow(FleetUnauthorizedError);
  });

  it('throws FleetUnauthorizedError when caller lacks Security write access for security_rule package', async () => {
    const security = makeSecurity(false, ['ui:siemV2/crud']);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    await expect(
      checkUploadPackageAssetPrivileges({
        request: mockRequest,
        archiveSignals: {
          gatedTypesFound: new Set([KibanaAssetType.securityRule]),
          hasMlSecurityRules: false,
        },
        spaceId: mockSpaceId,
        pkgName: 'mypackage',
        installation: undefined,
        savedObjectsClient: mockSavedObjectsClient,
      })
    ).rejects.toThrow(FleetUnauthorizedError);
  });

  it('checks elasticAssistant for security_ai_prompt package', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityAIPrompt]),
        hasMlSecurityRules: false,
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation: undefined,
      savedObjectsClient: mockSavedObjectsClient,
    });

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({ kibana: expect.arrayContaining(['api:elasticAssistant']) })
    );
  });

  it('accumulates union of required actions for mixed gated types', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule, KibanaAssetType.securityAIPrompt]),
        hasMlSecurityRules: true,
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation: undefined,
      savedObjectsClient: mockSavedObjectsClient,
    });

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({
        kibana: expect.arrayContaining([
          'ui:siemV2/crud',
          'api:ml:canCreateJob',
          'api:elasticAssistant',
        ]),
      })
    );
  });

  describe('security_rule write access via the current or the legacy Security feature', () => {
    const ruleUpload = (installation?: any) => ({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    it('allows a caller with write access through the current feature only', async () => {
      (appContextService.getSecurity as jest.Mock).mockReturnValue(
        makeSecurityGranting(['ui:siemV2/crud'])
      );

      await expect(checkUploadPackageAssetPrivileges(ruleUpload())).resolves.toBeDefined();
    });

    it('allows a caller with write access through the legacy feature only', async () => {
      (appContextService.getSecurity as jest.Mock).mockReturnValue(
        makeSecurityGranting(['ui:siem/crud'])
      );

      await expect(checkUploadPackageAssetPrivileges(ruleUpload())).resolves.toBeDefined();
    });

    it('rejects a caller with neither write capability (e.g. read-only or Fleet-only)', async () => {
      (appContextService.getSecurity as jest.Mock).mockReturnValue(makeSecurityGranting([]));

      await expect(checkUploadPackageAssetPrivileges(ruleUpload())).rejects.toThrow(
        FleetUnauthorizedError
      );
    });

    it('names the missing Security write access and the Space in the error message', async () => {
      (appContextService.getSecurity as jest.Mock).mockReturnValue(makeSecurityGranting([]));

      await expect(checkUploadPackageAssetPrivileges(ruleUpload())).rejects.toThrow(
        /Insufficient privileges to upload this package\. Required in space\(s\) \[default\]: Security write access/
      );
    });

    it('names ml:canCreateJob when it is the missing privilege', async () => {
      (appContextService.getSecurity as jest.Mock).mockReturnValue(
        makeSecurityGranting(['ui:siemV2/crud'])
      );

      await expect(
        checkUploadPackageAssetPrivileges({
          ...ruleUpload(),
          archiveSignals: {
            gatedTypesFound: new Set([KibanaAssetType.securityRule]),
            hasMlSecurityRules: true,
          },
        })
      ).rejects.toThrow(/ml:canCreateJob/);
    });

    it('still requires ml:canCreateJob for ML rules even when write access is granted', async () => {
      (appContextService.getSecurity as jest.Mock).mockReturnValue(
        makeSecurityGranting(['ui:siemV2/crud'])
      );

      await expect(
        checkUploadPackageAssetPrivileges({
          ...ruleUpload(),
          archiveSignals: {
            gatedTypesFound: new Set([KibanaAssetType.securityRule]),
            hasMlSecurityRules: true,
          },
        })
      ).rejects.toThrow(FleetUnauthorizedError);
    });

    it('evaluates the either/or requirement per Space (v2 in one Space, v1 in another)', async () => {
      const security = makeSecurity(true);
      // Granted through different features depending on the Space being checked.
      security.authz.checkPrivilegesWithRequest = jest.fn().mockReturnValue({
        atSpaces: jest
          .fn()
          .mockImplementation(async (spaces: string[], req: { kibana: string[] }) => ({
            hasAllRequested:
              (spaces[0] === mockSpaceId && req.kibana.includes('ui:siemV2/crud')) ||
              (spaces[0] === 'space-a' && req.kibana.includes('ui:siem/crud')),
            privileges: { kibana: [] },
          })),
      });
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      const installation = {
        attributes: {
          installed_kibana_space_id: mockSpaceId,
          additional_spaces_installed_kibana: { 'space-a': [] },
        },
      } as any;

      await expect(
        checkUploadPackageAssetPrivileges(ruleUpload(installation))
      ).resolves.toBeDefined();
    });

    it('rejects when a destination Space has no write capability even if another Space does', async () => {
      const security = makeSecurity(true);
      security.authz.checkPrivilegesWithRequest = jest.fn().mockReturnValue({
        atSpaces: jest.fn().mockImplementation(async (spaces: string[]) => ({
          hasAllRequested: spaces[0] === mockSpaceId,
          privileges: { kibana: [] },
        })),
      });
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      const installation = {
        attributes: {
          installed_kibana_space_id: mockSpaceId,
          additional_spaces_installed_kibana: { 'space-a': [] },
        },
      } as any;

      await expect(checkUploadPackageAssetPrivileges(ruleUpload(installation))).rejects.toThrow(
        FleetUnauthorizedError
      );
    });
  });

  it('throws FleetUnauthorizedError when security plugin is unavailable (fail closed)', async () => {
    (appContextService.getSecurity as jest.Mock).mockReturnValue(null);

    await expect(
      checkUploadPackageAssetPrivileges({
        request: mockRequest,
        archiveSignals: {
          gatedTypesFound: new Set([KibanaAssetType.securityRule]),
          hasMlSecurityRules: false,
        },
        spaceId: mockSpaceId,
        pkgName: 'mypackage',
        installation: undefined,
        savedObjectsClient: mockSavedObjectsClient,
      })
    ).rejects.toThrow(FleetUnauthorizedError);
  });

  it('fans out to all additional spaces when upgrading from primary space', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        additional_spaces_installed_kibana: { 'space-a': [], 'space-b': [] },
      },
    } as any;

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    // The "v2 or legacy v1" requirement is evaluated separately for each destination Space.
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    for (const space of [mockSpaceId, 'space-a', 'space-b']) {
      expect(atSpaces).toHaveBeenCalledWith(
        [space],
        expect.objectContaining({ kibana: expect.arrayContaining(['ui:siemV2/crud']) })
      );
    }
  });

  describe('upload from an additional (non-primary) space', () => {
    // On 8.19 the regular install path re-installs the assets in the request Space and in every
    // additional Space, whichever Space the request comes from. The primary Space is not written.
    const installation = {
      attributes: {
        installed_kibana_space_id: 'primary-space',
        additional_spaces_installed_kibana: { 'space-x': [], 'space-y': [] },
      },
    } as any;
    const upload = () => ({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
      },
      spaceId: 'space-x',
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    it('checks the request space and every additional space, but not the untouched primary space', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await checkUploadPackageAssetPrivileges(upload());

      const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
      expect(atSpaces).toHaveBeenCalledWith(['space-x'], expect.anything());
      expect(atSpaces).toHaveBeenCalledWith(['space-y'], expect.anything());
      expect(atSpaces).not.toHaveBeenCalledWith(
        expect.arrayContaining(['primary-space']),
        expect.anything()
      );
    });

    it('does not require Security write access for a benign upload in a new space when only the primary space holds rules', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      // The package has security rules in its primary space only; a dashboard-only upload from a
      // brand-new space neither deletes nor writes any security rule, in any space.
      const result = await checkUploadPackageAssetPrivileges({
        request: mockRequest,
        archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
        spaceId: 'new-space',
        pkgName: 'mypackage',
        installation: {
          attributes: {
            installed_kibana_space_id: 'primary-space',
            installed_kibana: [{ id: 'rule-1', type: 'security-rule' }],
            additional_spaces_installed_kibana: {},
          },
        } as any,
        savedObjectsClient: mockSavedObjectsClient,
      });

      // Nothing gated is touched in any destination space, so no privilege check is needed.
      expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
      expect(result).toEqual([]);
    });

    it('rejects a caller with write access only in the request space when another additional space is written', async () => {
      const security = makeSecurity(true);
      security.authz.checkPrivilegesWithRequest = jest.fn().mockReturnValue({
        atSpaces: jest.fn().mockImplementation(async (spaces: string[]) => ({
          hasAllRequested: spaces[0] === 'space-x',
          privileges: { kibana: [] },
        })),
      });
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await expect(checkUploadPackageAssetPrivileges(upload())).rejects.toThrow(
        /Required in space\(s\) \[space-y\]/
      );
    });
  });

  it('returns all destination spaces for a primary-space upgrade (used to cap propagation)', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        additional_spaces_installed_kibana: { 'space-a': [], 'space-b': [] },
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(result).toEqual(expect.arrayContaining([mockSpaceId, 'space-a', 'space-b']));
    expect(result).toHaveLength(3);
  });

  it('returns the request space and all additional spaces for an additional-space install', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: 'primary-space',
        additional_spaces_installed_kibana: { 'space-x': [], 'space-y': [] },
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
      },
      spaceId: 'space-x',
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(result).toEqual(['space-x', 'space-y']);
  });

  it('checks privileges when archive has no gated types but existing install has security_rule refs (gated-to-benign removal)', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'old-rule', type: 'security-rule', version: 1 }],
        additional_spaces_installed_kibana: {},
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalled();
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({ kibana: expect.arrayContaining(['ui:siemV2/crud']) })
    );
    expect(result).toEqual([mockSpaceId]);
  });

  it('throws FleetUnauthorizedError when caller lacks privileges to remove gated types', async () => {
    const security = makeSecurity(false, ['ui:siemV2/crud']);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'old-rule', type: 'security-rule', version: 1 }],
        additional_spaces_installed_kibana: {},
      },
    } as any;

    await expect(
      checkUploadPackageAssetPrivileges({
        request: mockRequest,
        archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
        spaceId: mockSpaceId,
        pkgName: 'mypackage',
        installation,
        savedObjectsClient: mockSavedObjectsClient,
      })
    ).rejects.toThrow(FleetUnauthorizedError);
  });

  it('skips privilege check when archive and existing install both have no gated types', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'my-dashboard', type: 'dashboard', version: 1 }],
        additional_spaces_installed_kibana: {},
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(result).toEqual([]);
    expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
  });

  it('reads installed_kibana (not additional-Space refs) when detecting gated types to remove for a streaming package', async () => {
    // Streaming packages save all refs to installed_kibana regardless of Space
    // (saveKibanaAssetsRefs is called without saveAsAdditionnalSpace).
    // cleanUpUnusedKibanaAssetsStep reads installed_kibana unconditionally.
    // Preflight must read the same source — otherwise additional_spaces_installed_kibana[spaceId]
    // is empty, the check is skipped, and cleanup removes the security rule via internal client.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: 'primary-space',
        // Streaming wrote the ref to installed_kibana (primary), not additional Space refs.
        installed_kibana: [{ id: 'existing-rule', type: 'security-rule', version: 1 }],
        additional_spaces_installed_kibana: {
          'request-space': [], // empty — streaming never writes here
        },
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: 'request-space',
      pkgName: 'security_detection_engine',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    // Must detect the security-rule in installed_kibana and require Security write access.
    expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalled();
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      ['request-space'],
      expect.objectContaining({ kibana: expect.arrayContaining(['ui:siemV2/crud']) })
    );
    expect(result).toEqual(['request-space']);
  });

  it('checks only the request space for a streaming package even when installed in additional spaces', async () => {
    // security_detection_engine uses streaming install, which writes only to the request Space.
    // Preflight must mirror that — do not require privileges in the other Spaces.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        additional_spaces_installed_kibana: { 'space-a': [], 'space-b': [] },
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
      },
      spaceId: mockSpaceId,
      pkgName: 'security_detection_engine',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(result).toEqual([mockSpaceId]);

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith([mockSpaceId], expect.anything());
    expect(atSpaces).not.toHaveBeenCalledWith(
      expect.arrayContaining(['space-a']),
      expect.anything()
    );
  });

  it('checks privileges when benign archive would remove gated asset in an additional Space', async () => {
    // Regression: installed_kibana (primary Space) has no security_rule, but
    // additional_spaces_installed_kibana['space-a'] does. A primary-space benign
    // upload fans out to space-a and cleanUpUnusedKibanaAssetsStep would delete
    // the security-rule SO there. Preflight must detect this and require Security write access.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);
    (appContextService.getInternalUserSOClientForSpaceId as jest.Mock).mockReturnValue(
      makeSavedObjectsClient([{ id: 'old-rule', attributes: { type: 'query' } }])
    );

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'my-dashboard', type: 'dashboard', version: 1 }],
        additional_spaces_installed_kibana: {
          'space-a': [{ id: 'old-rule', type: 'security-rule', version: 1 }],
        },
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalled();
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    // Per-space: only space-a has gated types; primary space (benign) needs no Security write access check.
    expect(atSpaces).toHaveBeenCalledWith(
      ['space-a'],
      expect.objectContaining({ kibana: expect.arrayContaining(['ui:siemV2/crud']) })
    );
    expect(atSpaces).not.toHaveBeenCalledWith(
      expect.arrayContaining([mockSpaceId]),
      expect.anything()
    );
    expect(result).toEqual(expect.arrayContaining([mockSpaceId, 'space-a']));
  });

  it('checks each Space against only its own gated types, not the global union across Spaces', async () => {
    // space-a has an existing security_rule, space-b has an existing security_ai_prompt.
    // Archive is benign. The global-union approach would require Security write access + elasticAssistant
    // in both spaces, rejecting a caller who has each privilege in only its own Space.
    // Per-space: space-a needs only Security write access, space-b needs only elasticAssistant.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);
    (appContextService.getInternalUserSOClientForSpaceId as jest.Mock).mockReturnValue(
      makeSavedObjectsClient([{ id: 'old-rule', attributes: { type: 'query' } }])
    );

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'dash-1', type: 'dashboard', version: 1 }],
        additional_spaces_installed_kibana: {
          'space-a': [{ id: 'old-rule', type: 'security-rule', version: 1 }],
          'space-b': [{ id: 'old-prompt', type: 'security-ai-prompt', version: 1 }],
        },
      },
    } as any;

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    // Two separate atSpaces calls — one per unique action set.
    expect(atSpaces).toHaveBeenCalledTimes(2);
    expect(atSpaces).toHaveBeenCalledWith(
      ['space-a'],
      expect.objectContaining({ kibana: ['ui:siemV2/crud'] })
    );
    expect(atSpaces).toHaveBeenCalledWith(
      ['space-b'],
      expect.objectContaining({ kibana: ['api:elasticAssistant'] })
    );
  });

  it('skips privilege check when benign archive and additional Space refs are all non-gated', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'dash-1', type: 'dashboard', version: 1 }],
        additional_spaces_installed_kibana: {
          'space-a': [{ id: 'dash-2', type: 'dashboard', version: 1 }],
        },
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(result).toEqual([]);
    expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
  });

  it('checks Security write access (v2 or legacy v1) + ml:canCreateJob when existing installed rule is ML type but archive is benign (ML-to-benign upgrade)', async () => {
    // Regression: archive contains only a dashboard (hasMlSecurityRules=false) but the
    // currently installed security-rule SO has attributes.type === 'machine_learning'.
    // cleanUpUnusedKibanaAssetsStep will delete the ML rule via the internal client.
    // Preflight must detect the ML subtype from the SO and require ml:canCreateJob.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'existing-ml-rule', type: 'security-rule', version: 1 }],
        additional_spaces_installed_kibana: {},
      },
    } as any;

    mockSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          id: 'existing-ml-rule',
          type: 'security-rule',
          references: [],
          attributes: { type: 'machine_learning' },
        },
      ],
    });

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalled();
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({
        kibana: expect.arrayContaining(['ui:siemV2/crud', 'api:ml:canCreateJob']),
      })
    );
    expect(result).toEqual([mockSpaceId]);
  });

  it('fails closed (requires ml:canCreateJob) when savedObjectsClient.bulkGet throws during ML subtype detection', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'some-rule', type: 'security-rule', version: 1 }],
        additional_spaces_installed_kibana: {},
      },
    } as any;

    mockSavedObjectsClient.bulkGet.mockRejectedValue(new Error('SO read failed'));

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalled();
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({
        kibana: expect.arrayContaining(['ui:siemV2/crud', 'api:ml:canCreateJob']),
      })
    );
    expect(result).toEqual([mockSpaceId]);
  });

  it('checks Security write access (v2 or legacy v1) + ml:canCreateJob when an additional Space has an existing ML rule but archive is benign', async () => {
    // Regression: additional_spaces_installed_kibana['space-a'] has a security-rule SO whose
    // attributes.type === 'machine_learning'. The archive is benign (no security rules).
    // Without per-space SO reads, the ML subtype is not detected and ml:canCreateJob is omitted.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);
    (appContextService.getInternalUserSOClientForSpaceId as jest.Mock).mockReturnValue(
      makeSavedObjectsClient([
        { id: 'ml-rule-in-space-a', attributes: { type: 'machine_learning' } },
      ])
    );

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'my-dashboard', type: 'dashboard', version: 1 }],
        additional_spaces_installed_kibana: {
          'space-a': [{ id: 'ml-rule-in-space-a', type: 'security-rule', version: 1 }],
        },
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalled();
    expect(appContextService.getInternalUserSOClientForSpaceId).toHaveBeenCalledWith('space-a');
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      ['space-a'],
      expect.objectContaining({
        kibana: expect.arrayContaining(['ui:siemV2/crud', 'api:ml:canCreateJob']),
      })
    );
    expect(result).toEqual(expect.arrayContaining([mockSpaceId, 'space-a']));
  });

  it('fails closed (requires ml:canCreateJob) when internal client bulkGet throws for an additional Space ML check', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);
    (appContextService.getInternalUserSOClientForSpaceId as jest.Mock).mockReturnValue({
      bulkGet: jest.fn().mockRejectedValue(new Error('internal client read failed')),
    });

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'my-dashboard', type: 'dashboard', version: 1 }],
        additional_spaces_installed_kibana: {
          'space-a': [{ id: 'some-rule', type: 'security-rule', version: 1 }],
        },
      },
    } as any;

    const result = await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalled();
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      ['space-a'],
      expect.objectContaining({
        kibana: expect.arrayContaining(['ui:siemV2/crud', 'api:ml:canCreateJob']),
      })
    );
    expect(result).toEqual(expect.arrayContaining([mockSpaceId, 'space-a']));
  });

  it('fails closed (requires ml:canCreateJob) when bulkGet returns a non-404 per-object error for an existing security rule', async () => {
    // Non-404 errors (e.g. 403 Forbidden) are unexpected — fail closed.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'existing-rule', type: 'security-rule', version: 1 }],
        additional_spaces_installed_kibana: {},
      },
    } as any;

    mockSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          id: 'existing-rule',
          type: 'security-rule',
          error: { statusCode: 403, error: 'Forbidden', message: 'Unauthorized' },
        },
      ],
    });

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: { gatedTypesFound: new Set(), hasMlSecurityRules: false },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({
        kibana: expect.arrayContaining(['ui:siemV2/crud', 'api:ml:canCreateJob']),
      })
    );
  });

  it('does not require ml:canCreateJob when bulkGet returns 404 for an incoming rule ID (rule does not exist yet)', async () => {
    // 404 = rule doesn't exist — not ML, no ml:canCreateJob needed.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    mockSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          id: 'incoming-new-rule',
          type: 'security-rule',
          error: { statusCode: 404, error: 'Not Found', message: 'Saved object not found' },
        },
      ],
    });

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
        incomingRuleIds: ['incoming-new-rule'],
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation: undefined,
      savedObjectsClient: mockSavedObjectsClient,
    });

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    // Security write access required (security_rule in archive), but NOT ml:canCreateJob (rule is new, not ML).
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({ kibana: ['ui:siemV2/crud'] })
    );
  });

  it('requires ml:canCreateJob when incoming archive rule ID collides with an existing ML rule (first install)', async () => {
    // An incoming non-ML rule whose SO id matches an existing ML rule would overwrite it via
    // Fleet's overwrite semantics. Detect this during preflight and require ml:canCreateJob.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    mockSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          id: 'colliding-rule-id',
          type: 'security-rule',
          references: [],
          attributes: { type: 'machine_learning' },
        },
      ],
    });

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false, // incoming rule is non-ML, but collides with existing ML rule
        incomingRuleIds: ['colliding-rule-id'],
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation: undefined, // first install — no tracked refs
      savedObjectsClient: mockSavedObjectsClient,
    });

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({
        kibana: expect.arrayContaining(['ui:siemV2/crud', 'api:ml:canCreateJob']),
      })
    );
  });

  it('requires ml:canCreateJob when incoming archive rule ID collides with an untracked ML rule in an additional destination Space (primary-Space upgrade)', async () => {
    // Regression: primary-Space upgrade fans out to space-a. The archive contains a non-ML rule
    // with id 'colliding-id'. In space-a there is an existing ML rule with the same id, but it has
    // no tracked ref in additional_spaces_installed_kibana['space-a'] (untracked — e.g. installed
    // outside Fleet). The old guard `space === spaceId` skipped incomingRuleIds for space-a, so
    // the ML collision went undetected and ml:canCreateJob was not required.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const internalClientForSpaceA = makeSavedObjectsClient([
      { id: 'colliding-id', attributes: { type: 'machine_learning' } },
    ]);
    (appContextService.getInternalUserSOClientForSpaceId as jest.Mock).mockReturnValue(
      internalClientForSpaceA
    );

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [{ id: 'colliding-id', type: 'security-rule', version: 1 }],
        additional_spaces_installed_kibana: {
          'space-a': [], // no tracked ref for 'colliding-id' in space-a
        },
      },
    } as any;

    await checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: {
        gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        hasMlSecurityRules: false,
        incomingRuleIds: ['colliding-id'],
      },
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation,
      savedObjectsClient: mockSavedObjectsClient,
    });

    expect(appContextService.getInternalUserSOClientForSpaceId).toHaveBeenCalledWith('space-a');
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      expect.arrayContaining(['space-a']),
      expect.objectContaining({
        kibana: expect.arrayContaining(['ui:siemV2/crud', 'api:ml:canCreateJob']),
      })
    );
  });
});
