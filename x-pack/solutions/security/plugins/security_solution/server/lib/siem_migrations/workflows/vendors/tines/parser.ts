/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TinesStoryExport } from '../../../../../../common/siem_migrations/model/vendor/workflows/tines.gen';

const RESOURCE_NAME_PATTERN = /\bRESOURCE\.([A-Za-z0-9_-]+)/g;
const SKIPPED_KEYS = new Set(['diagram_layout', 'secret', 'password', 'token']);

type TinesJson =
  | string
  | number
  | boolean
  | null
  | readonly TinesJson[]
  | { readonly [key: string]: TinesJson };

export interface TinesParsedPageField {
  readonly name: string;
  readonly type?: string;
  readonly required?: boolean;
  readonly guid?: string;
  readonly description?: string | null;
  readonly content?: string | null;
  readonly ranking?: number;
  readonly container_guid?: string;
  readonly width?: string;
  readonly width_type?: string;
  readonly width_fixed_px?: number | null;
  readonly default_value?: TinesJson;
  readonly validation_pattern?: string | null;
  readonly validation_error_message?: string | null;
  readonly max_characters?: number | null;
  readonly style?: string | null;
  readonly multi_select?: boolean;
  readonly options?: readonly string[];
  readonly [key: string]: TinesJson | undefined;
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

export interface TinesCollectedStories {
  readonly success: true;
  readonly stories: readonly TinesStoryExport[];
}

export interface TinesCollectedResources {
  readonly resources: readonly TinesParsedResource[];
}

export interface TinesCollectedPages {
  readonly pages: readonly TinesParsedPage[];
}

export type TinesCollectStoriesResult = TinesCollectedStories | { readonly success: false };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readProperty = (story: TinesStoryExport, key: string): unknown => {
  const record: Record<string, unknown> = {};
  for (const [entryKey, entryValue] of Object.entries(story)) {
    record[entryKey] = entryValue;
  }
  return record[key];
};

const readSubStories = (story: TinesStoryExport): unknown[] | undefined => {
  const value = readProperty(story, 'send_to_stories');
  if (value == null) {
    return [];
  }
  return Array.isArray(value) ? value : undefined;
};

const isJson = (value: unknown): value is TinesJson => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (Array.isArray(value)) {
    return value.every(isJson);
  }
  if (!isRecord(value)) {
    return false;
  }
  return Object.values(value).every(isJson);
};

const readFields = (value: unknown): TinesParsedPageField[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((field) => {
    if (!isRecord(field)) {
      return [];
    }

    const parsed: { [key: string]: TinesJson | undefined } = {};
    for (const [key, child] of Object.entries(field)) {
      if (isJson(child)) {
        parsed[key] = child;
      }
    }
    if (typeof parsed.name !== 'string' || parsed.name.length === 0) {
      return [];
    }

    return [parsed as TinesParsedPageField];
  });
};

const toParsedPage = (
  story: TinesStoryExport,
  container: Record<string, unknown>
): TinesParsedPage => {
  const storyGuid = story.guid;
  return {
    storyName: story.name,
    ...(typeof storyGuid === 'string' && storyGuid.length > 0 ? { storyGuid } : {}),
    ...(typeof container.name === 'string' ? { name: container.name } : {}),
    fields: readFields(container.fields),
  };
};

const readPages = (story: TinesStoryExport): TinesParsedPage[] => {
  const containers: unknown[] = [];
  const form = readProperty(story, 'form');
  if (isRecord(form)) {
    containers.push(form);
  }
  for (const key of ['forms', 'pages'] as const) {
    const value = readProperty(story, key);
    if (Array.isArray(value)) {
      containers.push(...value);
    }
  }

  return containers.filter(isRecord).map((container) => toParsedPage(story, container));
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

const collectStoryList = (input: unknown): TinesStoryExport[] | undefined => {
  const parsed = TinesStoryExport.safeParse(input);
  if (!parsed.success) {
    return undefined;
  }

  const story = parsed.data;
  const subStories = readSubStories(story);
  if (subStories == null) {
    return undefined;
  }

  const stories: TinesStoryExport[] = [story];
  for (const subStory of subStories) {
    const childStories = collectStoryList(subStory);
    if (childStories == null) {
      return undefined;
    }
    stories.push(...childStories);
  }

  return stories;
};

/** Validates a Tines story export and returns the parent plus its embedded sub-stories. */
export const collectStories = (input: unknown): TinesCollectStoriesResult => {
  const stories = collectStoryList(input);
  if (stories == null) {
    return { success: false };
  }

  return { success: true, stories };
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
