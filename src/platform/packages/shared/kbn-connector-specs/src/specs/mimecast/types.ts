/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  DEFAULT_PAGE_SIZE,
  GATEWAY_PAGE_SIZE_MAX,
  GROUP_PAGE_SIZE_MAX,
  MESSAGE_IDS_MAX,
  POLICY_PAGE_SIZE_MAX,
  THREAT_FEED_DEFAULT_MAX_LENGTH,
  THREAT_FEED_MAX_LENGTH,
} from './constants';

const text = (max: number) => z.string().trim().min(1).max(max);

const dateTime = (what: string) =>
  z.iso
    .datetime({ offset: true })
    .max(40)
    .optional()
    .describe(`${what}, ISO 8601 with a time zone, for example 2026-12-01T00:00:00Z.`);

const pageSize = (max: number, fallback: number = DEFAULT_PAGE_SIZE) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(fallback)
    .describe(
      `Items per page, 1 to ${max} (default ${fallback}). Keep pages small and page with pageToken.`
    );

const pageToken = (from: string) =>
  text(4096)
    .optional()
    .describe(`Next-page token: ${from} of the previous response, sent back unchanged.`);

const searchItem = <T extends [string, ...string[]]>(fields: T) =>
  z.strictObject({
    fieldName: z.enum(fields).describe(`Field to search: ${fields.join(', ')}.`),
    value: text(1024).describe('Value to search for.'),
  });

const groupIdField = () =>
  text(2048)
    .refine((value) => value !== '.' && value !== '..', { message: 'Not a group id' })
    .describe('Group id (findGroups groups[].id).');

const memberValueField = (verb: string) =>
  text(512).describe(
    `Email address or domain to ${verb}. A value with @ is sent as an email address, any other value as a domain.`
  );

// Remediation and threat intelligence

export const CreateRemediationIncidentInputSchema = lazySchema(() =>
  z
    .strictObject({
      searchBy: z
        .enum(['hash', 'url', 'message_ids'])
        .describe('What identifies the mail to remove: hash, url or message_ids.'),
      reason: text(1024).describe('Reason recorded on the incident.'),
      hash: text(256)
        .optional()
        .describe('File hash of an attachment (searchBy hash). Image hashes are not supported.'),
      url: text(8192)
        .optional()
        .describe('Decoded URL found in the mail (searchBy url), not a Mimecast rewritten link.'),
      messageIds: z
        .array(text(1024))
        .min(1)
        .max(MESSAGE_IDS_MAX)
        .optional()
        .describe(
          `Message IDs including the < > delimiters (searchBy message_ids), up to ${MESSAGE_IDS_MAX}.`
        ),
      start: dateTime('Start of the delivery window (default: start of the last calendar month)'),
      end: dateTime('End of the delivery window (default: now)'),
    })
    .refine(
      (input) =>
        (input.searchBy === 'hash' && input.hash !== undefined) ||
        (input.searchBy === 'url' && input.url !== undefined) ||
        (input.searchBy === 'message_ids' && input.messageIds !== undefined),
      { message: 'Give the value that matches searchBy: hash, url or messageIds' }
    )
);
export type CreateRemediationIncidentInput = z.infer<typeof CreateRemediationIncidentInputSchema>;

export const GetRemediationIncidentInputSchema = lazySchema(() =>
  z.strictObject({
    id: text(2048).describe(
      'Remediation incident id (findRemediationIncidents data[0].incidents[].id).'
    ),
  })
);
export type GetRemediationIncidentInput = z.infer<typeof GetRemediationIncidentInputSchema>;

export const FindRemediationIncidentsInputSchema = lazySchema(() =>
  z
    .strictObject({
      start: dateTime('Start of the window'),
      end: dateTime('End of the window'),
      searchBy: searchItem(['all', 'code', 'file_hash', 'reason'])
        .optional()
        .describe('One search: {fieldName: all, code, file_hash or reason; value}.'),
      filterBy: z
        .array(
          z.strictObject({
            fieldName: z.enum(['type']).describe('Always type.'),
            value: z
              .enum(['notify_only', 'automatic', 'manual', 'restore'])
              .describe('Incident type.'),
          })
        )
        .max(4)
        .optional()
        .describe(
          'Filters by incident type: {fieldName: type, value: notify_only, automatic, manual or restore}.'
        ),
      pageSize: pageSize(GATEWAY_PAGE_SIZE_MAX),
      pageToken: pageToken('meta.pagination.next'),
    })
    .refine(
      (input) =>
        input.start !== undefined ||
        input.end !== undefined ||
        input.searchBy !== undefined ||
        input.filterBy !== undefined,
      { message: 'Give at least one of start, end, searchBy or filterBy' }
    )
);
export type FindRemediationIncidentsInput = z.infer<typeof FindRemediationIncidentsInputSchema>;

export const GetThreatFeedInputSchema = lazySchema(() =>
  z.strictObject({
    feedType: z
      .enum(['malware_customer', 'malware_grid'])
      .optional()
      .describe('malware_customer (your account, default) or malware_grid (all customers).'),
    fileType: z.enum(['csv', 'stix']).optional().describe('csv (default) or stix.'),
    start: dateTime('Start of the window, at most 7 days before now'),
    end: dateTime('End of the window (default: now)'),
    token: text(2048).optional().describe('Token from a previous response to continue the feed.'),
    maxLength: z
      .number()
      .int()
      .min(1)
      .max(THREAT_FEED_MAX_LENGTH)
      .default(THREAT_FEED_DEFAULT_MAX_LENGTH)
      .describe(
        `Most characters of feed text returned in content, 1 to ${THREAT_FEED_MAX_LENGTH} (default ${THREAT_FEED_DEFAULT_MAX_LENGTH}); a longer feed is cut and truncated is true.`
      ),
  })
);
export type GetThreatFeedInput = z.infer<typeof GetThreatFeedInputSchema>;

// Held messages

export const ListHeldMessagesInputSchema = lazySchema(() =>
  z.strictObject({
    admin: z
      .boolean()
      .optional()
      .describe('true lists the held messages of the whole account (default false).'),
    mailbox: text(512)
      .optional()
      .describe('Mailbox whose held messages are listed; ignored when admin is true.'),
    start: dateTime('Start of the window'),
    end: dateTime('End of the window (default: now)'),
    searchBy: z
      .array(searchItem(['all', 'from', 'to', 'subject', 'senderIP', 'heldReason', 'policyInfo']))
      .max(10)
      .optional()
      .describe(
        'Searches: {fieldName: all, from, to, subject, senderIP, heldReason or policyInfo; value}.'
      ),
    filterBy: z
      .array(
        z.strictObject({
          fieldName: z
            .enum(['route', 'heldGroup', 'attachments', 'spamverdict'])
            .describe('Field to filter on: route, heldGroup, attachments or spamverdict.'),
          value: text(1024).describe('Value to filter on.'),
        })
      )
      .max(10)
      .optional()
      .describe('Filters: {fieldName: route, heldGroup, attachments or spamverdict; value}.'),
    pageSize: pageSize(GATEWAY_PAGE_SIZE_MAX),
    pageToken: pageToken('meta.pagination.next'),
  })
);
export type ListHeldMessagesInput = z.infer<typeof ListHeldMessagesInputSchema>;

const secureIdField = () =>
  text(2048).describe('Secure id of the held message (listHeldMessages data[0].heldEmails[].id).');

export const ReleaseHeldMessageInputSchema = lazySchema(() =>
  z.strictObject({ secureId: secureIdField() })
);
export type ReleaseHeldMessageInput = z.infer<typeof ReleaseHeldMessageInputSchema>;

export const RejectHeldMessageInputSchema = lazySchema(() =>
  z.strictObject({
    secureId: secureIdField(),
    reasonType: z
      .enum([
        'MESSAGE CONTAINS UNDESIRABLE CONTENT',
        'MESSAGE CONTAINS CONFIDENTIAL INFORMATION',
        'REVIEWER DISAPPROVES OF CONTENT',
        'INAPPROPRIATE COMMUNICATION',
        'MESSAGE GOES AGAINST EMAIL POLICIES',
      ])
      .optional()
      .describe('Rejection reason type.'),
    message: text(4096).optional().describe('Rejection message returned to the sender.'),
    notify: z
      .boolean()
      .optional()
      .describe('Deliver a rejection notification to the sender (default false).'),
  })
);
export type RejectHeldMessageInput = z.infer<typeof RejectHeldMessageInputSchema>;

// Senders

export const PermitOrBlockSenderInputSchema = lazySchema(() =>
  z.strictObject({
    sender: text(512).describe('Sender email address or domain.'),
    to: text(512).describe('Recipient email address the entry applies to.'),
    action: z
      .enum(['permit', 'block'])
      .describe('permit lets the sender bypass spam checks; block rejects its mail.'),
  })
);
export type PermitOrBlockSenderInput = z.infer<typeof PermitOrBlockSenderInputSchema>;

export const RemoveManagedSenderInputSchema = lazySchema(() =>
  z.strictObject({
    sender: text(512).describe('Sender email address or domain of the entry to remove.'),
    to: text(512).describe('Recipient email address the entry applies to.'),
  })
);
export type RemoveManagedSenderInput = z.infer<typeof RemoveManagedSenderInputSchema>;

export const ListBlockedSenderPoliciesInputSchema = lazySchema(() =>
  z.strictObject({
    pageSize: pageSize(POLICY_PAGE_SIZE_MAX),
    pageToken: pageToken('nextPage'),
  })
);
export type ListBlockedSenderPoliciesInput = z.infer<typeof ListBlockedSenderPoliciesInputSchema>;

// Tracking and URLs

export const SearchMessagesInputSchema = lazySchema(() =>
  z
    .strictObject({
      from: text(512).optional().describe('Sender address or domain.'),
      to: text(512).optional().describe('Recipient address or domain.'),
      subject: text(1024).optional().describe('Subject text.'),
      senderIP: text(64).optional().describe('Sending IP address.'),
      url: text(8192).optional().describe('URL in the message.'),
      start: dateTime(
        'Start of the window, at most about 30 days ago (Mimecast refuses an older start)'
      ),
      end: dateTime('End of the window'),
      route: z
        .array(z.enum(['all', 'internal', 'outbound', 'inbound', 'external']))
        .max(5)
        .optional()
        .describe('Routes to include: all, internal, outbound, inbound or external.'),
      status: z
        .array(
          z.enum([
            'processing',
            'delivery',
            'system',
            'held',
            'accepted',
            'bulk_processing',
            'bulk_delivery',
            'bounced',
            'deferred',
            'rejected',
            'archived',
          ])
        )
        .max(11)
        .optional()
        .describe('Message statuses to include, for example held, bounced or rejected.'),
      searchReason: text(1024).optional().describe('Reason for the search, recorded for audit.'),
    })
    .refine(
      (input) =>
        [input.from, input.to, input.subject, input.senderIP, input.url].some(
          (value) => value !== undefined
        ),
      { message: 'Give at least one of from, to, subject, senderIP or url' }
    )
);
export type SearchMessagesInput = z.infer<typeof SearchMessagesInputSchema>;

export const GetMessageInfoInputSchema = lazySchema(() =>
  z.strictObject({
    id: text(2048).describe('Tracked message id (searchMessages data[0].trackedEmails[].id).'),
  })
);
export type GetMessageInfoInput = z.infer<typeof GetMessageInfoInputSchema>;

export const DecodeUrlInputSchema = lazySchema(() =>
  z.strictObject({
    url: text(8192).describe(
      'Mimecast rewritten URL, for example https://protect-xx.mimecast.com/s/abc.'
    ),
  })
);
export type DecodeUrlInput = z.infer<typeof DecodeUrlInputSchema>;

export const CreateManagedUrlInputSchema = lazySchema(() =>
  z.strictObject({
    url: text(8192)
      .refine((value) => !value.includes('#'), {
        message: 'The URL must not contain a fragment (#)',
      })
      .describe('URL or domain, without a fragment (#).'),
    action: z.enum(['block', 'permit']).describe('block or permit.'),
    matchType: z
      .enum(['explicit', 'domain'])
      .optional()
      .describe('explicit matches the full URL, domain the whole domain.'),
    comment: text(1024).optional().describe('Why the entry was added.'),
    disableRewrite: z.boolean().optional().describe('Do not rewrite the URL (permit only).'),
    disableLogClick: z.boolean().optional().describe('Do not log clicks (default false).'),
    disableUserAwareness: z
      .boolean()
      .optional()
      .describe('Do not apply user awareness (permit only).'),
  })
);
export type CreateManagedUrlInput = z.infer<typeof CreateManagedUrlInputSchema>;

export const ListManagedUrlsInputSchema = lazySchema(() =>
  z
    .strictObject({
      domainOrUrl: text(8192).optional().describe('Domain or URL to look for.'),
      domainOrComment: text(1024).optional().describe('Domain or comment text to look for.'),
      exactMatch: z
        .boolean()
        .optional()
        .describe(
          'Exact match on the filter (default false). With true Mimecast matches the whole URL, so a bare domain finds nothing: leave it false to search by domain.'
        ),
      filterBy: z
        .array(
          z.strictObject({
            fieldName: z.enum(['overridetype']).describe('Always overridetype.'),
            value: z.enum(['all', 'permitted', 'blocked']).describe('all, permitted or blocked.'),
          })
        )
        .max(5)
        .optional()
        .describe('Filters: {fieldName: overridetype, value: all, permitted or blocked}.'),
      pageSize: z
        .number()
        .int()
        .min(1)
        .max(GATEWAY_PAGE_SIZE_MAX)
        .optional()
        .describe(
          `Items per page, 1 to ${GATEWAY_PAGE_SIZE_MAX} (default: the Mimecast page size). Keep pages small and page with pageToken.`
        ),
      pageToken: text(2048)
        .optional()
        .describe(
          'Next-page token: meta.pagination.next of the previous response, sent back unchanged.'
        ),
    })
    .refine((input) => input.domainOrUrl !== undefined || input.domainOrComment !== undefined, {
      message: 'Give domainOrUrl or domainOrComment',
    })
);
export type ListManagedUrlsInput = z.infer<typeof ListManagedUrlsInputSchema>;

export const DeleteManagedUrlInputSchema = lazySchema(() =>
  z.strictObject({
    id: text(2048).describe('Managed URL entry id, from listManagedUrls or createManagedUrl.'),
  })
);
export type DeleteManagedUrlInput = z.infer<typeof DeleteManagedUrlInputSchema>;

// Groups

export const FindGroupsInputSchema = lazySchema(() =>
  z.strictObject({
    source: z
      .enum(['cloud', 'ldap'])
      .optional()
      .describe(
        'cloud (groups created in Mimecast, the ones you can edit) or ldap (synchronised); both when omitted.'
      ),
    query: text(256)
      .optional()
      .describe('Case-insensitive contains filter on the group description.'),
    pageSize: pageSize(GROUP_PAGE_SIZE_MAX, GROUP_PAGE_SIZE_MAX),
    pageToken: pageToken('nextPage'),
  })
);
export type FindGroupsInput = z.infer<typeof FindGroupsInputSchema>;

export const ListGroupMembersInputSchema = lazySchema(() =>
  z.strictObject({
    groupId: groupIdField(),
    domain: text(512).optional().describe('Only members in this domain.'),
    pageSize: pageSize(GROUP_PAGE_SIZE_MAX, GROUP_PAGE_SIZE_MAX),
    pageToken: pageToken('nextPage'),
  })
);
export type ListGroupMembersInput = z.infer<typeof ListGroupMembersInputSchema>;

export const AddGroupMemberInputSchema = lazySchema(() =>
  z.strictObject({
    groupId: groupIdField(),
    value: memberValueField('add'),
    note: text(100).optional().describe('Note stored with the member, at most 100 characters.'),
  })
);
export type AddGroupMemberInput = z.infer<typeof AddGroupMemberInputSchema>;

export const RemoveGroupMemberInputSchema = lazySchema(() =>
  z.strictObject({
    groupId: groupIdField(),
    value: memberValueField('remove'),
  })
);
export type RemoveGroupMemberInput = z.infer<typeof RemoveGroupMemberInputSchema>;
