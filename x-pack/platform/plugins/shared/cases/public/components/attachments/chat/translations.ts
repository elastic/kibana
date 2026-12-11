/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const CHATS = i18n.translate('xpack.cases.attachment.chat.displayName', {
  defaultMessage: 'Chats',
});

export const ADDED_CHAT = i18n.translate('xpack.cases.attachment.chat.addedChat', {
  defaultMessage: 'added chat',
});

export const ADDED_INVESTIGATION = i18n.translate(
  'xpack.cases.attachment.chat.addedInvestigation',
  {
    defaultMessage: 'added AlertZero investigation',
  }
);

export const REMOVED_CHAT = i18n.translate('xpack.cases.attachment.chat.removedChat', {
  defaultMessage: 'removed chat',
});

export const REMOVED_INVESTIGATION = i18n.translate(
  'xpack.cases.attachment.chat.removedInvestigation',
  {
    defaultMessage: 'removed AlertZero investigation',
  }
);

export const CHATS_COUNT = (count: number) =>
  i18n.translate('xpack.cases.attachment.chat.chatsCount', {
    defaultMessage: '{count, plural, one {# chat} other {# chats}}',
    values: { count },
  });

export const UNTITLED_CHAT = i18n.translate('xpack.cases.attachment.chat.untitled', {
  defaultMessage: 'Untitled chat',
});

export const TYPE_BADGE_INVESTIGATION = i18n.translate(
  'xpack.cases.attachment.chat.typeInvestigation',
  {
    defaultMessage: 'AlertZero investigation',
  }
);

export const TYPE_BADGE_CHAT = i18n.translate('xpack.cases.attachment.chat.typeChat', {
  defaultMessage: 'Chat',
});

export const TITLE_COLUMN = i18n.translate('xpack.cases.attachment.chat.table.titleColumn', {
  defaultMessage: 'Title',
});

export const TYPE_COLUMN = i18n.translate('xpack.cases.attachment.chat.table.typeColumn', {
  defaultMessage: 'Type',
});

export const DATE_ADDED_COLUMN = i18n.translate(
  'xpack.cases.attachment.chat.table.dateAddedColumn',
  {
    defaultMessage: 'Date added',
  }
);

export const ATTACHED_BY_COLUMN = i18n.translate(
  'xpack.cases.attachment.chat.table.attachedByColumn',
  {
    defaultMessage: 'Attached by',
  }
);

export const ACTIONS_COLUMN = i18n.translate('xpack.cases.attachment.chat.table.actionsColumn', {
  defaultMessage: 'Actions',
});

export const TABLE_CAPTION = i18n.translate('xpack.cases.attachment.chat.table.caption', {
  defaultMessage: 'Attached chats',
});

export const NO_CHATS = i18n.translate('xpack.cases.attachment.chat.table.empty', {
  defaultMessage: 'No chats found',
});

export const SHOWING_COUNT = (count: number) =>
  i18n.translate('xpack.cases.attachment.chat.table.showingCount', {
    defaultMessage: 'Showing {count, plural, one {# item} other {# items}}',
    values: { count },
  });
