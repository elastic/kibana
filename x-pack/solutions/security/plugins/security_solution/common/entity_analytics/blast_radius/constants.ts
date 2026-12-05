/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const BLAST_RADIUS_MAINTAINER_ID = 'blast-radius' as const;

/** The advanced setting choosing where the blast radius daily job reads relationships from in a space. */
export const BLAST_RADIUS_RELATIONSHIPS_SETTING =
  'securitySolution:blastRadiusRelationships' as const;
