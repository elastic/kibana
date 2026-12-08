/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationStart } from '@kbn/core/public';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import type { AggregateQuery, TimeRange } from '@kbn/es-query';
import { getEsqlDiscoverParams } from '@kbn/esql-controls-utils';
import { i18n } from '@kbn/i18n';
import {
  apiIsOfType,
  apiPublishesEsql,
  getTitle,
  type EmbeddableApiContext,
  type HasParentApi,
  type HasType,
  type PublishesEsql,
  type PublishesTitle,
} from '@kbn/presentation-publishing';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { UiActionsActionDefinition } from '@kbn/ui-actions-plugin/public';
import type { SerializableRecord } from '@kbn/utility-types';
import { CUSTOM_CONTENT_EMBEDDABLE_TYPE } from '@kbn/custom-content-common';
import { map } from 'rxjs';
import { OPEN_IN_DISCOVER_ACTION_ID } from '../../common/constants';
import type { CustomContentApi } from '../custom_content_embeddable';

type DiscoverParams = SerializableRecord & {
  query: AggregateQuery;
  timeRange?: TimeRange;
  esqlControls?: SerializableRecord;
  esqlApproximation: boolean;
  tab: { id: 'new'; label?: string };
};

type ExplorableApi = HasType &
  PublishesEsql &
  Pick<CustomContentApi, 'getFetchContext'> &
  Partial<PublishesTitle & HasParentApi>;

const isExplorableApi = (api: unknown): api is ExplorableApi =>
  apiIsOfType(api, CUSTOM_CONTENT_EMBEDDABLE_TYPE) &&
  apiPublishesEsql(api) &&
  typeof (api as Partial<ExplorableApi>).getFetchContext === 'function';

// Discover opens one query, so, as Lens does for charts with several data layers, a panel with
// several queries is not offered it.
const getOnlyQuery = (api: unknown): string | undefined => {
  if (!isExplorableApi(api)) return;
  const queries = api.esql$.getValue();
  return queries.length === 1 ? queries[0].esql : undefined;
};

const getDiscoverParams = (api: unknown): DiscoverParams | undefined => {
  const esql = getOnlyQuery(api);
  if (!esql || !isExplorableApi(api)) return;
  const { filters, query, timeRange, isApproximate } = api.getFetchContext();
  const title = getTitle(api);

  return {
    ...getEsqlDiscoverParams({ esql, query, filters, parentApi: api.parentApi }),
    timeRange,
    esqlApproximation: Boolean(isApproximate),
    // A new tab, so the user's open Discover tabs are kept.
    tab: { id: 'new', ...(title ? { label: title } : {}) },
  };
};

export const getOpenInDiscoverAction = (
  { capabilities }: ApplicationStart,
  share: SharePluginStart
): UiActionsActionDefinition<EmbeddableApiContext> => {
  const locator = share.url.locators.get<DiscoverParams>(DISCOVER_APP_LOCATOR);
  const canOpenDiscover = Boolean(
    capabilities.navLinks?.discover && capabilities.discover_v2?.show
  );

  return {
    id: OPEN_IN_DISCOVER_ACTION_ID,
    type: OPEN_IN_DISCOVER_ACTION_ID,
    order: 20, // right before Inspect, as in Lens
    getIconType: () => 'productDiscover',
    getDisplayName: () =>
      i18n.translate('xpack.customContent.openInDiscover.displayName', {
        defaultMessage: 'Explore in Discover',
      }),
    couldBecomeCompatible: ({ embeddable }) => isExplorableApi(embeddable),
    getCompatibilityChangesSubject: ({ embeddable }) =>
      isExplorableApi(embeddable) ? embeddable.esql$.pipe(map(() => undefined)) : undefined,
    isCompatible: async ({ embeddable }) =>
      Boolean(locator && canOpenDiscover && getOnlyQuery(embeddable)),
    getHref: async ({ embeddable }) => {
      const params = getDiscoverParams(embeddable);
      return params && locator?.getRedirectUrl(params);
    },
    execute: async ({ embeddable }) => {
      const params = getDiscoverParams(embeddable);
      if (params) await locator?.navigate(params);
    },
  };
};
