import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// The owner's decision 1b of 2026-12-09 (decision 0025): the course-code job runs for a path
// only if its own commands execute or import it. This test finds what they execute and
// import, from the job's own steps, and fails when the list in
// scripts/ci/content-exec-needed.sh misses a file they reach or names one they do not.
//
// How: each `run: pnpm <script>` step of content-exec.yml is looked up in package.json. A
// `tsx <file>` script is an entry point; `vitest run --config <file>` makes the config and the
// test files it includes entry points; `pnpm install` makes the postinstall's executed config
// one. From the entry points the import graph is followed with TypeScript's own resolver and
// the tsconfig paths: static imports and re-exports, `import()` and `require()` of a literal,
// and `new URL("<literal>", import.meta.url)` (how the workers are started). Packages under
// node_modules are not followed: package.json and the lock file stand for them. An `import()`
// of anything but a literal fails the test, since it cannot be followed.
//
// Also on the list, and not found by following imports, are the inputs the commands are given
// or read as configuration: the content they check, and the files in DECLARED.
const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const CONTENT = ["content/", "tests/fixtures/content/"];
const DECLARED = [
  ".github/workflows/content-exec.yml", // the job's own steps
  "package.json", // the scripts the steps run; the packages
  "pnpm-lock.yaml", // the packages' versions, and each patch file's hash
  "pnpm-workspace.yaml", // how pnpm installs them
  "tsconfig.json", // how tsx and vitest resolve "@/" and compile
];
// pnpm's own configuration and install hooks: none exists today; on the list if one does.
const DECLARED_IF_PRESENT = [".npmrc", ".pnpmfile.cjs"];
// The actions the job's steps use; any other `uses:` fails the test.
const ACTIONS = [
  "actions/checkout@v4",
  "pnpm/action-setup@v4",
  "actions/setup-node@v4",
  "actions/cache@v4",
];
// What the job's code may hand to a `createRequire` require: a built-in, and the path of the
// pyodide package. Anything else must be a literal that is followed, or the test fails.
const REQUIRED_BY_NAME = ["node:child_process", "pyodide/package.json"];

function entryPoints(workflow: string, pkg: { scripts: Record<string, string> }) {
  const entries: string[] = [];
  const problems: string[] = [];
  const aliases = new Map<string, string>();
  for (const [, action] of workflow.matchAll(/^\s+(?:- )?uses: (.+)$/gm))
    if (!ACTIONS.includes(action!.trim())) problems.push(`an unknown action: ${action}`);
  for (const [, command] of workflow.matchAll(/^\s+(?:- )?run: (.+)$/gm)) {
    const [tool, name] = command!.split(" ");
    if (tool !== "pnpm") problems.push(`a step runs something other than pnpm: ${command}`);
    else if (name === "install") {
      const post = pkg.scripts.postinstall;
      if (post === "prisma generate") entries.push("prisma.config.ts");
      else if (post !== undefined) problems.push(`unknown postinstall: ${post}`);
    } else {
      const script = pkg.scripts[name!] ?? "";
      const tsx = /^tsx (\S+)$/.exec(script);
      const vitest = /^vitest run --config (\S+)$/.exec(script);
      if (tsx) entries.push(tsx[1]!);
      else if (vitest) {
        entries.push(vitest[1]!);
        const config = read(vitest[1]!);
        // Its aliases: an import of the name runs the target, so the target is followed.
        const block = /alias: \{([^}]*)\}/.exec(config)?.[1] ?? "";
        for (const line of block.split("\n").filter((l) => l.includes(":"))) {
          const alias = /^\s*"([^"]+)": path\.resolve\(import\.meta\.dirname, "([^"]+)"\),?$/.exec(
            line,
          );
          if (alias) aliases.set(alias[1]!, alias[2]!);
          else problems.push(`${vitest[1]}: an alias it cannot read: ${line.trim()}`);
        }
        if (/setupFiles|globalSetup/.test(config))
          problems.push(`${vitest[1]}: setupFiles or globalSetup, which this test does not follow`);
        const include = /include: \["tests\/\*\*\/\*(\.[a-z.]+)"\]/.exec(config);
        if (!include) problems.push(`${vitest[1]}: its include is not "tests/**/*<suffix>"`);
        else
          entries.push(
            ...execFileSync("git", ["ls-files", "tests"], { cwd: root, encoding: "utf8" })
              .split("\n")
              .filter((file) => file.endsWith(include[1]!)),
          );
      } else problems.push(`unknown form of "pnpm ${name}": ${script}`);
    }
  }
  return { entries, problems, aliases };
}

/** Repository files reached from `entries`, and what could not be followed. */
function reached(entries: string[], aliases = new Map<string, string>()) {
  const config = ts.parseJsonConfigFileContent(
    ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile).config,
    ts.sys,
    root,
  );
  const options = { ...config.options, allowJs: true };
  const seen = new Set<string>();
  const problems: string[] = [];
  const queue = [...entries];
  const follow = (from: string, target: string | undefined, spec: string) => {
    if (!target) {
      if (spec.startsWith(".") || spec.startsWith("@/"))
        problems.push(`${from}: cannot resolve ${spec}`);
      return;
    }
    const rel = path.relative(root, target);
    if (!rel.startsWith("..") && !rel.split(path.sep).includes("node_modules")) queue.push(rel);
  };
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = read(file);
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const resolve = (spec: string) =>
      aliases.has(spec) && spec !== "@"
        ? path.join(root, aliases.get(spec)!)
        : ts.resolveModuleName(spec, path.join(root, file), options, ts.sys).resolvedModule
            ?.resolvedFileName;
    // Names bound to createRequire(...): calling one is a require().
    const requires = new Set(["require"]);
    const isCreateRequire = (node: ts.Node) =>
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "createRequire";
    const visit = (node: ts.Node) => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      )
        follow(file, resolve(node.moduleSpecifier.text), node.moduleSpecifier.text);
      if (ts.isVariableDeclaration(node) && node.initializer && isCreateRequire(node.initializer))
        requires.add(node.name.getText());
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(callee) && requires.has(callee.text);
        // createRequire(...)("x"), and createRequire(...).resolve("x"), as with require.resolve.
        const viaCreate =
          isCreateRequire(callee) ||
          (ts.isPropertyAccessExpression(callee) &&
            callee.name.text === "resolve" &&
            (isCreateRequire(callee.expression) ||
              (ts.isIdentifier(callee.expression) && requires.has(callee.expression.text))));
        const [arg] = node.arguments;
        const literal = arg && ts.isStringLiteralLike(arg) ? arg.text : undefined;
        if (isImport && literal !== undefined) follow(file, resolve(literal), literal);
        else if (isImport) problems.push(`${file}: import() of something that is not a literal`);
        else if (isRequire || viaCreate) {
          if (literal === undefined)
            problems.push(`${file}: a require of something that is not a literal`);
          else if (literal.startsWith(".") || literal.startsWith("@/") || aliases.has(literal))
            follow(file, resolve(literal), literal);
          else if (viaCreate && !REQUIRED_BY_NAME.includes(literal))
            problems.push(`${file}: createRequire of ${literal}, not named in this test`);
        }
      }
      if (
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "URL" &&
        node.arguments?.length === 2 &&
        ts.isStringLiteralLike(node.arguments[0]!) &&
        node.arguments[1]!.getText() === "import.meta.url"
      ) {
        const target = path.resolve(path.dirname(path.join(root, file)), node.arguments[0].text);
        if (existsSync(target)) follow(file, target, node.arguments[0].text);
        else problems.push(`${file}: new URL of a missing file ${node.arguments[0].text}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { files: [...seen].sort(), problems };
}

/** The filter's own pattern, taken from the script, and the paths it accepts. */
const filter = read("scripts/ci/content-exec-needed.sh");
const pattern = execFileSync(
  "bash",
  ["-c", `${filter.slice(0, filter.indexOf("\ninput="))}\nprintf %s "$pattern"`],
  { encoding: "utf8" },
);
const accepts = (files: string[], re = pattern) =>
  files.filter((file) => new RegExp(re).test(file));

const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
const job = entryPoints(read(".github/workflows/content-exec.yml"), pkg);
const graph = reached(job.entries, job.aliases);

describe("the course-code job's list is what its commands execute or import", () => {
  it("finds the entry points of every step, and follows every import", () => {
    expect(job.problems).toEqual([]);
    expect(graph.problems).toEqual([]);
    expect(job.entries).toContain("scripts/content/validate.ts");
    expect(job.entries).toContain("vitest.pyodide.config.mts");
    expect(graph.files.length).toBeGreaterThan(30);
  });

  it("the list holds every file the job reaches and every declared input", () => {
    const present = DECLARED_IF_PRESENT.filter((file) => existsSync(path.join(root, file)));
    const all = [...graph.files, ...DECLARED, ...present];
    // pnpm's configuration and hooks are on the list before they exist.
    expect(DECLARED_IF_PRESENT.filter((file) => accepts([file]).length === 0)).toEqual([]);
    expect(all.filter((file) => accepts([file]).length === 0)).toEqual([]);
    // The script itself agrees with the pattern read from it.
    const result = spawnSync("bash", [path.join(root, "scripts/ci/content-exec-needed.sh")], {
      input: all.join("\n"),
      encoding: "utf8",
    });
    expect(result.stdout.trim()).toBe("true");
  });

  it("the list names no tracked file the job neither reaches nor reads as content", () => {
    const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
    const known = new Set([...graph.files, ...DECLARED, ...DECLARED_IF_PRESENT]);
    const extra = accepts(tracked).filter(
      (file) => !known.has(file) && !CONTENT.some((dir) => file.startsWith(dir)),
    );
    expect(extra).toEqual([]);
  });

  it("src/runner/ stays out: nothing the job runs imports from it", () => {
    expect(graph.files.filter((file) => file.startsWith("src/runner/"))).toEqual([]);
  });
});

describe("the check notices", () => {
  it("a new import from outside the list", () => {
    const extended = reached([...job.entries, "src/content/compile.ts"]).files;
    expect(extended.filter((file) => accepts([file]).length === 0)).toContain(
      "src/content/compile.ts",
    );
  });

  it("an entry dropped from the list", () => {
    const narrowed = pattern.replace('|src/i18n/locales\\.ts"?$', "");
    expect(narrowed).not.toBe(pattern);
    expect(graph.files.filter((file) => accepts([file], narrowed).length === 0)).toEqual([
      "src/i18n/locales.ts",
    ]);
  });

  it("a step it does not know, and an action it does not know", () => {
    const steps =
      "      - run: pnpm content:new\n      - run: node x.js\n      - uses: ./.github/actions/qa\n";
    expect(entryPoints(steps, pkg).problems).toEqual([
      "an unknown action: ./.github/actions/qa",
      'unknown form of "pnpm content:new": ',
      "a step runs something other than pnpm: node x.js",
    ]);
  });

  it("an import of an aliased name: the alias's target is reached", () => {
    expect(job.aliases.get("server-only")).toBe("tests/stubs/server-only.ts");
    const withServer = reached(["src/server/fingerprints.ts"], job.aliases).files;
    expect(withServer).toContain("tests/stubs/server-only.ts");
    expect(accepts(["tests/stubs/server-only.ts"])).toEqual([]);
  });
});
