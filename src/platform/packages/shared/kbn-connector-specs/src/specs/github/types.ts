/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// GitHub rejects issue and pull request titles longer than 256 characters.
const GITHUB_TITLE_MAX_LENGTH = 256;
// https://docs.github.com/en/rest/issues/assignees#add-assignees-to-an-issue
const GITHUB_MAX_ASSIGNEES = 10;
// GitHub documents no limit on requested reviewers per call.
const GITHUB_MAX_REQUESTED_REVIEWERS = 25;
// GitHub documents no limit on commit titles or messages.
const COMMIT_TITLE_MAX_LENGTH = 1024;
const COMMIT_MESSAGE_MAX_LENGTH = 65536;
// GitHub documents no size limit for writing a file through the contents API, and returns
// files of at most 1 MB as JSON: https://docs.github.com/en/rest/repos/contents#get-repository-content
const GITHUB_CONTENTS_MAX_FILE_BYTES = 1024 * 1024;
// https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onworkflow_dispatchinputs
const WORKFLOW_DISPATCH_MAX_INPUTS = 25;
const WORKFLOW_DISPATCH_MAX_INPUTS_PAYLOAD = 65535;

// =============================================================================
// Action input schemas & inferred types
// =============================================================================

export const GetMeInputSchema = lazySchema(() => z.object({}));
export type GetMeInput = z.infer<typeof GetMeInputSchema>;

export const ListToolsInputSchema = lazySchema(() => z.object({}));
export type ListToolsInput = z.infer<typeof ListToolsInputSchema>;

export const SearchCodeInputSchema = lazySchema(() =>
  z.object({
    query: z.string().min(1).max(2000).describe('GitHub code search query'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type SearchCodeInput = z.infer<typeof SearchCodeInputSchema>;

export const SearchRepositoriesInputSchema = lazySchema(() =>
  z.object({
    query: z.string().min(1).max(2000).describe('GitHub repository search query'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type SearchRepositoriesInput = z.infer<typeof SearchRepositoriesInputSchema>;

export const SearchIssuesInputSchema = lazySchema(() =>
  z.object({
    query: z.string().min(1).max(2000).describe('GitHub issue search query'),
    order: z
      .enum(['asc', 'desc'])
      .optional()
      .default('desc')
      .describe('Sort direction: "asc" or "desc" (default "desc")'),
    sort: z
      .enum([
        'comments',
        'reactions',
        'reactions-+1',
        'reactions--1',
        'reactions-smile',
        'reactions-thinking_face',
        'reactions-heart',
        'reactions-tada',
        'interactions',
        'created',
        'updated',
      ])
      .optional()
      .default('created')
      .describe('Field to sort results by (default "created")'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type SearchIssuesInput = z.infer<typeof SearchIssuesInputSchema>;

export const SearchPullRequestsInputSchema = lazySchema(() =>
  z.object({
    query: z.string().min(1).max(2000).describe('GitHub pull request search query'),
    order: z
      .enum(['asc', 'desc'])
      .optional()
      .default('desc')
      .describe('Sort direction: "asc" or "desc" (default "desc")'),
    sort: z
      .enum([
        'comments',
        'reactions',
        'reactions-+1',
        'reactions--1',
        'reactions-smile',
        'reactions-thinking_face',
        'reactions-heart',
        'reactions-tada',
        'interactions',
        'created',
        'updated',
      ])
      .optional()
      .default('created')
      .describe('Field to sort results by (default "created")'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type SearchPullRequestsInput = z.infer<typeof SearchPullRequestsInputSchema>;

export const SearchUsersInputSchema = lazySchema(() =>
  z.object({
    query: z.string().min(1).max(2000).describe('GitHub user search query'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type SearchUsersInput = z.infer<typeof SearchUsersInputSchema>;

export const ListIssuesInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    state: z
      .enum(['open', 'closed', 'all'])
      .optional()
      .default('open')
      .describe('Filter by state: "open", "closed", or "all" (default "open")'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
    after: z
      .string()
      .max(2048)
      .optional()
      .describe('Cursor for pagination (endCursor from previous response)'),
  })
);
export type ListIssuesInput = z.infer<typeof ListIssuesInputSchema>;

export const ListPullRequestsInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    state: z
      .enum(['open', 'closed', 'all'])
      .optional()
      .default('open')
      .describe('Filter by state: "open", "closed", or "all" (default "open")'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type ListPullRequestsInput = z.infer<typeof ListPullRequestsInputSchema>;

export const ListCommitsInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    sha: z.string().max(200).optional().describe('Branch name or commit SHA to start listing from'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type ListCommitsInput = z.infer<typeof ListCommitsInputSchema>;

export const ListBranchesInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type ListBranchesInput = z.infer<typeof ListBranchesInputSchema>;

export const ListReleasesInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type ListReleasesInput = z.infer<typeof ListReleasesInputSchema>;

export const ListTagsInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    page: z.number().int().min(1).optional().default(1).describe('Page number (1-based)'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(10)
      .describe('Results per page (1-100, default 10)'),
  })
);
export type ListTagsInput = z.infer<typeof ListTagsInputSchema>;

export const GetCommitInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    sha: z.string().min(1).max(200).describe('Commit SHA'),
  })
);
export type GetCommitInput = z.infer<typeof GetCommitInputSchema>;

export const GetLatestReleaseInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
  })
);
export type GetLatestReleaseInput = z.infer<typeof GetLatestReleaseInputSchema>;

export const PullRequestReadInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    pullNumber: z.number().describe('Pull request number'),
    method: z
      .enum(['get', 'get_diff', 'get_review_comments'])
      .optional()
      .default('get')
      .describe('What to retrieve: full PR details, unified diff, or review comments'),
  })
);
export type PullRequestReadInput = z.infer<typeof PullRequestReadInputSchema>;

export const GetFileContentsInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    path: z.string().min(1).max(1024).describe('File or directory path within the repository'),
    ref: z
      .string()
      .max(200)
      .optional()
      .describe('Branch name, tag, or commit SHA (defaults to default branch)'),
  })
);
export type GetFileContentsInput = z.infer<typeof GetFileContentsInputSchema>;

export const GetIssueInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    issueNumber: z.number().describe('Issue number'),
  })
);
export type GetIssueInput = z.infer<typeof GetIssueInputSchema>;

export const GetIssueCommentsInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    issueNumber: z.number().describe('Issue number'),
  })
);
export type GetIssueCommentsInput = z.infer<typeof GetIssueCommentsInputSchema>;

const KNOWN_TIMELINE_EVENT_TYPES = [
  'labeled',
  'unlabeled',
  'commented',
  'cross-referenced',
  'referenced',
  'connected',
  'disconnected',
  'closed',
  'reopened',
  'assigned',
  'unassigned',
  'review_requested',
  'review_request_removed',
  'reviewed',
  'ready_for_review',
  'merged',
  'renamed',
  'committed',
  'project_v2_item_status_changed',
];

export const GetIssueTimelineInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    issueNumber: z.number().int().positive().describe('Issue or pull request number'),
    eventTypes: z
      .array(z.string().max(100))
      .max(50)
      .optional()
      .describe(
        `Only return these event types, for example ["labeled","unlabeled"]. Known types: ${KNOWN_TIMELINE_EVENT_TYPES.join(
          ', '
        )}. Omit for all types. Filtering happens after the page is fetched, so an empty page does not mean you are done: keep paging while hasMore is true.`
      ),
    excludeEventTypes: z
      .array(z.string().max(100))
      .max(50)
      .optional()
      .describe(
        'Event types GitHub should leave out, for example ["subscribed","mentioned"], which are most of a typical timeline. Applied by GitHub before paging, so it reduces the number of pages.'
      ),
    page: z
      .number()
      .int()
      .min(1)
      .optional()
      .default(1)
      .describe('Page number (1-based). Pass lastPage from a previous call for the latest events.'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(100)
      .describe('Events per page (1 to 100)'),
  })
);
export type GetIssueTimelineInput = z.infer<typeof GetIssueTimelineInputSchema>;

const projectOwnerFields = () => ({
  owner: z
    .string()
    .min(1)
    .max(200)
    .describe('Login of the organization or user that owns the project, for example "elastic"'),
  ownerType: z
    .enum(['org', 'user'])
    .optional()
    .default('org')
    .describe('Whether owner is an organization ("org", the default) or a user ("user")'),
});

const projectNumberField = () =>
  z
    .number()
    .int()
    .positive()
    .describe(
      'Project number, as in the project URL https://github.com/orgs/<owner>/projects/<number> or https://github.com/users/<owner>/projects/<number>'
    );

const cursorPagingFields = () => ({
  perPage: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(30)
    .describe('Results per page (1 to 100, default 30)'),
  after: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe(
      'Cursor of the page to read: nextCursor from the previous call. Omit for the first page.'
    ),
});

export const ListProjectsInputSchema = lazySchema(() =>
  z.object({
    ...projectOwnerFields(),
    query: z
      .string()
      .max(256)
      .optional()
      .describe(
        'Filter the projects: words matched against the project, "is:open" or "is:closed", for example "roadmap is:open"'
      ),
    ...cursorPagingFields(),
  })
);
export type ListProjectsInput = z.infer<typeof ListProjectsInputSchema>;

export const GetProjectInputSchema = lazySchema(() =>
  z.object({
    ...projectOwnerFields(),
    projectNumber: projectNumberField(),
  })
);
export type GetProjectInput = z.infer<typeof GetProjectInputSchema>;

export const ListProjectItemsInputSchema = lazySchema(() =>
  z.object({
    ...projectOwnerFields(),
    projectNumber: projectNumberField(),
    query: z
      .string()
      .max(1024)
      .optional()
      .describe(
        'Filter the items with the project filter syntax, for example "status:Done", "is:issue is:open" or "assignee:octocat"'
      ),
    fieldIds: z
      .array(z.number().int().positive())
      .max(50)
      .optional()
      .describe(
        'IDs of the fields whose values to return for each item (at most 50), from listProjectFields. Without it GitHub returns only the Title field.'
      ),
    ...cursorPagingFields(),
  })
);
export type ListProjectItemsInput = z.infer<typeof ListProjectItemsInputSchema>;

export const ListProjectFieldsInputSchema = lazySchema(() =>
  z.object({
    ...projectOwnerFields(),
    projectNumber: projectNumberField(),
    ...cursorPagingFields(),
  })
);
export type ListProjectFieldsInput = z.infer<typeof ListProjectFieldsInputSchema>;

export const CallToolInputSchema = lazySchema(() =>
  z.object({
    name: z.string().min(1).max(200).describe('Name of the MCP tool to call'),
    arguments: z
      .record(z.string().max(200), z.unknown())
      .refine((v) => Object.keys(v).length <= 50, {
        message: 'arguments must have at most 50 keys',
      })
      .optional()
      .describe('Arguments to pass to the tool (tool-specific)'),
  })
);
export type CallToolInput = z.infer<typeof CallToolInputSchema>;

// =============================================================================
// Write action input schemas & inferred types
// =============================================================================

export const CreateIssueInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    title: z.string().min(1).max(GITHUB_TITLE_MAX_LENGTH).describe('Issue title'),
    body: z.string().max(65536).optional().describe('Issue body in Markdown'),
    assignees: z
      .array(z.string().max(200))
      .max(GITHUB_MAX_ASSIGNEES)
      .optional()
      .describe('Logins of users to assign to this issue'),
    labels: z
      .array(z.string().max(200))
      .max(100)
      .optional()
      .describe('Label names to apply to this issue'),
    milestone: z.number().optional().describe('Milestone number to associate with this issue'),
  })
);
export type CreateIssueInput = z.infer<typeof CreateIssueInputSchema>;

export const AddIssueCommentInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    issueNumber: z.number().describe('Issue number'),
    body: z.string().min(1).max(65536).describe('Comment body in Markdown'),
  })
);
export type AddIssueCommentInput = z.infer<typeof AddIssueCommentInputSchema>;

export const UpdateIssueInputSchema = lazySchema(() =>
  z
    .object({
      owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
      repo: z.string().min(1).max(200).describe('Repository name'),
      issueNumber: z.number().describe('Issue number to update'),
      title: z.string().min(1).max(GITHUB_TITLE_MAX_LENGTH).optional().describe('New issue title'),
      body: z.string().max(65536).optional().describe('New issue body in Markdown'),
      state: z.enum(['open', 'closed']).optional().describe('New issue state: "open" or "closed"'),
      assignees: z
        .array(z.string().max(200))
        .max(GITHUB_MAX_ASSIGNEES)
        .optional()
        .describe('Logins to assign (replaces all existing assignees)'),
      labels: z
        .array(z.string().max(200))
        .max(100)
        .optional()
        .describe('Labels to set (replaces all existing labels)'),
      milestone: z
        .number()
        .nullable()
        .optional()
        .describe('Milestone number to set, or null to clear the milestone'),
    })
    .refine(
      (v) =>
        v.title !== undefined ||
        v.body !== undefined ||
        v.state !== undefined ||
        v.assignees !== undefined ||
        v.labels !== undefined ||
        v.milestone !== undefined,
      {
        message:
          'At least one of title, body, state, assignees, labels, or milestone must be provided',
      }
    )
);
export type UpdateIssueInput = z.infer<typeof UpdateIssueInputSchema>;

export const CreatePullRequestInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    title: z.string().min(1).max(GITHUB_TITLE_MAX_LENGTH).describe('Pull request title'),
    head: z
      .string()
      .min(1)
      .max(200)
      .describe(
        'Branch containing the changes (e.g. "feature/my-branch"). For cross-repo PRs use "user:branch".'
      ),
    base: z.string().min(1).max(200).describe('Branch to merge into (e.g. "main")'),
    body: z.string().max(65536).optional().describe('Pull request description in Markdown'),
    draft: z.boolean().optional().describe('If true, create as a draft pull request'),
    maintainerCanModify: z
      .boolean()
      .optional()
      .describe('If true, maintainers can push to the head branch'),
  })
);
export type CreatePullRequestInput = z.infer<typeof CreatePullRequestInputSchema>;

export const MergePullRequestInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    pullNumber: z.number().describe('Pull request number'),
    commitTitle: z
      .string()
      .max(COMMIT_TITLE_MAX_LENGTH)
      .optional()
      .describe('Title for the merge commit (not used with the rebase method)'),
    commitMessage: z
      .string()
      .max(COMMIT_MESSAGE_MAX_LENGTH)
      .optional()
      .describe('Extra detail appended to the automatic commit message'),
    mergeMethod: z
      .enum(['merge', 'squash', 'rebase'])
      .optional()
      .default('merge')
      .describe('Merge strategy: "merge" (merge commit), "squash", or "rebase"'),
  })
);
export type MergePullRequestInput = z.infer<typeof MergePullRequestInputSchema>;

export const AddLabelsInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    issueNumber: z.number().describe('Issue or pull request number'),
    labels: z
      .array(z.string().max(200))
      .min(1)
      .max(100)
      .describe('Label names to add to the issue or pull request'),
  })
);
export type AddLabelsInput = z.infer<typeof AddLabelsInputSchema>;

export const AddAssigneeInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    issueNumber: z.number().describe('Issue or pull request number'),
    assignees: z
      .array(z.string().max(200))
      .min(1)
      .max(GITHUB_MAX_ASSIGNEES)
      .describe('Logins of users to add as assignees'),
  })
);
export type AddAssigneeInput = z.infer<typeof AddAssigneeInputSchema>;

export const CreateBranchInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    ref: z
      .string()
      .min(1)
      .max(200)
      .describe(
        'Full reference name, must start with "refs/heads/" (e.g. "refs/heads/feature/my-branch")'
      ),
    sha: z.string().min(1).max(200).describe('SHA of the commit the new branch should point to'),
  })
);
export type CreateBranchInput = z.infer<typeof CreateBranchInputSchema>;

export const CreateOrUpdateFileInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    path: z
      .string()
      .min(1)
      .max(1024)
      .refine((p) => p.split('/').every((s) => s && s !== '.' && s !== '..'), {
        message: 'path must not contain empty, ".", or ".." segments',
      })
      .describe('File path within the repository (e.g. "src/README.md")'),
    message: z
      .string()
      .min(1)
      .max(COMMIT_MESSAGE_MAX_LENGTH)
      .describe('Commit message for this file change'),
    content: z
      .string()
      .min(1)
      .max(Math.ceil(GITHUB_CONTENTS_MAX_FILE_BYTES / 3) * 4)
      .refine((value) => Buffer.byteLength(value, 'base64') <= GITHUB_CONTENTS_MAX_FILE_BYTES, {
        message: `File must not exceed ${GITHUB_CONTENTS_MAX_FILE_BYTES} bytes once decoded`,
      })
      .describe('New file contents, Base64-encoded (required by the GitHub API)'),
    sha: z
      .string()
      .max(200)
      .optional()
      .describe(
        'Blob SHA of the existing file being replaced. Required when updating an existing file; omit when creating a new file.'
      ),
    branch: z
      .string()
      .max(200)
      .optional()
      .describe('Branch to commit to (defaults to the repository default branch)'),
  })
);
export type CreateOrUpdateFileInput = z.infer<typeof CreateOrUpdateFileInputSchema>;

export const UpdatePullRequestInputSchema = lazySchema(() =>
  z
    .object({
      owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
      repo: z.string().min(1).max(200).describe('Repository name'),
      pullNumber: z.number().describe('Pull request number to update'),
      title: z
        .string()
        .min(1)
        .max(GITHUB_TITLE_MAX_LENGTH)
        .optional()
        .describe('New title for the pull request'),
      body: z.string().max(65536).optional().describe('New description in Markdown'),
      state: z.enum(['open', 'closed']).optional().describe('New state: "open" or "closed"'),
      base: z
        .string()
        .max(200)
        .optional()
        .describe('New base branch name to change the merge target'),
      maintainerCanModify: z
        .boolean()
        .optional()
        .describe('If true, maintainers can push to the head branch'),
    })
    .refine(
      (v) =>
        v.title !== undefined ||
        v.body !== undefined ||
        v.state !== undefined ||
        v.base !== undefined ||
        v.maintainerCanModify !== undefined,
      {
        message:
          'At least one of title, body, state, base, or maintainerCanModify must be provided',
      }
    )
);
export type UpdatePullRequestInput = z.infer<typeof UpdatePullRequestInputSchema>;

export const RequestReviewersInputSchema = lazySchema(() =>
  z
    .object({
      owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
      repo: z.string().min(1).max(200).describe('Repository name'),
      pullNumber: z.number().describe('Pull request number'),
      reviewers: z
        .array(z.string().max(200))
        .max(GITHUB_MAX_REQUESTED_REVIEWERS)
        .optional()
        .describe('Logins of individual users to request reviews from'),
      teamReviewers: z
        .array(z.string().max(200))
        .max(GITHUB_MAX_REQUESTED_REVIEWERS)
        .optional()
        .describe('Team slugs to request reviews from (slug only, without the org prefix)'),
    })
    .refine(
      (v) =>
        (v.reviewers !== undefined && v.reviewers.length > 0) ||
        (v.teamReviewers !== undefined && v.teamReviewers.length > 0),
      { message: 'At least one of reviewers or teamReviewers must be provided and non-empty' }
    )
);
export type RequestReviewersInput = z.infer<typeof RequestReviewersInputSchema>;

export const TriggerWorkflowInputSchema = lazySchema(() =>
  z.object({
    owner: z.string().min(1).max(200).describe('Repository owner (user or org)'),
    repo: z.string().min(1).max(200).describe('Repository name'),
    workflowId: z
      .string()
      .min(1)
      .max(200)
      .describe('Workflow file name (e.g. "ci.yml") or numeric workflow ID'),
    ref: z.string().min(1).max(200).describe('Branch name or tag to run the workflow on'),
    inputs: z
      .record(z.string().max(200), z.string().max(WORKFLOW_DISPATCH_MAX_INPUTS_PAYLOAD))
      .refine((v) => Object.keys(v).length <= WORKFLOW_DISPATCH_MAX_INPUTS, {
        message: `inputs must have at most ${WORKFLOW_DISPATCH_MAX_INPUTS} entries`,
      })
      .refine((v) => JSON.stringify(v).length <= WORKFLOW_DISPATCH_MAX_INPUTS_PAYLOAD, {
        message: `inputs must serialize to at most ${WORKFLOW_DISPATCH_MAX_INPUTS_PAYLOAD} characters`,
      })
      .optional()
      .describe(
        'Input key-value pairs to pass to the workflow (must match the inputs defined in workflow_dispatch)'
      ),
  })
);
export type TriggerWorkflowInput = z.infer<typeof TriggerWorkflowInputSchema>;
