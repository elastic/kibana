/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { CoreSetup, CoreStart, ApplicationStart, IBasePath } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';

import type { Observable } from 'rxjs';
import { from, of, combineLatest } from 'rxjs';
import { map, shareReplay, switchMap, take, takeUntil } from 'rxjs';

import type {
  GlobalSearchResultProvider,
  GlobalSearchProviderResult,
} from '@kbn/global-search-plugin/public';

import { INTEGRATIONS_PLUGIN_ID } from '../common';
import { filterPolicyTemplatesTiles } from '../common/services';

import { sendGetPackages } from './hooks';
import type { GetPackagesResponse, PackageListItem } from './types';
import { pagePathGetters } from './constants';
import { getEuiIconType } from './services/icons';
import {
  AWS_TITLE,
  ONBOARDING_APP_ID,
  ONBOARDING_AWS_PATH,
  ONBOARDING_ENABLED_FLAG,
  getSearchMembers,
  isHiddenByAwsOnboarding,
} from './services/aws_onboarding_override';
import {
  COLLECTION_QUERYPARAM,
  getMatchingCollectionMembers,
  matchesSearchTerm,
  type CollectionMember,
} from './services/collections';
import { groupIntegrations } from './services/integration_groups';

const packageType = 'integration';

const createPackages$ = () =>
  from(sendGetPackages()).pipe(
    map(({ error, data }) => {
      if (error) {
        throw error;
      }
      return data?.items ?? [];
    }),
    shareReplay(1)
  );

/** Exported for testing only @internal */
export const toSearchResult = (
  pkg: PackageListItem,
  application: ApplicationStart,
  basePath: IBasePath
): GlobalSearchProviderResult[] => {
  const packageResult = {
    id: pkg.name,
    type: packageType,
    title: pkg.title,
    score: 80,
    icon: getEuiIconType(pkg, basePath),
    url: {
      path: `${application.getUrlForApp(INTEGRATIONS_PLUGIN_ID)}${
        pagePathGetters.integration_details_overview({ pkgkey: pkg.name })[1]
      }`,
      prependBasePath: false,
    },
  };

  const policyTemplateResults = pkg.policy_templates?.map<GlobalSearchProviderResult>(
    (policyTemplate) => ({
      id: policyTemplate.name,
      type: packageType,
      title: policyTemplate.title,
      score: 80,
      icon: getEuiIconType(pkg, basePath, policyTemplate),
      url: {
        path: `${application.getUrlForApp(INTEGRATIONS_PLUGIN_ID)}${
          pagePathGetters.integration_details_overview({
            pkgkey: pkg.name,
            integration: policyTemplate.name,
          })[1]
        }`,
        prependBasePath: false,
      },
    })
  );

  const tiles = filterPolicyTemplatesTiles<GlobalSearchProviderResult>(
    pkg.policy_templates_behavior,
    packageResult,
    policyTemplateResults || []
  );
  return [...tiles];
};

interface Collection {
  id: string;
  title: string;
  name: string;
  icon?: string;
  url: string;
  /** The services or packages the collection bundles, one entry per service. */
  members: CollectionMember[];
  /** Everything a search is matched against, on top of the collection title. */
  searchTitles: string[];
}

// Long lists don't fit in the result row, so name the first few and count the rest.
const MAX_NAMED_MEMBERS = 3;

const formatMemberTitles = (titles: string[]): string => {
  const named = titles.slice(0, MAX_NAMED_MEMBERS);
  const hiddenCount = titles.length - named.length;
  const items =
    hiddenCount > 0
      ? [
          ...named,
          i18n.translate('xpack.fleet.searchProvider.collectionMemberMatch.more', {
            defaultMessage: '{count} more',
            values: { count: hiddenCount },
          }),
        ]
      : named;

  return new Intl.ListFormat(i18n.getLocale(), { style: 'long', type: 'conjunction' }).format(
    items
  );
};

const toCollectionResult = (
  collection: Collection,
  term: string | undefined,
  includeAll: boolean
): GlobalSearchProviderResult | undefined => {
  const matches =
    includeAll ||
    (term !== undefined &&
      [collection.title, collection.name, ...collection.searchTitles].some((text) =>
        matchesSearchTerm(term, text)
      ));
  if (!matches) {
    return undefined;
  }

  const matchingMembers = getMatchingCollectionMembers(
    { title: collection.title, name: collection.name },
    collection.members,
    term
  );

  return {
    id: collection.id,
    type: packageType,
    title: collection.title,
    score: 80,
    icon: collection.icon,
    url: { path: collection.url, prependBasePath: false },
    meta: {
      trailingLabel: i18n.translate('xpack.fleet.searchProvider.collectionSize', {
        defaultMessage: 'Collection of {count}',
        values: { count: collection.members.length },
      }),
      ...(matchingMembers.length > 0
        ? {
            description: i18n.translate('xpack.fleet.searchProvider.collectionMemberMatch', {
              defaultMessage:
                '{members} {count, plural, one {is} other {are}} part of the {collection} collection',
              values: {
                members: formatMemberTitles(matchingMembers.map((member) => member.title)),
                count: matchingMembers.length,
                collection: collection.title,
              },
            }),
          }
        : {}),
    },
  };
};

/**
 * The packages covered by the AWS onboarding flow, as one collection. It mirrors the onboarding
 * tile on the integrations page.
 */
const getAwsCollection = (
  hiddenPackages: PackageListItem[],
  application: ApplicationStart
): Collection | undefined => {
  if (hiddenPackages.length === 0) {
    return undefined;
  }

  const candidates = hiddenPackages.flatMap((pkg) => {
    const packageItem = { id: `epr:${pkg.name}`, name: pkg.name, title: pkg.title, type: pkg.type };
    const templateItems = (pkg.policy_templates ?? []).map((policyTemplate) => ({
      id: `epr:${pkg.name}:${policyTemplate.name}`,
      name: pkg.name,
      integration: policyTemplate.name,
      title: policyTemplate.title,
      type: pkg.type,
    }));
    return filterPolicyTemplatesTiles(pkg.policy_templates_behavior, packageItem, templateItems);
  });

  return {
    id: 'aws-onboarding',
    title: AWS_TITLE,
    name: 'aws',
    icon: 'logoAWS',
    url: application.getUrlForApp(ONBOARDING_APP_ID, { path: ONBOARDING_AWS_PATH }),
    members: getSearchMembers(candidates),
    searchTitles: candidates.map((candidate) => candidate.title),
  };
};

/**
 * The packages sharing a manifest `group`, as one collection per group, grouped like the
 * integrations page.
 */
const getGroupCollections = (
  packages: PackageListItem[],
  application: ApplicationStart,
  basePath: IBasePath
): Collection[] => {
  const browsePath = `${application.getUrlForApp(INTEGRATIONS_PLUGIN_ID)}${
    pagePathGetters.integrations_all({})[1]
  }`;

  return groupIntegrations(packages).groups.map(
    ({ id: groupId, group, packages: memberPackages, namedPackage }) => ({
      id: `collection:${groupId}`,
      title: group.title,
      name: groupId,
      // Use the icon of the member named after the group (the ECS package), like the browse tiles.
      icon: getEuiIconType(namedPackage ?? memberPackages[0], basePath),
      url: `${browsePath}?${COLLECTION_QUERYPARAM}=${encodeURIComponent(groupId)}`,
      members: memberPackages.map(({ name, title }) => ({ name, title })),
      // The package titles, plus the titles the packages' own results had so a search for a policy
      // template still finds the collection. `individual_policies` packages have no result of
      // their own, so their title has to be added explicitly.
      searchTitles: memberPackages.flatMap((pkg) => [
        pkg.name,
        pkg.title,
        ...toSearchResult(pkg, application, basePath).map(({ title }) => title),
      ]),
    })
  );
};

export const createPackageSearchProvider = (core: CoreSetup): GlobalSearchResultProvider => {
  const coreStart$ = from(core.getStartServices()).pipe(
    map(([coreStart]) => coreStart),
    shareReplay(1)
  );

  let packages$: undefined | Observable<GetPackagesResponse['items']>;

  const getPackages$ = () => {
    if (!packages$) {
      packages$ = createPackages$();
    }
    return packages$;
  };

  return {
    id: 'integrations',
    getSearchableTypes: () => [packageType],
    find: ({ term, types }, { maxResults, aborted$ }) => {
      if (types?.includes(packageType) === false) {
        return of([]);
      }

      const hasTypes = Boolean(types);
      const typesIncludePackage = hasTypes && types!.includes(packageType);
      const noSearchTerm = !term;
      const includeAllPackages = typesIncludePackage && noSearchTerm;

      if (!includeAllPackages && noSearchTerm) {
        return of([]);
      }

      if (term) {
        term = term.toLowerCase();
      }

      const toSearchResults = (
        coreStart: CoreStart,
        packagesResponse: GetPackagesResponse['items'],
        collapseAws: boolean
      ): GlobalSearchProviderResult[] => {
        const awsPackages = collapseAws
          ? packagesResponse.filter((pkg) => isHiddenByAwsOnboarding(pkg.name))
          : [];
        const remainingPackages = collapseAws
          ? packagesResponse.filter((pkg) => !isHiddenByAwsOnboarding(pkg.name))
          : packagesResponse;

        const collections: Collection[] = [];
        const awsCollection = getAwsCollection(awsPackages, coreStart.application);
        if (awsCollection) {
          collections.push(awsCollection);
        }

        const groupCollections = getGroupCollections(
          remainingPackages,
          coreStart.application,
          coreStart.http.basePath
        );
        const groupedNames = new Set(
          groupCollections.flatMap((collection) => collection.members.map(({ name }) => name))
        );
        let visiblePackages = remainingPackages.filter((pkg) => !groupedNames.has(pkg.name));
        collections.push(...groupCollections);

        // Like the integrations page, hide content packages unless they are part of a collection.
        visiblePackages = visiblePackages.filter((pkg) => pkg.type !== 'content');

        const results = [
          ...collections.flatMap(
            (collection) => toCollectionResult(collection, term, includeAllPackages) ?? []
          ),
          ...visiblePackages.flatMap(
            includeAllPackages
              ? (pkg) => toSearchResult(pkg, coreStart.application, coreStart.http.basePath)
              : (pkg) => {
                  if (!term) {
                    return [];
                  }

                  return toSearchResult(pkg, coreStart.application, coreStart.http.basePath).filter(
                    (res) => term && res.title.toLowerCase().includes(term)
                  );
                }
          ),
        ];

        return results.slice(0, maxResults);
      };

      return combineLatest([coreStart$, getPackages$()]).pipe(
        takeUntil(aborted$),
        switchMap(([coreStart, data]) =>
          data
            ? coreStart.featureFlags.getBooleanValue$(ONBOARDING_ENABLED_FLAG, false).pipe(
                take(1),
                map((collapseAws) => toSearchResults(coreStart, data, collapseAws))
              )
            : of([])
        )
      );
    },
  };
};
