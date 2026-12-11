/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import pMap from 'p-map';
import { MAX_CONCURRENT_SEARCHES } from '../../../common/constants';
import type { User } from '../../common/types/user';
import type { EmailNotificationService } from './email_notification_service';
import {
  submitCaseAssignmentNotification,
  submitCaseUnassignmentNotification,
  type CaseAssignmentNotificationSubmitter,
  type CaseUnassignmentNotificationSubmitter,
} from './case_assignment_notification';
import type { NotificationService, NotifyAssigneesArgs } from './types';

/**
 * Sends assignee email plus Notification Center alerts for security case assignment changes.
 */
export class AssigneeNotificationService implements NotificationService {
  private readonly emailNotificationService: EmailNotificationService;
  private readonly submitter?: CaseAssignmentNotificationSubmitter;
  private readonly unassignmentSubmitter?: CaseUnassignmentNotificationSubmitter;
  private readonly assignedBy: User;
  private readonly spaceId: string;
  private readonly logger: Logger;

  constructor({
    emailNotificationService,
    submitter,
    unassignmentSubmitter,
    assignedBy,
    spaceId,
    logger,
  }: {
    emailNotificationService: EmailNotificationService;
    submitter?: CaseAssignmentNotificationSubmitter;
    unassignmentSubmitter?: CaseUnassignmentNotificationSubmitter;
    assignedBy: User;
    spaceId: string;
    logger: Logger;
  }) {
    this.emailNotificationService = emailNotificationService;
    this.submitter = submitter;
    this.unassignmentSubmitter = unassignmentSubmitter;
    this.assignedBy = assignedBy;
    this.spaceId = spaceId;
    this.logger = logger;
  }

  public async notifyAssignees(args: NotifyAssigneesArgs): Promise<void> {
    await Promise.all([
      this.emailNotificationService.notifyAssignees(args),
      this.submitAssignment(args),
    ]);
  }

  public async bulkNotifyAssignees(args: NotifyAssigneesArgs[]): Promise<void> {
    await Promise.all([
      this.emailNotificationService.bulkNotifyAssignees(args),
      pMap(args, (item) => this.submitAssignment(item), {
        concurrency: MAX_CONCURRENT_SEARCHES,
      }),
    ]);
  }

  public async bulkNotifyUnassigned(args: NotifyAssigneesArgs[]): Promise<void> {
    await pMap(args, (item) => this.submitUnassignment(item), {
      concurrency: MAX_CONCURRENT_SEARCHES,
    });
  }

  private submitAssignment(args: NotifyAssigneesArgs): Promise<void> {
    return submitCaseAssignmentNotification(this.submitter, {
      ...args,
      assignedBy: this.assignedBy,
      spaceId: this.spaceId,
      logger: this.logger,
    });
  }

  private submitUnassignment(args: NotifyAssigneesArgs): Promise<void> {
    return submitCaseUnassignmentNotification(this.unassignmentSubmitter, {
      ...args,
      assignedBy: this.assignedBy,
      spaceId: this.spaceId,
      logger: this.logger,
    });
  }
}
