/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import { UserActionTitle } from '@kbn/cases-components';
import { useUpsellingMessage } from '../../../common/hooks/use_upselling';
import { useUserPrivileges } from '../../../common/components/user_privileges';
import { useTimelineClick } from '../../../common/utils/timeline/use_timeline_click';
import { useAppToasts } from '../../../common/hooks/use_app_toasts';
import { useTimelineAvailability } from './use_timeline_availability';
import * as i18n from './translations';

export interface TimelineLinkProps {
  savedObjectId: string;
  timelineId: string;
  title: string;
  /** Renders the deletion event; test subjects get a `-deleted` suffix so they stay unique. */
  isDeleted?: boolean;
}

export const TimelineLink: React.FC<TimelineLinkProps> = memo(
  ({ savedObjectId, timelineId, title, isDeleted = false }) => {
    const { addError } = useAppToasts();
    const interactionsUpsellingMessage = useUpsellingMessage('investigation_guide_interactions');
    const {
      timelinePrivileges: { read: canReadTimelines },
    } = useUserPrivileges();
    const handleTimelineClick = useTimelineClick();

    const isDisabled = !!interactionsUpsellingMessage;
    const availability = useTimelineAvailability({ timelineId, enabled: canReadTimelines });
    // A failed lookup keeps the link; opening a deleted timeline shows an error toast.
    const showLink = canReadTimelines && availability !== 'missing';

    const onError = useCallback(
      (error: Error, errorTimelineId: string) => {
        addError(error, {
          title: i18n.TIMELINE_ERROR_TITLE,
          toastMessage: i18n.FAILED_TO_RETRIEVE_TIMELINE(errorTimelineId),
        });
      },
      [addError]
    );

    const onClick = useCallback(() => {
      if (isDisabled) return;
      handleTimelineClick(timelineId, onError);
    }, [handleTimelineClick, isDisabled, onError, timelineId]);

    const testSubjSuffix = isDeleted ? '-deleted' : '';
    const label = isDeleted ? i18n.REMOVED_TIMELINE_LABEL : i18n.ADDED_TIMELINE_LABEL;
    const dataTestSubj = `timeline-user-action-${savedObjectId}${testSubjSuffix}`;

    if (availability === 'loading') {
      return (
        <span data-test-subj={dataTestSubj}>
          {`${label} `}
          <EuiLoadingSpinner size="s" data-test-subj={`${dataTestSubj}-loading`} />
        </span>
      );
    }

    return (
      <UserActionTitle
        label={showLink ? label : `${label} ${title}`}
        link={
          showLink
            ? {
                targetId: timelineId,
                label: title,
                dataTestSubj: `timeline-attachment-link-${timelineId}${testSubjSuffix}`,
                onClick,
              }
            : undefined
        }
        dataTestSubj={dataTestSubj}
      />
    );
  }
);
TimelineLink.displayName = 'TimelineLink';
