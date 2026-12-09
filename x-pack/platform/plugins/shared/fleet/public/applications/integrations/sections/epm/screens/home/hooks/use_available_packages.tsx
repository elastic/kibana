/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { useState, useMemo } from 'react';

import { uniq } from 'lodash';

import type { CustomIntegration } from '@kbn/custom-integrations-plugin/common';

import { useAgentless } from '../../../../../../fleet/sections/agent_policy/create_package_policy_page/single_page_layout/hooks/setup_technology';
import {
  useAuthz,
  useGetPackagesQuery,
  useGetCategoriesQuery,
  useGetAppendCustomIntegrationsQuery,
  useGetPackageVerificationKeyId,
} from '../../../../../hooks';

import { mapToCard } from '..';
import type { PackageList, PackageListItem, RegistryPolicyTemplate } from '../../../../../types';

import { doesPackageHaveIntegrations } from '../../../../../services';

import {
  isInputOnlyPolicyTemplate,
  isIntegrationPolicyTemplate,
  filterPolicyTemplatesTiles,
  shouldAddIntegrationFromCatalog,
} from '../../../../../../../../common/services';
import { FLEET_APM_PACKAGE } from '../../../../../../../../common/constants';

import { ExperimentalFeaturesService } from '../../../../../services';

import {
  isOnlyAgentlessPolicyTemplate,
  isOnlyAgentlessIntegration,
  isAgentlessIntegration,
  policyTemplateSupportsDeploymentMode,
} from '../../../../../../../../common/services/agentless_policy_helper';
import type { IntegrationDeploymentMode } from '../../../../../../../../common/services/agentless_policy_helper';

import type { IntegrationCardItem } from '..';

import { ALL_CATEGORY } from '../category_facets';
import type { CategoryFacet } from '../category_facets';

import { mergeCategoriesAndCount } from '../util';

import { useBuildIntegrationsUrl } from './use_build_integrations_url';
import { useOnboardingOverride } from './use_onboarding_override';
import { applyGrouping } from './apply_grouping';

export interface IntegrationsURLParameters {
  searchString?: string;
  categoryId?: string;
  subCategoryId?: string;
  showDeprecated?: boolean;
}

function getAllCategoriesFromIntegrations(pkg: PackageListItem) {
  if (!doesPackageHaveIntegrations(pkg)) {
    return pkg.categories;
  }

  const allCategories = pkg.policy_templates?.reduce((accumulator, policyTemplate) => {
    if (isInputOnlyPolicyTemplate(policyTemplate)) {
      // input only policy templates do not have categories
      return accumulator;
    }
    return [...accumulator, ...(policyTemplate.categories || [])];
  }, pkg.categories || []);

  return uniq(allCategories);
}

// Packages can export multiple integrations, aka `policy_templates`
// In the case where packages ship >1 `policy_templates`, we flatten out the
// list of packages by bringing all integrations to top-level so that
// each integration is displayed as its own tile
const packageListToIntegrationsList = (packages: PackageList): PackageList => {
  return packages.reduce((acc: PackageList, pkg) => {
    const {
      policy_templates: policyTemplates = [],
      categories: topCategories = [],
      ...restOfPackage
    } = pkg;

    const topPackage = {
      ...restOfPackage,
      categories: getAllCategoriesFromIntegrations(pkg),
    };

    const integrationsPolicyTemplates = doesPackageHaveIntegrations(pkg)
      ? policyTemplates.map((policyTemplate) => {
          const { name, title, description, icons } = policyTemplate;

          const categories =
            isIntegrationPolicyTemplate(policyTemplate) && policyTemplate.categories
              ? policyTemplate.categories
              : [];
          const allCategories = [...topCategories, ...categories];
          return {
            ...restOfPackage,
            id: `${restOfPackage.id}-${name}`,
            integration: name,
            title,
            description,
            icons: icons || restOfPackage.icons,
            categories: uniq(allCategories),
            ...(policyTemplate.deprecated ? { deprecated: policyTemplate.deprecated } : {}),
          };
        })
      : [];

    // Classify before `policy_templates` is stripped from the tiles above
    const addIntegrationFromCatalog = shouldAddIntegrationFromCatalog(pkg);

    const tiles = filterPolicyTemplatesTiles<PackageListItem>(
      pkg.policy_templates_behavior,
      topPackage,
      integrationsPolicyTemplates
    ).map((tile) => {
      return {
        ...tile,
        supportsAgentless: isAgentlessIntegration(pkg, tile.integration || tile.name),
        addIntegrationFromCatalog,
      };
    });

    return [...acc, ...tiles];
  }, []);
};

// Return filtered packages based on deployment mode,
// Currently filters out agentless only packages and policy templates if agentless is not available
// Returns new package objects: the list comes from the shared query cache, which must not change.
const filterPackageListDeploymentModes = (packages: PackageList, isAgentlessEnabled: boolean) => {
  return isAgentlessEnabled
    ? packages
    : packages
        .filter((pkg) => {
          return !isOnlyAgentlessIntegration(pkg);
        })
        .map((pkg) => ({
          ...pkg,
          policy_templates: (pkg.policy_templates || []).filter((policyTemplate) => {
            return !isOnlyAgentlessPolicyTemplate(policyTemplate);
          }),
        }));
};

/**
 * Keeps the tiles that can be deployed in at least one of the given modes. It filters tiles, not
 * the packages' policy templates, so each package keeps the tiles it has on the browse page:
 * dropping templates first would change how many tiles a package gets, and could drop all of them.
 * An integration's tile checks that integration's policy template; a package's tile checks all of
 * its templates. A package without policy templates has nothing to deploy agentless, so it is kept
 * only when `default` is allowed.
 */
export const filterIntegrationsByDeploymentModes = (
  integrations: PackageList,
  packages: PackageList,
  allowedDeploymentModes: readonly IntegrationDeploymentMode[]
): PackageList => {
  const policyTemplatesByPackage = new Map(
    packages.map(({ name, policy_templates: policyTemplates = [] }) => [name, policyTemplates])
  );
  const supportsAllowedMode = (policyTemplate: RegistryPolicyTemplate) =>
    allowedDeploymentModes.some((mode) =>
      policyTemplateSupportsDeploymentMode(policyTemplate, mode)
    );

  return integrations.filter(({ name, integration }) => {
    const policyTemplates = policyTemplatesByPackage.get(name) ?? [];
    if (integration) {
      const policyTemplate = policyTemplates.find((template) => template.name === integration);
      return policyTemplate !== undefined && supportsAllowedMode(policyTemplate);
    }
    return policyTemplates.length === 0
      ? allowedDeploymentModes.includes('default')
      : policyTemplates.some(supportsAllowedMode);
  });
};

export type AvailablePackagesHookType = typeof useAvailablePackages;

export const useAvailablePackages = ({
  prereleaseIntegrationsEnabled,
  enableCollectionGrouping = false,
  includeCustomIntegrations = true,
  enableOnboardingOverride = true,
  includeCategories = true,
  allowedDeploymentModes,
}: {
  prereleaseIntegrationsEnabled: boolean;
  /**
   * When true, packages sharing a `group` id are collapsed into a single collection
   * tile (subject to the `enableIntegrationCollectionTiles` feature flag).
   * Omit or pass false in contexts where collection tiles are not appropriate
   * (e.g. the agent policy add-integration flyout).
   * Hosts outside the Integrations app that enable this must also pass
   * `collectionReturnLocation` to `PackageListGrid` (or render their own chooser), otherwise a
   * click on a collection tile has nowhere to go.
   */
  enableCollectionGrouping?: boolean;
  /**
   * When false, only Fleet packages are returned: custom integrations (language clients, sample
   * data and other UI links) are neither fetched nor shown. Defaults to true.
   */
  includeCustomIntegrations?: boolean;
  /**
   * When false, AWS packages are shown as ordinary cards instead of behind the onboarding tile,
   * which navigates to another app. Defaults to true.
   */
  enableOnboardingOverride?: boolean;
  /**
   * Keeps only the tiles that can be deployed in at least one of these modes. `agentless` is
   * ignored when agentless isn't available on this deployment, so `['agentless']` then keeps
   * nothing. Pass a stable array. Omit to keep every tile.
   */
  allowedDeploymentModes?: readonly IntegrationDeploymentMode[];
  /**
   * When false, categories are not fetched and only the "All" category is returned, for callers
   * that don't show category facets. Defaults to true.
   */
  includeCategories?: boolean;
}) => {
  const { isAgentlessEnabled } = useAgentless();
  const { applyOnboardingOverride } = useOnboardingOverride();

  const { packageVerificationKeyId } = useGetPackageVerificationKeyId();

  const {
    initialSelectedCategory,
    initialSubcategory,
    setUrlandPushHistory,
    setUrlandReplaceHistory,
    getHref,
    getAbsolutePath,
    searchParam,
    addBasePath,
  } = useBuildIntegrationsUrl();

  const [selectedCategory, setCategory] = useState(initialSelectedCategory);
  const [selectedSubCategory, setSelectedSubCategory] = useState<string | undefined>(
    initialSubcategory
  );
  const [searchTerm, setSearchTerm] = useState(searchParam || '');

  const {
    data: eprPackages,
    isLoading: isLoadingAllPackages,
    error: eprPackageLoadingError,
  } = useGetPackagesQuery({ prerelease: prereleaseIntegrationsEnabled });

  const eprIntegrationList = useMemo(() => {
    // Remove Kubernetes package granularity, without changing the cached package.
    const packages = (eprPackages?.items || []).map((pkg) =>
      pkg.id === 'kubernetes' ? { ...pkg, policy_templates: [] } : pkg
    );
    const filteredPackageList = filterPackageListDeploymentModes(packages, isAgentlessEnabled);
    const integrations = packageListToIntegrationsList(filteredPackageList);
    if (!allowedDeploymentModes) {
      return integrations;
    }
    // A template may declare agentless, but agentless can't be used where it isn't available.
    const availableDeploymentModes = isAgentlessEnabled
      ? allowedDeploymentModes
      : allowedDeploymentModes.filter((mode) => mode !== 'agentless');
    return filterIntegrationsByDeploymentModes(
      integrations,
      filteredPackageList,
      availableDeploymentModes
    );
  }, [eprPackages?.items, isAgentlessEnabled, allowedDeploymentModes]);

  const { isInitialLoading: isLoadingAppendCustomIntegrations, data: appendCustomIntegrations } =
    useGetAppendCustomIntegrationsQuery({ enabled: includeCustomIntegrations });

  // The APM EPR package is never shown in the catalog, APM has special handling.
  const eprPackagesWithoutApm = useMemo(
    () => eprIntegrationList.filter((pkg) => pkg.name !== FLEET_APM_PACKAGE),
    [eprIntegrationList]
  );

  const { enableIntegrationCollectionTiles } = ExperimentalFeaturesService.get();
  // `authz` is not provided when the hook is used outside of Fleet (e.g. Observability onboarding),
  // where the privileges are enforced by the destination page.
  const canAddIntegration = useAuthz()?.integrations?.all ?? true;

  // All cards before the category filter.
  // Used by useBrowseIntegrationHook which applies its own filters from the live URL.
  const allCards: IntegrationCardItem[] = useMemo(() => {
    const eprAndCustomPackages = [
      ...eprPackagesWithoutApm,
      ...(includeCustomIntegrations ? appendCustomIntegrations || [] : []),
    ];

    let itemsToMap: Array<PackageListItem | CustomIntegration>;
    let extraCards: IntegrationCardItem[] = [];

    if (enableIntegrationCollectionTiles && enableCollectionGrouping) {
      const { collectionCards, ungroupedItems } = applyGrouping({
        items: eprAndCustomPackages,
        getHref,
        getAbsolutePath,
        addBasePath,
        packageVerificationKeyId,
        canAddIntegration,
      });
      itemsToMap = ungroupedItems;
      extraCards = collectionCards;
    } else {
      itemsToMap = eprAndCustomPackages;
    }

    const mapped = [
      ...extraCards,
      ...itemsToMap.map((item) =>
        mapToCard({
          getAbsolutePath,
          getHref,
          item,
          addBasePath,
          packageVerificationKeyId,
          canAddIntegration,
        })
      ),
    ].sort((a, b) => a.title.localeCompare(b.title));

    return enableOnboardingOverride ? applyOnboardingOverride(mapped) : mapped;
  }, [
    addBasePath,
    appendCustomIntegrations,
    enableOnboardingOverride,
    includeCustomIntegrations,
    canAddIntegration,
    applyOnboardingOverride,
    enableCollectionGrouping,
    enableIntegrationCollectionTiles,
    getAbsolutePath,
    getHref,
    eprPackagesWithoutApm,
    packageVerificationKeyId,
  ]);

  // Packages to show
  // Filters out based on selected category and subcategory (if any).
  // For collection cards, filters groupMembers too so badge counts and flyout
  // variants reflect the active filter state. Re-sorted after filtering because
  // singleton degradation can change a card's title, shifting its position.
  const filteredCards = useMemo(() => {
    if (selectedCategory === '') return allCards;
    const categoryMatch = (c: IntegrationCardItem) =>
      selectedSubCategory
        ? c.categories.includes(selectedSubCategory)
        : c.categories.includes(selectedCategory);
    const result: IntegrationCardItem[] = [];
    for (const card of allCards) {
      if (!card.isCollectionCard) {
        if (categoryMatch(card)) result.push(card);
        continue;
      }
      const filteredMembers = (card.groupMembers ?? []).filter(categoryMatch);
      if (filteredMembers.length === 0) continue;
      if (filteredMembers.length === 1) {
        result.push(filteredMembers[0]);
        continue;
      }
      const filteredCategories = [...new Set(filteredMembers.flatMap((m) => m.categories))];
      const filteredSearchableContent = filteredMembers
        .flatMap((m) => [m.name, m.title, m.description ?? ''])
        .join(' ');
      result.push({
        ...card,
        groupMembers: filteredMembers,
        categories: filteredCategories,
        searchableContent: filteredSearchableContent,
      });
    }
    return result.sort((a, b) => a.title.localeCompare(b.title));
  }, [allCards, selectedCategory, selectedSubCategory]);

  const {
    data: eprCategoriesRes,
    // `isInitialLoading`, not `isLoading`: a disabled query stays in the loading state.
    isInitialLoading: isLoadingCategories,
    error: eprCategoryLoadingError,
  } = useGetCategoriesQuery(
    { prerelease: prereleaseIntegrationsEnabled },
    { enabled: includeCategories }
  );

  const eprCategories = useMemo(() => eprCategoriesRes?.items || [], [eprCategoriesRes]);

  const allCategories: CategoryFacet[] = useMemo(() => {
    const eprAndCustomCategories: CategoryFacet[] = isLoadingCategories
      ? []
      : mergeCategoriesAndCount(eprCategories ? eprCategories : [], allCards);
    return [
      {
        ...ALL_CATEGORY,
        count: allCards.length,
      },
      ...(eprAndCustomCategories ? eprAndCustomCategories : []),
    ];
  }, [allCards, eprCategories, isLoadingCategories]);

  // Filter out subcategories
  const mainCategories = useMemo(() => {
    return allCategories.filter((category) => category.parent_id === undefined);
  }, [allCategories]);

  const availableSubCategories = useMemo(() => {
    return allCategories?.filter((c) => c.parent_id === selectedCategory);
  }, [allCategories, selectedCategory]);

  return {
    initialSelectedCategory,
    selectedCategory,
    setCategory,
    allCategories,
    mainCategories,
    availableSubCategories,
    selectedSubCategory,
    setSelectedSubCategory,
    searchTerm,
    setSearchTerm,
    setUrlandPushHistory,
    setUrlandReplaceHistory,
    isAgentlessEnabled,
    isLoading: isLoadingAppendCustomIntegrations || isLoadingCategories || isLoadingAllPackages,
    isLoadingCategories,
    isLoadingAllPackages,
    isLoadingAppendCustomIntegrations,
    eprPackageLoadingError,
    eprCategoryLoadingError,
    filteredCards,
    allCards,
  };
};
