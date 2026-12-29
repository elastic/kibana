/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { CheckPrivilegesPayload } from '@kbn/security-plugin-types-server';

import { KibanaAssetType, KibanaSavedObjectType } from '../../../types';
import { FleetUnauthorizedError } from '../../../errors';
import { appContextService } from '../../app_context';
import { traverseArchiveEntries } from '../archive';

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
    getExperimentalFeatures: jest.fn(),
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

type MissingKibanaPrivilege = string | { privilege: string; resource?: string };

const ALL_ES_PRIVILEGES_GRANTED = {
  hasAllRequested: true,
  privileges: { elasticsearch: { cluster: [], index: {} } },
};

function makeSecurity(
  hasAllRequested: boolean,
  missingPrivileges: MissingKibanaPrivilege[] = [],
  {
    useRbac = true,
    esResult = ALL_ES_PRIVILEGES_GRANTED,
  }: { useRbac?: boolean; esResult?: Record<string, unknown> } = {}
) {
  const kibanaPrivileges = missingPrivileges.map((p) =>
    typeof p === 'string' ? { privilege: p, authorized: false } : { ...p, authorized: false }
  );
  return {
    authz: {
      actions: {
        api: {
          get: (name: string) => `api:${name}`,
        },
        savedObject: {
          get: (type: string, operation: string) => `saved_object:${type}/${operation}`,
        },
      },
      mode: { useRbacForRequest: jest.fn().mockReturnValue(useRbac) },
      checkPrivilegesWithRequest: jest.fn().mockReturnValue({
        // The Elasticsearch privileges are checked in a call of their own, in the request space.
        atSpaces: jest
          .fn()
          .mockImplementation(async (_spaceIds: string[], payload: CheckPrivilegesPayload) =>
            payload.elasticsearch
              ? esResult
              : { hasAllRequested, privileges: { kibana: kibanaPrivileges } }
          ),
        // Never expected: asked globally, the Kibana login action fails for space-restricted roles.
        globally: jest.fn(),
      }),
    },
  };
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

  it('returns rules-all for security_rule type', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([KibanaAssetType.securityRule]),
      hasMlSecurityRules: false,
    };

    expect(buildRequiredActions(signals, security as any)).toContain('api:rules-all');
  });

  it('adds ml:canCreateJob when hasMlSecurityRules is true', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([KibanaAssetType.securityRule]),
      hasMlSecurityRules: true,
    };

    const actions = buildRequiredActions(signals, security as any);
    expect(actions).toContain('api:rules-all');
    expect(actions).toContain('api:ml:canCreateJob');
  });

  it('does not add ml:canCreateJob for non-ML security_rule', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([KibanaAssetType.securityRule]),
      hasMlSecurityRules: false,
    };

    const actions = buildRequiredActions(signals, security as any);
    expect(actions).toContain('api:rules-all');
    expect(actions).not.toContain('api:ml:canCreateJob');
  });

  it('returns elasticAssistant for security_ai_prompt', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([KibanaAssetType.securityAIPrompt]),
      hasMlSecurityRules: false,
    };

    expect(buildRequiredActions(signals, security as any)).toContain('api:elasticAssistant');
  });

  it('accumulates actions for both gated types', () => {
    const signals = {
      gatedTypesFound: new Set<KibanaAssetType>([
        KibanaAssetType.securityRule,
        KibanaAssetType.securityAIPrompt,
      ]),
      hasMlSecurityRules: true,
    };

    const actions = buildRequiredActions(signals, security as any);
    expect(actions).toContain('api:rules-all');
    expect(actions).toContain('api:elasticAssistant');
    expect(actions).toContain('api:ml:canCreateJob');
  });
});

describe('checkUploadPackageAssetPrivileges', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSavedObjectsClient.bulkGet.mockResolvedValue({ saved_objects: [] });
    (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
      enableEsqlViewInstall: false,
    });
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

  it('checks rules-all for non-ML security_rule package', async () => {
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
      expect.objectContaining({ kibana: expect.arrayContaining(['api:rules-all']) })
    );
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({ kibana: expect.not.arrayContaining(['api:ml:canCreateJob']) })
    );
  });

  it('checks rules-all + ml:canCreateJob for ML security_rule package', async () => {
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
        kibana: expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob']),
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

  it('throws FleetUnauthorizedError when caller lacks rules-all for security_rule package', async () => {
    const security = makeSecurity(false, ['api:rules-all']);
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
          'api:rules-all',
          'api:ml:canCreateJob',
          'api:elasticAssistant',
        ]),
      })
    );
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

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      expect.arrayContaining([mockSpaceId, 'space-a', 'space-b']),
      expect.objectContaining({ kibana: expect.arrayContaining(['api:rules-all']) })
    );
  });

  it('checks only the request space when uploading from an additional (non-primary) space', async () => {
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const installation = {
      attributes: {
        installed_kibana_space_id: 'primary-space',
        additional_spaces_installed_kibana: { 'space-x': [], 'space-y': [] },
      },
    } as any;

    await checkUploadPackageAssetPrivileges({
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

    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(['space-x'], expect.anything());
    expect(atSpaces).not.toHaveBeenCalledWith(
      expect.arrayContaining(['primary-space']),
      expect.anything()
    );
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

  it('returns only the request space for an additional-space install (no fan-out)', async () => {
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

    expect(result).toEqual(['space-x']);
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
      expect.objectContaining({ kibana: expect.arrayContaining(['api:rules-all']) })
    );
    expect(result).toEqual([mockSpaceId]);
  });

  it('throws FleetUnauthorizedError when caller lacks privileges to remove gated types', async () => {
    const security = makeSecurity(false, ['api:rules-all']);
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
        installed_kibana: [],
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

    // Must detect the security-rule in installed_kibana and require rules-all.
    expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalled();
    const atSpaces = security.authz.checkPrivilegesWithRequest.mock.results[0].value.atSpaces;
    expect(atSpaces).toHaveBeenCalledWith(
      ['request-space'],
      expect.objectContaining({ kibana: expect.arrayContaining(['api:rules-all']) })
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
    // the security-rule SO there. Preflight must detect this and require rules-all.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);
    (appContextService.getInternalUserSOClientForSpaceId as jest.Mock).mockReturnValue(
      makeSavedObjectsClient([{ id: 'old-rule', attributes: { type: 'query' } }])
    );

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [],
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
    // Per-space: only space-a has gated types; primary space (benign) needs no rules-all check.
    expect(atSpaces).toHaveBeenCalledWith(
      ['space-a'],
      expect.objectContaining({ kibana: expect.arrayContaining(['api:rules-all']) })
    );
    expect(atSpaces).not.toHaveBeenCalledWith(
      expect.arrayContaining([mockSpaceId]),
      expect.anything()
    );
    expect(result).toEqual(expect.arrayContaining([mockSpaceId, 'space-a']));
  });

  it('checks each Space against only its own gated types, not the global union across Spaces', async () => {
    // space-a has an existing security_rule, space-b has an existing security_ai_prompt.
    // Archive is benign. The global-union approach would require rules-all + elasticAssistant
    // in both spaces, rejecting a caller who has each privilege in only its own Space.
    // Per-space: space-a needs only rules-all, space-b needs only elasticAssistant.
    const security = makeSecurity(true);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);
    (appContextService.getInternalUserSOClientForSpaceId as jest.Mock).mockReturnValue(
      makeSavedObjectsClient([{ id: 'old-rule', attributes: { type: 'query' } }])
    );

    const installation = {
      attributes: {
        installed_kibana_space_id: mockSpaceId,
        installed_kibana: [],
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
      expect.objectContaining({ kibana: ['api:rules-all'] })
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
        installed_kibana: [],
        additional_spaces_installed_kibana: {
          'space-a': [],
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

  it('checks rules-all + ml:canCreateJob when existing installed rule is ML type but archive is benign (ML-to-benign upgrade)', async () => {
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
        kibana: expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob']),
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
        kibana: expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob']),
      })
    );
    expect(result).toEqual([mockSpaceId]);
  });

  it('checks rules-all + ml:canCreateJob when an additional Space has an existing ML rule but archive is benign', async () => {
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
        kibana: expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob']),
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
        kibana: expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob']),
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
        kibana: expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob']),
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
    // rules-all required (security_rule in archive), but NOT ml:canCreateJob (rule is new, not ML).
    expect(atSpaces).toHaveBeenCalledWith(
      [mockSpaceId],
      expect.objectContaining({ kibana: ['api:rules-all'] })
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
        kibana: expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob']),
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
        kibana: expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob']),
      })
    );
  });
});

describe('collectArchiveSignals — assets that are not gated by an API privilege', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('records the saved-object type of every other Kibana asset', async () => {
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/dashboard/my-dashboard.json' },
      { path: 'mypackage-1.0.0/kibana/lens/my-lens.json' },
      { path: 'mypackage-1.0.0/kibana/tag/my-tag.json' },
      { path: 'mypackage-1.0.0/kibana/osquery_saved_query/my-query.json' },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect([...(signals.savedObjectTypesFound ?? [])].sort()).toEqual([
      KibanaSavedObjectType.dashboard,
      KibanaSavedObjectType.lens,
      KibanaSavedObjectType.osquerySavedQuery,
      KibanaSavedObjectType.tag,
    ]);
    expect(signals.gatedTypesFound.size).toBe(0);
  });

  it('keeps API-gated types out of the saved-object types', async () => {
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/security_rule/my-rule.json' },
      { path: 'mypackage-1.0.0/kibana/security_ai_prompt/my-prompt.json' },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.gatedTypesFound.size).toBe(2);
    expect(signals.savedObjectTypesFound?.size).toBe(0);
  });

  it('records ML modules separately from the other saved-object types', async () => {
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/ml_module/my-module.json' },
      { path: 'mypackage-1.0.0/kibana/dashboard/my-dashboard.json' },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.hasMlModuleAssets).toBe(true);
    expect([...(signals.savedObjectTypesFound ?? [])]).toEqual([KibanaSavedObjectType.dashboard]);
  });

  it('ignores unknown asset folders, prototype keys and directory entries', async () => {
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/kibana/not_an_asset_type/file.json' },
      { path: 'mypackage-1.0.0/kibana/constructor/file.json' },
      { path: 'mypackage-1.0.0/kibana/__proto__/file.json' },
      { path: 'mypackage-1.0.0/kibana/dashboard/' },
      { path: 'mypackage-1.0.0/elasticsearch/ilm_policy/' },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.savedObjectTypesFound?.size).toBe(0);
    expect(signals.hasIlmPolicies).toBe(false);
  });

  it('detects top-level ILM policies and ML models but not data stream scoped ILM', async () => {
    mockTraverseEntries([
      { path: 'mypackage-1.0.0/data_stream/logs/elasticsearch/ilm/policy.json' },
    ]);
    const scoped = await collectArchiveSignals(mockArchiveBuffer, mockContentType);
    expect(scoped.hasIlmPolicies).toBe(false);
    expect(scoped.hasMlModels).toBe(false);

    mockTraverseEntries([
      { path: 'mypackage-1.0.0/elasticsearch/ilm_policy/logs.json' },
      { path: 'mypackage-1.0.0/elasticsearch/ml_model/my_model.json' },
    ]);
    const topLevel = await collectArchiveSignals(mockArchiveBuffer, mockContentType);
    expect(topLevel.hasIlmPolicies).toBe(true);
    expect(topLevel.hasMlModels).toBe(true);
  });

  it('picks the installer predicate, not the service folder, for Elasticsearch assets', async () => {
    mockTraverseEntries([{ path: 'mypackage-1.0.0/kibana/ilm_policy/logs.json' }]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.hasIlmPolicies).toBe(true);
  });

  it('reads ES|QL view names from the file content, in yml and json', async () => {
    mockTraverseEntries([
      {
        path: 'mypackage-1.0.0/elasticsearch/esql_view/a.yml',
        buffer: Buffer.from('name: view_from_yml\nquery: FROM logs-*\n'),
      },
      {
        path: 'mypackage-1.0.0/elasticsearch/esql_view/b.json',
        buffer: Buffer.from(JSON.stringify({ name: 'view_from_json', query: 'FROM logs-*' })),
      },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.esqlViewNames).toEqual(['view_from_yml', 'view_from_json']);
  });

  it('does not record a view without a name, which fails the install before anything is written', async () => {
    mockTraverseEntries([
      {
        path: 'mypackage-1.0.0/elasticsearch/esql_view/nameless.json',
        buffer: Buffer.from(JSON.stringify({ query: 'FROM logs-*' })),
      },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.esqlViewNames).toEqual([]);
  });

  it('skips an ES|QL view that cannot be parsed', async () => {
    mockTraverseEntries([
      {
        path: 'mypackage-1.0.0/elasticsearch/esql_view/broken.json',
        buffer: Buffer.from('{ not json'),
      },
    ]);

    const signals = await collectArchiveSignals(mockArchiveBuffer, mockContentType);

    expect(signals.esqlViewNames).toEqual([]);
  });
});

describe('checkUploadPackageAssetPrivileges — saved objects and Elasticsearch assets', () => {
  const DASHBOARD_ACTIONS = [
    'saved_object:dashboard/bulk_create',
    'saved_object:dashboard/bulk_update',
    'saved_object:dashboard/bulk_delete',
  ];

  const dashboardSignals = {
    gatedTypesFound: new Set<KibanaAssetType>(),
    hasMlSecurityRules: false,
    savedObjectTypesFound: new Set([KibanaSavedObjectType.dashboard]),
  };

  const emptySignals = { gatedTypesFound: new Set<KibanaAssetType>(), hasMlSecurityRules: false };

  const check = (overrides: Record<string, unknown> = {}) =>
    checkUploadPackageAssetPrivileges({
      request: mockRequest,
      archiveSignals: dashboardSignals,
      spaceId: mockSpaceId,
      pkgName: 'mypackage',
      installation: undefined,
      savedObjectsClient: mockSavedObjectsClient,
      ...overrides,
    } as any);

  const checker = (security: ReturnType<typeof makeSecurity>) =>
    security.authz.checkPrivilegesWithRequest.mock.results[0].value;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSavedObjectsClient.bulkGet.mockResolvedValue({ saved_objects: [] });
    (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
      enableEsqlViewInstall: false,
    });
  });

  describe('Kibana saved objects', () => {
    it('requires write access to the saved-object type of every other asset', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await expect(check()).resolves.toEqual([mockSpaceId]);

      expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
        kibana: DASHBOARD_ACTIONS,
      });
      expect(checker(security).atSpaces).toHaveBeenCalledTimes(1);
    });

    it('rejects with an error naming the missing saved-object type', async () => {
      const security = makeSecurity(false, DASHBOARD_ACTIONS);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      const error = await check().catch((e) => e);

      expect(error).toBeInstanceOf(FleetUnauthorizedError);
      expect(error.message).toBe(
        'Insufficient privileges to upload this package. Missing: write access to "dashboard" saved objects in this space.'
      );
    });

    it('lists every missing privilege at once, API privileges included', async () => {
      const security = makeSecurity(false, ['api:rules-all', ...DASHBOARD_ACTIONS]);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      const error = await check({
        archiveSignals: {
          ...dashboardSignals,
          gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        },
      }).catch((e) => e);

      expect(error.message).toBe(
        'Insufficient privileges to upload this package. Missing: Kibana API privilege "rules-all" in this space; write access to "dashboard" saved objects in this space.'
      );
    });

    it('reports other spaces without revealing their ids', async () => {
      const security = makeSecurity(false, [
        { privilege: 'saved_object:dashboard/bulk_create', resource: 'secret-space' },
      ]);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      const error = await check({
        installation: {
          attributes: {
            installed_kibana_space_id: mockSpaceId,
            installed_kibana: [],
            additional_spaces_installed_kibana: { 'secret-space': [] },
          },
        },
      }).catch((e) => e);

      expect(error).toBeInstanceOf(FleetUnauthorizedError);
      expect(error.message).toBe(
        'Insufficient privileges to upload this package. Missing: write access to "dashboard" saved objects in other spaces this package is installed in.'
      );
      expect(error.message).not.toContain('secret-space');
    });

    it('checks every space the package is installed in', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await check({
        installation: {
          attributes: {
            installed_kibana_space_id: mockSpaceId,
            installed_kibana: [],
            additional_spaces_installed_kibana: { 'space-a': [], 'space-b': [] },
          },
        },
      });

      expect(checker(security).atSpaces).toHaveBeenCalledTimes(1);
      expect(checker(security).atSpaces).toHaveBeenCalledWith(
        expect.arrayContaining([mockSpaceId, 'space-a', 'space-b']),
        { kibana: DASHBOARD_ACTIONS }
      );
    });

    it('gates an upgrade by the types already installed, even if the archive has none', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await check({
        archiveSignals: emptySignals,
        installation: {
          attributes: {
            installed_kibana_space_id: mockSpaceId,
            installed_kibana: [{ id: 'old-dashboard', type: 'dashboard', version: 1 }],
            additional_spaces_installed_kibana: {},
          },
        },
      });

      expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
        kibana: DASHBOARD_ACTIONS,
      });
    });

    describe('ML modules', () => {
      const mlModuleSignals = { ...emptySignals, hasMlModuleAssets: true };

      it('asks for the ML API privilege, not saved-object write access', async () => {
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({ archiveSignals: mlModuleSignals });

        expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
          kibana: ['api:ml:canCreateJob'],
        });
      });

      it('names the missing ML privilege', async () => {
        const security = makeSecurity(false, ['api:ml:canCreateJob']);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        const error = await check({ archiveSignals: mlModuleSignals }).catch((e) => e);

        expect(error).toBeInstanceOf(FleetUnauthorizedError);
        expect(error.message).toBe(
          'Insufficient privileges to upload this package. Missing: Kibana API privilege "ml:canCreateJob" in this space.'
        );
      });

      it('asks for the ML privilege once when an ML security rule needs it as well', async () => {
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({
          archiveSignals: {
            gatedTypesFound: new Set([KibanaAssetType.securityRule]),
            hasMlSecurityRules: true,
            hasMlModuleAssets: true,
          },
        });

        const [, payload] = checker(security).atSpaces.mock.calls[0];
        expect(payload.kibana).toHaveLength(2);
        expect(payload.kibana).toEqual(
          expect.arrayContaining(['api:rules-all', 'api:ml:canCreateJob'])
        );
      });

      it('gates an upgrade by the ML modules already installed', async () => {
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({
          archiveSignals: emptySignals,
          installation: {
            attributes: {
              installed_kibana_space_id: mockSpaceId,
              installed_kibana: [{ id: 'old-module', type: 'ml-module', version: 1 }],
              additional_spaces_installed_kibana: {},
            },
          },
        });

        expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
          kibana: ['api:ml:canCreateJob'],
        });
      });

      it('checks the ML privilege in every space the package is installed in', async () => {
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({
          archiveSignals: mlModuleSignals,
          installation: {
            attributes: {
              installed_kibana_space_id: mockSpaceId,
              installed_kibana: [],
              additional_spaces_installed_kibana: { 'space-a': [] },
            },
          },
        });

        expect(checker(security).atSpaces).toHaveBeenCalledWith(
          expect.arrayContaining([mockSpaceId, 'space-a']),
          { kibana: ['api:ml:canCreateJob'] }
        );
      });

      it('does not check ML modules when RBAC does not apply or there is no security plugin', async () => {
        const noRbac = makeSecurity(false, [], { useRbac: false });
        (appContextService.getSecurity as jest.Mock).mockReturnValue(noRbac);
        await expect(check({ archiveSignals: mlModuleSignals })).resolves.toEqual([]);
        expect(noRbac.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();

        (appContextService.getSecurity as jest.Mock).mockReturnValue(undefined);
        await expect(check({ archiveSignals: mlModuleSignals })).resolves.toEqual([]);
      });
    });

    describe('templates behind a feature flag', () => {
      const templateSignals = {
        gatedTypesFound: new Set<KibanaAssetType>(),
        hasMlSecurityRules: false,
        savedObjectTypesFound: new Set([
          KibanaSavedObjectType.sloTemplate,
          KibanaSavedObjectType.alertingRuleTemplate,
        ]),
      };

      const alertingRuleTemplatePrivileges = [
        'saved_object:alerting_rule_template/bulk_create',
        'saved_object:alerting_rule_template/bulk_update',
        'saved_object:alerting_rule_template/bulk_delete',
      ];

      it('does not ask for the slo template type while the installer skips it', async () => {
        (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
          enableSloTemplates: false,
        });
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({ archiveSignals: templateSignals });

        expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
          kibana: alertingRuleTemplatePrivileges,
        });
      });

      it('asks for both template types once the slo flag is on', async () => {
        (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
          enableSloTemplates: true,
        });
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({ archiveSignals: templateSignals });

        expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
          kibana: [
            'saved_object:slo_template/bulk_create',
            'saved_object:slo_template/bulk_update',
            'saved_object:slo_template/bulk_delete',
            ...alertingRuleTemplatePrivileges,
          ],
        });
      });

      it('does not check privileges when the archive only has slo templates and the installer skips them', async () => {
        (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
          enableSloTemplates: false,
        });
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({
          archiveSignals: {
            ...templateSignals,
            savedObjectTypesFound: new Set([KibanaSavedObjectType.sloTemplate]),
          },
        });

        expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
      });

      it('still gates the templates of an earlier install, which an upgrade deletes whatever the flags say', async () => {
        (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
          enableSloTemplates: false,
        });
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({
          archiveSignals: emptySignals,
          installation: {
            attributes: {
              installed_kibana_space_id: mockSpaceId,
              installed_kibana: [{ id: 'old-slo', type: 'slo_template', version: 1 }],
              additional_spaces_installed_kibana: {},
            },
          },
        });

        expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
          kibana: [
            'saved_object:slo_template/bulk_create',
            'saved_object:slo_template/bulk_update',
            'saved_object:slo_template/bulk_delete',
          ],
        });
      });
    });

    it('ignores installed refs of a type Fleet does not manage', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await expect(
        check({
          archiveSignals: emptySignals,
          installation: {
            attributes: {
              installed_kibana_space_id: mockSpaceId,
              installed_kibana: [{ id: 'x', type: 'constructor', version: 1 }],
              additional_spaces_installed_kibana: {},
            },
          },
        })
      ).resolves.toEqual([]);

      expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
    });

    it('does not check saved-object types when RBAC does not apply to the request', async () => {
      const security = makeSecurity(false, DASHBOARD_ACTIONS, { useRbac: false });
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await expect(check()).resolves.toEqual([]);

      expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
    });

    it('still checks the API-gated types when RBAC does not apply, but not the other assets', async () => {
      const security = makeSecurity(true, [], { useRbac: false });
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await check({
        archiveSignals: {
          ...dashboardSignals,
          gatedTypesFound: new Set([KibanaAssetType.securityRule]),
        },
      });

      expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
        kibana: ['api:rules-all'],
      });
    });

    it('does not block uploads of other assets when the security plugin is disabled', async () => {
      (appContextService.getSecurity as jest.Mock).mockReturnValue(undefined);

      await expect(check()).resolves.toEqual([]);
    });

    it('still fails closed for API-gated types when the security plugin is disabled', async () => {
      (appContextService.getSecurity as jest.Mock).mockReturnValue(undefined);

      await expect(
        check({
          archiveSignals: {
            ...dashboardSignals,
            gatedTypesFound: new Set([KibanaAssetType.securityRule]),
          },
        })
      ).rejects.toThrow(FleetUnauthorizedError);
    });
  });

  describe('Elasticsearch assets', () => {
    it('requires manage_ilm for top-level ILM policies', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await check({ archiveSignals: { ...emptySignals, hasIlmPolicies: true } });

      expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
        elasticsearch: { cluster: ['manage_ilm'], index: {} },
      });
    });

    it('requires manage_ml for ML models', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await check({ archiveSignals: { ...emptySignals, hasMlModels: true } });

      expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
        elasticsearch: { cluster: ['manage_ml'], index: {} },
      });
    });

    it('checks the Elasticsearch privileges in the request space, never globally', async () => {
      // Asked globally, the Kibana login action fails for a role limited to some spaces even when
      // it holds every Elasticsearch privilege.
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await check({
        spaceId: 'restricted-space',
        archiveSignals: { ...emptySignals, hasIlmPolicies: true },
      });

      expect(checker(security).atSpaces).toHaveBeenCalledWith(['restricted-space'], {
        elasticsearch: { cluster: ['manage_ilm'], index: {} },
      });
      expect(checker(security).globally).not.toHaveBeenCalled();
    });

    it('rejects with the missing cluster privilege and why it is needed', async () => {
      const security = makeSecurity(true, [], {
        esResult: {
          hasAllRequested: false,
          privileges: {
            elasticsearch: {
              cluster: [
                { privilege: 'manage_ilm', authorized: false },
                { privilege: 'manage_ml', authorized: true },
              ],
              index: {},
            },
          },
        },
      });
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      const error = await check({
        archiveSignals: { ...emptySignals, hasIlmPolicies: true, hasMlModels: true },
      }).catch((e) => e);

      expect(error).toBeInstanceOf(FleetUnauthorizedError);
      expect(error.message).toBe(
        'Insufficient privileges to upload this package. Missing: Elasticsearch cluster privilege "manage_ilm" (to install ILM policies).'
      );
    });

    it('reports Kibana and Elasticsearch privileges together', async () => {
      const security = makeSecurity(false, DASHBOARD_ACTIONS, {
        esResult: {
          hasAllRequested: false,
          privileges: {
            elasticsearch: {
              cluster: [{ privilege: 'manage_ilm', authorized: false }],
              index: {},
            },
          },
        },
      });
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      const error = await check({
        archiveSignals: { ...dashboardSignals, hasIlmPolicies: true },
      }).catch((e) => e);

      // This is the message shown as the 403 example in the upload route's API reference
      // (routes/epm/examples/post_install_package_by_upload.yaml): keep the two in sync.
      expect(error.message).toBe(
        'Insufficient privileges to upload this package. Missing: write access to "dashboard" saved objects in this space; Elasticsearch cluster privilege "manage_ilm" (to install ILM policies).'
      );
    });

    it('gates an upgrade by the Elasticsearch assets already installed', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await check({
        archiveSignals: emptySignals,
        installation: {
          attributes: {
            installed_kibana_space_id: mockSpaceId,
            installed_kibana: [],
            installed_es: [
              { id: 'old_policy', type: 'ilm_policy' },
              { id: 'old_model', type: 'ml_model' },
              { id: 'logs-mypackage.data-1.0.0', type: 'ingest_pipeline' },
            ],
            additional_spaces_installed_kibana: {},
          },
        },
      });

      expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
        elasticsearch: { cluster: ['manage_ilm', 'manage_ml'], index: {} },
      });
    });

    it('does not gate package-scoped Elasticsearch assets', async () => {
      const security = makeSecurity(true);
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await expect(
        check({
          archiveSignals: emptySignals,
          installation: {
            attributes: {
              installed_kibana_space_id: mockSpaceId,
              installed_kibana: [],
              installed_es: [
                { id: 'logs-mypackage.data-1.0.0', type: 'ingest_pipeline' },
                { id: 'mypackage-policy', type: 'data_stream_ilm_policy' },
                { id: 'logs-mypackage.data', type: 'index_template' },
              ],
              additional_spaces_installed_kibana: {},
            },
          },
        })
      ).resolves.toEqual([]);

      expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
    });

    it('does not check Elasticsearch privileges when RBAC does not apply', async () => {
      const security = makeSecurity(true, [], { useRbac: false });
      (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

      await expect(
        check({ archiveSignals: { ...emptySignals, hasIlmPolicies: true } })
      ).resolves.toEqual([]);

      expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
    });

    describe('ES|QL views', () => {
      const viewSignals = { ...emptySignals, esqlViewNames: ['my_view', 'other_view'] };

      it('requires create_view and delete_view on each view when views are installed', async () => {
        (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
          enableEsqlViewInstall: true,
        });
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({ archiveSignals: viewSignals });

        expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
          elasticsearch: {
            cluster: [],
            index: {
              my_view: ['create_view', 'delete_view'],
              other_view: ['create_view', 'delete_view'],
            },
          },
        });
      });

      it('names the view and the missing index privilege', async () => {
        (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
          enableEsqlViewInstall: true,
        });
        const security = makeSecurity(true, [], {
          esResult: {
            hasAllRequested: false,
            privileges: {
              elasticsearch: {
                cluster: [],
                index: {
                  my_view: [
                    { privilege: 'create_view', authorized: false },
                    { privilege: 'delete_view', authorized: true },
                  ],
                },
              },
            },
          },
        });
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        const error = await check({ archiveSignals: viewSignals }).catch((e) => e);

        expect(error.message).toBe(
          'Insufficient privileges to upload this package. Missing: Elasticsearch index privilege "create_view" on ES|QL view "my_view".'
        );
      });

      it('does not gate views while the installer skips them', async () => {
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await expect(check({ archiveSignals: viewSignals })).resolves.toEqual([]);

        expect(security.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
      });

      it('gates an upgrade by the views already installed', async () => {
        (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
          enableEsqlViewInstall: true,
        });
        const security = makeSecurity(true);
        (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

        await check({
          archiveSignals: emptySignals,
          installation: {
            attributes: {
              installed_kibana_space_id: mockSpaceId,
              installed_kibana: [],
              installed_es: [{ id: 'old_view', type: 'esql_view' }],
              additional_spaces_installed_kibana: {},
            },
          },
        });

        expect(checker(security).atSpaces).toHaveBeenCalledWith([mockSpaceId], {
          elasticsearch: { cluster: [], index: { old_view: ['create_view', 'delete_view'] } },
        });
      });
    });
  });

  it('caps how many missing privileges the error lists', async () => {
    (appContextService.getExperimentalFeatures as jest.Mock).mockReturnValue({
      enableEsqlViewInstall: true,
    });
    const viewNames = Array.from({ length: 25 }, (_, i) => `view_${i}`);
    const security = makeSecurity(true, [], {
      esResult: {
        hasAllRequested: false,
        privileges: {
          elasticsearch: {
            cluster: [],
            index: Object.fromEntries(
              viewNames.map((name) => [name, [{ privilege: 'create_view', authorized: false }]])
            ),
          },
        },
      },
    });
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const error = await check({
      archiveSignals: { ...emptySignals, esqlViewNames: viewNames },
    }).catch((e) => e);

    expect(error.message).toContain('"view_19"');
    expect(error.message).not.toContain('"view_20"');
    expect(error.message).toMatch(/; and 5 more\.$/);
  });

  it('falls back to the generic message when the check gives no detail', async () => {
    const security = makeSecurity(false);
    (appContextService.getSecurity as jest.Mock).mockReturnValue(security);

    const error = await check().catch((e) => e);

    expect(error).toBeInstanceOf(FleetUnauthorizedError);
    expect(error.message).toBe('Insufficient privileges to upload this package');
  });
});
