/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Threats } from '@kbn/securitysolution-io-ts-alerting-types';
import {
  findInvalidMitreIdsByFramework,
  buildValidMitreIdsFromBuckets,
} from './find_invalid_mitre_ids';
import type { ValidMitreIdSets, ValidMitreIdSetsByFramework } from './find_invalid_mitre_ids';
import {
  MITRE_ATTACK_FRAMEWORK,
  MITRE_ATLAS_FRAMEWORK,
  MITRE_ICS_FRAMEWORK,
} from './iterate_mitre_threat_entities';

const MITRE_FRAMEWORK = MITRE_ATTACK_FRAMEWORK;

// IDs chosen to match entries in the bundled blob
const VALID_TACTIC_ID = 'TA0005'; // Defense Evasion
const VALID_TECHNIQUE_ID = 'T1548'; // Abuse Elevation Control Mechanism
const VALID_SUBTECHNIQUE_ID = 'T1548.002'; // Bypass User Account Control

const VALID_ATLAS_TACTIC_ID = 'AML.TA0000';
const VALID_ATLAS_TECHNIQUE_ID = 'AML.T0044';
const VALID_ATLAS_SUBTECHNIQUE_ID = 'AML.T0024.002';

/** Small id-set fixture containing just the ATT&CK IDs used in the tests below. */
const enterpriseIds: ValidMitreIdSets = {
  tactic: new Set([VALID_TACTIC_ID]),
  technique: new Set([VALID_TECHNIQUE_ID]),
  subtechnique: new Set([VALID_SUBTECHNIQUE_ID]),
};

const atlasIds: ValidMitreIdSets = {
  tactic: new Set([VALID_ATLAS_TACTIC_ID]),
  technique: new Set([VALID_ATLAS_TECHNIQUE_ID]),
  subtechnique: new Set([VALID_ATLAS_SUBTECHNIQUE_ID]),
};

const validIds: ValidMitreIdSetsByFramework = { enterprise: enterpriseIds };
const validIdsAllFrameworks: ValidMitreIdSetsByFramework = {
  enterprise: enterpriseIds,
  atlas: atlasIds,
};

const makeAtlasThreat = (overrides?: Partial<Threats[number]>): Threats[number] => ({
  framework: MITRE_ATLAS_FRAMEWORK,
  tactic: {
    id: VALID_ATLAS_TACTIC_ID,
    name: 'ML Model Access',
    reference: 'https://atlas.mitre.org/tactics/AML.TA0000/',
  },
  technique: [],
  ...overrides,
});

const makeThreat = (overrides?: Partial<Threats[number]>): Threats[number] => ({
  framework: MITRE_FRAMEWORK,
  tactic: {
    id: VALID_TACTIC_ID,
    name: 'Defense Evasion',
    reference: 'https://attack.mitre.org/tactics/TA0005/',
  },
  technique: [],
  ...overrides,
});

describe('buildValidMitreIdsFromBuckets', () => {
  it('builds id sets from bucket arrays', () => {
    const result = buildValidMitreIdsFromBuckets({
      tactics: [{ id: 'TA0001' }, { id: 'TA0002' }],
      techniques: [{ id: 'T1001' }],
      subtechniques: [{ id: 'T1001.001' }],
    });
    expect(result.tactic.has('TA0001')).toBe(true);
    expect(result.tactic.has('TA0002')).toBe(true);
    expect(result.technique.has('T1001')).toBe(true);
    expect(result.subtechnique.has('T1001.001')).toBe(true);
    expect(result.tactic.has('TA9999')).toBe(false);
  });
});

describe('findInvalidMitreIdsByFramework', () => {
  it('returns empty object for undefined threats', () => {
    expect(findInvalidMitreIdsByFramework(undefined, validIds)).toEqual({});
  });

  it('returns empty object for empty threats array', () => {
    expect(findInvalidMitreIdsByFramework([], validIds)).toEqual({});
  });

  it('returns empty array when all IDs are valid', () => {
    const threats: Threats = [
      makeThreat({
        technique: [
          {
            id: VALID_TECHNIQUE_ID,
            name: 'Abuse Elevation Control Mechanism',
            reference: 'https://attack.mitre.org/techniques/T1548/',
            subtechnique: [
              {
                id: VALID_SUBTECHNIQUE_ID,
                name: 'Bypass User Account Control',
                reference: 'https://attack.mitre.org/techniques/T1548/002/',
              },
            ],
          },
        ],
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({});
  });

  it('reports an unknown tactic ID', () => {
    const threats: Threats = [
      makeThreat({
        tactic: {
          id: 'TA9999',
          name: 'Fake Tactic',
          reference: 'https://attack.mitre.org/tactics/TA9999/',
        },
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({ enterprise: ['TA9999'] });
  });

  it('reports an unknown technique ID', () => {
    const threats: Threats = [
      makeThreat({
        technique: [
          {
            id: 'T9999',
            name: 'Fake Technique',
            reference: 'https://attack.mitre.org/techniques/T9999/',
          },
        ],
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({ enterprise: ['T9999'] });
  });

  it('reports an unknown subtechnique ID', () => {
    const threats: Threats = [
      makeThreat({
        technique: [
          {
            id: VALID_TECHNIQUE_ID,
            name: 'Abuse Elevation Control Mechanism',
            reference: 'https://attack.mitre.org/techniques/T1548/',
            subtechnique: [
              {
                id: 'T1548.999',
                name: 'Fake Subtechnique',
                reference: 'https://attack.mitre.org/techniques/T1548/999/',
              },
            ],
          },
        ],
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({
      enterprise: ['T1548.999'],
    });
  });

  it('reports all invalid IDs from mixed valid+invalid entries in traversal order', () => {
    const threats: Threats = [
      makeThreat({
        technique: [
          {
            id: VALID_TECHNIQUE_ID,
            name: 'Abuse Elevation Control Mechanism',
            reference: 'https://attack.mitre.org/techniques/T1548/',
            subtechnique: [
              {
                id: VALID_SUBTECHNIQUE_ID,
                name: 'Bypass User Account Control',
                reference: 'https://attack.mitre.org/techniques/T1548/002/',
              },
              {
                id: 'T1548.999',
                name: 'Fake Subtechnique',
                reference: 'https://attack.mitre.org/techniques/T1548/999/',
              },
            ],
          },
          {
            id: 'T9999',
            name: 'Fake Technique',
            reference: 'https://attack.mitre.org/techniques/T9999/',
          },
        ],
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({
      enterprise: ['T1548.999', 'T9999'],
    });
  });

  it('skips entries whose framework is not recognized', () => {
    const threats: Threats = [
      {
        framework: 'Some Other Framework',
        tactic: { id: 'FAKE-001', name: 'Fake', reference: 'https://example.com' },
        technique: [],
      },
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({});
  });

  it('handles threat entries with no techniques', () => {
    const threats: Threats = [makeThreat({ technique: [] })];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({});
  });

  it('handles threat entries with no subtechniques', () => {
    const threats: Threats = [
      makeThreat({
        technique: [
          {
            id: VALID_TECHNIQUE_ID,
            name: 'Abuse Elevation Control Mechanism',
            reference: 'https://attack.mitre.org/techniques/T1548/',
          },
        ],
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({});
  });

  it('reports invalid IDs across multiple threat items', () => {
    const threats: Threats = [
      makeThreat({
        tactic: { id: 'TA9998', name: 'Fake Tactic 1', reference: 'https://example.com' },
      }),
      makeThreat({
        tactic: { id: 'TA9999', name: 'Fake Tactic 2', reference: 'https://example.com' },
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({
      enterprise: ['TA9998', 'TA9999'],
    });
  });

  it('deduplicates invalid IDs that appear multiple times across threats', () => {
    const threats: Threats = [
      makeThreat({
        tactic: { id: 'TA9999', name: 'Fake Tactic', reference: 'https://example.com' },
        technique: [
          {
            id: 'T9999',
            name: 'Fake Technique',
            reference: 'https://example.com',
            subtechnique: [
              { id: 'T9999.001', name: 'Fake Sub', reference: 'https://example.com' },
              { id: 'T9999.001', name: 'Fake Sub Dup', reference: 'https://example.com' },
            ],
          },
        ],
      }),
      makeThreat({
        tactic: { id: 'TA9999', name: 'Fake Tactic Again', reference: 'https://example.com' },
        technique: [
          {
            id: 'T9999',
            name: 'Fake Technique Again',
            reference: 'https://example.com',
          },
        ],
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({
      enterprise: ['TA9999', 'T9999', 'T9999.001'],
    });
  });

  describe('multiple frameworks', () => {
    it('does not flag valid ATLAS ids when atlas sets are provided', () => {
      const threats: Threats = [
        makeAtlasThreat({
          technique: [
            {
              id: VALID_ATLAS_TECHNIQUE_ID,
              name: 'Full ML Model Access',
              reference: 'https://atlas.mitre.org/techniques/AML.T0044/',
              subtechnique: [
                {
                  id: VALID_ATLAS_SUBTECHNIQUE_ID,
                  name: 'sub',
                  reference: 'https://atlas.mitre.org/techniques/AML.T0024.002/',
                },
              ],
            },
          ],
        }),
      ];
      expect(findInvalidMitreIdsByFramework(threats, validIdsAllFrameworks)).toEqual({});
    });

    it('flags an unknown ATLAS technique id when atlas sets are provided', () => {
      const threats: Threats = [
        makeAtlasThreat({
          technique: [
            {
              id: 'AML.T9999',
              name: 'Fake ATLAS Technique',
              reference: 'https://atlas.mitre.org/techniques/AML.T9999/',
            },
          ],
        }),
      ];
      expect(findInvalidMitreIdsByFramework(threats, validIdsAllFrameworks)).toEqual({
        atlas: ['AML.T9999'],
      });
    });

    it('does not flag ATLAS ids when only enterprise sets are provided', () => {
      const threats: Threats = [
        makeAtlasThreat({
          tactic: { id: 'AML.TA9999', name: 'Fake', reference: 'https://example.com' },
          technique: [
            { id: 'AML.T9999', name: 'Fake ATLAS Technique', reference: 'https://example.com' },
          ],
        }),
      ];
      expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({});
    });

    it('still flags ATT&CK ids when only enterprise sets are provided alongside ATLAS entries', () => {
      const threats: Threats = [
        makeAtlasThreat({
          technique: [
            { id: 'AML.T9999', name: 'Fake ATLAS Technique', reference: 'https://example.com' },
          ],
        }),
        makeThreat({
          technique: [{ id: 'T9999', name: 'Fake Technique', reference: 'https://example.com' }],
        }),
      ];
      expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({ enterprise: ['T9999'] });
    });
  });
});

describe('ICS framework', () => {
  const icsIds: ValidMitreIdSets = {
    tactic: new Set(['TA0100']),
    technique: new Set(['T0800', 'T1691']),
    subtechnique: new Set(['T1691.001']),
  };
  const idsWithIcs: ValidMitreIdSetsByFramework = { enterprise: enterpriseIds, ics: icsIds };

  const makeIcsThreat = (overrides?: Partial<Threats[number]>): Threats[number] => ({
    framework: MITRE_ICS_FRAMEWORK,
    tactic: {
      id: 'TA0100',
      name: 'Collection',
      reference: 'https://attack.mitre.org/tactics/TA0100/',
    },
    technique: [],
    ...overrides,
  });

  it('accepts ICS ids that are members of the ics id sets', () => {
    const threats: Threats = [
      makeIcsThreat({
        technique: [
          {
            id: 'T1691',
            name: 'ICS technique',
            reference: 'https://attack.mitre.org/techniques/T1691/',
            subtechnique: [
              {
                id: 'T1691.001',
                name: 'ICS subtechnique',
                reference: 'https://attack.mitre.org/techniques/T1691/001/',
              },
            ],
          },
        ],
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, idsWithIcs)).toEqual({});
  });

  it('rejects an Enterprise id under ICS by membership, not by id shape', () => {
    const threats: Threats = [
      makeIcsThreat({
        technique: [{ id: VALID_TECHNIQUE_ID, name: 'T1548', reference: 'https://example.com' }],
      }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, idsWithIcs)).toEqual({
      ics: [VALID_TECHNIQUE_ID],
    });
  });

  it('validates the same id separately under each framework', () => {
    const threats: Threats = [
      makeThreat({ technique: [{ id: 'T1691', name: 'x', reference: 'https://example.com' }] }),
      makeIcsThreat({ technique: [{ id: 'T1691', name: 'x', reference: 'https://example.com' }] }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, idsWithIcs)).toEqual({ enterprise: ['T1691'] });
  });

  it('skips ICS entries when ics sets are unavailable', () => {
    const threats: Threats = [
      makeIcsThreat({ technique: [{ id: 'T9999', name: 'x', reference: 'https://example.com' }] }),
    ];
    expect(findInvalidMitreIdsByFramework(threats, validIds)).toEqual({});
  });
});
