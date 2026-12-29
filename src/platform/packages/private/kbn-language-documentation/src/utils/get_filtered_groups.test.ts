/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { getFilteredGroups } from './get_filtered_groups';

describe('getFilteredGroups', () => {
  const groups = [
    {
      label: 'Section one',
      description: 'Section 1 description',
      items: [],
    },
    {
      label: 'Section two',
      items: [
        {
          label: 'Section two item 1 blah blah',
          description: {
            markdownContent: `## Section two item 1 description `,
          },
        },
        {
          label: 'Section two item 2',
          description: {
            markdownContent: `## Section two item 2 description `,
          },
        },
      ],
    },
    {
      label: 'Section three ',
      items: [
        {
          label: 'Section three  item 1',
          description: {
            markdownContent: `## Section three  item 1 description `,
          },
        },
      ],
    },
  ];

  test('returns the groups unchanged when the search text is empty', () => {
    expect(getFilteredGroups(' ', false, groups)).toBe(groups);
  });

  test('returns the groups whose items match the search text, ignoring case', () => {
    expect(getFilteredGroups('tWo', false, groups)).toStrictEqual([groups[1]]);
  });

  test('keeps a group that only matches by its label, without its items', () => {
    expect(getFilteredGroups('one', false, groups)).toStrictEqual([groups[0]]);
  });

  test('searches the item descriptions only when allowed', () => {
    expect(getFilteredGroups('item 2 description', false, groups)).toStrictEqual([]);
    expect(getFilteredGroups('item 2 description', true, groups)).toStrictEqual([
      { ...groups[1], items: [groups[1].items[1]] },
    ]);
  });

  test('ranks items and groups that match on label before those that match on description', () => {
    const documentation = [
      {
        label: 'Section one',
        items: [
          {
            label: 'Section one item',
            description: { markdownContent: 'Values' },
          },
        ],
      },
      {
        label: 'Section two',
        items: [
          {
            label: 'Section two item 1',
            description: { markdownContent: 'Values' },
          },
          {
            label: 'Values',
            description: { markdownContent: 'Section two item 2 description' },
          },
        ],
      },
    ];

    expect(getFilteredGroups('Values', true, documentation)).toStrictEqual([
      { ...documentation[1], items: [documentation[1].items[1], documentation[1].items[0]] },
      documentation[0],
    ]);
  });
});
