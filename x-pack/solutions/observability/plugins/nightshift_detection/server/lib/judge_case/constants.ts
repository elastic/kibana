/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The evidence id of the signal's own evidence, always the first item of a case. */
export const SIGNAL_EVIDENCE_ID = 'E1';

/**
 * Every bound of the judge's case, in one place until a settings store exists. The numbers are
 * starting points, not measured values.
 */
export const JUDGE_CASE_SETTINGS = {
  /** Distinct evidence queries one run starts; a query past it is skipped, so one run cannot flood Elasticsearch. */
  max_evidence_queries_per_run: 40,
  /** Characters of the serialized evidence of one case; over it, members are dropped from the last. */
  max_evidence_chars: 60_000,
  /** Candidate events kept in a join case; the rest are counted in `omitted`. */
  max_candidates: 3,
  /** Members of one event whose evidence is read, so a large event does not fill the case. */
  members_per_event: 2,
  /** Titles of an event's other members, the ones whose evidence is not read, so the judge knows what the event holds. */
  unread_member_titles_per_event: 10,
  /** Reasons kept per candidate. */
  max_reasons: 5,
  /** Longest free-text string the caller gave (titles, summaries, reasons), in UTF-16 code units. */
  text_max_length: 1_000,
} as const;
