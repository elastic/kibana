# awsJson fixtures

`aws_json.test.ts` serves these documents to test how the emulator answers AWS JSON RPC requests.

| File | What it is |
| --- | --- |
| `metrics.smithy.json` | A service shaped like CloudWatch: awsJson1_0 with SigV4, modeled errors, a blob output and a member with a `@jsonName`, which awsJson ignores |
| `mixins.smithy.json` | A service whose input and output take their members from a mixin, which the JSON AST doesn't repeat in the shapes that use it; the input overrides one member and adds traits to another |
| `nulls.smithy.json` | A service whose input has a sparse map and a nested structure, for how nulls in each are read |
| `<name>.openapi.json` | The conversion of `<name>.smithy.json` by the vendor API tooling's `convertSmithy` (`src/shared/convert/smithy`), which the tests serve |

The models are written by hand. After changing one, convert them again with `UPDATE_EMULATOR_FIXTURES=true node scripts/jest src/platform/packages/shared/kbn-connector-vendor-api-tooling/src/shared/convert/smithy/emulator_fixtures.test.ts`. The same test fails when a conversion is out of date.
