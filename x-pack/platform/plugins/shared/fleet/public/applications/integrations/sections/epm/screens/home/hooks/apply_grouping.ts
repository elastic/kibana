/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CustomIntegration } from '@kbn/custom-integrations-plugin/common';

import { installationStatuses } from '../../../../../../../../common/constants';
import type { PackageListItem } from '../../../../../types';
import type { StaticPage, DynamicPage, DynamicPagePathValues } from '../../../../../constants';
import { mapToCard } from '../card_utils';
import type { IntegrationCardItem } from '../card_utils';
import { groupIntegrations } from '../../../../../../../services/integration_groups';

interface ApplyGroupingParams {
  items: Array<PackageListItem | CustomIntegration>;
  getHref: (page: StaticPage | DynamicPage, values?: DynamicPagePathValues) => string;
  getAbsolutePath: (path: string) => string;
  addBasePath: (url: string) => string;
  packageVerificationKeyId?: string;
  canAddIntegration?: boolean;
}

interface ApplyGroupingResult {
  collectionCards: IntegrationCardItem[];
  ungroupedItems: Array<PackageListItem | CustomIntegration>;
}

const isEprPackage = (item: PackageListItem | CustomIntegration): item is PackageListItem =>
  item.type !== 'ui_link';

export const applyGrouping = ({
  items,
  getHref,
  getAbsolutePath,
  addBasePath,
  packageVerificationKeyId,
  canAddIntegration,
}: ApplyGroupingParams): ApplyGroupingResult => {
  const eprPackages = items.filter(isEprPackage);
  const { groups, ungrouped } = groupIntegrations(eprPackages);
  // Custom integrations (UI links) are never grouped. Keep the input order.
  const ungroupedEpr = new Set<PackageListItem | CustomIntegration>(ungrouped);
  const ungroupedItems = items.filter((item) => !isEprPackage(item) || ungroupedEpr.has(item));

  const collectionCards: IntegrationCardItem[] = [];

  for (const {
    id: groupId,
    group: groupConfig,
    packages: representativeItems,
    namedPackage,
  } of groups) {
    const memberCards = representativeItems.map((item) => ({
      ...mapToCard({
        getAbsolutePath,
        getHref,
        item,
        addBasePath,
        packageVerificationKeyId,
        canAddIntegration,
      }),
      fromCollection: { groupId, title: groupConfig.title },
    }));

    const anyInstalled = representativeItems.some(
      (m) => m.installationInfo?.install_status === installationStatuses.Installed
    );

    const searchableContent = representativeItems
      .flatMap((m) => [m.name, m.title, m.description ?? ''])
      .join(' ');

    const categories = [
      ...new Set(representativeItems.flatMap((m) => (m.categories ?? []) as string[])),
    ];

    // Groups without their own icon use the icon of the member named after the group (the ECS
    // package). The card's name and version resolve the icon path, so the version must match it.
    const iconMember =
      groupConfig.icons.length || !namedPackage?.icons?.length ? undefined : namedPackage;

    const collectionCard: IntegrationCardItem = {
      id: `collection:${groupId}`,
      name: groupId,
      title: groupConfig.title,
      description: groupConfig.description,
      icons: iconMember?.icons ?? groupConfig.icons,
      // Point to the browse page: the collection detail route has been removed and both browse
      // pages override onCardClick to open the flyout. This URL acts as a safe fallback.
      url: getHref('integrations_all'),
      integration: '',
      version: iconMember?.version ?? '',
      categories,
      isCollectionCard: true,
      groupMembers: memberCards,
      installStatus: anyInstalled ? installationStatuses.Installed : undefined,
      release: undefined,
      fromIntegrations: undefined,
      isDeprecated: false,
      isUnverified: false,
      isUpdateAvailable: false,
      isReauthorizationRequired: false,
      searchableContent,
    };

    collectionCards.push(collectionCard);
  }

  return { collectionCards, ungroupedItems };
};
