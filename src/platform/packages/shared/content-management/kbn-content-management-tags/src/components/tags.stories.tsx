/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  EuiButtonEmpty,
  EuiDescriptionList,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { ContentManagementTagsProvider } from '../services';
import type { Tag } from '../types';
import { TagList } from './tag_list';
import { TagListComponent } from './tag_list.component';

const MOCK_TAGS: Tag[] = [
  { id: 'urgent', name: 'Urgent', description: 'High priority', color: '#BD271E', managed: false },
  {
    id: 'in-progress',
    name: 'In progress',
    description: 'Work in progress',
    color: '#3498DB',
    managed: false,
  },
  {
    id: 'approved',
    name: 'Approved',
    description: 'Approved for release',
    color: '#4CAF50',
    managed: false,
  },
  {
    id: 'compliance',
    name: 'Compliance',
    description: 'Compliance related',
    color: '#6F42C1',
    managed: true,
  },
];

const TAG_IDS = ['urgent', 'in-progress', 'approved', 'compliance'];
const getTagList = (): Tag[] => MOCK_TAGS;

const meta: Meta = {
  title: 'Content Management/Tags',
  parameters: { layout: 'padded' },
};

export default meta;

interface TagFilter {
  include: Tag[];
  exclude: Tag[];
}

const EMPTY_FILTER: TagFilter = { include: [], exclude: [] };

const withoutTag = (tags: Tag[], tag: Tag): Tag[] => tags.filter(({ id }) => id !== tag.id);

const toggleTag = (tags: Tag[], tag: Tag): Tag[] =>
  tags.some(({ id }) => id === tag.id) ? withoutTag(tags, tag) : [...tags, tag];

const FilteredTags = ({ tags }: { tags: Tag[] }) =>
  tags.length > 0 ? <TagListComponent tags={tags} /> : <EuiText size="s">None</EuiText>;

const TagsStory = () => {
  const [filter, setFilter] = useState<TagFilter>(EMPTY_FILTER);

  const onTagClick = useCallback((tag: Tag, withModifierKey: boolean) => {
    setFilter(({ include, exclude }) =>
      withModifierKey
        ? { include: withoutTag(include, tag), exclude: toggleTag(exclude, tag) }
        : { include: toggleTag(include, tag), exclude: withoutTag(exclude, tag) }
    );
  }, []);

  return (
    <ContentManagementTagsProvider getTagList={getTagList}>
      <EuiText size="s" color="subdued">
        <p>Click a tag to include it. Cmd/Ctrl-click to exclude it.</p>
      </EuiText>
      <EuiSpacer size="s" />
      <TagList tagIds={TAG_IDS} onClick={onTagClick} />
      <EuiSpacer size="m" />
      <EuiPanel hasBorder paddingSize="m">
        <EuiTitle size="xxs">
          <h2>Active filter</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiDescriptionList
          type="column"
          compressed
          listItems={[
            { title: 'Include', description: <FilteredTags tags={filter.include} /> },
            { title: 'Exclude', description: <FilteredTags tags={filter.exclude} /> },
          ]}
        />
        <EuiSpacer size="s" />
        <EuiButtonEmpty
          size="xs"
          flush="left"
          onClick={() => setFilter(EMPTY_FILTER)}
          isDisabled={filter.include.length === 0 && filter.exclude.length === 0}
        >
          Clear filter
        </EuiButtonEmpty>
      </EuiPanel>
    </ContentManagementTagsProvider>
  );
};

export const Tags: StoryObj = {
  render: () => <TagsStory />,
};
