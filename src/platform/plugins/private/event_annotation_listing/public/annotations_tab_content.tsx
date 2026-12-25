/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect } from 'react';
import type { CoreSetup } from '@kbn/core/public';
import type { TableListTabParentProps } from '@kbn/content-management-tabbed-table-list-view';
import { Storage } from '@kbn/kibana-utils-browser';
import {
  EventAnnotationListingPage,
  type EventAnnotationListingPageServices,
} from './components/annotation_listing_page';
import { ANNOTATION_LANDING_PAGE_TEST_SUBJECT } from './constants';
import type { EventAnnotationListingStartDependencies } from './plugin';

const VisualizeLibraryTestSubject = ({
  setPageDataTestSubject,
}: Pick<TableListTabParentProps, 'setPageDataTestSubject'>) => {
  useEffect(() => {
    setPageDataTestSubject(ANNOTATION_LANDING_PAGE_TEST_SUBJECT);
  }, [setPageDataTestSubject]);

  return null;
};

export const loadAnnotationsTabContent = async (
  core: CoreSetup<EventAnnotationListingStartDependencies>,
  legacyProps?: Pick<TableListTabParentProps, 'onFetchSuccess' | 'setPageDataTestSubject'>
): Promise<React.ReactElement> => {
  const [coreStart, pluginsStart] = await core.getStartServices();
  const eventAnnotationService = await pluginsStart.eventAnnotation.getService();
  const ids = await pluginsStart.dataViews.getIds();
  const dataViews = await Promise.all(ids.map((id) => pluginsStart.dataViews.get(id)));

  const services: EventAnnotationListingPageServices = {
    core: coreStart,
    LensEmbeddableComponent: pluginsStart.lens.EmbeddableComponent,
    embeddable: pluginsStart.embeddable,
    savedObjectsTagging: pluginsStart.savedObjectsTagging,
    eventAnnotationService,
    dataViews,
    createDataView: pluginsStart.dataViews.create.bind(pluginsStart.dataViews),
    sessionService: pluginsStart.data.search.session,
    queryInputServices: {
      http: coreStart.http,
      docLinks: coreStart.docLinks,
      notifications: coreStart.notifications,
      uiSettings: coreStart.uiSettings,
      dataViews: pluginsStart.dataViews,
      kql: pluginsStart.kql,
      data: pluginsStart.data,
      storage: new Storage(localStorage),
    },
  };

  return (
    <>
      {legacyProps && (
        <VisualizeLibraryTestSubject setPageDataTestSubject={legacyProps.setPageDataTestSubject} />
      )}
      <EventAnnotationListingPage
        services={services}
        onFetchSuccess={legacyProps?.onFetchSuccess}
      />
    </>
  );
};
