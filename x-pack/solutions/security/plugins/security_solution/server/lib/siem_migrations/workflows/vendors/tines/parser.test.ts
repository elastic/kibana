/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { collectPages, collectResourceNames, collectStories } from './parser';

const agent = (name: string, options?: Record<string, unknown>) => ({
  type: 'Agents::HTTPRequestAgent',
  name,
  guid: `${name}-guid`,
  ...(options != null ? { options } : {}),
});

const alertTestingStory = {
  schema_version: 3,
  name: 'Alert Testing',
  description: 'Redacted story. {{.RESOURCE.from_description}} is not an action option.',
  guid: 'parent-guid',
  agents: [
    agent('Create alert', {
      url: '{{.RESOURCE.the_hive_url}}/api/alert',
      payload: { full: '{{ .RESOURCE.test_template }}', modern: '<<RESOURCE.test_template>>' },
      headers: { Authorization: 'Bearer {{ .CREDENTIAL.the_hive_api_key }}' },
      secret: '{{.RESOURCE.hidden_secret}}',
      diagram_layout: '{{.RESOURCE.hidden_layout}}',
    }),
    {
      type: 'Agents::SendToStoryAgent',
      name: 'Query MISP',
      guid: 'send-to-story-guid',
      options: { story: '{{ .STORY.example.misp_query }}' },
    },
  ],
  links: [{ source: 1, receiver: 0 }],
  send_to_story_enabled: false,
  diagram_layout: '{"RESOURCE.ignored":true}',
  send_to_stories: [
    {
      name: 'MISP query',
      description: null,
      guid: 'child-guid',
      agents: [
        agent('Search attribute', {
          url: '{{ .RESOURCE.misp_url }}/attributes/restSearch',
          headers: { Authorization: '{{ .CREDENTIAL.misp_api }}' },
        }),
      ],
      send_to_story_enabled: true,
      form: {
        name: 'Search attribute',
        description: '',
        fields: [
          {
            name: 'value',
            description: 'Attribute value',
            required: true,
            type: 'SHORT_TEXT',
          },
        ],
      },
    },
  ],
  form: {
    name: 'Alert Testing Form',
    description: '',
    fields: [],
  },
};

describe('Tines parser', () => {
  it('returns the parent, the embedded sub-story, resources, and forms', () => {
    const collected = collectStories(alertTestingStory);

    expect(collected).toEqual({
      success: true,
      stories: [
        expect.objectContaining({
          name: 'Alert Testing',
          guid: 'parent-guid',
          send_to_stories: [expect.objectContaining({ name: 'MISP query' })],
          form: expect.objectContaining({ name: 'Alert Testing Form' }),
        }),
        expect.objectContaining({
          name: 'MISP query',
          guid: 'child-guid',
          form: expect.objectContaining({ name: 'Search attribute' }),
        }),
      ],
    });
    if (!collected.success) {
      return;
    }

    expect(collectResourceNames(collected.stories)).toEqual({
      resources: [{ name: 'misp_url' }, { name: 'test_template' }, { name: 'the_hive_url' }],
    });
    expect(collectPages(collected.stories)).toEqual({
      pages: [
        {
          storyName: 'Alert Testing',
          storyGuid: 'parent-guid',
          name: 'Alert Testing Form',
          fields: [],
        },
        {
          storyName: 'MISP query',
          storyGuid: 'child-guid',
          name: 'Search attribute',
          fields: [
            {
              name: 'value',
              description: 'Attribute value',
              required: true,
              type: 'SHORT_TEXT',
            },
          ],
        },
      ],
    });
  });

  it('returns one story when nothing is embedded and no resources or forms are present', () => {
    const collected = collectStories({
      name: 'Plain story',
      agents: [agent('Receive events')],
    });

    expect(collected).toEqual({
      success: true,
      stories: [expect.objectContaining({ name: 'Plain story' })],
    });
    if (!collected.success) {
      return;
    }
    expect(collectResourceNames(collected.stories)).toEqual({ resources: [] });
    expect(collectPages(collected.stories)).toEqual({ pages: [] });
  });

  it('returns resource names when the story has no sub-story', () => {
    const collected = collectStories({
      name: 'Resource story',
      agents: [agent('Call service', { url: '<<RESOURCE.service_url>>' })],
    });

    expect(collected).toEqual({
      success: true,
      stories: [expect.objectContaining({ name: 'Resource story' })],
    });
    if (!collected.success) {
      return;
    }
    expect(collectResourceNames(collected.stories)).toEqual({
      resources: [{ name: 'service_url' }],
    });
    expect(collectPages(collected.stories)).toEqual({ pages: [] });
  });

  it('keeps a group inside the parent story', () => {
    const result = collectStories({
      name: 'Grouped story',
      agents: [
        {
          type: 'Agents::GroupAgent',
          name: 'Group',
          guid: 'group-guid',
          options: {
            agents: [{ type: 'Agents::WebhookAgent', name: 'Inner', guid: 'inner-guid' }],
          },
        },
      ],
    });

    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.stories).toHaveLength(1);
    expect(result.stories[0]?.name).toBe('Grouped story');
  });

  it('walks nested sub-stories depth-first', () => {
    const result = collectStories({
      name: 'Parent',
      guid: 'parent',
      agents: [agent('Start')],
      send_to_stories: [
        {
          name: 'Child',
          guid: 'child',
          agents: [agent('Continue')],
          send_to_stories: [
            {
              name: 'Grandchild',
              guid: 'grandchild',
              agents: [agent('Finish', { url: '{{.RESOURCE.nested_url}}' })],
            },
          ],
        },
      ],
    });

    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.stories.map((story) => story.name)).toEqual(['Parent', 'Child', 'Grandchild']);
    expect(collectResourceNames(result.stories)).toEqual({
      resources: [{ name: 'nested_url' }],
    });
  });

  it('reads forms and pages arrays', () => {
    const result = collectStories({
      name: 'Paged story',
      guid: 'paged-guid',
      agents: [agent('Show page')],
      forms: [
        {
          name: 'Legacy form',
          fields: [{ name: 'note', type: 'LONG_TEXT', required: false }],
        },
      ],
      pages: [
        {
          name: 'Intake',
          fields: [{ name: 'file', type: 'FILE', required: true }],
        },
      ],
    });

    expect(result).toEqual({
      success: true,
      stories: [expect.objectContaining({ name: 'Paged story' })],
    });
    if (!result.success) {
      return;
    }
    expect(collectResourceNames(result.stories)).toEqual({ resources: [] });
    expect(collectPages(result.stories)).toEqual({
      pages: [
        {
          storyName: 'Paged story',
          storyGuid: 'paged-guid',
          name: 'Legacy form',
          fields: [{ name: 'note', type: 'LONG_TEXT', required: false }],
        },
        {
          storyName: 'Paged story',
          storyGuid: 'paged-guid',
          name: 'Intake',
          fields: [{ name: 'file', type: 'FILE', required: true }],
        },
      ],
    });
  });

  it('returns every property of a page field', () => {
    const result = collectStories({
      name: 'My pages story',
      guid: 'story-guid',
      agents: [agent('Offboarding Request Form')],
      pages: [
        {
          visibility: 'tenant',
          fields: [
            {
              guid: 'heading-guid',
              name: 'Heading',
              description: '',
              type: 'TITLE',
              ranking: 0,
              container_guid: 'container-guid',
              width: 'FULL',
              width_type: 'FLEX_WIDTH',
              width_fixed_px: 0,
              content: 'Employee Offboarding',
            },
            {
              guid: 'email-guid',
              name: 'Email',
              description: '',
              type: 'EMAIL',
              ranking: 0,
              container_guid: 'email-container',
              width: 'FULL',
              width_type: 'FLEX_WIDTH',
              width_fixed_px: 0,
              required: true,
              default_value: null,
              validation_pattern: null,
              validation_error_message: null,
            },
            {
              name: 'Reported By',
              type: 'SHORT_TEXT',
              required: true,
              multi_select: false,
              options: ['Option 1', 'Option 2'],
              max_characters: null,
              ranking: 1073741824,
            },
            {
              name: 'Submit',
              type: 'BUTTON',
              content: 'Start Offboarding',
              style: 'primary',
              default_value: null,
            },
            { type: 'SHORT_TEXT' },
          ],
        },
      ],
    });

    expect(result).toEqual({
      success: true,
      stories: [expect.objectContaining({ name: 'My pages story' })],
    });
    if (!result.success) {
      return;
    }
    expect(collectResourceNames(result.stories)).toEqual({ resources: [] });
    expect(collectPages(result.stories)).toEqual({
      pages: [
        {
          storyName: 'My pages story',
          storyGuid: 'story-guid',
          fields: [
            {
              guid: 'heading-guid',
              name: 'Heading',
              description: '',
              type: 'TITLE',
              ranking: 0,
              container_guid: 'container-guid',
              width: 'FULL',
              width_type: 'FLEX_WIDTH',
              width_fixed_px: 0,
              content: 'Employee Offboarding',
            },
            {
              guid: 'email-guid',
              name: 'Email',
              description: '',
              type: 'EMAIL',
              ranking: 0,
              container_guid: 'email-container',
              width: 'FULL',
              width_type: 'FLEX_WIDTH',
              width_fixed_px: 0,
              required: true,
              default_value: null,
              validation_pattern: null,
              validation_error_message: null,
            },
            {
              name: 'Reported By',
              type: 'SHORT_TEXT',
              required: true,
              multi_select: false,
              options: ['Option 1', 'Option 2'],
              max_characters: null,
              ranking: 1073741824,
            },
            {
              name: 'Submit',
              type: 'BUTTON',
              content: 'Start Offboarding',
              style: 'primary',
              default_value: null,
            },
          ],
        },
      ],
    });
  });

  it('rejects a story without agents and returns nothing to store', () => {
    expect(collectStories({ name: 'Broken' })).toEqual({ success: false });
  });

  it('rejects the upload when an embedded sub-story is invalid', () => {
    const result = collectStories({
      name: 'Parent',
      agents: [agent('Start')],
      send_to_stories: [{ name: 'Broken child' }],
    });

    expect(result).toEqual({ success: false });
  });
});
