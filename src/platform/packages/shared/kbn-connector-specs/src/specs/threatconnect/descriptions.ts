/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { RESULT_LIMIT_DEFAULT, RESULT_LIMIT_MAX } from './constants';

const PAGE = `One page per call: pass resultStart (offset) and resultLimit (page size, default ${RESULT_LIMIT_DEFAULT}, up to ${RESULT_LIMIT_MAX}); \`next\` is present when more items exist.`;

export const ACTION_DESCRIPTIONS = {
  lookupIndicator:
    'Look up a ThreatConnect indicator by its value (IP, host name, URL, email address, file hash...) or by its numeric id. Returns every matching active indicator across the owners the API user can read (one item per owner that holds it) with rating, confidence, tags, attributes and associated groups. An empty `data` list means no active indicator matched.',
  createIndicator:
    'Create a ThreatConnect indicator of one of 13 types with optional rating (0-5), confidence (0-100), active flag, tags, attributes, security labels and a description. If the same indicator already exists in that owner, ThreatConnect updates it with the given values instead of failing. Setting active needs the permission to set the indicator status; without it ThreatConnect answers 403. Returns the indicator with its id.',
  updateIndicator:
    'Update a ThreatConnect indicator by id: rating (0-5), confidence (0-100), active status and false-positive flag. Only the fields given change. An inactive indicator is no longer returned by lookups. Setting active needs the permission to set the indicator status; without it ThreatConnect answers 403.',
  listIndicators: `List active ThreatConnect indicators filtered by type, tag, owner and/or a TQL expression (for example 'rating > 3 AND confidence > 70'). Returns data[] with id, type, summary, rating, confidence and owner. ${PAGE}`,
  tagIndicator:
    'Add (mode append, default), remove (mode delete) or replace (mode replace: every existing tag is swapped) tags on an indicator in one call. ThreatConnect may store a tag as its main tag or an ATT&CK tag. Returns the indicator with its tags.',
  addIndicatorAttribute:
    'Add one attribute (for example Source, Description or an analysis attribute) to an indicator. The attribute type must be valid for the indicator type on the instance; ThreatConnect names a wrong type in its error. Returns the attribute.',
  deleteIndicator:
    'Delete a ThreatConnect indicator by id. A second delete of the same id fails with 404.',
  createGroup:
    'Create a ThreatConnect group of type Incident, Event, Threat, Campaign or Adversary with a name and optional status, event date and tags. Every call creates a new group, even with the same type and name. Returns the group with its id.',
  associateIndicatorToGroup:
    'Associate an indicator with a group (append: the existing links of the group stay). Linking an indicator that is already associated succeeds.',
  createCase:
    "Create a ThreatConnect case in the API user's Organization with name, status, severity and optional description, tags, resolution and assignee. Returns the case with its id.",
  updateCase:
    'Update a ThreatConnect case by id: name, status (Open or Closed), severity, resolution, description or assignee. Only the fields given change.',
  getCase:
    'Get a ThreatConnect case by id with its status, severity, resolution, assignee, artifacts, tasks and notes.',
  listCases: `List ThreatConnect cases filtered by status, severity, tag, assignee user name and/or a TQL expression. Returns data[] with id, name, status, severity and dates. ${PAGE}`,
  addCaseNote: 'Add a note (up to 65,500 characters) to a ThreatConnect case. Returns the note.',
  addCaseArtifact:
    "Add an artifact to a ThreatConnect case: its type as the instance names it (for example 'Email Address', 'URL', 'Host', 'File Hash'), the value as summary (up to 500 characters), an optional source and an optional note. ThreatConnect lists the valid types in its error. Returns the artifact.",
  addCaseTask:
    'Add a task to a ThreatConnect case with a name and optional description, due date, required flag, assignee, status and workflow phase and step. A new task is Open unless a status is given. Returns the task with its id.',
  updateTask:
    'Update a ThreatConnect case task by id: status (Pending, Open, Reopened, Closed), assignee, due date or required flag. Only the fields given change. Reopened is valid only for a Closed task; ThreatConnect answers 400 otherwise.',
} as const;
