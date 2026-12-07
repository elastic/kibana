/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

require('@kbn/setup-node-env');

const fs = require('fs');
// eslint-disable-next-line @kbn/compat/import-no-extraneous-dependencies
const { camelCase, sortBy } = require('lodash');
const { resolve } = require('path');

const OUTPUT_DIRECTORY = resolve('common', 'detection_engine', 'mitre');
const VERSION_OUTPUT_DIRECTORY = resolve(
  __dirname,
  '../../../packages/kbn-security-solution-detection-common/common/detection_engine/mitre'
);

// Every release we should update the version of MITRE ATT&CK content and regenerate the model in our code.
// This version must correspond to the one used for prebuilt rules in https://github.com/elastic/detection-rules.
// This version is basically a tag on https://github.com/mitre/cti/tags, or can be a branch name like `master`.
const MITRE_CONTENT_VERSION = 'ATT&CK-v20.1'; // last updated when preparing for 9.6 release
const MITRE_CONTENT_URL = `https://raw.githubusercontent.com/mitre/cti/${MITRE_CONTENT_VERSION}/enterprise-attack/enterprise-attack.json`;

// Display-friendly version string (e.g. "v19.1") derived from MITRE_CONTENT_VERSION by stripping
// the "ATT&CK-" prefix. Exported from the generated file so the UI can reference the currently
// bundled version without having to update it separately.
const MITRE_ATTACK_VERSION = MITRE_CONTENT_VERSION.replace(/^ATT&CK-/, '');

const getTacticsOptions = (tactics) =>
  tactics.map((t) =>
    `{
  id: '${t.id}',
  name: '${t.name}',
  reference: '${t.reference}',
  label: i18n.translate(
    'xpack.securitySolution.detectionEngine.mitreAttackTactics.${camelCase(t.name)}Description', {
      defaultMessage: '${t.name} (${t.id})'
  }),
  value: '${camelCase(t.name)}'
}`.replace(/(\r\n|\n|\r)/gm, ' ')
  );

const getTechniquesOptions = (techniques) =>
  techniques.map((t) =>
    `{
  label: i18n.translate(
    'xpack.securitySolution.detectionEngine.mitreAttackTechniques.${camelCase(
      t.name
    )}Description', {
      defaultMessage: '${t.name} (${t.id})'
  }),
  id: '${t.id}',
  name: '${t.name}',
  reference: '${t.reference}',
  tactics: [${t.tactics.map((tactic) => `'${tactic.trim()}'`)}],
  value: '${camelCase(t.name)}'
}`.replace(/(\r\n|\n|\r)/gm, ' ')
  );

const getSubtechniquesOptions = (subtechniques) =>
  subtechniques.map((t) =>
    `{
  label: i18n.translate(
    'xpack.securitySolution.detectionEngine.mitreAttackSubtechniques.${camelCase(t.name)}${
      t.techniqueId // Seperates subtechniques that have the same name but belong to different techniques
    }Description', {
      defaultMessage: '${t.name} (${t.id})'
  }),
  id: '${t.id}',
  name: '${t.name}',
  reference: '${t.reference}',
  tactics: [${t.tactics.map((tactic) => `'${tactic.trim()}'`)}],
  techniqueId: '${t.techniqueId}',
  value: '${camelCase(t.name)}'
}`.replace(/(\r\n|\n|\r)/gm, ' ')
  );

const normalizeThreatReference = (reference) => {
  try {
    const parsed = new URL(reference);

    if (!parsed.pathname.endsWith('/')) {
      // Adds a trailing backslash in urls if it doesn't exist to account for
      // any inconsistencies between our script generated data and prebuilt rules packages
      parsed.pathname = `${parsed.pathname}/`;
    }

    return parsed.toString();
  } catch {
    return reference;
  }
};

const getIdReference = (references) => {
  const ref = references.find((r) => r.source_name === 'mitre-attack');
  if (ref != null) {
    return {
      id: ref.external_id,
      reference: normalizeThreatReference(ref.url),
    };
  } else {
    return { id: '', reference: '' };
  }
};

const isCurrentData = (mitreObj) => !mitreObj.revoked && !mitreObj.x_mitre_deprecated;

const extractTacticsData = (mitreData) => {
  const tactics = mitreData
    .filter((obj) => obj.type === 'x-mitre-tactic')
    .reduce((acc, item) => {
      const { id, reference } = getIdReference(item.external_references);

      return [
        ...acc,
        {
          displayName: item.name,
          shortName: item.x_mitre_shortname,
          id,
          reference,
        },
      ];
    }, []);

  return sortBy(tactics, 'displayName');
};

const normalizeTacticsData = (tacticsData) => {
  return tacticsData.map((data) => {
    const { displayName, id, reference } = data;
    return { name: displayName, id, reference };
  });
};

const extractTechniques = (mitreData) => {
  const techniques = mitreData
    .filter(
      (obj) =>
        obj.type === 'attack-pattern' &&
        (obj.x_mitre_is_subtechnique === false || obj.x_mitre_is_subtechnique === undefined) &&
        isCurrentData(obj)
    )
    .reduce((acc, item) => {
      let tactics = [];
      const { id, reference } = getIdReference(item.external_references);
      if (item.kill_chain_phases != null && item.kill_chain_phases.length > 0) {
        item.kill_chain_phases.forEach((tactic) => {
          tactics = [...tactics, tactic.phase_name];
        });
      }

      return [
        ...acc,
        {
          name: item.name,
          id,
          reference,
          tactics,
        },
      ];
    }, []);

  return sortBy(techniques, 'name');
};

const extractSubtechniques = (mitreData) => {
  const subtechniques = mitreData
    .filter((obj) => obj.x_mitre_is_subtechnique === true && isCurrentData(obj))
    .reduce((acc, item) => {
      let tactics = [];
      const { id, reference } = getIdReference(item.external_references);
      if (item.kill_chain_phases != null && item.kill_chain_phases.length > 0) {
        item.kill_chain_phases.forEach((tactic) => {
          tactics = [...tactics, tactic.phase_name];
        });
      }
      const techniqueId = id.split('.')[0];

      return [
        ...acc,
        {
          name: item.name,
          id,
          reference,
          tactics,
          techniqueId,
        },
      ];
    }, []);

  return sortBy(subtechniques, 'name');
};

async function main() {
  fetch(MITRE_CONTENT_URL)
    .then((res) => res.json())
    .then((json) => {
      const mitreData = json.objects;
      const tacticsData = extractTacticsData(mitreData);
      const tactics = normalizeTacticsData(tacticsData);
      const techniques = extractTechniques(mitreData);
      const subtechniques = extractSubtechniques(mitreData);

      const body = `/*
          * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
          * or more contributor license agreements. Licensed under the Elastic License
          * 2.0; you may not use this file except in compliance with the Elastic License
          * 2.0.
          */

          // THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY
          // Please modify the 'extract_tactics_techniques_mitre.js' script directly and
          // run 'pnpm extract-mitre-attacks' from the root 'security_solution' plugin directory

          import { i18n } from '@kbn/i18n';

          import type { MitreTactic, MitreTechnique, MitreSubTechnique } from '@kbn/security-solution-detection-common';

          export { MITRE_ATTACK_VERSION } from '@kbn/security-solution-detection-common';

          export const tactics: MitreTactic[] =
            ${JSON.stringify(getTacticsOptions(tactics), null, 2)
              .replace(/}"/g, '}')
              .replace(/"{/g, '{')};

          export const techniques: MitreTechnique[] =
            ${JSON.stringify(getTechniquesOptions(techniques), null, 2)
              .replace(/}"/g, '}')
              .replace(/"{/g, '{')};

          export const subtechniques: MitreSubTechnique[] =
            ${JSON.stringify(getSubtechniquesOptions(subtechniques), null, 2)
              .replace(/}"/g, '}')
              .replace(/"{/g, '{')};
      `;

      fs.writeFileSync(`${OUTPUT_DIRECTORY}/mitre_tactics_techniques.ts`, body, 'utf-8');

      const versionFileBody = `/*
          * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
          * or more contributor license agreements. Licensed under the Elastic License
          * 2.0; you may not use this file except in compliance with the Elastic License
          * 2.0.
          */

          // THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY
          // Please modify the 'extract_tactics_techniques_mitre.js' script directly and
          // run 'pnpm extract-mitre-attacks' from the root 'security_solution' plugin directory

          /**
           * Display-friendly version of the MITRE ATT&CK® dataset bundled with Kibana
           * (e.g. "v19.1"). Kept in its own tiny module so UI code can reference the
           * supported version without pulling the multi-thousand-line dataset into the
           * importing chunk.
           *
           * Derived from \`MITRE_CONTENT_VERSION\` in
           * \`scripts/extract_tactics_techniques_mitre.js\` and refreshed automatically
           * whenever \`pnpm extract-mitre-attacks\` runs.
           */
          export const MITRE_ATTACK_VERSION = '${MITRE_ATTACK_VERSION}';
          `;

      fs.writeFileSync(`${VERSION_OUTPUT_DIRECTORY}/mitre_version.ts`, versionFileBody, 'utf-8');
    });
}

if (require.main === module) {
  main();
}
