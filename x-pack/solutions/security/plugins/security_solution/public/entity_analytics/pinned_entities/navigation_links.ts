/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { map } from 'rxjs';
import { i18n } from '@kbn/i18n';
import type { ApplicationStart } from '@kbn/core/public';
import type { ProjectNavigationLinks } from '@kbn/core-chrome-browser';
import { securityLink } from '@kbn/security-solution-navigation/links';
import {
  APP_UI_ID,
  ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH,
  SecurityPageName,
} from '../../../common/constants';
import { EntityIconByType } from '../components/entity_store/entity_icon_by_type';
import {
  activePinnedEntities$,
  getActivePinnedEntities,
} from '../prototype/pinned_entities_by_version';

const ENTITIES_LIST_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.navigation.pinnedEntitiesTitle',
  { defaultMessage: 'Pinned entities' }
);

const EMPTY_MESSAGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.navigation.pinnedEntitiesEmpty',
  { defaultMessage: 'Pin entities from the table to keep them here' }
);

const getUnpinLabel = (name: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.navigation.unpinEntity', {
    defaultMessage: 'Unpin {name}',
    values: { name },
  });

/** Lists pinned entities in the Entity analytics side panel; each opens in the Risk landscape. */
export const getPinnedEntitiesNavigationLinks = (
  application: ApplicationStart
): ProjectNavigationLinks => ({
  id: 'entityAnalyticsPinnedEntities',
  target: securityLink(SecurityPageName.entityAnalyticsHomePage),
  lists: [
    {
      id: 'pinnedEntities',
      title: ENTITIES_LIST_TITLE,
      emptyState: { iconType: 'pin', message: EMPTY_MESSAGE },
      items$: activePinnedEntities$.pipe(
        map((entities) =>
          entities.map(({ id, name, type }) => ({
            id,
            label: name,
            iconType: EntityIconByType[type],
            href: application.getUrlForApp(APP_UI_ID, {
              path: `${ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH}?entityId=${encodeURIComponent(id)}`,
            }),
            action: {
              iconType: 'cross',
              label: getUnpinLabel(name),
              onClick: () => getActivePinnedEntities().unpin(id),
            },
          }))
        )
      ),
    },
  ],
});
