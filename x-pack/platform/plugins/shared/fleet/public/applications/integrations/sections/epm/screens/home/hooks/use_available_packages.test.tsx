/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import type { PackageListItem } from '../../../../../types';

const mockUseAuthz = jest.fn();
const mockUseAgentless = jest.fn();
const mockUseGetPackageVerificationKeyId = jest.fn();
const mockUseGetPackagesQuery = jest.fn();
const mockUseGetCategoriesQuery = jest.fn();
const mockUseGetAppendCustomIntegrationsQuery = jest.fn();
const mockUseBuildIntegrationsUrl = jest.fn();
const mockApplyOnboardingOverride = jest.fn();
const mockDoesPackageHaveIntegrations = jest.fn();
const mockFilterPolicyTemplatesTiles = jest.fn();

// Simplified tile helpers used by most tests; the deployment mode tests switch to the real ones.
const simplifiedDoesPackageHaveIntegrations = (pkg: any) =>
  pkg.policy_templates && pkg.policy_templates.length > 0;
const simplifiedFilterPolicyTemplatesTiles = (
  _behavior: any,
  topPackage: any,
  integrations: any[]
) => (integrations.length > 0 ? integrations : [topPackage]);

jest.mock(
  '../../../../../../fleet/sections/agent_policy/create_package_policy_page/single_page_layout/hooks/setup_technology',
  () => ({
    useAgentless: () => mockUseAgentless(),
  })
);

jest.mock('../../../../../hooks', () => ({
  useAuthz: () => mockUseAuthz(),
  useGetPackagesQuery: (params: any) => mockUseGetPackagesQuery(params),
  useGetCategoriesQuery: (params: any, options: any) => mockUseGetCategoriesQuery(params, options),
  useGetAppendCustomIntegrationsQuery: (options: any) =>
    mockUseGetAppendCustomIntegrationsQuery(options),
  useGetPackageVerificationKeyId: () => mockUseGetPackageVerificationKeyId(),
  useStartServices: () => ({
    featureFlags: { useBooleanValue: jest.fn().mockReturnValue(false) },
    application: {
      navigateToApp: jest.fn(),
      getUrlForApp: jest.fn().mockReturnValue('/app/onboarding/aws'),
    },
  }),
}));

jest.mock('./use_build_integrations_url', () => ({
  useBuildIntegrationsUrl: () => mockUseBuildIntegrationsUrl(),
}));

jest.mock('./use_onboarding_override', () => ({
  useOnboardingOverride: () => ({ applyOnboardingOverride: mockApplyOnboardingOverride }),
}));

jest.mock('./apply_grouping', () => ({
  applyGrouping: (params: any) => mockApplyGrouping(params),
}));

const mockExperimentalFeaturesServiceGet = jest.fn();
const mockApplyGrouping = jest.fn();

jest.mock('../../../../../services', () => ({
  doesPackageHaveIntegrations: (pkg: any) => mockDoesPackageHaveIntegrations(pkg),
  ExperimentalFeaturesService: {
    get: () => mockExperimentalFeaturesServiceGet(),
  },
}));

jest.mock('../../../../../../../../common/services', () => ({
  isInputOnlyPolicyTemplate: (template: any) => template.type === 'input',
  isIntegrationPolicyTemplate: (template: any) => template.type === 'integration',
  shouldAddIntegrationFromCatalog: jest.requireActual(
    '../../../../../../../../common/services/package_helpers'
  ).shouldAddIntegrationFromCatalog,
  filterPolicyTemplatesTiles: (behavior: any, topPackage: any, integrations: any[]) =>
    mockFilterPolicyTemplatesTiles(behavior, topPackage, integrations),
}));

jest.mock('../../../../../../../../common/services/agentless_policy_helper', () => ({
  isOnlyAgentlessPolicyTemplate: (template: any) =>
    template.deployment_modes?.agentless?.enabled === true &&
    template.deployment_modes?.default?.enabled !== true,
  isOnlyAgentlessIntegration: (pkg: any) => {
    const templates = pkg.policy_templates || [];
    return (
      templates.length > 0 &&
      templates.every(
        (t: any) =>
          t.deployment_modes?.agentless?.enabled === true &&
          t.deployment_modes?.default?.enabled !== true
      )
    );
  },
  isAgentlessIntegration: (pkg: any, integration?: string) => {
    if (!integration) return false;
    const template = pkg.policy_templates?.find((t: any) => t.name === integration);
    return template?.deployment_modes?.agentless?.enabled === true;
  },
  policyTemplateSupportsDeploymentMode: jest.requireActual(
    '../../../../../../../../common/services/agentless_policy_helper'
  ).policyTemplateSupportsDeploymentMode,
}));

jest.mock('../category_facets', () => ({
  ALL_CATEGORY: { id: '', title: 'All', count: 0 },
}));

jest.mock('../util', () => ({
  mergeCategoriesAndCount: jest.fn((categories, cards) => categories),
}));

jest.mock('..', () => ({
  mapToCard: ({ item, canAddIntegration }: any) => ({
    id: item.id,
    title: item.title || item.name,
    description: item.description || '',
    categories: item.categories || [],
    url: `/detail/${item.name}`,
    supportsAgentless: item.supportsAgentless,
    addIntegrationFromCatalog: item.addIntegrationFromCatalog,
    canAddIntegration,
  }),
}));

// Import after mocks are set up
import { useAvailablePackages } from './use_available_packages';

describe('useAvailablePackages', () => {
  const mockPackageVerificationKeyId = 'test-key-id';
  const mockGetAbsolutePath = jest.fn((path: string) => path);
  const mockGetHref = jest.fn((path: string) => path);
  const mockAddBasePath = jest.fn((path: string) => path);
  const mockSetUrlandPushHistory = jest.fn();
  const mockSetUrlandReplaceHistory = jest.fn();

  const mockBasicPackage: PackageListItem = {
    id: 'nginx-1.0.0',
    name: 'nginx',
    title: 'Nginx',
    version: '1.0.0',
    description: 'Nginx integration',
    type: 'integration',
    release: 'ga',
    download: '/download',
    path: '/path',
    icons: [],
    categories: ['web'],
    policy_templates: [],
    status: undefined,
  };

  const mockPackageWithIntegrations: PackageListItem = {
    ...mockBasicPackage,
    id: 'apache-1.0.0',
    name: 'apache',
    title: 'Apache',
    policy_templates: [
      {
        name: 'logs',
        title: 'Apache Logs',
        description: 'Collect logs',
        categories: ['observability'],
        type: 'integration',
      },
      {
        name: 'metrics',
        title: 'Apache Metrics',
        description: 'Collect metrics',
        categories: ['observability'],
        type: 'integration',
      },
    ],
  };

  const mockCategories = [
    { id: 'web', title: 'Web', count: 0 },
    { id: 'observability', title: 'Observability', count: 0 },
  ];

  beforeEach(() => {
    jest.clearAllMocks();

    mockUseAuthz.mockReturnValue({ integrations: { all: true } });
    mockApplyOnboardingOverride.mockImplementation((cards: unknown[]) => cards);
    mockDoesPackageHaveIntegrations.mockImplementation(simplifiedDoesPackageHaveIntegrations);
    mockFilterPolicyTemplatesTiles.mockImplementation(simplifiedFilterPolicyTemplatesTiles);

    mockExperimentalFeaturesServiceGet.mockReturnValue({
      enableIntegrationCollectionTiles: false,
    });

    // Default: grouping pass is a no-op (returns all items as ungrouped, no collection cards)
    mockApplyGrouping.mockImplementation(({ items }: any) => ({
      collectionCards: [],
      ungroupedItems: items,
    }));

    mockUseAgentless.mockReturnValue({ isAgentlessEnabled: false });
    mockUseGetPackageVerificationKeyId.mockReturnValue({
      packageVerificationKeyId: mockPackageVerificationKeyId,
    });

    mockUseGetPackagesQuery.mockReturnValue({
      data: { items: [mockBasicPackage] },
      isLoading: false,
      error: null,
    });

    mockUseGetCategoriesQuery.mockReturnValue({
      data: { items: mockCategories },
      isInitialLoading: false,
      error: null,
    });

    mockUseGetAppendCustomIntegrationsQuery.mockReturnValue({
      data: [],
      isInitialLoading: false,
    });

    mockUseBuildIntegrationsUrl.mockReturnValue({
      initialSelectedCategory: '',
      initialSubcategory: undefined,
      showDeprecated: undefined,
      setUrlandPushHistory: mockSetUrlandPushHistory,
      setUrlandReplaceHistory: mockSetUrlandReplaceHistory,
      getHref: mockGetHref,
      getAbsolutePath: mockGetAbsolutePath,
      searchParam: '',
      addBasePath: mockAddBasePath,
    });
  });

  describe('initialization', () => {
    it('should initialize with default values', () => {
      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.selectedCategory).toBe('');
      expect(result.current.selectedSubCategory).toBeUndefined();
      expect(result.current.searchTerm).toBe('');
    });

    it('should initialize from URL parameters', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        initialSelectedCategory: 'web',
        initialSubcategory: 'nginx',
        showDeprecated: false,
        setUrlandPushHistory: mockSetUrlandPushHistory,
        setUrlandReplaceHistory: mockSetUrlandReplaceHistory,
        getHref: mockGetHref,
        getAbsolutePath: mockGetAbsolutePath,
        searchParam: 'nginx',
        addBasePath: mockAddBasePath,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.selectedCategory).toBe('web');
      expect(result.current.selectedSubCategory).toBe('nginx');
      expect(result.current.searchTerm).toBe('nginx');
    });
  });

  describe('package queries', () => {
    it('should query packages with prerelease when prereleaseIntegrationsEnabled is true', () => {
      renderHook(() => useAvailablePackages({ prereleaseIntegrationsEnabled: true }));

      expect(mockUseGetPackagesQuery).toHaveBeenCalledWith({ prerelease: true });
      expect(mockUseGetCategoriesQuery).toHaveBeenCalledWith(
        { prerelease: true },
        { enabled: true }
      );
    });

    it('should query packages without prerelease when prereleaseIntegrationsEnabled is false', () => {
      renderHook(() => useAvailablePackages({ prereleaseIntegrationsEnabled: false }));

      expect(mockUseGetPackagesQuery).toHaveBeenCalledWith({ prerelease: false });
      expect(mockUseGetCategoriesQuery).toHaveBeenCalledWith(
        { prerelease: false },
        { enabled: true }
      );
    });
  });

  describe('package list transformation', () => {
    it('should flatten packages with multiple integrations', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mockPackageWithIntegrations] },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      // Should create separate cards for each integration
      expect(result.current.filteredCards).toHaveLength(2);
      expect(result.current.filteredCards[0].title).toBe('Apache Logs');
      expect(result.current.filteredCards[1].title).toBe('Apache Metrics');
    });

    it('should handle packages without integrations', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mockBasicPackage] },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.filteredCards).toHaveLength(1);
      expect(result.current.filteredCards[0].title).toBe('Nginx');
    });

    it('should classify packages with policy templates and no data streams as addable before policy templates are stripped', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: {
          items: [
            {
              ...mockBasicPackage,
              id: 'policy_only-1.0.0',
              name: 'policy_only',
              title: 'Policy only',
              policy_templates: [
                {
                  name: 'server',
                  title: 'Policy only server',
                  description: 'Policy only',
                  type: 'integration',
                },
              ],
            },
          ],
        },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.filteredCards).toHaveLength(1);
      expect(result.current.filteredCards[0]).toMatchObject({ addIntegrationFromCatalog: true });
    });

    it('should classify packages without data streams or policy templates as not addable', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mockBasicPackage] },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.filteredCards[0]).toMatchObject({ addIntegrationFromCatalog: false });
    });

    it('should pass the integrations write privilege to mapToCard', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mockBasicPackage] },
        isLoading: false,
        error: null,
      });

      const { result, rerender } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );
      expect(result.current.allCards[0]).toMatchObject({ canAddIntegration: true });

      mockUseAuthz.mockReturnValue({ integrations: { all: false } });
      rerender();
      expect(result.current.allCards[0]).toMatchObject({ canAddIntegration: false });
    });

    it('should allow adding integrations when authz is not available', () => {
      mockUseAuthz.mockReturnValue(undefined);
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mockBasicPackage] },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.allCards[0]).toMatchObject({ canAddIntegration: true });
    });

    it('should pass the integrations write privilege to applyGrouping', () => {
      mockExperimentalFeaturesServiceGet.mockReturnValue({
        enableIntegrationCollectionTiles: true,
      });
      mockUseAuthz.mockReturnValue({ integrations: { all: false } });
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mockBasicPackage] },
        isLoading: false,
        error: null,
      });

      renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: true,
        })
      );

      expect(mockApplyGrouping).toHaveBeenCalledWith(
        expect.objectContaining({ canAddIntegration: false })
      );
    });

    it('should remove Kubernetes package granularity without changing the cached package', () => {
      const kubernetesPackage: PackageListItem = {
        ...mockBasicPackage,
        id: 'kubernetes',
        name: 'kubernetes',
        title: 'Kubernetes',
        policy_templates: [
          {
            name: 'logs',
            title: 'Kubernetes Logs',
            description: 'Collect logs',
            type: 'integration',
          },
        ],
      };

      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [kubernetesPackage] },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      // Should show kubernetes as a single package, not split into integrations
      expect(result.current.filteredCards).toHaveLength(1);
      expect(result.current.filteredCards[0].title).toBe('Kubernetes');
      // The cached package keeps its policy templates
      expect(kubernetesPackage.policy_templates).toHaveLength(1);
    });
  });

  describe('agentless filtering', () => {
    const agentlessPackage = {
      ...mockBasicPackage,
      id: 'agentless-pkg',
      name: 'agentless-pkg',
      supportsAgentless: true,
      policy_templates: [
        {
          name: 'default',
          title: 'Default',
          description: 'Default template',
          type: 'integration',
          deployment_modes: {
            agentless: { enabled: true },
            default: { enabled: true },
          },
        },
      ],
    } as PackageListItem & { supportsAgentless: boolean };

    it('should not filter packages when agentless is disabled', () => {
      mockUseAgentless.mockReturnValue({ isAgentlessEnabled: false });
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mockBasicPackage, agentlessPackage] },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.filteredCards).toHaveLength(2);
    });

    it('should not change the cached packages when removing agentless-only templates', () => {
      const mixedPackage: PackageListItem = {
        ...mockBasicPackage,
        id: 'mixed',
        name: 'mixed',
        policy_templates: [
          { name: 'agent', title: 'Agent', description: '', type: 'integration' },
          {
            name: 'cloud',
            title: 'Cloud',
            description: '',
            type: 'integration',
            deployment_modes: { agentless: { enabled: true }, default: { enabled: false } },
          },
        ],
      };
      mockUseAgentless.mockReturnValue({ isAgentlessEnabled: false });
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mixedPackage] },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.filteredCards.map(({ id }) => id)).toEqual(['mixed-agent']);
      expect(mixedPackage.policy_templates).toHaveLength(2);
    });
  });

  describe('allowedDeploymentModes', () => {
    beforeEach(() => {
      // Real tile helpers: how many tiles a package gets depends on its policy templates.
      mockDoesPackageHaveIntegrations.mockImplementation(
        jest.requireActual('../../../../../../../../common/services/packages_with_integrations')
          .doesPackageHaveIntegrations
      );
      mockFilterPolicyTemplatesTiles.mockImplementation(
        jest.requireActual('../../../../../../../../common/services/policy_template')
          .filterPolicyTemplatesTiles
      );
    });

    const template = (name: string, deploymentModes?: object) => ({
      name,
      title: name,
      description: '',
      type: 'integration',
      ...(deploymentModes ? { deployment_modes: deploymentModes } : {}),
    });

    // Tiles: mixed, mixed-agent, mixed-both, mixed-cloud.
    const mixedPackage = {
      ...mockBasicPackage,
      id: 'mixed',
      name: 'mixed',
      policy_templates: [
        template('agent'),
        template('both', { agentless: { enabled: true }, default: { enabled: true } }),
        // Agentless without `default`: agentless-only, as in the add integration form.
        template('cloud', { agentless: { enabled: true } }),
      ],
    } as PackageListItem;

    // Tiles: individual-agent, individual-cloud (no package tile).
    const individualPoliciesPackage = {
      ...mockBasicPackage,
      id: 'individual',
      name: 'individual',
      policy_templates_behavior: 'individual_policies',
      policy_templates: [template('agent'), template('cloud', { agentless: { enabled: true } })],
    } as PackageListItem;

    // One policy template: a single package tile.
    const agentOnlyPackage = {
      ...mockBasicPackage,
      id: 'agent-only',
      name: 'agent-only',
      policy_templates: [template('logs')],
    } as PackageListItem;

    // `mockBasicPackage` (nginx-1.0.0) has no policy templates.
    const renderWithModes = (
      allowedDeploymentModes?: Array<'default' | 'agentless'>,
      isAgentlessEnabled = true
    ) => {
      mockUseAgentless.mockReturnValue({ isAgentlessEnabled });
      mockUseGetPackagesQuery.mockReturnValue({
        data: {
          items: [mockBasicPackage, mixedPackage, individualPoliciesPackage, agentOnlyPackage],
        },
        isLoading: false,
        error: null,
      });
      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false, allowedDeploymentModes })
      );
      return result.current.filteredCards.map(({ id }) => id).sort();
    };

    it('keeps every tile when omitted', () => {
      expect(renderWithModes()).toEqual([
        'agent-only',
        'individual-agent',
        'individual-cloud',
        'mixed',
        'mixed-agent',
        'mixed-both',
        'mixed-cloud',
        'nginx-1.0.0',
      ]);
    });

    it('keeps only agentless-capable tiles for agentless, without changing how packages split into tiles', () => {
      expect(renderWithModes(['agentless'])).toEqual([
        'individual-cloud',
        'mixed',
        'mixed-both',
        'mixed-cloud',
      ]);
    });

    it('keeps tiles that can be deployed with an agent for default', () => {
      expect(renderWithModes(['default'])).toEqual([
        'agent-only',
        'individual-agent',
        'mixed',
        'mixed-agent',
        'mixed-both',
        'nginx-1.0.0',
      ]);
    });

    it('keeps tiles that support either mode when both are allowed', () => {
      expect(renderWithModes(['default', 'agentless'])).toEqual(renderWithModes());
    });

    it('ignores agentless when it is not available on this deployment', () => {
      expect(renderWithModes(['agentless'], false)).toEqual([]);
      expect(renderWithModes(['default', 'agentless'], false)).toEqual(
        renderWithModes(['default'], false)
      );
      // `mixed-both` declares both modes, so only `default` keeps it.
      expect(renderWithModes(['default'], false)).toContain('mixed-both');
    });

    it('does not change the cached packages', () => {
      renderWithModes(['agentless']);

      expect(mixedPackage.policy_templates).toHaveLength(3);
      expect(individualPoliciesPackage.policy_templates).toHaveLength(2);
    });
  });

  describe('includeCategories', () => {
    it('fetches categories by default', () => {
      renderHook(() => useAvailablePackages({ prereleaseIntegrationsEnabled: false }));

      expect(mockUseGetCategoriesQuery).toHaveBeenCalledWith(
        { prerelease: false },
        { enabled: true }
      );
    });

    it('does not fetch categories when false, and is not left loading', () => {
      mockUseGetCategoriesQuery.mockReturnValue({
        data: undefined,
        isInitialLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false, includeCategories: false })
      );

      expect(mockUseGetCategoriesQuery).toHaveBeenCalledWith(
        { prerelease: false },
        { enabled: false }
      );
      expect(result.current.isLoading).toBe(false);
      expect(result.current.allCategories.map(({ id }) => id)).toEqual(['']);
    });
  });

  describe('includeCustomIntegrations', () => {
    const customIntegration = {
      id: 'language_client.python',
      title: 'Python client',
      description: '',
      type: 'ui_link',
      uiInternalPath: '/app/python',
      isBeta: false,
      icons: [],
      categories: ['language_client'],
      shipper: 'language_clients',
    };

    beforeEach(() => {
      mockUseGetAppendCustomIntegrationsQuery.mockReturnValue({
        data: [customIntegration],
        isInitialLoading: false,
      });
    });

    it('includes custom integrations by default', () => {
      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(mockUseGetAppendCustomIntegrationsQuery).toHaveBeenCalledWith({ enabled: true });
      expect(result.current.allCards.map(({ id }) => id)).toContain('language_client.python');
    });

    it('neither fetches nor shows custom integrations when false', () => {
      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          includeCustomIntegrations: false,
        })
      );

      expect(mockUseGetAppendCustomIntegrationsQuery).toHaveBeenCalledWith({ enabled: false });
      expect(result.current.allCards.map(({ id }) => id)).toEqual(['nginx-1.0.0']);
    });
  });

  describe('enableOnboardingOverride', () => {
    beforeEach(() => {
      mockApplyOnboardingOverride.mockImplementation(() => []);
    });

    it('applies the onboarding override by default', () => {
      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.allCards).toEqual([]);
    });

    it('does not apply the onboarding override when false', () => {
      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableOnboardingOverride: false,
        })
      );

      expect(mockApplyOnboardingOverride).not.toHaveBeenCalled();
      expect(result.current.allCards.map(({ id }) => id)).toEqual(['nginx-1.0.0']);
    });
  });

  describe('category filtering', () => {
    beforeEach(() => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: {
          items: [
            { ...mockBasicPackage, categories: ['web'] },
            { ...mockBasicPackage, id: 'pkg2', name: 'pkg2', categories: ['observability'] },
          ],
        },
        isLoading: false,
        error: null,
      });
    });

    it('should show all packages when no category is selected', () => {
      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.filteredCards).toHaveLength(2);
    });

    it('should filter by selected category', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        ...mockUseBuildIntegrationsUrl(),
        initialSelectedCategory: 'web',
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.filteredCards).toHaveLength(1);
      expect(result.current.filteredCards[0].categories).toContain('web');
    });

    it('should filter by subcategory when selected', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        ...mockUseBuildIntegrationsUrl(),
        initialSelectedCategory: 'web',
        initialSubcategory: 'nginx',
      });
      mockUseGetPackagesQuery.mockReturnValue({
        data: {
          items: [
            { ...mockBasicPackage, categories: ['web', 'nginx'] },
            { ...mockBasicPackage, id: 'pkg2', name: 'pkg2', categories: ['web', 'apache'] },
          ],
        },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.filteredCards).toHaveLength(1);
      expect(result.current.filteredCards[0].categories).toContain('nginx');
    });
  });

  describe('categories', () => {
    it('should include ALL_CATEGORY with correct count', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [mockBasicPackage, { ...mockBasicPackage, id: 'pkg2' }] },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      const allCategory = result.current.allCategories.find((c) => c.id === '');
      expect(allCategory).toBeDefined();
      expect(allCategory?.count).toBe(2);
    });

    it('should filter out subcategories from main categories', () => {
      mockUseGetCategoriesQuery.mockReturnValue({
        data: {
          items: [
            { id: 'web', title: 'Web', count: 0 },
            { id: 'nginx', title: 'Nginx', count: 0, parent_id: 'web' },
          ],
        },
        isInitialLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      const mainCategoryIds = result.current.mainCategories.map((c) => c.id);
      expect(mainCategoryIds).toContain('web');
      expect(mainCategoryIds).not.toContain('nginx');
    });

    it('should show available subcategories for selected category', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        ...mockUseBuildIntegrationsUrl(),
        initialSelectedCategory: 'web',
      });
      mockUseGetCategoriesQuery.mockReturnValue({
        data: {
          items: [
            { id: 'web', title: 'Web', count: 0 },
            { id: 'nginx', title: 'Nginx', count: 0, parent_id: 'web' },
            { id: 'apache', title: 'Apache', count: 0, parent_id: 'web' },
            { id: 'other', title: 'Other', count: 0, parent_id: 'observability' },
          ],
        },
        isInitialLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      const subCategoryIds = result.current.availableSubCategories.map((c) => c.id);
      expect(subCategoryIds).toContain('nginx');
      expect(subCategoryIds).toContain('apache');
      expect(subCategoryIds).not.toContain('other');
    });
  });

  describe('loading states', () => {
    it('should return isLoading true when any query is loading', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [] },
        isLoading: true,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.isLoading).toBe(true);
      expect(result.current.isLoadingAllPackages).toBe(true);
    });

    it('should return isLoading false when all queries are loaded', () => {
      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.isLoading).toBe(false);
      expect(result.current.isLoadingAllPackages).toBe(false);
      expect(result.current.isLoadingCategories).toBe(false);
    });

    it('should expose individual loading states', () => {
      mockUseGetCategoriesQuery.mockReturnValue({
        data: null,
        isInitialLoading: true,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.isLoadingCategories).toBe(true);
      expect(result.current.isLoadingAllPackages).toBe(false);
    });
  });

  describe('APM package', () => {
    it('should not show the APM package', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: {
          items: [mockBasicPackage, { ...mockBasicPackage, id: 'apm-1.0.0', name: 'apm' }],
        },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.allCards.map((card) => card.id)).toEqual(['nginx-1.0.0']);
    });
  });

  describe('error handling', () => {
    it('should expose package loading errors', () => {
      const error = new Error('Failed to load packages');
      mockUseGetPackagesQuery.mockReturnValue({
        data: null,
        isLoading: false,
        error,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.eprPackageLoadingError).toBe(error);
    });

    it('should expose category loading errors', () => {
      const error = new Error('Failed to load categories');
      mockUseGetCategoriesQuery.mockReturnValue({
        data: null,
        isInitialLoading: false,
        error,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.eprCategoryLoadingError).toBe(error);
    });
  });

  describe('allCards', () => {
    it('should return allCards regardless of selectedCategory', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        initialSelectedCategory: 'web',
        initialSubcategory: undefined,
        setUrlandPushHistory: mockSetUrlandPushHistory,
        setUrlandReplaceHistory: mockSetUrlandReplaceHistory,
        getHref: mockGetHref,
        getAbsolutePath: mockGetAbsolutePath,
        searchParam: '',
        addBasePath: mockAddBasePath,
      });
      mockUseGetPackagesQuery.mockReturnValue({
        data: {
          items: [
            {
              ...mockBasicPackage,
              id: 'web-pkg',
              name: 'web-pkg',
              title: 'Web Pkg',
              categories: ['web'],
            },
            {
              ...mockBasicPackage,
              id: 'sec-pkg',
              name: 'sec-pkg',
              title: 'Sec Pkg',
              categories: ['security'],
            },
          ],
        },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      // filteredCards should be restricted to web category
      expect(result.current.filteredCards).toHaveLength(1);
      expect(result.current.filteredCards[0].categories).toContain('web');

      // allCards should contain both packages regardless of category filter
      expect(result.current.allCards).toHaveLength(2);
    });
  });

  describe('collection tile grouping (enableIntegrationCollectionTiles)', () => {
    const mockCollectionCard = {
      id: 'collection:nginx',
      name: 'nginx',
      title: 'Nginx',
      description: 'Nginx collection',
      icons: [],
      url: '/collection/nginx',
      integration: '',
      version: '',
      categories: ['web'],
      isCollectionCard: true,
      groupMembers: [
        { id: 'nginx-1.0.0', title: 'Nginx' },
        { id: 'nginx_otel-1.0.0', title: 'Nginx OTel' },
      ],
    };

    it('does not call applyGrouping when flag is off', () => {
      mockExperimentalFeaturesServiceGet.mockReturnValue({
        enableIntegrationCollectionTiles: false,
      });

      renderHook(() => useAvailablePackages({ prereleaseIntegrationsEnabled: false }));

      expect(mockApplyGrouping).not.toHaveBeenCalled();
    });

    it('calls applyGrouping and emits collection cards when flag is on and enableCollectionGrouping is true', () => {
      mockExperimentalFeaturesServiceGet.mockReturnValue({
        enableIntegrationCollectionTiles: true,
      });
      mockApplyGrouping.mockReturnValue({
        collectionCards: [mockCollectionCard],
        ungroupedItems: [mockBasicPackage],
      });

      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: true,
        })
      );

      expect(mockApplyGrouping).toHaveBeenCalled();
      // 1 collection card + 1 mapped ungrouped card
      expect(result.current.allCards).toHaveLength(2);
      const collectionCard = result.current.allCards.find((c) => c.isCollectionCard);
      expect(collectionCard).toBeDefined();
      expect(collectionCard?.name).toBe('nginx');
    });

    it('emits only normal cards when applyGrouping returns no collection cards', () => {
      mockExperimentalFeaturesServiceGet.mockReturnValue({
        enableIntegrationCollectionTiles: true,
      });
      // Grouping finds nothing to collapse
      mockApplyGrouping.mockReturnValue({
        collectionCards: [],
        ungroupedItems: [mockBasicPackage],
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      expect(result.current.allCards).toHaveLength(1);
      expect(result.current.allCards.every((c) => !c.isCollectionCard)).toBe(true);
    });

    it('skips applyGrouping and emits individual cards when enableCollectionGrouping is false, even if flag is on', () => {
      mockExperimentalFeaturesServiceGet.mockReturnValue({
        enableIntegrationCollectionTiles: true,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: false,
        })
      );

      // applyGrouping should NOT be called — individual cards are used directly
      expect(mockApplyGrouping).not.toHaveBeenCalled();
      // The single package should appear as a normal card, not a collection
      expect(result.current.allCards).toHaveLength(1);
      expect(result.current.allCards[0].isCollectionCard).toBeFalsy();
    });
  });

  describe('collection card category filtering', () => {
    const nginxMemberCard = {
      id: 'epr:nginx',
      name: 'nginx',
      title: 'Nginx',
      categories: ['web'],
      url: '/detail/nginx',
      isCollectionCard: false,
    };
    const nginxOtelMemberCard = {
      id: 'epr:nginx_otel',
      name: 'nginx_otel',
      title: 'Nginx OTel',
      categories: ['web', 'observability'],
      url: '/detail/nginx_otel',
      isCollectionCard: false,
    };
    const nginxCollectionCard = {
      id: 'collection:nginx',
      name: 'nginx',
      title: 'Nginx',
      description: 'Nginx collection',
      icons: [],
      url: '/integrations',
      integration: '',
      version: '',
      categories: ['web', 'observability'],
      isCollectionCard: true,
      groupMembers: [nginxMemberCard, nginxOtelMemberCard],
    };

    beforeEach(() => {
      mockExperimentalFeaturesServiceGet.mockReturnValue({
        enableIntegrationCollectionTiles: true,
      });
      mockApplyGrouping.mockReturnValue({
        collectionCards: [nginxCollectionCard],
        ungroupedItems: [],
      });
      mockUseGetPackagesQuery.mockReturnValue({
        data: { items: [] },
        isLoading: false,
        error: null,
      });
    });

    it('returns collection card with all members when no category filter is active', () => {
      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: true,
        })
      );

      const card = result.current.filteredCards.find((c) => c.isCollectionCard);
      expect(card).toBeDefined();
      expect(card?.groupMembers).toHaveLength(2);
    });

    it('degrades collection to an individual card when only one member matches the active category', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        initialSelectedCategory: 'observability',
        initialSubcategory: undefined,
        setUrlandPushHistory: jest.fn(),
        setUrlandReplaceHistory: jest.fn(),
        getHref: jest.fn(),
        getAbsolutePath: jest.fn((p: string) => p),
        searchParam: '',
        addBasePath: jest.fn((p: string) => p),
      });

      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: true,
        })
      );

      // Only nginx_otel has 'observability' → degrade to individual card
      expect(result.current.filteredCards).toHaveLength(1);
      expect(result.current.filteredCards[0].isCollectionCard).toBeFalsy();
      expect(result.current.filteredCards[0].name).toBe('nginx_otel');
    });

    it('keeps collection card with filtered members when multiple members match the active category', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        initialSelectedCategory: 'web',
        initialSubcategory: undefined,
        setUrlandPushHistory: jest.fn(),
        setUrlandReplaceHistory: jest.fn(),
        getHref: jest.fn(),
        getAbsolutePath: jest.fn((p: string) => p),
        searchParam: '',
        addBasePath: jest.fn((p: string) => p),
      });

      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: true,
        })
      );

      // Both members have 'web' → collection card survives with 2 members
      const card = result.current.filteredCards.find((c) => c.isCollectionCard);
      expect(card).toBeDefined();
      expect(card?.groupMembers).toHaveLength(2);
    });

    it('excludes collection card entirely when no members match the active category', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        initialSelectedCategory: 'security',
        initialSubcategory: undefined,
        setUrlandPushHistory: jest.fn(),
        setUrlandReplaceHistory: jest.fn(),
        getHref: jest.fn(),
        getAbsolutePath: jest.fn((p: string) => p),
        searchParam: '',
        addBasePath: jest.fn((p: string) => p),
      });

      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: true,
        })
      );

      expect(result.current.filteredCards).toHaveLength(0);
    });

    it('re-sorts after singleton degradation so the promoted card appears at its own title position', () => {
      // Apache collection (title A) has two members: "Apache ECS" (web only) and "Tomcat" (observability).
      // Neighboring ungrouped "Nginx" (title N) sits between A and T alphabetically.
      // After filtering to observability, Apache ECS is dropped and the collection degrades
      // to "Tomcat". Without re-sort the result would still be [Apache..., Nginx], but with
      // re-sort it should be [Nginx, Tomcat] because T > N.
      mockApplyGrouping.mockReturnValue({
        collectionCards: [
          {
            id: 'collection:apache',
            name: 'apache',
            title: 'Apache',
            description: 'Apache collection',
            icons: [],
            url: '/integrations',
            integration: '',
            version: '',
            categories: ['web', 'observability'],
            isCollectionCard: true,
            groupMembers: [
              {
                id: 'epr:apache_ecs',
                name: 'apache_ecs',
                title: 'Apache ECS',
                categories: ['web'],
                url: '/detail/apache_ecs',
                isCollectionCard: false,
              },
              {
                id: 'epr:tomcat',
                name: 'tomcat',
                title: 'Tomcat',
                categories: ['observability'],
                url: '/detail/tomcat',
                isCollectionCard: false,
              },
            ],
          },
        ],
        ungroupedItems: [
          {
            id: 'epr:nginx',
            name: 'nginx',
            title: 'Nginx',
            categories: ['observability'],
            url: '/detail/nginx',
            isCollectionCard: false,
          },
        ],
      });
      mockUseBuildIntegrationsUrl.mockReturnValue({
        initialSelectedCategory: 'observability',
        initialSubcategory: undefined,
        setUrlandPushHistory: jest.fn(),
        setUrlandReplaceHistory: jest.fn(),
        getHref: jest.fn(),
        getAbsolutePath: jest.fn((p: string) => p),
        searchParam: '',
        addBasePath: jest.fn((p: string) => p),
      });

      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: true,
        })
      );

      expect(result.current.filteredCards.map((c) => c.title)).toEqual(['Nginx', 'Tomcat']);
    });

    it('filters collection members by subcategory when a subcategory is active', () => {
      mockUseBuildIntegrationsUrl.mockReturnValue({
        initialSelectedCategory: 'web',
        initialSubcategory: 'observability',
        setUrlandPushHistory: jest.fn(),
        setUrlandReplaceHistory: jest.fn(),
        getHref: jest.fn(),
        getAbsolutePath: jest.fn((p: string) => p),
        searchParam: '',
        addBasePath: jest.fn((p: string) => p),
      });

      const { result } = renderHook(() =>
        useAvailablePackages({
          prereleaseIntegrationsEnabled: false,
          enableCollectionGrouping: true,
        })
      );

      // Only nginx_otel has 'observability' subcategory → degrade to individual card
      expect(result.current.filteredCards).toHaveLength(1);
      expect(result.current.filteredCards[0].name).toBe('nginx_otel');
    });
  });

  describe('sorting', () => {
    it('should sort cards alphabetically by title', () => {
      mockUseGetPackagesQuery.mockReturnValue({
        data: {
          items: [
            { ...mockBasicPackage, id: 'zebra', name: 'zebra', title: 'Zebra' },
            { ...mockBasicPackage, id: 'alpha', name: 'alpha', title: 'Alpha' },
            { ...mockBasicPackage, id: 'beta', name: 'beta', title: 'Beta' },
          ],
        },
        isLoading: false,
        error: null,
      });

      const { result } = renderHook(() =>
        useAvailablePackages({ prereleaseIntegrationsEnabled: false })
      );

      const titles = result.current.filteredCards.map((c) => c.title);
      expect(titles).toEqual(['Alpha', 'Beta', 'Zebra']);
    });
  });
});
