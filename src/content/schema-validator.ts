import Ajv2020, { type ErrorObject, type ValidateFunction } from "ajv/dist/2020";
import { contentKinds, type ContentKind, type ContentSourceByKind } from "./types";

export type SchemaIssue = {
  /** JSON pointer into the file, e.g. "/3/exercise/starter". Empty for the root. */
  path: string;
  message: string;
  /** The JSON Schema keyword that failed, for grouping (e.g. "required", "enum"). */
  keyword: string;
};

export type SchemaValidators = {
  /** Returns every problem found; an empty array means the data is valid. */
  check(kind: ContentKind, data: unknown): SchemaIssue[];
  /** Type guard for callers that want the typed value. */
  is<K extends ContentKind>(kind: K, data: unknown): data is ContentSourceByKind[K];
};

/** Plain words for the patterns the schemas use; any other pattern shows Ajv's message. */
const patternMessages: Record<string, string> = {
  "\\S": "must not be blank",
  "^[a-z0-9]+(-[a-z0-9]+)*$":
    "must be an id: lowercase letters, digits and single hyphens (not a display name)",
  "^w[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*$":
    "must be a course id: w, two digits, then lowercase words joined by hyphens (w01-like-this)",
  "^https?://": "must be a web address starting with http:// or https://",
  "^[a-z][a-z0-9]*(-[a-z0-9]+)*$":
    "must be a deliverable id: lowercase letters and digits, words joined by single hyphens, starting with a letter (d01, setup-2)",
  "[0-9]": "must contain a digit (d01, not a bare word)",
};

function describe(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>;
  switch (error.keyword) {
    case "additionalProperties":
      return `unknown key "${String(params.additionalProperty)}"`;
    case "required":
      return params.missingProperty === "id" && /^\/deliverables\//.test(error.instancePath)
        ? 'missing "id": give each deliverable a stable id such as "d01" (docs/content-spec.md, section 1.1)'
        : `missing "${String(params.missingProperty)}"`;
    case "minLength":
    case "maxLength": {
      const word = error.keyword === "minLength" ? "at least" : "at most";
      return `must be ${word} ${String(params.limit)} characters long (has ${String(error.data).length})`;
    }
    case "enum":
      return `must be one of: ${(params.allowedValues as unknown[]).join(", ")}`;
    case "false schema":
      return `"${error.instancePath.split("/").pop()}" is not allowed here`;
    case "pattern":
      return patternMessages[String(params.pattern)] ?? String(error.message);
    case "uniqueItems": {
      const repeated = (error.data as unknown[])[params.i as number];
      return `lists ${JSON.stringify(repeated)} more than once`;
    }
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
 * The schemas use if/then/else instead of oneOf, so a failure is always
 * reported by the branch that applies. The `if` keyword itself only repeats
 * that its `then` or `else` failed, so it is dropped.
 */
function toIssues(errors: ErrorObject[]): SchemaIssue[] {
  return errors
    .filter((error) => error.keyword !== "if")
    .map((error) => ({
      path: error.instancePath,
      message: describe(error),
      keyword: error.keyword,
    }));
}

/**
 * Compiles the JSON Schemas from content/schemas/. The schemas are passed in
 * (rather than read here) so this module stays free of file access and can be
 * unit-tested and reused by the validator CLI and the build.
 */
export function createSchemaValidators(schemas: Record<ContentKind, object>): SchemaValidators {
  // strictRequired is off because the example's if/then names keys defined one level up.
  // verbose puts the failing value on each error; describe() reads it for item counts.
  // allowUnionTypes permits the nullable objects (`"type": ["object", "null"]`).
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    strictRequired: false,
    allowUnionTypes: true,
    verbose: true,
  });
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
