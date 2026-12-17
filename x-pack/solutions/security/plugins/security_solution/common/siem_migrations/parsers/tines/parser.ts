/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  TinesPage,
  TinesPageField,
  TinesStoryExport,
} from '../../model/vendor/workflows/tines.gen';

const RESOURCE_NAME_PATTERN = /\bRESOURCE\.([A-Za-z0-9_-]+)/g;
const SKIPPED_KEYS = new Set(['diagram_layout', 'secret', 'password', 'token']);

export interface TinesParsedPageField {
  readonly name: string;
  readonly type?: string;
  readonly required?: boolean;
  readonly description?: string | null;
  readonly options?: readonly string[];
}

export interface TinesParsedPage {
  readonly storyName: string;
  readonly storyGuid?: string;
  readonly name?: string;
  readonly fields: readonly TinesParsedPageField[];
}

export interface TinesParsedResource {
  readonly name: string;
}

export interface TinesCollectedResources {
  readonly resources: readonly TinesParsedResource[];
}

export interface TinesCollectedPages {
  readonly pages: readonly TinesParsedPage[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toParsedField = (field: TinesPageField): TinesParsedPageField | undefined => {
  if (field.name.length === 0) {
    return undefined;
  }

  return {
    name: field.name,
    ...(field.type != null ? { type: field.type } : {}),
    ...(field.required != null ? { required: field.required } : {}),
    ...(field.description !== undefined ? { description: field.description } : {}),
    ...(field.options != null ? { options: field.options } : {}),
  };
};

const toParsedPage = (story: TinesStoryExport, container: TinesPage): TinesParsedPage => {
  const storyGuid = story.guid;
  const fields = (container.fields ?? []).flatMap((field) => {
    const parsed = toParsedField(field);
    return parsed == null ? [] : [parsed];
  });

  return {
    storyName: story.name,
    ...(typeof storyGuid === 'string' && storyGuid.length > 0 ? { storyGuid } : {}),
    ...(typeof container.name === 'string' && container.name.length > 0
      ? { name: container.name }
      : {}),
    fields,
  };
};

const readPages = (story: TinesStoryExport): TinesParsedPage[] => {
  const containers = [...(story.form != null ? [story.form] : []), ...(story.pages ?? [])];
  return containers.map((container) => toParsedPage(story, container));
};

const collectResourceNamesFromValue = (value: unknown, names: Set<string>): void => {
  if (typeof value === 'string') {
    const pattern = new RegExp(RESOURCE_NAME_PATTERN);
    let match = pattern.exec(value);
    while (match != null) {
      const name = match[1];
      if (name != null && name.length > 0) {
        names.add(name);
      }
      match = pattern.exec(value);
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectResourceNamesFromValue(item, names);
    }
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    if (!SKIPPED_KEYS.has(key)) {
      collectResourceNamesFromValue(child, names);
    }
  }
};

/** Returns the story and its embedded sub-stories, depth-first, without nested send_to_stories. */
export const collectStories = (story: TinesStoryExport): readonly TinesStoryExport[] => {
  const { send_to_stories: nested = [], ...rest } = story;
  return [rest, ...nested.flatMap(collectStories)];
};

/** Returns the resource names referenced by the stories' agent options. */
export const collectResourceNames = (
  stories: readonly TinesStoryExport[]
): TinesCollectedResources => {
  const names = new Set<string>();
  for (const story of stories) {
    for (const agent of story.agents) {
      collectResourceNamesFromValue(agent.options, names);
    }
  }

  return {
    resources: [...names]
      .sort((left, right) => left.localeCompare(right))
      .map((name) => ({ name })),
  };
};

/** Returns the pages and forms on the stories. */
export const collectPages = (stories: readonly TinesStoryExport[]): TinesCollectedPages => ({
  pages: stories.flatMap(readPages),
});
