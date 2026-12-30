/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { groupBy, map, mapValues } from 'lodash';
import type { Address, Attachment, Mailbox, PostalMimeOptions } from 'postal-mime';
import PostalMime from 'postal-mime';
import type { z } from '@kbn/zod/v4';
import type { DataParseEmlStepOutputSchema } from '../../../common/steps/data';

export const MAX_EML_DEPTH = 100;
export const MAX_EML_PARTS = 1_000;

export type ParsedEml = z.infer<DataParseEmlStepOutputSchema>;

const PARSER_OPTIONS: PostalMimeOptions = {
  // Otherwise the body and attachments of an attached email are merged into the outer one.
  forceRfc822Attachments: true,
  maxNestingDepth: MAX_EML_DEPTH,
  maxPartCount: MAX_EML_PARTS,
};

// UTF-8 byte order mark, tab, line feed, carriage return, and space.
const IGNORED_LEADING_BYTES: ReadonlySet<number> = new Set([
  0xef, 0xbb, 0xbf, 0x09, 0x0a, 0x0d, 0x20,
]);

// The parser reads a leading blank line or byte order mark as the end of the headers.
const skipLeadingBytes = (source: Buffer): Buffer =>
  source.subarray(source.findIndex((byte) => !IGNORED_LEADING_BYTES.has(byte)));

const toMailboxes = (addresses: Address[] = []): Mailbox[] =>
  addresses.flatMap((address) => (address.group ? address.group : [address]));

const toAttachment = ({
  filename,
  mimeType,
  content,
}: Attachment): ParsedEml['attachments'][number] => {
  // Content is only a string when the attachmentEncoding option is set.
  const bytes = Buffer.from(content as ArrayBuffer);
  return {
    filename,
    content_type: mimeType,
    size: bytes.length,
    content: bytes.toString('base64'),
  };
};

/** Parses a raw email; attached emails are returned as attachments and are not parsed. */
export const parseEml = async (source: Buffer): Promise<ParsedEml> => {
  const email = await PostalMime.parse(skipLeadingBytes(source), PARSER_OPTIONS);
  // The parser never rejects malformed input, it returns the whole source as the body.
  if (email.headers.length === 0) {
    throw new Error('Source is not an email. If it is base64-encoded, set encoding to base64');
  }
  return {
    from: toMailboxes(email.from && [email.from])[0] ?? null,
    reply_to: toMailboxes(email.replyTo),
    to: toMailboxes(email.to),
    cc: toMailboxes(email.cc),
    bcc: toMailboxes(email.bcc),
    subject: email.subject ?? null,
    date: email.date ?? null,
    message_id: email.messageId ?? null,
    headers: mapValues(groupBy(email.headers, 'key'), (headers) => map(headers, 'value')),
    text: email.text ?? null,
    html: email.html ?? null,
    attachments: email.attachments.map(toAttachment),
  };
};
