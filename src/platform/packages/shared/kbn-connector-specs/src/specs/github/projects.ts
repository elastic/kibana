/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionDefinition } from '../../connector_spec';
import { toCursorPage } from './pagination';
import { toProjectItem } from './project_items';
import type { ProjectItem } from './project_items';
import { githubRestGet } from './rest';
import type {
  GetProjectInput,
  ListProjectFieldsInput,
  ListProjectItemsInput,
  ListProjectsInput,
} from './types';
import {
  GetProjectInputSchema,
  ListProjectFieldsInputSchema,
  ListProjectItemsInputSchema,
  ListProjectsInputSchema,
} from './types';

type ProjectOwnerType = ListProjectsInput['ownerType'];

/** Path of the Projects (v2) collection of an organization or a user. */
export const projectsPath = (ownerType: ProjectOwnerType, owner: string): string =>
  `/${ownerType === 'org' ? 'orgs' : 'users'}/${encodeURIComponent(owner)}/projectsV2`;

const PROJECTS_TOKEN_NOTE =
  'Needs read access to projects: the read:project scope for OAuth and classic tokens, or the organization Projects read permission for fine-grained tokens. Projects owned by a user do not work with fine-grained tokens. Without access, GitHub answers 403 or 404 even for a project that exists.';

const PAGING_NOTE =
  'Returns one page plus nextCursor: to read the next page while hasMore is true, pass it as after and keep the other parameters the same.';

const listProjects: ActionDefinition<ListProjectsInput> = {
  isTool: true,
  scope: 'read',
  description: `List the GitHub Projects (the project boards at github.com/orgs/<owner>/projects or github.com/users/<owner>/projects) of an organization or a user, with their number, title, state and dates. Use the project number with getProject, listProjectItems and listProjectFields. ${PAGING_NOTE} ${PROJECTS_TOKEN_NOTE}`,
  input: ListProjectsInputSchema,
  handler: async (ctx, { owner, ownerType, query, perPage, after }) =>
    toCursorPage(
      await githubRestGet<object[]>(ctx, projectsPath(ownerType, owner), {
        per_page: perPage,
        q: query || undefined,
        after,
      }),
      'projects'
    ),
};

const getProject: ActionDefinition<GetProjectInput> = {
  isTool: true,
  scope: 'read',
  description: `Get one GitHub Project of an organization or a user by its number: title, descriptions, state, visibility, dates and the latest status update. ${PROJECTS_TOKEN_NOTE}`,
  input: GetProjectInputSchema,
  handler: async (ctx, { owner, ownerType, projectNumber }) =>
    (await githubRestGet<object>(ctx, `${projectsPath(ownerType, owner)}/${projectNumber}`)).data,
};

const listProjectItems: ActionDefinition<ListProjectItemsInput> = {
  isTool: true,
  scope: 'read',
  description: `List the items (issues, pull requests and draft issues) of a GitHub Project, with the values of the project fields you ask for, such as Status, Priority or Iteration. Call listProjectFields first and pass the field IDs as fieldIds: without them GitHub returns only the Title field. Use query to filter with the project filter syntax, for example "status:Done". Each item gives its content_type, the requested field values and a summary of its issue or pull request (number, title, state, html_url, repository, author, assignees, labels, milestone and dates), without the body: use getIssue or pullRequestRead for the full issue or pull request. ${PAGING_NOTE} ${PROJECTS_TOKEN_NOTE}`,
  input: ListProjectItemsInputSchema,
  handler: async (ctx, { owner, ownerType, projectNumber, query, fieldIds, perPage, after }) => {
    const { data, headers } = await githubRestGet<object[]>(
      ctx,
      `${projectsPath(ownerType, owner)}/${projectNumber}/items`,
      {
        per_page: perPage,
        q: query || undefined,
        fields: fieldIds?.length ? fieldIds.join(',') : undefined,
        after,
      }
    );
    const items = data.flatMap((raw): ProjectItem[] => {
      const item = toProjectItem(raw);
      return item ? [item] : [];
    });
    return toCursorPage({ data: items, headers }, 'items');
  },
};

const listProjectFields: ActionDefinition<ListProjectFieldsInput> = {
  isTool: true,
  scope: 'read',
  description: `List the fields of a GitHub Project: ID, name and data type (single_select, iteration, date, number, text and the built-in ones). Single select fields list their choices in options, and iteration fields list their iterations in configuration. Use the IDs as fieldIds in listProjectItems. ${PAGING_NOTE} ${PROJECTS_TOKEN_NOTE}`,
  input: ListProjectFieldsInputSchema,
  handler: async (ctx, { owner, ownerType, projectNumber, perPage, after }) =>
    toCursorPage(
      await githubRestGet<object[]>(
        ctx,
        `${projectsPath(ownerType, owner)}/${projectNumber}/fields`,
        { per_page: perPage, after }
      ),
      'fields'
    ),
};

/** Read actions for GitHub Projects (v2), called on the REST API. */
export const projectActions = { listProjects, getProject, listProjectItems, listProjectFields };
