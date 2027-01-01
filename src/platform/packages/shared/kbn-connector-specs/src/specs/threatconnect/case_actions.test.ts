/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, CASE_ID, REPEAT, httpError, mockClient, ok, parse, run, sent } from './test_helpers';

describe('case actions', () => {
  it('createCase sends tags and a user assignee in ThreatConnect shapes', async () => {
    ok({ data: { id: CASE_ID }, status: 'Success' });
    await expect(
      run('createCase', {
        name: 'soar case',
        status: 'Open',
        severity: 'High',
        description: 'Phishing',
        tags: ['phishing'],
        resolution: 'Not Specified',
        assignee: { type: 'User', name: 'analyst@example.com' },
      })
    ).resolves.toEqual({ data: { id: CASE_ID }, status: 'Success' });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/cases`,
      data: {
        name: 'soar case',
        status: 'Open',
        severity: 'High',
        description: 'Phishing',
        resolution: 'Not Specified',
        tags: { data: [{ name: 'phishing' }] },
        assignee: { type: 'User', data: { userName: 'analyst@example.com' } },
      },
    });
  });

  it('createCase requires name, status and severity and refuses a None assignee', () => {
    expect(parse('createCase', { name: 'x', status: 'Open' }).success).toBe(false);
    expect(
      parse('createCase', {
        name: 'x',
        status: 'Open',
        severity: 'Low',
        assignee: { type: 'None' },
      }).success
    ).toBe(false);
  });

  it.each([
    [
      { type: 'Group', name: 'SOC' },
      { type: 'Group', data: { name: 'SOC' } },
    ],
    [{ type: 'None' }, { type: 'None' }],
  ])('updateCase sends only the given fields with assignee %#', async (assignee, wire) => {
    ok({ data: { id: CASE_ID } });
    await run('updateCase', { caseId: CASE_ID, status: 'Closed', assignee });
    expect(sent()).toEqual({
      method: 'PUT',
      url: `${API}/cases/${CASE_ID}`,
      data: { status: 'Closed', assignee: wire },
    });
  });

  it('updateCase needs a change and throws the 404 of an unknown case', async () => {
    expect(parse('updateCase', { caseId: CASE_ID }).error?.issues[0].message).toBe(
      'updateCase: give at least one of name, status, severity, resolution, description or assignee'
    );
    mockClient.request.mockRejectedValueOnce(
      httpError(404, { message: 'Unable to find case id=1' })
    );
    await expect(run('updateCase', { caseId: 1, severity: 'Low' })).rejects.toThrow(
      'updateCase: 404 Unable to find case id=1'
    );
  });

  it('getCase reads the case with its artifacts, tasks and notes', async () => {
    ok({ data: { id: CASE_ID, notes: { data: [] } } });
    await expect(run('getCase', { caseId: CASE_ID })).resolves.toEqual({
      data: { id: CASE_ID, notes: { data: [] } },
    });
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/cases/${CASE_ID}`,
      params: { fields: ['artifacts', 'tasks', 'notes'] },
      ...REPEAT,
    });
  });

  it('listCases ANDs the filters into one TQL expression', async () => {
    ok({ data: [] });
    await run('listCases', {
      tql: 'name CONTAINS "soar"',
      status: 'Open',
      severity: 'Critical',
      tag: 'phishing',
      assignee: "o'brien",
      resultLimit: 5,
    });
    expect(sent().params).toEqual({
      tql: '(name CONTAINS "soar") AND status EQ "Open" AND severity EQ "Critical" AND tag EQ "phishing" AND assigneeName EQ "o\\\'brien"',
      resultLimit: 5,
    });
  });

  it('listCases asks for 25 items by default and at most 100', async () => {
    ok({ data: [] });
    await run('listCases', {});
    expect(sent().params).toEqual({ resultLimit: 25 });
    expect(parse('listCases', { resultLimit: 100 }).success).toBe(true);
    expect(parse('listCases', { resultLimit: 101 }).success).toBe(false);
  });

  it('addCaseNote posts the note with its case id', async () => {
    ok({ data: { id: 3 } });
    await run('addCaseNote', { caseId: CASE_ID, text: 'checked' });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/notes`,
      data: { caseId: CASE_ID, text: 'checked' },
    });
    expect(parse('addCaseNote', { caseId: 1, text: 'x'.repeat(65501) }).success).toBe(false);
  });

  it('trims note text and refuses a blank note', () => {
    expect(parse('addCaseNote', { caseId: 1, text: '  checked \n' }).data?.text).toBe('checked');
    expect(parse('addCaseNote', { caseId: 1, text: ' \n ' }).success).toBe(false);
    const artifact = { caseId: 1, type: 'Host', summary: 'x.example.com' };
    expect(parse('addCaseArtifact', { ...artifact, note: ' seen ' }).data?.note).toBe('seen');
    expect(parse('addCaseArtifact', { ...artifact, note: '   ' }).success).toBe(false);
  });

  it('addCaseArtifact puts the note in notes.data and leaves it out when absent', async () => {
    ok({ data: { id: 4 } });
    await run('addCaseArtifact', {
      caseId: CASE_ID,
      type: 'URL',
      summary: 'https://bad.example.com',
      source: 'SOC',
      note: 'from the alert',
    });
    expect(sent().data).toEqual({
      caseId: CASE_ID,
      type: 'URL',
      summary: 'https://bad.example.com',
      source: 'SOC',
      notes: { data: [{ text: 'from the alert' }] },
    });
    mockClient.request.mockReset();
    ok({ data: { id: 5 } });
    await run('addCaseArtifact', { caseId: CASE_ID, type: 'Host', summary: 'x.example.com' });
    expect(sent().data).toEqual({ caseId: CASE_ID, type: 'Host', summary: 'x.example.com' });
    expect(
      parse('addCaseArtifact', { caseId: 1, type: 'Host', summary: 'x'.repeat(501) }).success
    ).toBe(false);
  });

  it('addCaseTask sends the task with a group assignee and workflow position', async () => {
    ok({ data: { id: 6 } });
    await run('addCaseTask', {
      caseId: CASE_ID,
      name: 'Contain host',
      dueDate: '2026-12-31T12:00:00Z',
      required: true,
      status: 'Pending',
      assignee: { type: 'Group', name: 'SOC' },
      workflowPhase: 0,
      workflowStep: 1,
    });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/tasks`,
      data: {
        caseId: CASE_ID,
        name: 'Contain host',
        dueDate: '2026-12-31T12:00:00Z',
        required: true,
        status: 'Pending',
        workflowPhase: 0,
        workflowStep: 1,
        assignee: { type: 'Group', data: { name: 'SOC' } },
      },
    });
  });

  it('updateTask sends only the given fields and needs one', async () => {
    ok({ data: { id: 6 } });
    await run('updateTask', { taskId: 6, status: 'Closed' });
    expect(sent()).toEqual({ method: 'PUT', url: `${API}/tasks/6`, data: { status: 'Closed' } });
    expect(parse('updateTask', { taskId: 6 }).error?.issues[0].message).toBe(
      'updateTask: give at least one of status, assignee, dueDate or required'
    );
  });

  it.each([
    ['addCaseTask', { caseId: 1, name: 'x', dueDate: '2026-12-31' }],
    ['addCaseTask', { caseId: 1, name: 'x', workflowStep: 0 }],
    ['addCaseTask', { caseId: 1, name: 'x', workflowPhase: 128 }],
    ['createCase', { name: 'x'.repeat(256), status: 'Open', severity: 'Low' }],
    ['updateCase', { caseId: 1, description: 'x'.repeat(4001) }],
    ['listCases', { status: 'open' }],
    ['getCase', { caseId: '1' }],
  ])('%s rejects invalid input case %#', (name, input) => {
    expect(parse(name, input).success).toBe(false);
  });
});
