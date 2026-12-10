/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getApproval, type ApprovedLists } from './approval';

const lists: ApprovedLists = {
  tools: new Set(['claude_code']),
  domains: new Set(['example.org']),
};

describe('getApproval', () => {
  it('flags nothing for an approved tool on an approved domain', () => {
    expect(getApproval({ tool: 'claude_code', email: 'avery@example.org' }, lists)).toEqual({
      notApproved: false,
      personalAccount: false,
    });
  });

  it('flags a tool that is not approved', () => {
    expect(getApproval({ tool: 'cursor', email: 'avery@example.org' }, lists)).toEqual({
      notApproved: true,
      personalAccount: false,
    });
  });

  it('flags an account whose domain is not approved, whatever the case of the address', () => {
    expect(getApproval({ tool: 'claude_code', email: 'a@Example.NET' }, lists)).toEqual({
      notApproved: false,
      personalAccount: true,
    });
    expect(
      getApproval({ tool: 'claude_code', email: 'A@EXAMPLE.ORG' }, lists).personalAccount
    ).toBe(false);
  });

  it('flags both when the tool and the domain are not approved', () => {
    expect(getApproval({ tool: 'cursor', email: 'shyanne@example.net' }, lists)).toEqual({
      notApproved: true,
      personalAccount: true,
    });
  });

  it('never calls a session with no account email personal', () => {
    expect(getApproval({ tool: 'claude_code' }, lists).personalAccount).toBe(false);
    expect(getApproval({ tool: 'cursor', email: '' }, lists)).toEqual({
      notApproved: true,
      personalAccount: false,
    });
  });

  it('says nothing while the lists are not set up', () => {
    expect(getApproval({ tool: 'cursor', email: 'shyanne@example.net' }, undefined)).toEqual({
      notApproved: false,
      personalAccount: false,
    });
  });
});

describe('getApproval with the sources that saw the sessions', () => {
  it('flags a tool or an account only where a policy reads one of the sources', () => {
    // Cursor's launches are seen by Elastic Defend, which the tool and domain policies read.
    expect(getApproval({ tool: 'cursor', email: 'a@example.net' }, lists, ['endpoint'])).toEqual({
      notApproved: true,
      personalAccount: true,
    });
    // No policy reads ChatGPT Enterprise, so the lists alone don't flag it.
    expect(
      getApproval({ tool: 'chatgpt_enterprise', email: 'a@example.net' }, lists, [
        'chatgpt_enterprise',
      ])
    ).toEqual({ notApproved: false, personalAccount: false });
  });

  it('flags a joined group when any one of its sources is read by a policy', () => {
    expect(getApproval({ tool: 'cursor' }, lists, ['cursor', 'endpoint']).notApproved).toBe(true);
  });

  it('leaves nothing out when no sources are given', () => {
    expect(getApproval({ tool: 'cursor', email: 'a@example.net' }, lists)).toEqual({
      notApproved: true,
      personalAccount: true,
    });
  });
});
