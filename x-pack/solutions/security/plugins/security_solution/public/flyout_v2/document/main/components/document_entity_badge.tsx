/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useMemo } from 'react';
import { EuiBadge, EuiSpacer } from '@elastic/eui';
import type { DataTableRecord } from '@kbn/discover-utils';
import { EVENT_CATEGORY_FIELD, getFieldValue } from '@kbn/discover-utils';
import { i18n } from '@kbn/i18n';
import { DOCUMENT_ENTITY_BADGE_TEST_ID } from './test_ids';

const HOST_LABEL = i18n.translate(
  'xpack.securitySolution.flyoutV2.document.header.entityBadge.host',
  { defaultMessage: 'Host' }
);

const USER_LABEL = i18n.translate(
  'xpack.securitySolution.flyoutV2.document.header.entityBadge.user',
  { defaultMessage: 'User' }
);

interface DocumentEntity {
  label: string;
  iconType: string;
}

const HOST_ENTITY: DocumentEntity = { label: HOST_LABEL, iconType: 'storage' };
const USER_ENTITY: DocumentEntity = { label: USER_LABEL, iconType: 'user' };

const firstString = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  if (Array.isArray(value)) {
    const first = value.find((entry) => typeof entry === 'string' && entry.length > 0);
    return typeof first === 'string' ? first : undefined;
  }
  return undefined;
};

/**
 * Primary entity for the document header badge. Host wins when both a host and a user are present,
 * matching the host-first header used for endpoint and external alerts.
 */
export const getPrimaryDocumentEntity = (hit: DataTableRecord): DocumentEntity | null => {
  const category = firstString(getFieldValue(hit, EVENT_CATEGORY_FIELD));
  const hostName = firstString(getFieldValue(hit, 'host.name'));
  const userName = firstString(getFieldValue(hit, 'user.name'));

  if (category === 'user' && userName) {
    return USER_ENTITY;
  }
  if (category === 'host' || hostName) {
    return HOST_ENTITY;
  }
  if (userName) {
    return USER_ENTITY;
  }
  return null;
};

export interface DocumentEntityBadgeProps {
  hit: DataTableRecord;
}

/**
 * Hollow entity badge shown under the document timestamp (for example "Host").
 */
export const DocumentEntityBadge: FC<DocumentEntityBadgeProps> = memo(({ hit }) => {
  const entity = useMemo(() => getPrimaryDocumentEntity(hit), [hit]);

  if (!entity) {
    return null;
  }

  return (
    <>
      <EuiSpacer size="s" />
      <EuiBadge
        color="hollow"
        iconType={entity.iconType}
        iconSide="left"
        data-test-subj={DOCUMENT_ENTITY_BADGE_TEST_ID}
      >
        {entity.label}
      </EuiBadge>
    </>
  );
});

DocumentEntityBadge.displayName = 'DocumentEntityBadge';
