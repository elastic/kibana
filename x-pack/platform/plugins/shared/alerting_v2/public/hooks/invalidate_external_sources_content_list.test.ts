/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { contentListKeys, contentListQueryClient } from '@kbn/content-list-provider';
import { EXTERNAL_SOURCES_CONTENT_LIST_ID } from '../constants';
import { invalidateExternalSourcesContentList } from './invalidate_external_sources_content_list';

describe('invalidateExternalSourcesContentList', () => {
  it('invalidates the Content List scope of the external sources list', async () => {
    const invalidateQueries = jest
      .spyOn(contentListQueryClient, 'invalidateQueries')
      .mockResolvedValue(undefined);

    await invalidateExternalSourcesContentList();

    expect(invalidateQueries).toHaveBeenCalledTimes(1);
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: contentListKeys.all(EXTERNAL_SOURCES_CONTENT_LIST_ID),
    });
  });
});
