/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { SEVERITY, bold, richTitleFromParts } from '@kbn/notification-center-plugin/common';
import type {
  NotificationSender,
  TitlePart,
  NotificationSubmitInput,
} from '@kbn/notification-center-plugin/common';
import type { SubmitNotificationResult } from '@kbn/notification-center-plugin/server';
import { OWNER_INFO, SECURITY_SOLUTION_OWNER } from '../../../common/constants';
import type { CaseAssignees } from '../../../common/types/domain';
import type { CaseSavedObjectTransformed } from '../../common/types/case';
import type { User } from '../../common/types/user';

const MAX_NOTIFICATION_TEXT_LENGTH = 256;
const MAX_CTA_LINK_LENGTH = 200;

const SECURITY_CASE_PATH_PREFIX = `${OWNER_INFO[SECURITY_SOLUTION_OWNER].appBasePath}${OWNER_INFO[SECURITY_SOLUTION_OWNER].casesBasePath}`;

type AssigneeNotificationType = 'assignment' | 'unassignment';

/** Submitter bound to one cases assignee-change notification type. */
export interface CaseAssigneeNotificationSubmitter<T extends AssigneeNotificationType> {
  submit: (input: NotificationSubmitInput<'cases', T>) => Promise<SubmitNotificationResult>;
}

/** Submitter bound to the cases assignment notification type. */
export type CaseAssignmentNotificationSubmitter = CaseAssigneeNotificationSubmitter<'assignment'>;

/** Submitter bound to the cases unassignment notification type. */
export type CaseUnassignmentNotificationSubmitter =
  CaseAssigneeNotificationSubmitter<'unassignment'>;

export interface CaseAssignmentNotificationInput {
  assignees: CaseAssignees;
  theCase: CaseSavedObjectTransformed;
  /** User who assigned the case. Recorded as the notification sender. */
  assignedBy: User;
  spaceId: string;
  logger: Logger;
}

const trimmed = (value: string | null | undefined): string | undefined => {
  const next = value?.trim();
  return next ? next.slice(0, MAX_NOTIFICATION_TEXT_LENGTH) : undefined;
};

/**
 * Stands in for the case title while the sentence is translated, so translators can reorder it.
 * `notificationTitle` splits on it afterwards and puts the title back in bold.
 */
const CASE_TITLE_TOKEN = '\u0001caseTitle\u0001';

const assignedBySenderTitle = (): string =>
  i18n.translate('xpack.cases.assignmentNotification.assignedBySenderTitle', {
    defaultMessage: 'assigned you to {caseTitle}',
    description:
      'Notification title shown after the sender name. The full sentence reads "{sender} assigned you to {caseTitle}".',
    values: { caseTitle: CASE_TITLE_TOKEN },
  });

const assignedTitle = (): string =>
  i18n.translate('xpack.cases.assignmentNotification.assignedTitle', {
    defaultMessage: 'You were assigned to {caseTitle}',
    values: { caseTitle: CASE_TITLE_TOKEN },
  });

const unassignedBySenderTitle = (): string =>
  i18n.translate('xpack.cases.assignmentNotification.unassignedBySenderTitle', {
    defaultMessage: 'unassigned you from {caseTitle}',
    description:
      'Notification title shown after the sender name. The full sentence reads "{sender} unassigned you from {caseTitle}".',
    values: { caseTitle: CASE_TITLE_TOKEN },
  });

const unassignedTitle = (): string =>
  i18n.translate('xpack.cases.assignmentNotification.unassignedTitle', {
    defaultMessage: 'You were unassigned from {caseTitle}',
    values: { caseTitle: CASE_TITLE_TOKEN },
  });

const viewCaseLinkText = (): string =>
  i18n.translate('xpack.cases.assignmentNotification.viewCaseLinkText', {
    defaultMessage: 'View case',
  });

/** Internal path for a security case. The bell prepends the space base path. */
export const securityCaseAssignmentLink = (caseId: string): string | undefined => {
  const link = `${SECURITY_CASE_PATH_PREFIX}/${encodeURIComponent(caseId)}`;
  if (!link.startsWith('/') || link.length > MAX_CTA_LINK_LENGTH) {
    return undefined;
  }
  return link;
};

const recipientProfileUids = (assignees: CaseAssignees, assignedBy: User): string[] => {
  const assignerUid = trimmed(assignedBy.profile_uid);
  return [
    ...new Set(
      assignees
        .map(({ uid }) => trimmed(uid))
        .filter((uid): uid is string => uid !== undefined && uid !== assignerUid)
    ),
  ];
};

const senderFor = (assignedBy: User): NotificationSender | undefined => {
  const id = trimmed(assignedBy.profile_uid) ?? trimmed(assignedBy.username);
  if (!id) {
    return undefined;
  }
  const name = trimmed(assignedBy.full_name) ?? trimmed(assignedBy.username);
  return name ? { id, name } : { id };
};

const notificationTitle = (
  kind: AssigneeNotificationType,
  caseTitle: string,
  senderName: string | undefined
) => {
  const message =
    kind === 'unassignment'
      ? senderName
        ? unassignedBySenderTitle()
        : unassignedTitle()
      : senderName
      ? assignedBySenderTitle()
      : assignedTitle();
  // The case name is bold; the rest of the translated sentence stays plain.
  const parts: TitlePart[] = message
    .split(CASE_TITLE_TOKEN)
    .flatMap((text, index) => (index === 0 ? [text] : [bold(caseTitle), text]));
  return richTitleFromParts(parts, MAX_NOTIFICATION_TEXT_LENGTH);
};

/** Timeseries event segment. Colons are reserved for the notification id. */
const assignmentEvent = (caseId: string): string | undefined => {
  const event = caseId.replaceAll(':', '_').trim();
  return event.length > 0 ? event : undefined;
};

const submitAssigneeChangeNotification = async <T extends AssigneeNotificationType>(
  submitter: CaseAssigneeNotificationSubmitter<T> | undefined,
  { assignees, theCase, assignedBy, spaceId, logger }: CaseAssignmentNotificationInput,
  kind: T
): Promise<void> => {
  if (!submitter || theCase.attributes.owner !== SECURITY_SOLUTION_OWNER) {
    return;
  }

  const profileUid = recipientProfileUids(assignees, assignedBy);
  if (profileUid.length === 0) {
    return;
  }

  const caseId = theCase.id.trim();
  const event = assignmentEvent(caseId);
  if (!event) {
    logger.warn(`Skipping case ${kind} notification. Case id "${theCase.id}" is empty.`);
    return;
  }

  const sender = senderFor(assignedBy);
  const caseTitle = trimmed(theCase.attributes.title) ?? caseId;
  const link = securityCaseAssignmentLink(caseId);

  try {
    await submitter.submit({
      event,
      epochMs: Date.now(),
      ...notificationTitle(kind, caseTitle, sender?.name),
      severity: SEVERITY.info,
      profile_uid: profileUid,
      space_ids: [spaceId],
      ...(sender && { sender }),
      ...(link && { cta: { link, linkText: viewCaseLinkText() } }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(`Error submitting case ${kind} notification: ${message}`);
  }
};

/** Alert users newly assigned to a security case. Skips when Notification Center is unavailable. */
export const submitCaseAssignmentNotification = (
  submitter: CaseAssignmentNotificationSubmitter | undefined,
  input: CaseAssignmentNotificationInput
): Promise<void> => submitAssigneeChangeNotification(submitter, input, 'assignment');

/** Alert users removed from a security case. Skips when Notification Center is unavailable. */
export const submitCaseUnassignmentNotification = (
  submitter: CaseUnassignmentNotificationSubmitter | undefined,
  input: CaseAssignmentNotificationInput
): Promise<void> => submitAssigneeChangeNotification(submitter, input, 'unassignment');
