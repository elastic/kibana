/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import { UISchemas } from '../../connector_spec';

// The limit of every Matrix ID and alias, in bytes: https://spec.matrix.org/v1.20/appendices/
const MAX_ID_LENGTH = 255;
// The limit of a whole Matrix event, in bytes. The other fields of the event count in it too.
const MAX_TEXT_LENGTH = 65_536;
// Matrix documents no limit for the values below. These limits are ours.
const MAX_NAME_LENGTH = 255;
const MAX_NOTE_LENGTH = 1000;
const MAX_PAGE_TOKEN_LENGTH = 1024;
const MAX_TRANSACTION_ID_LENGTH = 255;
const MAX_USERS = 50;
const MAX_MESSAGES = 100;
export const DEFAULT_MESSAGES = 20;

const HTTPS_PATTERN = /^https:\/\//i;
// Read in the value itself: `search` and `hash` are empty for a lone `?` or `#`.
const QUERY_OR_FRAGMENT_PATTERN = /[?#]/;
const API_PATH_PATTERN = /\/_matrix(\/|$)/i;

const isHomeserverAddress = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { username, password, pathname } = new URL(value);
  const hasCredentials = username !== '' || password !== '';
  return (
    HTTPS_PATTERN.test(value) &&
    !hasCredentials &&
    !QUERY_OR_FRAGMENT_PATTERN.test(value) &&
    !API_PATH_PATTERN.test(pathname)
  );
};

export const MatrixConfigSchema = lazySchema(() =>
  z
    .object({
      homeserverUrl: UISchemas.url('https://matrix.example.com')
        .max(2048)
        // Credentials are refused because axios then drops the Authorization header with the token.
        .refine(isHomeserverAddress, {
          message: i18n.translate(
            'connectorSpecs.matrix.config.homeserverUrl.invalidErrorMessage',
            {
              defaultMessage:
                'Enter the https address of the homeserver, without credentials, /_matrix, a query string, or a fragment.',
            }
          ),
        })
        .describe('The https address of the Matrix homeserver, without /_matrix')
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.matrix.config.homeserverUrl.label', {
            defaultMessage: 'Homeserver URL',
          }),
          helpText: i18n.translate('connectorSpecs.matrix.config.homeserverUrl.helpText', {
            defaultMessage:
              'The address of your Matrix homeserver, for example https://matrix.example.com. This is not the address of the Element or Tchap web app. In Element, open Settings, then Help & About. The address is shown as the account provider.',
          }),
          placeholder: 'https://matrix.example.com',
          validate: { allowedHosts: true },
        }),
    })
    .strict()
);
export type MatrixConfig = z.infer<typeof MatrixConfigSchema>;

const roomId = () =>
  z
    .string()
    .max(MAX_ID_LENGTH)
    .regex(/^!/, {
      message: 'Must be a room ID, which starts with !. An alias does not work here.',
    })
    .describe(
      'ID of the room, which starts with !, such as !O9r8OhMw95K7zgj64oxL:example.com. Use the room_id returned by listRooms, getRoom or createRoom. An alias does not work here.'
    );

const roomIdOrAlias = () =>
  z
    .string()
    .max(MAX_ID_LENGTH)
    .regex(/^[!#]/, {
      message: 'Must be a room ID, which starts with !, or an alias, which starts with #.',
    })
    .describe(
      'ID of the room, such as !O9r8OhMw95K7zgj64oxL:example.com, or its full alias, such as #incident-42:example.com.'
    );

const userId = () =>
  z
    .string()
    .max(MAX_ID_LENGTH)
    .regex(/^@/, { message: 'Must be a full user ID, which starts with @.' });

const text = (max: number, description: string) => z.string().min(1).max(max).describe(description);

export const ListRoomsInputSchema = lazySchema(() => z.object({}).strict());

/** The input of getRoom and joinRoom. */
export const RoomInputSchema = lazySchema(() =>
  z.object({ roomIdOrAlias: roomIdOrAlias() }).strict()
);
export type RoomInput = z.infer<typeof RoomInputSchema>;

export const ListMessagesInputSchema = lazySchema(() =>
  z
    .object({
      roomId: roomId(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_MESSAGES)
        .describe(`Messages per page, 1 to ${MAX_MESSAGES} (default ${DEFAULT_MESSAGES}).`)
        .optional(),
      from: text(
        MAX_PAGE_TOKEN_LENGTH,
        'Where to continue: the end value of the previous page. Leave it out to start with the newest message.'
      ).optional(),
    })
    .strict()
);
export type ListMessagesInput = z.infer<typeof ListMessagesInputSchema>;

export const ListMembersInputSchema = lazySchema(() =>
  z
    .object({
      roomId: roomId(),
      membership: z
        .enum(['join', 'invite', 'knock', 'leave', 'ban'])
        .describe(
          'Return only the people in this state: join (in the room), invite (invited, not in the room yet), knock (asked to join), leave (left, removed, or refused the invitation) or ban. Leave it out to return everyone.'
        )
        .optional(),
    })
    .strict()
);
export type ListMembersInput = z.infer<typeof ListMembersInputSchema>;

export const SearchUsersInputSchema = lazySchema(() =>
  z
    .object({
      searchTerm: text(
        MAX_NAME_LENGTH,
        'Part of the display name or of the Matrix ID, such as ali or @alice:example.com. Case is ignored.'
      ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_USERS)
        .describe(`Maximum number of people to return, 1 to ${MAX_USERS} (default 10).`)
        .optional(),
    })
    .strict()
);
export type SearchUsersInput = z.infer<typeof SearchUsersInputSchema>;

export const CreateRoomInputSchema = lazySchema(() =>
  z
    .object({
      name: text(MAX_NAME_LENGTH, 'Name of the room, such as Incident 42.'),
      topic: z
        .string()
        .max(MAX_NOTE_LENGTH)
        .describe('Topic of the room, shown under its name. Plain text.')
        .optional(),
      inviteUserIds: z
        .array(userId())
        .max(MAX_USERS)
        .describe(
          `Full Matrix IDs of the people to invite, such as @alice:example.com, up to ${MAX_USERS}. By default, a Synapse server accepts 10 and creates nothing when there are more.`
        )
        .optional(),
      alias: z
        .string()
        .min(1)
        .max(MAX_ID_LENGTH)
        // Synapse accepts a # here and creates an alias that starts with ##.
        .regex(/^(?!#)/, {
          message:
            'Must be only the first part of the alias, without # and without the server name.',
        })
        .describe(
          'First part of an alias for the room, without # and without the server name: incident-42 gives #incident-42:example.com. A second room cannot take the same alias, so a repeated call fails with M_ROOM_IN_USE and does not create another room. Every account of the server can read the alias, so do not put the name of a person or of a victim in it.'
        )
        .optional(),
    })
    .strict()
);
export type CreateRoomInput = z.infer<typeof CreateRoomInputSchema>;

/** The input of inviteUser and removeUser. */
export const RoomUserInputSchema = lazySchema(() =>
  z
    .object({
      roomId: roomId(),
      userId: userId().describe(
        'Full Matrix ID of the person, such as @alice:example.com. Use the user_id returned by searchUsers or listMembers. An email address does not work here.'
      ),
      reason: z
        .string()
        .max(MAX_NOTE_LENGTH)
        .describe(
          `Reason for the change, up to ${MAX_NOTE_LENGTH} characters. The members of the room can read it.`
        )
        .optional(),
    })
    .strict()
);
export type RoomUserInput = z.infer<typeof RoomUserInputSchema>;

export const SendMessageInputSchema = lazySchema(() =>
  z
    .object({
      roomId: roomId(),
      message: text(
        MAX_TEXT_LENGTH,
        'Text of the message. Plain text: Markdown and HTML are shown as they are. The server refuses a message over 65,536 bytes, html and the other fields included.'
      ),
      html: text(
        MAX_TEXT_LENGTH,
        'The same message as HTML, such as <strong>High</strong> alert on host-1. Clients that show HTML use it in place of message.'
      ).optional(),
      mentionUserIds: z
        .array(userId())
        .max(MAX_USERS)
        .describe(
          `Full Matrix IDs of the people to notify with a mention, such as @alice:example.com, up to ${MAX_USERS}. Nobody is mentioned by default, even when the text contains a name or @room.`
        )
        .optional(),
      mentionRoom: z
        .boolean()
        .describe(
          'Whether to notify everyone in the room, like @room. The account needs the power level 50 in the room. Without it, the message is sent but does not notify the room.'
        )
        .optional(),
      threadId: z
        .string()
        .max(MAX_ID_LENGTH)
        .regex(/^\$/, { message: 'Must be an event ID, which starts with $.' })
        .describe(
          'To answer in a thread, the event_id of the first message of the thread, returned by sendMessage or listMessages.'
        )
        .optional(),
      transactionId: z
        .string()
        .min(1)
        .max(MAX_TRANSACTION_ID_LENGTH)
        // encodeURIComponent keeps both, and the request would reach another path.
        .refine((value) => value !== '.' && value !== '..', { message: 'Must not be . or ..' })
        .describe(
          'Your own ID for this message, such as the alert ID followed by the step name. When a call is repeated with the same ID in the same room, the server does not post a second message and returns the event_id of the first one. Use another ID when the text changes: the server drops the new text without an error. Synapse remembers an ID for 24 hours, and only for the same device ID. Without transactionId, every call posts a message.'
        )
        .optional(),
    })
    .strict()
);
export type SendMessageInput = z.infer<typeof SendMessageInputSchema>;
