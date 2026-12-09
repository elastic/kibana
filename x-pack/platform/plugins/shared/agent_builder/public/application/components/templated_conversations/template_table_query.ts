/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type UpdatedWithin = 'all' | '24h' | '7d' | '30d';

export interface TemplateTableView {
  search: string;
  selectFilters: Record<string, string>;
  updatedWithin: UpdatedWithin;
}

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const UPDATED_WITHIN_MS: Record<Exclude<UpdatedWithin, 'all'>, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

const isUpdatedWithin = (value: string | null): value is Exclude<UpdatedWithin, 'all'> =>
  value === '24h' || value === '7d' || value === '30d';

const quoteKql = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const emptyView = (): TemplateTableView => ({
  search: '',
  selectFilters: {},
  updatedWithin: 'all',
});

const isStringRecord = (value: unknown): value is Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  return Object.entries(value).every(
    ([key, item]) => FIELD_NAME.test(key) && typeof item === 'string'
  );
};

const storageKey = (templateId: string): string =>
  `agentBuilder.templatedConversationView.${templateId}`;

/** KQL filter for one template, its SELECT values, and an optional updated-at window. */
export const buildTemplateConversationFilter = ({
  templateId,
  selectFilters,
  updatedWithin,
  now = Date.now(),
}: {
  templateId: string;
  selectFilters: Record<string, string>;
  updatedWithin: UpdatedWithin;
  now?: number;
}): string => {
  const clauses = [`template_id: ${quoteKql(templateId)}`];
  for (const [field, value] of Object.entries(selectFilters)) {
    if (!value || !FIELD_NAME.test(field)) {
      continue;
    }
    clauses.push(`metadata.${field}: ${quoteKql(value)}`);
  }
  if (updatedWithin !== 'all') {
    const since = new Date(now - UPDATED_WITHIN_MS[updatedWithin]).toISOString();
    clauses.push(`updated_at >= ${quoteKql(since)}`);
  }
  return clauses.join(' and ');
};

export const parseTemplateTableView = (search: string): TemplateTableView => {
  const params = new URLSearchParams(search);
  const selectFilters: Record<string, string> = {};
  params.forEach((value, key) => {
    if (!key.startsWith('field.') || !value) {
      return;
    }
    const field = key.slice('field.'.length);
    if (FIELD_NAME.test(field)) {
      selectFilters[field] = value;
    }
  });
  const updated = params.get('updated');
  return {
    search: params.get('q') ?? '',
    selectFilters,
    updatedWithin: isUpdatedWithin(updated) ? updated : 'all',
  };
};

export const serializeTemplateTableView = (view: TemplateTableView): string => {
  const params = new URLSearchParams();
  if (view.search) {
    params.set('q', view.search);
  }
  if (view.updatedWithin !== 'all') {
    params.set('updated', view.updatedWithin);
  }
  for (const [field, value] of Object.entries(view.selectFilters)) {
    if (value && FIELD_NAME.test(field)) {
      params.set(`field.${field}`, value);
    }
  }
  return params.toString();
};

export const readSavedTemplateTableView = (templateId: string): TemplateTableView | undefined => {
  try {
    const raw = localStorage.getItem(storageKey(templateId));
    if (!raw) {
      return undefined;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return undefined;
    }
    const record = parsed as Partial<TemplateTableView>;
    const storedUpdated = record.updatedWithin ?? null;
    const updatedWithin: UpdatedWithin = isUpdatedWithin(storedUpdated) ? storedUpdated : 'all';
    return {
      search: typeof record.search === 'string' ? record.search : '',
      selectFilters: isStringRecord(record.selectFilters) ? record.selectFilters : {},
      updatedWithin,
    };
  } catch {
    return undefined;
  }
};

export const writeSavedTemplateTableView = (templateId: string, view: TemplateTableView): void => {
  localStorage.setItem(storageKey(templateId), JSON.stringify(view));
};

/** URL filters win. A clean URL restores the last saved view for this template. */
export const initialTemplateTableView = (templateId: string, search: string): TemplateTableView => {
  const trimmed = search.startsWith('?') ? search.slice(1) : search;
  if (trimmed.length > 0) {
    return parseTemplateTableView(trimmed);
  }
  return readSavedTemplateTableView(templateId) ?? emptyView();
};
