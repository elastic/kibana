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
    defaultMessage: 'added investigation',
  }
);

export const REMOVED_CHAT = i18n.translate('xpack.cases.attachment.chat.removedChat', {
  defaultMessage: 'removed chat',
});

export const REMOVED_INVESTIGATION = i18n.translate(
  'xpack.cases.attachment.chat.removedInvestigation',
  {
    defaultMessage: 'removed investigation',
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
    defaultMessage: 'Investigation',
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

export const ATTACH_MODAL_TITLE = i18n.translate('xpack.cases.attachChatModal.title', {
  defaultMessage: 'Attach chat',
});

export const ATTACH_SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.cases.attachChatModal.searchPlaceholder',
  {
    defaultMessage: 'Search chats...',
  }
);

export const ATTACH_NO_CHATS_FOUND = i18n.translate('xpack.cases.attachChatModal.empty', {
  defaultMessage: 'No chats found.',
});

export const ATTACH_CHAT_LIST_LABEL = i18n.translate('xpack.cases.attachChatModal.listAriaLabel', {
  defaultMessage: 'Chats',
});

export const ATTACH_ACTION = i18n.translate('xpack.cases.attachChatModal.attachAction', {
  defaultMessage: 'Attach',
});

export const ATTACHED_ACTION = i18n.translate('xpack.cases.attachChatModal.attachedAction', {
  defaultMessage: 'Attached',
});

export const ATTACH_UPDATED_AT_PREFIX = i18n.translate(
  'xpack.cases.attachChatModal.updatedAtPrefix',
  {
    defaultMessage: 'Updated',
  }
);

export const ATTACH_FETCH_ERROR_TITLE = i18n.translate(
  'xpack.cases.attachChatModal.fetchErrorTitle',
  {
    defaultMessage: 'Failed to load chats',
  }
);

export const ATTACH_SUCCESS_TITLE = (chatTitle: string) =>
  i18n.translate('xpack.cases.attachChatModal.attachSuccessTitle', {
    defaultMessage: 'Attached chat "{chatTitle}" to case',
    values: { chatTitle },
  });

export const ATTACHMENT_COUNT_ALERTS = (count: number) =>
  i18n.translate('xpack.cases.attachChatModal.attachmentCount.alerts', {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });

export const ATTACHMENT_COUNT_ATTACKS = (count: number) =>
  i18n.translate('xpack.cases.attachChatModal.attachmentCount.attacks', {
    defaultMessage: '{count, plural, one {# attack} other {# attacks}}',
    values: { count },
  });

export const ATTACHMENT_COUNT_ENTITIES = (count: number) =>
  i18n.translate('xpack.cases.attachChatModal.attachmentCount.entities', {
    defaultMessage: '{count, plural, one {# entity} other {# entities}}',
    values: { count },
  });

export const ATTACHMENT_COUNT_EVENTS = (count: number) =>
  i18n.translate('xpack.cases.attachChatModal.attachmentCount.events', {
    defaultMessage: '{count, plural, one {# event} other {# events}}',
    values: { count },
  });

export const ATTACHMENT_COUNT_DASHBOARDS = (count: number) =>
  i18n.translate('xpack.cases.attachChatModal.attachmentCount.dashboards', {
    defaultMessage: '{count, plural, one {# dashboard} other {# dashboards}}',
    values: { count },
  });

export const ATTACHMENT_COUNT_DISCOVER_SESSIONS = (count: number) =>
  i18n.translate('xpack.cases.attachChatModal.attachmentCount.discoverSessions', {
    defaultMessage: '{count, plural, one {# Discover session} other {# Discover sessions}}',
    values: { count },
  });
