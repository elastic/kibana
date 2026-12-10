/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** A field with an unexpected type is dropped rather than failing the whole item. */
const tolerant = <T extends z.ZodType>(schema: T) => schema.nullish().catch(undefined);

const RawUserSchema = lazySchema(() => z.looseObject({ login: tolerant(z.string()) }));
const RawRepositorySchema = lazySchema(() => z.looseObject({ full_name: tolerant(z.string()) }));

const RawContentSchema = lazySchema(() =>
  z.looseObject({
    number: tolerant(z.number()),
    title: tolerant(z.string()),
    state: tolerant(z.string()),
    state_reason: tolerant(z.string()),
    draft: tolerant(z.boolean()),
    html_url: tolerant(z.string()),
    repository: tolerant(RawRepositorySchema),
    repository_url: tolerant(z.string()),
    base: tolerant(z.looseObject({ repo: tolerant(RawRepositorySchema) })),
    user: tolerant(RawUserSchema),
    assignees: tolerant(z.array(RawUserSchema)),
    labels: tolerant(z.array(z.union([z.string(), z.looseObject({ name: tolerant(z.string()) })]))),
    milestone: tolerant(z.looseObject({ title: tolerant(z.string()) })),
    created_at: tolerant(z.string()),
    updated_at: tolerant(z.string()),
    closed_at: tolerant(z.string()),
    merged_at: tolerant(z.string()),
  })
);

const RawProjectItemSchema = lazySchema(() =>
  z.looseObject({
    id: tolerant(z.number()),
    content_type: tolerant(z.string()),
    creator: tolerant(RawUserSchema),
    created_at: tolerant(z.string()),
    updated_at: tolerant(z.string()),
    archived_at: tolerant(z.string()),
    content: tolerant(RawContentSchema),
    fields: tolerant(z.array(z.looseObject({}))),
  })
);

type RawContent = z.infer<typeof RawContentSchema>;

/** The issue, pull request or draft issue of a project item, without its body. */
export interface ProjectItemContent {
  number?: number;
  title?: string;
  state?: string;
  state_reason?: string | null;
  draft?: boolean;
  html_url?: string;
  repository?: string;
  user?: string;
  assignees?: string[];
  labels?: string[];
  milestone?: string;
  created_at?: string;
  updated_at?: string;
  closed_at?: string | null;
  merged_at?: string | null;
}

export interface ProjectItem {
  id?: number;
  content_type?: string;
  creator?: string;
  created_at?: string;
  updated_at?: string;
  archived_at?: string | null;
  content?: ProjectItemContent;
  fields?: object[];
}

const REPOSITORY_URL_PATTERN = /\/repos\/([^/]+\/[^/]+)$/;

const withoutUndefined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

/** Issues carry `repository` or `repository_url`; pull requests carry `base.repo`. */
const repositoryOf = ({ repository, repository_url: url, base }: RawContent): string | undefined =>
  repository?.full_name ??
  (url ? REPOSITORY_URL_PATTERN.exec(url)?.[1] : undefined) ??
  base?.repo?.full_name ??
  undefined;

const toContent = (content: RawContent): ProjectItemContent =>
  withoutUndefined({
    number: content.number ?? undefined,
    title: content.title ?? undefined,
    state: content.state ?? undefined,
    state_reason: content.state_reason,
    draft: content.draft ?? undefined,
    html_url: content.html_url ?? undefined,
    repository: repositoryOf(content),
    user: content.user?.login ?? undefined,
    assignees: content.assignees?.flatMap(({ login }) => (login ? [login] : [])),
    labels: content.labels?.flatMap((label) => {
      const name = typeof label === 'string' ? label : label.name;
      return name ? [name] : [];
    }),
    milestone: content.milestone?.title ?? undefined,
    created_at: content.created_at ?? undefined,
    updated_at: content.updated_at ?? undefined,
    closed_at: content.closed_at,
    merged_at: content.merged_at,
  });

/**
 * Keeps what a project item says about its issue, pull request or draft issue, and the field
 * values as GitHub returns them. Bodies, nested user objects and API URLs are left out: they are
 * most of the response and are available through getIssue and pullRequestRead.
 */
export const toProjectItem = (raw: object): ProjectItem => {
  const parsed = RawProjectItemSchema.safeParse(raw);
  if (!parsed.success) {
    return {};
  }
  const { id, content_type: contentType, creator, content, fields } = parsed.data;
  return withoutUndefined({
    id: id ?? undefined,
    content_type: contentType ?? undefined,
    creator: creator?.login ?? undefined,
    created_at: parsed.data.created_at ?? undefined,
    updated_at: parsed.data.updated_at ?? undefined,
    archived_at: parsed.data.archived_at,
    content: content ? toContent(content) : undefined,
    fields: fields ?? undefined,
  });
};
