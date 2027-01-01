/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionDefinition } from '../../connector_spec';
import { RawUserSchema, tolerant, withoutUndefined } from './normalize';
import type { GithubListResponse } from './pagination';
import { paramOfLink } from './pagination';
import { githubRestGet } from './rest';
import type { GetIssueTimelineInput } from './types';
import { GetIssueTimelineInputSchema } from './types';

const RawGitIdentitySchema = lazySchema(() =>
  z.looseObject({ name: tolerant(z.string()), date: tolerant(z.string()) })
);

/**
 * A comment grouped under a `line-commented` or `commit-commented` entry. GitHub puts the
 * timestamp, author, id and URL of those entries here, not on the entry itself.
 */
const RawGroupedCommentSchema = lazySchema(() =>
  z.looseObject({
    id: tolerant(z.number()),
    created_at: tolerant(z.string()),
    user: tolerant(RawUserSchema),
    html_url: tolerant(z.string()),
  })
);

const RawTimelineEventSchema = lazySchema(() =>
  z.looseObject({
    id: tolerant(z.number()),
    event: z.string(),
    created_at: tolerant(z.string()),
    submitted_at: tolerant(z.string()),
    actor: tolerant(RawUserSchema),
    user: tolerant(RawUserSchema),
    assignee: tolerant(RawUserSchema),
    label: tolerant(z.looseObject({ name: tolerant(z.string()) })),
    state_reason: tolerant(z.string()),
    state: tolerant(z.string()),
    author_association: tolerant(z.string()),
    html_url: tolerant(z.string()),
    commit_id: tolerant(z.string()),
    sha: tolerant(z.string()),
    author: tolerant(RawGitIdentitySchema),
    committer: tolerant(RawGitIdentitySchema),
    requested_reviewer: tolerant(RawUserSchema),
    requested_team: tolerant(z.looseObject({ slug: tolerant(z.string()) })),
    rename: tolerant(z.looseObject({ from: tolerant(z.string()), to: tolerant(z.string()) })),
    comments: tolerant(z.array(tolerant(RawGroupedCommentSchema))),
    source: tolerant(
      z.looseObject({
        issue: tolerant(
          z.looseObject({
            number: tolerant(z.number()),
            html_url: tolerant(z.string()),
            repository: tolerant(z.looseObject({ full_name: tolerant(z.string()) })),
            pull_request: tolerant(z.looseObject({})),
          })
        ),
      })
    ),
  })
);

type RawTimelineEvent = z.infer<typeof RawTimelineEventSchema>;

export interface TimelineEvent {
  event: string;
  id?: number;
  createdAt?: string;
  actor?: string;
  assignee?: string;
  label?: string;
  stateReason?: string;
  reviewState?: string;
  requestedReviewer?: string;
  requestedTeam?: string;
  authorAssociation?: string;
  url?: string;
  commitId?: string;
  sha?: string;
  authorName?: string;
  /**
   * Set on `line-commented` and `commit-commented`, which group several comments in one entry.
   * The other fields of such an entry describe its first comment.
   */
  commentCount?: number;
  rename?: { from: string; to: string };
  source?: { repo: string; number: number; isPullRequest: boolean; url: string };
}

export interface TimelinePage {
  events: TimelineEvent[];
  page: number;
  nextPage: number | null;
  /** The page that holds the most recent events, or `null` when GitHub does not report it. */
  lastPage: number | null;
  hasMore: boolean;
}

/** Reads the page number of one relation of a `Link` header, e.g. `rel="last"`. */
const pageOfLink = (link: unknown, rel: string): number | undefined => {
  const value = paramOfLink(link, rel, 'page');
  if (value === undefined) {
    return undefined;
  }
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 ? page : undefined;
};

const toSource = (source: RawTimelineEvent['source']): TimelineEvent['source'] => {
  const issue = source?.issue;
  const repo = issue?.repository?.full_name;
  const number = issue?.number;
  const url = issue?.html_url;
  if (!issue || !repo || typeof number !== 'number' || !url) {
    return undefined;
  }
  return { repo, number, isPullRequest: Boolean(issue.pull_request), url };
};

const toRename = (rename: RawTimelineEvent['rename']): TimelineEvent['rename'] => {
  const from = rename?.from;
  const to = rename?.to;
  if (typeof from !== 'string' || typeof to !== 'string') {
    return undefined;
  }
  return { from, to };
};

export const normalizeTimelineEvent = (raw: object): TimelineEvent | undefined => {
  const parsed = RawTimelineEventSchema.safeParse(raw);
  if (!parsed.success) {
    return undefined;
  }
  const {
    id,
    event,
    created_at: createdAt,
    submitted_at: submittedAt,
    actor,
    user,
    assignee,
    label,
    state_reason: stateReason,
    state,
    author_association: authorAssociation,
    html_url: url,
    commit_id: commitId,
    sha,
    author,
    committer,
    requested_reviewer: requestedReviewer,
    requested_team: requestedTeam,
    rename,
    source,
    comments,
  } = parsed.data;
  // line-commented and commit-commented carry no timestamp, author, id or URL of their own:
  // GitHub nests them in comments[], so the first comment stands in for the entry.
  const firstComment = comments?.find((comment) => comment != null);

  return withoutUndefined<TimelineEvent>({
    id: id ?? firstComment?.id ?? undefined,
    event,
    createdAt:
      createdAt ??
      submittedAt ??
      committer?.date ??
      author?.date ??
      firstComment?.created_at ??
      undefined,
    actor: actor?.login ?? user?.login ?? firstComment?.user?.login ?? undefined,
    assignee: assignee?.login ?? undefined,
    label: label?.name ?? undefined,
    stateReason: stateReason ?? undefined,
    reviewState: event === 'reviewed' ? (state ?? undefined) : undefined,
    requestedReviewer: requestedReviewer?.login ?? undefined,
    requestedTeam: requestedTeam?.slug ?? undefined,
    authorAssociation: authorAssociation ?? undefined,
    url: url ?? firstComment?.html_url ?? undefined,
    commitId: commitId ?? undefined,
    sha: sha ?? undefined,
    authorName: event === 'committed' ? (author?.name ?? undefined) : undefined,
    commentCount: comments ? comments.length : undefined,
    rename: toRename(rename),
    source: event === 'cross-referenced' ? toSource(source) : undefined,
  });
};

export const toTimelinePage = (
  { data, headers }: GithubListResponse<object>,
  { page, eventTypes }: { page: number; eventTypes?: readonly string[] }
): TimelinePage => {
  const events = data.flatMap((raw) => {
    const event = normalizeTimelineEvent(raw);
    return event && (!eventTypes || eventTypes.includes(event.event)) ? [event] : [];
  });
  const nextPage = pageOfLink(headers.link, 'next') ?? null;
  const hasMore = nextPage !== null;
  // GitHub leaves rel="last" out on the last page itself, so a page with events and no next page
  // is the last one.
  const lastPage = pageOfLink(headers.link, 'last') ?? (!hasMore && data.length > 0 ? page : null);
  return { events, page, nextPage, lastPage, hasMore };
};

const getIssueTimeline: ActionDefinition<GetIssueTimelineInput> = {
  isTool: true,
  scope: 'read',
  description:
    'Get the timeline of an issue or pull request with exact timestamps: label added or removed, comments, cross-references from other issues or repositories, close and reopen with the reason, review requests and reviews. Use it to answer "when" and "who" questions about the history of an issue. Pass excludeEventTypes such as ["subscribed","mentioned"] to drop the noise before paging, and eventTypes to keep only some types. Returns one page of up to 100 events, oldest first, so the most recent events are on the last page: the result has lastPage, which you can pass as page to jump straight to them. Use page to read more while hasMore is true. When eventTypes is set, an empty page does not mean you are done: keep paging while hasMore is true. The connected and disconnected events show when and who, not which pull request or issue was linked. The line-commented and commit-commented events group several comments: createdAt, actor, id and url are those of the first comment, and commentCount says how many there are.',
  input: GetIssueTimelineInputSchema,
  handler: async (ctx, input: GetIssueTimelineInput) => {
    const { owner, repo, issueNumber, eventTypes, excludeEventTypes, page, perPage } = input;
    const response = await githubRestGet<object[]>(
      ctx,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${issueNumber}/timeline`,
      {
        page,
        per_page: perPage,
        exclude: excludeEventTypes?.length ? excludeEventTypes.join(',') : undefined,
      }
    );
    return toTimelinePage(response, { page, eventTypes });
  },
};

export const timelineActions = { getIssueTimeline };
