# Secrets in a workflow

Where and how a workflow may use a secret. One set of rules, shared by every place that checks them.

## Rules

A secret is written `{{ secrets.name }}`, or `${{ secrets.name }}` for the whole value.

| Rule | Rule ID |
| --- | --- |
| Only in the `with` of a step whose type is in `STEP_TYPES_THAT_CAN_USE_SECRETS`, today `http` only. Not in another field of a step, nor in a section such as `consts`. | `secretMisplaced` |
| Not in a value marked with a YAML anchor, `&name`: an alias, `*name`, could repeat it anywhere. | `secretInAnchor` |
| Only as it is: no filter, comparison, condition or other expression, and in a text with no `{% %}` tag. A computed name, as in `secrets[foreach.item]`, is not as it is. | `secretTransformed` |

`findSecretUses` (`secret_uses.ts`) finds every text that uses secrets, with the names it writes
and the first of these rules that it breaks. `secret_templates.ts` reads the Liquid of one text.

## Where they are checked

- **Run:** before any step runs, the execution engine checks the YAML of the run with
  `findSecretUses`, and a broken rule fails the run. See
  [secrets in workflow runs](../../../../../../../../x-pack/platform/plugins/shared/workflows_execution_engine/server/secrets/README.md).
