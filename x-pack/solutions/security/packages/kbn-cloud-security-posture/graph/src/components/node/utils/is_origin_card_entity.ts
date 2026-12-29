/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityNodeViewModel } from '../../types';

/**
 * Whether an entity node is an origin card: the origin entity, or an entity that carries the
 * details the server sends only for the origin entity and the actors of the origin events (risk
 * level, risk score change, resolved-from count). Actors carry no `isOrigin`, so those details
 * are what identifies them. A risk score change of 0 still counts.
 */
export const isOriginCardEntity = ({
  isOrigin = false,
  documentsData,
}: Pick<EntityNodeViewModel, 'isOrigin' | 'documentsData'>): boolean => {
  const entity = documentsData?.[0]?.entity;
  return (
    isOrigin ||
    entity?.riskLevel != null ||
    entity?.riskScoreChange != null ||
    entity?.resolvedFromCount != null
  );
};
