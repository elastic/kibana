/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { mockCases } from '../../mocks';
import { AssigneeNotificationService } from './assignee_notification_service';
import {
  securityCaseAssignmentLink,
  submitCaseAssignmentNotification,
  submitCaseUnassignmentNotification,
  type CaseAssignmentNotificationSubmitter,
  type CaseUnassignmentNotificationSubmitter,
} from './case_assignment_notification';
import type { EmailNotificationService } from './email_notification_service';
import type { User } from '../../common/types/user';

const ASSIGNED_AT = '2026-06-01T12:00:00.000Z';

const assignedBy: User = {
  profile_uid: 'u_assigner',
  full_name: 'Casey Analyst',
  username: 'casey',
  email: 'casey@elastic.co',
};

describe('submitCaseAssignmentNotification', () => {
  const logger = loggingSystemMock.createLogger();
  const theCase = mockCases[0];
  let submitter: jest.Mocked<CaseAssignmentNotificationSubmitter>;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(ASSIGNED_AT));
    jest.clearAllMocks();
    submitter = { submit: jest.fn().mockResolvedValue({ status: 'submitted' }) };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('addresses the new assignees, names the assigner and the case, and links to the case', async () => {
    await submitCaseAssignmentNotification(submitter, {
      assignees: [{ uid: 'u_one' }, { uid: 'u_two' }, { uid: 'u_one' }],
      theCase,
      assignedBy,
      spaceId: 'security',
      logger,
    });

    expect(submitter.submit).toHaveBeenCalledWith({
      event: theCase.id,
      epochMs: new Date(ASSIGNED_AT).getTime(),
      title: `assigned you to ${theCase.attributes.title}`,
      title_segments: [
        { text: 'assigned you to ' },
        { text: theCase.attributes.title, style: 'bold' },
      ],
      severity: 'info',
      profile_uid: ['u_one', 'u_two'],
      space_ids: ['security'],
      sender: { id: assignedBy.profile_uid, name: assignedBy.full_name },
      cta: {
        link: `/app/security/cases/${theCase.id}`,
        linkText: 'View case',
      },
    });
  });

  it('leaves the assigner off the recipient list', async () => {
    await submitCaseAssignmentNotification(submitter, {
      assignees: [{ uid: 'u_assigner' }, { uid: 'u_one' }],
      theCase,
      assignedBy,
      spaceId: 'default',
      logger,
    });

    expect(submitter.submit).toHaveBeenCalledWith(
      expect.objectContaining({ profile_uid: ['u_one'], space_ids: ['default'] })
    );
  });

  it('uses the username as the sender when the assigner has no profile', async () => {
    await submitCaseAssignmentNotification(submitter, {
      assignees: [{ uid: 'u_one' }],
      theCase,
      assignedBy: { ...assignedBy, profile_uid: undefined, full_name: null },
      spaceId: 'default',
      logger,
    });

    expect(submitter.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        title: `assigned you to ${theCase.attributes.title}`,
        title_segments: [
          { text: 'assigned you to ' },
          { text: theCase.attributes.title, style: 'bold' },
        ],
        sender: { id: 'casey', name: 'casey' },
      })
    );
  });

  it('names the case without a sender when the assigner cannot be identified', async () => {
    await submitCaseAssignmentNotification(submitter, {
      assignees: [{ uid: 'u_one' }],
      theCase,
      assignedBy: { username: null, full_name: null, email: null },
      spaceId: 'default',
      logger,
    });

    expect(submitter.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        title: `You were assigned to ${theCase.attributes.title}`,
        title_segments: [
          { text: 'You were assigned to ' },
          { text: theCase.attributes.title, style: 'bold' },
        ],
      })
    );
    expect(submitter.submit.mock.calls[0][0].sender).toBeUndefined();
  });

  it('keeps colons out of the notification event id', async () => {
    await submitCaseAssignmentNotification(submitter, {
      assignees: [{ uid: 'u_one' }],
      theCase: { ...theCase, id: 'case:id' },
      assignedBy,
      spaceId: 'default',
      logger,
    });

    expect(submitter.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'case_id',
        cta: { link: '/app/security/cases/case%3Aid', linkText: 'View case' },
      })
    );
  });

  it('omits the call to action when the case link is too long', async () => {
    const caseId = 'c'.repeat(190);

    await submitCaseAssignmentNotification(submitter, {
      assignees: [{ uid: 'u_one' }],
      theCase: { ...theCase, id: caseId },
      assignedBy,
      spaceId: 'default',
      logger,
    });

    expect(securityCaseAssignmentLink(caseId)).toBeUndefined();
    expect(submitter.submit.mock.calls[0][0].cta).toBeUndefined();
  });

  it('does not submit for a non-security case', async () => {
    await submitCaseAssignmentNotification(submitter, {
      assignees: [{ uid: 'u_one' }],
      theCase: {
        ...theCase,
        attributes: { ...theCase.attributes, owner: 'observability' },
      },
      assignedBy,
      spaceId: 'default',
      logger,
    });

    expect(submitter.submit).not.toHaveBeenCalled();
  });

  it('does not submit when Notification Center is disabled or only the assigner was added', async () => {
    await submitCaseAssignmentNotification(undefined, {
      assignees: [{ uid: 'u_one' }],
      theCase,
      assignedBy,
      spaceId: 'default',
      logger,
    });
    await submitCaseAssignmentNotification(submitter, {
      assignees: [{ uid: 'u_assigner' }],
      theCase,
      assignedBy,
      spaceId: 'default',
      logger,
    });

    expect(submitter.submit).not.toHaveBeenCalled();
  });

  it('logs and continues when the submit fails', async () => {
    submitter.submit.mockRejectedValue(new Error('data stream unavailable'));

    await expect(
      submitCaseAssignmentNotification(submitter, {
        assignees: [{ uid: 'u_one' }],
        theCase,
        assignedBy,
        spaceId: 'default',
        logger,
      })
    ).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      'Error submitting case assignment notification: data stream unavailable'
    );
  });
});

describe('submitCaseUnassignmentNotification', () => {
  const logger = loggingSystemMock.createLogger();
  const theCase = mockCases[0];
  let submitter: jest.Mocked<CaseUnassignmentNotificationSubmitter>;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(ASSIGNED_AT));
    jest.clearAllMocks();
    submitter = { submit: jest.fn().mockResolvedValue({ status: 'submitted' }) };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('addresses the removed assignees, names who removed them and the case, and links to the case', async () => {
    await submitCaseUnassignmentNotification(submitter, {
      assignees: [{ uid: 'u_one' }],
      theCase,
      assignedBy,
      spaceId: 'security',
      logger,
    });

    expect(submitter.submit).toHaveBeenCalledWith({
      event: theCase.id,
      epochMs: new Date(ASSIGNED_AT).getTime(),
      title: `unassigned you from ${theCase.attributes.title}`,
      title_segments: [
        { text: 'unassigned you from ' },
        { text: theCase.attributes.title, style: 'bold' },
      ],
      severity: 'info',
      profile_uid: ['u_one'],
      space_ids: ['security'],
      sender: { id: assignedBy.profile_uid, name: assignedBy.full_name },
      cta: {
        link: `/app/security/cases/${theCase.id}`,
        linkText: 'View case',
      },
    });
  });
});

describe('AssigneeNotificationService', () => {
  const logger = loggingSystemMock.createLogger();
  const theCase = mockCases[0];
  const emailNotificationService = {
    notifyAssignees: jest.fn().mockResolvedValue(undefined),
    bulkNotifyAssignees: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<EmailNotificationService>;
  let submitter: jest.Mocked<CaseAssignmentNotificationSubmitter>;
  let unassignmentSubmitter: jest.Mocked<CaseUnassignmentNotificationSubmitter>;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(ASSIGNED_AT));
    jest.clearAllMocks();
    submitter = { submit: jest.fn().mockResolvedValue({ status: 'submitted' }) };
    unassignmentSubmitter = { submit: jest.fn().mockResolvedValue({ status: 'submitted' }) };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const createService = () =>
    new AssigneeNotificationService({
      emailNotificationService,
      submitter,
      unassignmentSubmitter,
      assignedBy,
      spaceId: 'default',
      logger,
    });

  it('sends the email and the security case alert together', async () => {
    const args = { assignees: [{ uid: 'u_one' }], theCase };

    await createService().notifyAssignees(args);

    expect(emailNotificationService.notifyAssignees).toHaveBeenCalledWith(args);
    expect(submitter.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        profile_uid: ['u_one'],
        sender: { id: 'u_assigner', name: 'Casey Analyst' },
        title: `assigned you to ${theCase.attributes.title}`,
        title_segments: [
          { text: 'assigned you to ' },
          { text: theCase.attributes.title, style: 'bold' },
        ],
        cta: { link: `/app/security/cases/${theCase.id}`, linkText: 'View case' },
      })
    );
  });

  it('alerts each assigned security case in a bulk update', async () => {
    const args = [
      { assignees: [{ uid: 'u_one' }], theCase },
      { assignees: [{ uid: 'u_two' }], theCase: mockCases[1] },
    ];

    await createService().bulkNotifyAssignees(args);

    expect(emailNotificationService.bulkNotifyAssignees).toHaveBeenCalledWith(args);
    expect(submitter.submit).toHaveBeenCalledTimes(2);
    expect(unassignmentSubmitter.submit).not.toHaveBeenCalled();
  });

  it('alerts removed assignees without sending assignee email', async () => {
    const args = [{ assignees: [{ uid: 'u_one' }], theCase }];

    await createService().bulkNotifyUnassigned(args);

    expect(emailNotificationService.notifyAssignees).not.toHaveBeenCalled();
    expect(emailNotificationService.bulkNotifyAssignees).not.toHaveBeenCalled();
    expect(unassignmentSubmitter.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        profile_uid: ['u_one'],
        sender: { id: 'u_assigner', name: 'Casey Analyst' },
        title: `unassigned you from ${theCase.attributes.title}`,
        title_segments: [
          { text: 'unassigned you from ' },
          { text: theCase.attributes.title, style: 'bold' },
        ],
        cta: { link: `/app/security/cases/${theCase.id}`, linkText: 'View case' },
      })
    );
  });
});
