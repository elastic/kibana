/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Intent } from './deciders/types';

/** The definitions the decision and LLM deciders both classify against. */
export const INTENT_DESCRIPTIONS: Record<Intent, string> = {
  ask: 'A direct question or request that can be answered now in one reply: how something works, where to find something, what a term or metric means, a quick lookup, or help with a query or a setting.',
  investigate:
    'A request to dig into a problem in a running system: an incident, an alert, an outage, errors or latency that started recently, a regression after a deploy, or finding the root cause of something that is going wrong.',
};

export const ROUTING_INSTRUCTIONS =
  'Someone mentioned an observability assistant in Slack. Decide whether they want a direct answer (ask) or want the assistant to start an investigation of a live problem (investigate). A question about the current state, such as whether something is down or how many errors there are, is an ask. Asking why something is going wrong, or asking to look into it, is an investigation.';
