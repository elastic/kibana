/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailNode } from '@kbn/alertzero-common';
import { getEvidenceCountsLine } from '../summary/evidence_translations';

type EvidenceNode = Extract<TrailNode, { type: 'evidence' }>;

/**
 * The prevalence of the alerts as the line of the evidence card, such as `4 alerts, 1 source, 1 actor`;
 * `undefined` when the node does not state it or is unavailable. The card content and the layout, which
 * reserves the line, both read it here so they cannot disagree.
 */
export const getEvidencePrevalenceLine = ({
  status,
  details,
}: Pick<EvidenceNode, 'status' | 'details'>): string | undefined =>
  status === 'unavailable' ? undefined : getEvidenceCountsLine(details.prevalence);
