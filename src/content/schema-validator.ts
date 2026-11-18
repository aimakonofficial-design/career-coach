import Ajv2020, { type ErrorObject, type ValidateFunction } from "ajv/dist/2020";
import { contentKinds, type ContentKind, type ContentSourceByKind } from "./types";

export type SchemaIssue = {
  /** JSON pointer into the file, e.g. "/3/exercise/starter". Empty for the root. */
  path: string;
  message: string;
};

export type SchemaValidators = {
  /** Returns every problem found; an empty array means the data is valid. */
  check(kind: ContentKind, data: unknown): SchemaIssue[];
  /** Type guard for callers that want the typed value. */
  is<K extends ContentKind>(kind: K, data: unknown): data is ContentSourceByKind[K];
};

function describe(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>;
  switch (error.keyword) {
    case "additionalProperties":
      return `unknown key "${String(params.additionalProperty)}"`;
    case "required":
      return `missing "${String(params.missingProperty)}"`;
    case "enum":
      return `must be one of: ${(params.allowedValues as unknown[]).join(", ")}`;
    case "const":
      return `must be ${JSON.stringify(params.allowedValue)}`;
    case "minItems":
    case "maxItems":
      return `${String(error.message)} (has ${(error.data as unknown[]).length})`;
    default:
      return String(error.message);
  }
}

/**
 * `oneOf`, `if` and `not` wrappers repeat what their branches already say in
 * plainer words; keep them only when nothing more specific was reported.
 */
function toIssues(errors: ErrorObject[]): SchemaIssue[] {
  const wrappers = new Set(["oneOf", "anyOf", "if", "not"]);
  const specific = errors.filter((e) => !wrappers.has(e.keyword));
  const chosen = specific.length > 0 ? specific : errors;
  const seen = new Set<string>();
  const issues: SchemaIssue[] = [];
  for (const error of chosen) {
    const issue = { path: error.instancePath, message: describe(error) };
    const key = `${issue.path}\u0000${issue.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      issues.push(issue);
    }
  }
  return issues;
}

/**
 * Compiles the JSON Schemas from content/schemas/. The schemas are passed in
 * (rather than read here) so this module stays free of file access and can be
 * unit-tested and reused by the validator CLI and the build.
 */
export function createSchemaValidators(schemas: Record<ContentKind, object>): SchemaValidators {
  // strictRequired is off because the example's if/then names keys defined one level up.
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, verbose: true });
  const compiled = Object.fromEntries(
    contentKinds.map((kind) => [kind, ajv.compile(schemas[kind])]),
  ) as Record<ContentKind, ValidateFunction>;

  const run = (kind: ContentKind, data: unknown): SchemaIssue[] => {
    const validate = compiled[kind];
    return validate(data) ? [] : toIssues(validate.errors as ErrorObject[]);
  };

  return {
    check: run,
    is<K extends ContentKind>(kind: K, data: unknown): data is ContentSourceByKind[K] {
      return run(kind, data).length === 0;
    },
  };
}
