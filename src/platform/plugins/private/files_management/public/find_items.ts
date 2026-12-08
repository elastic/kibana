/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FileJSON } from '@kbn/files-plugin/common';
import type { UserContentCommonSchema } from '@kbn/content-management-table-list-view-common';
import type { ContentListItem } from '@kbn/content-list-provider';
import type { TableListViewFindItemsFn } from '@kbn/content-list-provider-client';
import type { AppContext } from './types';

/**
 * Content List flattens `attributes`, exposing `size` for sorting and keeping the original `file` for the flyout.
 */
export type FileUserContent = Omit<UserContentCommonSchema, 'attributes'> & {
  attributes: {
    title: string;
    size: FileJSON['size'];
    file: FileJSON;
  };
};

export type FileListItem = ContentListItem<{ size?: FileJSON['size']; file?: FileJSON }>;

const getDisplayName = ({ name, extension }: FileJSON): string =>
  extension ? `${name}.${extension}` : name;

const naivelyFuzzify = (query: string): string => (query.includes('*') ? query : `*${query}*`);

const toFileUserContent = (file: FileJSON): FileUserContent => ({
  id: file.id,
  updatedAt: file.updated,
  references: [],
  type: 'file',
  attributes: {
    title: getDisplayName(file),
    size: file.size,
    file,
  },
});

type FindItemsDeps = Pick<AppContext, 'filesClient' | 'getAllFindKindDefinitions'>;

export type FindFileItemsFn = (
  ...args: Parameters<TableListViewFindItemsFn>
) => Promise<{ hits: FileUserContent[]; total: number }>;

export const createFindItems =
  ({ filesClient, getAllFindKindDefinitions }: FindItemsDeps): FindFileItemsFn =>
  async (searchQuery, options) => {
    const kindToExclude = getAllFindKindDefinitions()
      .filter(({ managementUiActions }) => managementUiActions?.list?.enabled === false)
      .map(({ id }) => id);

    const { files, total } = await filesClient.find({
      name: searchQuery ? naivelyFuzzify(searchQuery) : undefined,
      kindToExclude,
      perPage: options?.listingLimit,
    });

    return { hits: files.map(toFileUserContent), total };
  };
