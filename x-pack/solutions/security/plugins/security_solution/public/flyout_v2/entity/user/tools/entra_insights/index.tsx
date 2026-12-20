/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { EuiFlyoutBody } from '@elastic/eui';
import type { ManagedUserHit } from '../../../../../../common/search_strategy/security_solution/users/managed_details';
import { UserAssetTableType } from '../../../../../explore/users/store/model';
import { DocumentDetailsProvider } from '../../../../shared/context/document_details_context';
import { AssetDocumentTab } from '../shared/asset_document';
import { ToolsFlyoutHeader } from '../../../../shared/components/tools_flyout_header';
import { ENTRA_INSIGHTS_TITLE } from '../../../../shared/constants/flyout_titles';
import { ENTRA_INSIGHTS_TOOL_TEST_ID } from './test_ids';
import { ToolsFlyoutHeaderContainer } from '../../../../shared/components/tools_flyout_header_container';

const TITLE = ENTRA_INSIGHTS_TITLE;

export interface EntraInsightsProps {
  /** Managed user hit containing the Entra asset document _id and _index. */
  managedUser: ManagedUserHit;
  /** The user name displayed in the flyout header label. */
  value: string;
  /** Opens the originating user flyout as a child. */
  onOpenUser?: () => void;
}

export const EntraInsights = memo(({ managedUser, value, onOpenUser }: EntraInsightsProps) => {
  return (
    <>
      <ToolsFlyoutHeaderContainer hasBorder>
        <ToolsFlyoutHeader title={TITLE} onTitleClick={onOpenUser} label={value} iconType="user" />
      </ToolsFlyoutHeaderContainer>
      <EuiFlyoutBody data-test-subj={ENTRA_INSIGHTS_TOOL_TEST_ID}>
        <DocumentDetailsProvider
          id={managedUser._id}
          indexName={managedUser._index}
          scopeId={UserAssetTableType.assetEntra}
        >
          <AssetDocumentTab />
        </DocumentDetailsProvider>
      </EuiFlyoutBody>
    </>
  );
});

EntraInsights.displayName = 'EntraInsights';
