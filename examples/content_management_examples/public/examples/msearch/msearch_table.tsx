/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo } from 'react';
import { EuiPageHeader, EuiSpacer } from '@elastic/eui';
import {
  ContentList,
  ContentListEmptyState,
  ContentListFooter,
  ContentListTable,
  ContentListToolbar,
  type ContentListItem,
} from '@kbn/content-list';
import {
  ContentListClientProvider,
  createTagsService,
  type TableListViewFindItemsFn,
} from '@kbn/content-list-provider-client';
import { useContentClient } from '@kbn/content-management-plugin/public';
import type { UserContentCommonSchema } from '@kbn/content-management-table-list-view-common';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { SavedObjectsTaggingApi } from '@kbn/saved-objects-tagging-oss-plugin/public';

const { Column } = ContentListTable;
const headingId = 'cm-msearch-table-heading';

const title = i18n.translate('examples.contentManagementExamples.msearch.title', {
  defaultMessage: 'MSearch Demo',
});

const labels = {
  entity: i18n.translate('examples.contentManagementExamples.msearch.entityLabel', {
    defaultMessage: 'content item',
  }),
  entityPlural: i18n.translate('examples.contentManagementExamples.msearch.entityPluralLabel', {
    defaultMessage: 'content items',
  }),
};

const features = { urlSync: false };

const onTitleClick = ({ title: itemTitle, id }: ContentListItem) => {
  alert(
    i18n.translate('examples.contentManagementExamples.msearch.itemClickDescription', {
      defaultMessage: 'Clicked item {title} ({id})',
      values: { title: itemTitle, id },
    })
  );
};

export const MSearchTable = ({
  core,
  taggingApi,
}: {
  core: CoreStart;
  taggingApi?: SavedObjectsTaggingApi;
}) => {
  const contentClient = useContentClient();
  const services = useMemo(() => ({ tags: createTagsService(taggingApi?.ui) }), [taggingApi]);

  const findItems = useCallback<TableListViewFindItemsFn>(
    async (searchQuery, { listingLimit, references, referencesToExclude } = {}) => {
      // TODO: needs to have logic of extracting common schema from an unknown mSearch hit: hits.map(hit => cm.convertToCommonSchema(hit))
      // for now we just assume that mSearch hit satisfies UserContentCommonSchema
      const { hits, pagination } = await contentClient.mSearch<UserContentCommonSchema>({
        query: {
          text: searchQuery,
          limit: listingLimit,
          tags: {
            included: references?.map(({ id }) => id),
            excluded: referencesToExclude?.map(({ id }) => id),
          },
        },
        contentTypes: [
          { contentTypeId: 'map' },
          { contentTypeId: 'visualization' },
          { contentTypeId: 'lens' },
          { contentTypeId: 'search' },
          { contentTypeId: 'index-pattern' },
          { contentTypeId: 'event-annotation-group' },
        ], // TODO: improve types to not require objects here?
      });

      return { hits, total: pagination.total };
    },
    [contentClient]
  );

  return (
    <ContentListClientProvider
      id="cm-msearch-table"
      core={core}
      findItems={findItems}
      labels={labels}
      features={features}
      services={services}
      isReadOnly
    >
      <section aria-labelledby={headingId}>
        <EuiPageHeader pageTitle={<span id={headingId}>{title}</span>} />
        <EuiSpacer size="m" />
        <ContentList
          emptyState={
            <ContentListEmptyState
              title={i18n.translate('examples.contentManagementExamples.msearch.emptyTitle', {
                defaultMessage: 'No data found',
              })}
              body={i18n.translate('examples.contentManagementExamples.msearch.emptyDescription', {
                defaultMessage: 'Try to install some sample data first.',
              })}
            />
          }
        >
          <ContentListToolbar />
          <ContentListTable title={title}>
            <Column.Name showDescription showTags onClick={onTitleClick} />
            <Column.UpdatedAt />
          </ContentListTable>
          <ContentListFooter />
        </ContentList>
      </section>
    </ContentListClientProvider>
  );
};
