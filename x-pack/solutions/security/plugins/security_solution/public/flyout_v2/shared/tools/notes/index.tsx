/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { memo } from 'react';
import type { DataTableRecord } from '@kbn/discover-utils';
import { EuiFlyoutBody, useEuiTheme } from '@elastic/eui';
import { useSelector } from 'react-redux-v7';
import { DocumentToolsFlyoutHeader } from '../../components/document_tools_flyout_header';
import { useTimelineConfig } from './hooks/use_timeline_config';
import { useIsInSecurityApp } from '../../../../common/hooks/is_in_security_app';
import type { State } from '../../../../common/store';
import { timelineSelectors } from '../../../../timelines/store';
import { TimelineId } from '../../../../../common/types';
import {
  FETCH_NOTES_ERROR,
  NO_NOTES,
  NotesDetailsContent,
} from './components/notes_details_content';
import { NotesRemoteCallout } from './components/notes_remote_callout';
import { NOTES_DETAILS_TEST_ID } from './test_ids';
import { NOTES_TITLE } from '../../constants/flyout_titles';
import { ToolsFlyoutHeaderContainer } from '../../components/tools_flyout_header_container';

export { FETCH_NOTES_ERROR, NO_NOTES };
export {
  LINKED_PROJECT_EVENT_NOTES_MESSAGE,
  LINKED_PROJECT_NOTES_MESSAGE,
  REMOTE_CLUSTER_EVENT_NOTES_MESSAGE,
  REMOTE_CLUSTER_NOTES_MESSAGE,
} from './components/notes_remote_callout';

export interface NotesDetailsProps {
  /**
   * Document record used to fetch and associate notes and to derive the document type.
   */
  hit: DataTableRecord;
}

/**
 * List all the notes for a document id and allows to create new notes associated with that document.
 * Displayed in the document details expandable flyout left section.
 */
export const NotesDetails = memo(({ hit }: NotesDetailsProps) => {
  const { euiTheme } = useEuiTheme();
  const eventId = hit.raw._id ?? '';

  const isTimelineOpen = useSelector(
    (state: State) => timelineSelectors.selectTimelineById(state, TimelineId.active)?.show ?? false
  );
  const timelineConfig = useTimelineConfig(eventId, isTimelineOpen);

  const isInSecurityApp = useIsInSecurityApp();

  return (
    <>
      <NotesRemoteCallout hit={hit} />
      <ToolsFlyoutHeaderContainer
        hasBorder
        css={css`
          padding-block: ${euiTheme.size.s} !important;
        `}
      >
        <DocumentToolsFlyoutHeader title={NOTES_TITLE} hit={hit} />
      </ToolsFlyoutHeaderContainer>
      <EuiFlyoutBody
        css={{ backgroundColor: euiTheme.colors.backgroundBaseHighlighted }}
        data-test-subj={NOTES_DETAILS_TEST_ID}
      >
        <NotesDetailsContent
          hit={hit}
          timelineConfig={timelineConfig}
          hideTimelineIcon={!isInSecurityApp}
        />
      </EuiFlyoutBody>
    </>
  );
});

NotesDetails.displayName = 'NotesDetails';
