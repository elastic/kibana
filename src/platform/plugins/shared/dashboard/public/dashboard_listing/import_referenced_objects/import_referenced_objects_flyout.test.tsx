/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import type { ImportReferencedObjectsResponse } from '@kbn/saved-objects-management-plugin/common';

import { ImportReferencedObjectsFlyout } from './import_referenced_objects_flyout';

const OBJECTS = [
  { type: 'dashboard', id: 'sales', data: { title: 'Sales' } },
  { type: 'dashboard', id: 'ops', data: { title: 'Ops' } },
];
const EXPORT_FILE = new File([JSON.stringify({ objects: OBJECTS, problems: [] })], 'sales.json', {
  type: 'application/json',
});

// Labels as the `_import` response returns them; a type without a registry entry keeps its raw type.
const DASHBOARD_LABELS = { dashboard: { singular: 'Dashboard', plural: 'Dashboards' } };
const DATA_VIEW_LABELS = { 'index-pattern': { singular: 'Data view', plural: 'Data views' } };

const IMPORT_RESPONSE: ImportReferencedObjectsResponse = {
  success: false,
  results: [
    { type: 'dashboard', id: 'sales', destination_id: 'sales', status: 'created' },
    { type: 'dashboard', id: 'ops', destination_id: 'ops', status: 'conflict' },
    {
      type: 'map',
      id: 'roads',
      destination_id: 'roads',
      status: 'error',
      error: {
        type: 'unsupported_type',
        message: "Saved objects of type [map] can't be imported.",
      },
    },
  ],
  warnings: [],
  type_labels: { ...DASHBOARD_LABELS, map: { singular: 'map', plural: 'map' } },
};

// Shaped like core's HttpFetchError, which `isHttpFetchError` recognizes.
const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), {
    name: 'HttpFetchError',
    request: new Request('http://localhost/api/dashboards/_import'),
    response: new Response(null, { status }),
    body: { message },
  });

const DASHBOARD_BODY = { title: 'Sales', panels: [] };
const SANITIZED_DASHBOARD_BODY = { title: 'Sales', panels: [], options: {} };
const jsonFile = (value: unknown, name = 'file.json') =>
  new File([JSON.stringify(value)], name, { type: 'application/json' });

const renderFlyout = ({
  importObjects = jest.fn().mockResolvedValue(IMPORT_RESPONSE),
  onImportComplete = jest.fn(),
  validateDashboardBody = jest.fn().mockRejectedValue(httpError(400, 'Not a dashboard')),
}: {
  importObjects?: jest.Mock;
  onImportComplete?: jest.Mock;
  validateDashboardBody?: jest.Mock;
} = {}) => {
  render(
    <I18nProvider>
      <ImportReferencedObjectsFlyout
        titleId="import-title"
        closeFlyout={jest.fn()}
        importObjects={importObjects}
        onImportComplete={onImportComplete}
        validateDashboardBody={validateDashboardBody}
      />
    </I18nProvider>
  );
  return { importObjects, onImportComplete, validateDashboardBody };
};

const chooseFile = async (file: File) => userEvent.upload(screen.getByLabelText('File'), file);

describe('ImportReferencedObjectsFlyout', () => {
  it('imports the objects of an Export file in the "request action" mode by default', async () => {
    const { importObjects, validateDashboardBody } = renderFlyout();
    const importButton = screen.getByRole('button', { name: 'Import' });
    expect(importButton).toBeDisabled();

    await chooseFile(EXPORT_FILE);
    expect(await screen.findByText('2 objects in the file.')).toBeInTheDocument();
    expect(screen.getByLabelText('Check for existing objects')).toBeChecked();
    expect(screen.getByLabelText('Request action on conflict')).toBeChecked();
    await userEvent.click(importButton);

    expect(importObjects).toHaveBeenCalledWith({ objects: OBJECTS, mode: 'request_action' });
    expect(validateDashboardBody).not.toHaveBeenCalled();
  });

  it('imports in overwrite mode when chosen', async () => {
    const { importObjects } = renderFlyout();

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByLabelText('Automatically overwrite conflicts'));
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(importObjects).toHaveBeenCalledWith({ objects: OBJECTS, mode: 'overwrite' });
  });

  it('imports as new copies when chosen', async () => {
    const { importObjects } = renderFlyout();

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByLabelText('Create new objects with random IDs'));
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(importObjects).toHaveBeenCalledWith({ objects: OBJECTS, mode: 'new_copies' });
  });

  it('switches back from new copies to checking for existing objects', async () => {
    const { importObjects } = renderFlyout();

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByLabelText('Create new objects with random IDs'));
    expect(screen.getByLabelText('Automatically overwrite conflicts')).toBeDisabled();
    await userEvent.click(screen.getByLabelText('Check for existing objects'));
    await userEvent.click(screen.getByLabelText('Automatically overwrite conflicts'));
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(importObjects).toHaveBeenCalledWith({ objects: OBJECTS, mode: 'overwrite' });
  });

  it('imports a dashboard body as a new dashboard, without a mode choice', async () => {
    const validateDashboardBody = jest
      .fn()
      .mockResolvedValue({ data: SANITIZED_DASHBOARD_BODY, warnings: [] });
    const importObjects = jest.fn().mockResolvedValue({
      success: true,
      results: [{ type: 'dashboard', id: 'new-id', destination_id: 'new-id', status: 'created' }],
      warnings: [
        {
          type: 'missing_reference',
          from: { type: 'dashboard', id: 'new-id' },
          reference: { type: 'index-pattern', id: 'logs' },
        },
      ],
      type_labels: { ...DASHBOARD_LABELS, ...DATA_VIEW_LABELS },
    } satisfies ImportReferencedObjectsResponse);
    renderFlyout({ importObjects, validateDashboardBody });

    await chooseFile(jsonFile(DASHBOARD_BODY, 'sales.json'));
    expect(
      await screen.findByText(
        'The file holds the dashboard "Sales". It is imported as a new dashboard.'
      )
    ).toBeInTheDocument();
    expect(validateDashboardBody).toHaveBeenCalledWith(DASHBOARD_BODY, expect.any(AbortSignal));
    expect(screen.queryByTestId('importReferencedObjectsMode')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Check for existing objects')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(importObjects).toHaveBeenCalledTimes(1);
    const [{ objects, mode }] = importObjects.mock.calls[0];
    expect(mode).toBe('request_action');
    expect(objects).toEqual([
      { type: 'dashboard', id: expect.any(String), data: SANITIZED_DASHBOARD_BODY },
    ]);
    expect(objects[0].id).not.toBe('');
    const warnings = await screen.findByTestId('importReferencedObjectsWarnings');
    expect(within(warnings).getByRole('listitem').textContent).toBe(
      'Dashboard new-id points to Data view logs, which is in neither the file nor this space.'
    );
    const table = screen.getByTestId('importReferencedObjectsResults');
    expect(within(table).getAllByRole('row')[1].textContent).toMatch(/Dashboard.*new-id.*Created/);
  });

  it('rejects an Object body that is not a dashboard, and sends nothing to import', async () => {
    const { importObjects, validateDashboardBody } = renderFlyout();
    const message =
      "This file holds one object's API body. Import the whole Export file it came from, or send the body to its own API.";

    await chooseFile(
      jsonFile({ title: 'logs-*', name: 'Logs', fields: {} }, 'index-pattern-logs.json')
    );

    expect(await screen.findByText(message, { selector: '.euiFormErrorText' })).toBeInTheDocument();
    expect(screen.getAllByRole('status').some(({ textContent }) => textContent === message)).toBe(
      true
    );
    expect(validateDashboardBody).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    expect(importObjects).not.toHaveBeenCalled();
  });

  it('lists the existing objects that new copies reuse, by type label', async () => {
    renderFlyout({
      importObjects: jest.fn().mockResolvedValue({
        success: true,
        results: [
          {
            type: 'index-pattern',
            id: 'logs',
            destination_id: 'logs',
            status: 'reused',
          },
          { type: 'tag', id: 'web', destination_id: 'web', status: 'reused' },
          { type: 'dashboard', id: 'sales', destination_id: 'sales-copy', status: 'created' },
        ],
        warnings: [],
        type_labels: {
          ...DASHBOARD_LABELS,
          ...DATA_VIEW_LABELS,
          tag: { singular: 'Tag', plural: 'Tags' },
        },
      } satisfies ImportReferencedObjectsResponse),
    });

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(await screen.findByText('1 of 3 objects imported, 2 reused')).toBeInTheDocument();
    const reused = screen.getByTestId('importReferencedObjectsReused');
    expect(
      within(reused)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['Data view logs', 'Tag web']);
    const table = screen.getByTestId('importReferencedObjectsResults');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Data view.*Reused/),
      expect.stringMatching(/Tag.*Reused/),
      expect.stringMatching(/Dashboard.*sales-copy/),
    ]);
    expect(within(table).queryByText('index-pattern')).not.toBeInTheDocument();
  });

  it('lists each missing reference with the results, by type label', async () => {
    renderFlyout({
      importObjects: jest.fn().mockResolvedValue({
        success: true,
        results: [{ type: 'dashboard', id: 'sales', destination_id: 'sales', status: 'created' }],
        warnings: [
          {
            type: 'missing_reference',
            from: { type: 'dashboard', id: 'sales' },
            reference: { type: 'index-pattern', id: 'logs' },
          },
          {
            type: 'missing_reference',
            from: { type: 'dashboard', id: 'sales' },
            reference: { type: 'search', id: 'errors' },
          },
        ],
        type_labels: {
          ...DASHBOARD_LABELS,
          ...DATA_VIEW_LABELS,
          search: { singular: 'Discover session', plural: 'Discover sessions' },
        },
      } satisfies ImportReferencedObjectsResponse),
    });

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(await screen.findByText('1 of 1 objects imported')).toBeInTheDocument();
    const warnings = screen.getByTestId('importReferencedObjectsWarnings');
    expect(within(warnings).getByText('2 referenced objects are missing')).toBeInTheDocument();
    expect(
      within(warnings)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual([
      'Dashboard sales points to Data view logs, which is in neither the file nor this space.',
      'Dashboard sales points to Discover session errors, which is in neither the file nor this space.',
    ]);
  });

  it('lists a missing reference once when both calls report it', async () => {
    const warning = {
      type: 'missing_reference' as const,
      from: { type: 'dashboard', id: 'ops' },
      reference: { type: 'index-pattern', id: 'logs' },
    };
    const importObjects = jest
      .fn()
      .mockResolvedValueOnce({
        success: false,
        results: [{ type: 'dashboard', id: 'ops', destination_id: 'ops', status: 'conflict' }],
        warnings: [warning],
        type_labels: { ...DASHBOARD_LABELS, ...DATA_VIEW_LABELS },
      } satisfies ImportReferencedObjectsResponse)
      .mockResolvedValueOnce({
        success: true,
        results: [{ type: 'dashboard', id: 'ops', destination_id: 'ops', status: 'overwritten' }],
        warnings: [warning],
        type_labels: { ...DASHBOARD_LABELS, ...DATA_VIEW_LABELS },
      } satisfies ImportReferencedObjectsResponse);
    renderFlyout({ importObjects });

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));
    await userEvent.click(await screen.findByLabelText('Overwrite'));
    await userEvent.click(screen.getByRole('button', { name: 'Finish import' }));

    const warnings = await screen.findByTestId('importReferencedObjectsWarnings');
    expect(within(warnings).getAllByRole('listitem')).toHaveLength(1);
  });

  it("doesn't list a missing reference of an object that was skipped", async () => {
    const warning = {
      type: 'missing_reference' as const,
      from: { type: 'dashboard', id: 'ops' },
      reference: { type: 'index-pattern', id: 'logs' },
    };
    const importObjects = jest
      .fn()
      .mockResolvedValueOnce({
        success: false,
        results: [{ type: 'dashboard', id: 'ops', destination_id: 'ops', status: 'conflict' }],
        warnings: [warning],
        type_labels: { ...DASHBOARD_LABELS, ...DATA_VIEW_LABELS },
      } satisfies ImportReferencedObjectsResponse)
      .mockResolvedValueOnce({
        success: true,
        results: [{ type: 'dashboard', id: 'ops', destination_id: 'ops', status: 'skipped' }],
        warnings: [],
        type_labels: { ...DASHBOARD_LABELS, ...DATA_VIEW_LABELS },
      } satisfies ImportReferencedObjectsResponse);
    renderFlyout({ importObjects });

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));
    await userEvent.click(screen.getByRole('button', { name: 'Finish import' }));

    expect(await screen.findByTestId('importReferencedObjectsResults')).toBeInTheDocument();
    expect(screen.queryByTestId('importReferencedObjectsWarnings')).not.toBeInTheDocument();
  });

  it('asks for a decision on each conflict, then shows the results of both calls', async () => {
    const importObjects = jest
      .fn()
      .mockResolvedValueOnce({
        success: false,
        results: [
          { type: 'dashboard', id: 'sales', destination_id: 'sales', status: 'conflict' },
          { type: 'dashboard', id: 'ops', destination_id: 'ops-in-space', status: 'conflict' },
          { type: 'index-pattern', id: 'logs', destination_id: 'logs', status: 'created' },
        ],
        warnings: [],
        type_labels: { ...DASHBOARD_LABELS, ...DATA_VIEW_LABELS },
      } satisfies ImportReferencedObjectsResponse)
      .mockResolvedValueOnce({
        success: true,
        results: [
          { type: 'dashboard', id: 'sales', destination_id: 'sales', status: 'skipped' },
          { type: 'dashboard', id: 'ops', destination_id: 'ops-in-space', status: 'overwritten' },
        ],
        warnings: [],
        // The second call labels only the types it handled.
        type_labels: DASHBOARD_LABELS,
      } satisfies ImportReferencedObjectsResponse);
    const { onImportComplete } = renderFlyout({ importObjects });

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(
      await screen.findByText('2 objects already exist. Choose what to do with each one.')
    ).toBeInTheDocument();
    const sales = screen.getByRole('group', { name: 'Dashboard sales' });
    const ops = screen.getByRole('group', { name: 'Dashboard ops' });
    expect(within(sales).getByLabelText('Skip')).toBeChecked();
    expect(within(ops).getByLabelText('Skip')).toBeChecked();
    await userEvent.click(within(ops).getByLabelText('Overwrite'));
    await userEvent.click(screen.getByRole('button', { name: 'Finish import' }));

    expect(importObjects).toHaveBeenLastCalledWith({
      objects: OBJECTS,
      mode: 'request_action',
      decisions: [
        { type: 'dashboard', id: 'sales', destination_id: 'sales', action: 'skip' },
        { type: 'dashboard', id: 'ops', destination_id: 'ops-in-space', action: 'overwrite' },
      ],
    });
    const table = await screen.findByTestId('importReferencedObjectsResults');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Dashboard.*Skipped/),
      expect.stringMatching(/Dashboard.*Overwritten/),
      expect.stringMatching(/Data view.*Created/),
    ]);
    expect(screen.getByText('2 of 3 objects imported')).toBeInTheDocument();
    expect(onImportComplete).toHaveBeenCalledTimes(2);
  });

  it('shows a result for every object', async () => {
    const { onImportComplete } = renderFlyout({
      importObjects: jest.fn().mockResolvedValue({
        ...IMPORT_RESPONSE,
        results: IMPORT_RESPONSE.results.filter(({ status }) => status !== 'conflict'),
      }),
    });

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    const table = await screen.findByTestId('importReferencedObjectsResults');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Dashboard.*Created/),
      expect.stringMatching(/map.*Saved objects of type \[map\] can't be imported\./),
    ]);
    expect(screen.getByText('1 of 2 objects imported')).toBeInTheDocument();
    expect(onImportComplete).toHaveBeenCalled();
  });

  it('rejects a file that is not valid JSON, and sends nothing', async () => {
    const { importObjects, validateDashboardBody } = renderFlyout();

    await chooseFile(new File(['{"title":'], 'broken.json', { type: 'application/json' }));

    expect(
      await screen.findByText('The selected file does not contain valid JSON.', {
        selector: '.euiFormErrorText',
      })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    expect(validateDashboardBody).not.toHaveBeenCalled();
    expect(importObjects).not.toHaveBeenCalled();
  });

  it('rejects an Export file whose objects are malformed', async () => {
    const { importObjects, validateDashboardBody } = renderFlyout();

    await chooseFile(jsonFile({ objects: [{ type: 'dashboard' }] }));

    expect(
      await screen.findByText("The file isn't a valid Export file.", {
        selector: '.euiFormErrorText',
      })
    ).toBeInTheDocument();
    expect(validateDashboardBody).not.toHaveBeenCalled();
    expect(importObjects).not.toHaveBeenCalled();
  });

  it("shows the server's message for a 4xx error", async () => {
    renderFlyout({
      importObjects: jest
        .fn()
        .mockRejectedValue(httpError(400, "Can't import more than 2 objects")),
    });

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    const callout = await screen.findByTestId('importReferencedObjectsError');
    expect(within(callout).getByText("Can't import more than 2 objects")).toBeInTheDocument();
  });

  it('shows a generic message for a 5xx error', async () => {
    renderFlyout({
      importObjects: jest.fn().mockRejectedValue(httpError(500, 'Internal details')),
    });

    await chooseFile(EXPORT_FILE);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    const callout = await screen.findByTestId('importReferencedObjectsError');
    expect(within(callout).queryByText('Internal details')).not.toBeInTheDocument();
  });
});
