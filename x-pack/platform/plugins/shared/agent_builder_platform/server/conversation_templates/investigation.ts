/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationTemplate } from '@kbn/agent-builder-common';

export const investigationTemplate: ConversationTemplate = {
  id: 'investigation',
  version: 9,
  name: 'Investigation',
  description: 'Use for investigations',
  fields: {
    status: {
      input_type: 'SELECT',
      description: 'Current investigation status.',
      default_value: 'open',
      required: true,
      options: ['open', 'closed'],
      report_changes: true,
    },
    severity: {
      input_type: 'SELECT',
      description: 'Severity of the investigation.',
      required: false,
      options: ['low', 'medium', 'high', 'critical'],
    },
    assignees: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'List of user ids that are assigned to the investigation.',
    },
    verdict: {
      input_type: 'TEXT',
      required: false,
      description: 'The outcome of the investigation.',
      max_length: 10_000,
    },
    summary: {
      input_type: 'TEXT',
      required: false,
      description: 'Summary of the investigation so far.',
      max_length: 10_000,
    },
    description: {
      input_type: 'TEXT',
      required: false,
      description: 'Single line summary of the investigation so far',
    },
    close_reason: {
      input_type: 'SELECT',
      description: 'Reason the investigation was closed.',
      required: false,
      options: ['false_positive', 'benign', 'resolved', 'duplicate', 'other'],
      report_changes: true,
    },
    team: {
      input_type: 'TEXT',
      required: false,
      description: 'The team that owns this investigation, as a team slug.',
      max_length: 200,
    },
    team_status: {
      input_type: 'SELECT',
      required: false,
      description: 'Whether the team is confirmed, or only suggested.',
      options: ['suggested', 'confirmed'],
    },
    team_source: {
      input_type: 'TEXT',
      required: false,
      description: 'Where the team came from.',
      max_length: 500,
    },
    team_set_by_person: {
      input_type: 'TOGGLE',
      required: false,
      description: 'A person chose the team, so it is never changed automatically.',
    },
    handover_team: {
      input_type: 'TEXT',
      required: false,
      description:
        'A team the investigation may belong to instead, offered for a person to accept.',
      max_length: 200,
    },
    services: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Services the investigation concerns, the alerted service first, in lowercase.',
    },
    causal_services: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description:
        'Services causing the problem, which need the fix, in lowercase: found by the investigation or chosen by a person. They offer a hand-off, never route.',
    },
    impacted_services: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description:
        'Services affected by the problem, in lowercase, as chosen by a person. They never route.',
    },
    services_set_by_person: {
      input_type: 'TOGGLE',
      required: false,
      description: 'A person chose the causal and impacted services, so these two fields rule.',
    },
    teams: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Every team the investigation was added to by a person (team slugs).',
    },
    team_suggestions: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Teams that own the impacted services and are suggested, not yet added (slugs).',
    },
    removed_teams: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Suggested teams a person dismissed, so they are not suggested again (slugs).',
    },
    team_roles: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description:
        "Each team's part in the investigation (responsible or affected) and why, one JSON object per entry.",
      max_length: 2000,
    },
    affected_teams: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Teams told for their information because they own impacted services (slugs).',
    },
    routing: {
      input_type: 'TEXT',
      required: false,
      description: 'How the investigation was routed, or why it was not.',
      max_length: 50,
    },
    suggested_owners: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Teams suggested, not confirmed, as owner of the alerted-on service (slugs).',
    },
    handover_service: {
      input_type: 'TEXT',
      required: false,
      description: 'The service the findings place the cause in, owned by the handover team.',
      max_length: 200,
    },
    tags: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description:
        'Tags people filter investigations by, such as team:search or service:checkout. Any tag is allowed.',
    },
    agent_tags: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Tags Nightshift inferred.',
    },
    user_tags: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Tags a person added.',
    },
    removed_tags: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Tags a person removed; they are not added again automatically.',
    },
    suggested_tags: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Tags Nightshift suggests for a person to add or dismiss.',
    },
    tag_evidence: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Where each tag came from, one line per tag.',
    },
    workflow_execution_ids: {
      input_type: 'TEXT_ARRAY',
      required: false,
      description: 'Workflow executions that have worked on this investigation.',
    },
  },
};
