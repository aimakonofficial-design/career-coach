import ts from "typescript";

// Rules about source files, checked on the syntax tree of the TypeScript compiler and not
// with regular expressions: a rule about exports or imports must not depend on how a line
// happens to be written. Used by tests/import-rules.test.ts.

function parse(name: string, source: string): ts.SourceFile {
  const kind = /\.[jt]sx$/.test(name) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, kind);
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

const isUseServer = (node: ts.Node): boolean =>
  ts.isExpressionStatement(node) &&
  ts.isStringLiteral(node.expression) &&
  node.expression.text === "use server";

/** How many "use server" directives a file has, at its top or inside any function. */
export function countUseServer(name: string, source: string): number {
  let count = 0;
  walk(parse(name, source), (node) => {
    if (isUseServer(node)) count += 1;
  });
  return count;
}

type Specifier = { text: string | null; node: ts.Node };

function specifierNodes(file: ts.SourceFile): Specifier[] {
  const found: Specifier[] = [];
  const add = (node: ts.Node, value: ts.Node | undefined) =>
    found.push({ node, text: value && ts.isStringLiteralLike(value) ? value.text : null });
  walk(file, (node) => {
    if (ts.isImportDeclaration(node)) add(node, node.moduleSpecifier);
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier) add(node, node.moduleSpecifier);
    else if (ts.isExternalModuleReference(node)) add(node, node.expression);
    else if (ts.isImportTypeNode(node)) {
      add(node, ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      add(node, node.arguments[0]);
    }
  });
  return found;
}

/**
 * Every module a file names: static imports and re-exports, `import()`, `require()`,
 * `import x = require()` and import types. `null` stands for a path that is computed
 * (anything but a plain string), which no rule here can follow.
 */
export function moduleSpecifiers(name: string, source: string): (string | null)[] {
  return specifierNodes(parse(name, source)).map(({ text }) => text);
}

const DATABASE_CLIENT =
  /(^|\/)db(\.[cm]?[jt]sx?)?$|generated\/prisma|^@prisma\/|^pg($|\/)|^pg-|(^|\/)repositories\/admin/;
// What a handler is handed instead of importing: the content the user may read (`access`)
// and repositories bound to the user (`repos`). Importing any of these would let a handler
// read content without the access check, or build a repository for another user.
const HANDED_BY_GUARD =
  /(^|\/)(course-access|content|fingerprints)(\.[cm]?[jt]sx?)?$|(^|\/)repositories(\/|$)/;
const GUARD_MODULE = /(^|\/)guard(\.[cm]?[jt]sx?)?$/;
const GUARD_IMPORTS = ["../guard", "@/server/guard"];

/**
 * What is wrong with a file of src/server/actions/, in words; empty when nothing is.
 * Such a file is a "use server" file, so each export is an endpoint anyone can call: every
 * export must be made by the two-argument `guard` of src/server/guard.ts, and the file
 * must have no way to the database client, to `createGuard` or `createAuthorize`, or to
 * `authorize` (which has no Origin check). A handler may refuse with `refuse`, which must
 * be the one from the same module.
 */
export function actionFileProblems(name: string, source: string): string[] {
  const file = parse(name, source);
  const problems: string[] = [];
  const first = file.statements[0];
  if (!first || !isUseServer(first)) problems.push('does not start with "use server"');
  if (countUseServer(name, source) > 1) problems.push('has more than one "use server"');

  for (const specifier of moduleSpecifiers(name, source)) {
    if (specifier === null) problems.push("imports a computed path");
    else if (DATABASE_CLIENT.test(specifier)) {
      problems.push(`imports the database client (${specifier})`);
    } else if (HANDED_BY_GUARD.test(specifier)) {
      problems.push(`imports ${specifier}: a handler gets access and repos from the guard`);
    }
  }

  // The one binding that may be called `guard`, and the one that may be called `refuse`:
  // a named, untyped, unrenamed import from the guard module.
  const bindings: Record<"guard" | "refuse", ts.Node[]> = { guard: [], refuse: [] };
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const from = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    const named =
      clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
        ? clause.namedBindings.elements
        : [];
    if (GUARD_MODULE.test(from)) {
      if (!GUARD_IMPORTS.includes(from)) problems.push(`imports a guard from ${from}`);
      if (clause?.name || (clause?.namedBindings && !ts.isNamedImports(clause.namedBindings))) {
        problems.push("imports the whole guard module; name what is imported");
      }
    }
    for (const element of named) {
      const local = element.name.text;
      if (
        GUARD_IMPORTS.includes(from) &&
        (local === "guard" || local === "refuse") &&
        !element.propertyName &&
        !element.isTypeOnly &&
        !clause?.isTypeOnly
      ) {
        bindings[local].push(element.name);
      }
    }
  }
  if (bindings.guard.length !== 1) problems.push("does not import guard from src/server/guard");
  let usesRefuse = false;
  for (const { text, node } of specifierNodes(file)) {
    if (text !== null && GUARD_MODULE.test(text) && !ts.isImportDeclaration(node)) {
      problems.push("reaches the guard module other than by a static import");
    }
  }
  walk(file, (node) => {
    if (!ts.isIdentifier(node)) return;
    if (node.text === "createGuard" || node.text === "createAuthorize") {
      problems.push(`uses ${node.text}, which is for tests only`);
    }
    if (node.text === "authorize") {
      problems.push("uses authorize, which is for GET route handlers only: it has no Origin check");
    }
    if (/^(exports|module)$/.test(node.text) && ts.isPropertyAccessExpression(node.parent)) {
      problems.push("assigns exports by hand");
    }
    if (node.text !== "guard" && node.text !== "refuse") return;
    if (node.text === "refuse") usesRefuse = true;
    if (bindings[node.text].includes(node)) return;
    const called = ts.isCallExpression(node.parent) && node.parent.expression === node;
    if (!called) {
      problems.push(`gives the name ${node.text} to something else, or passes ${node.text} around`);
    }
  });
  if (usesRefuse && bindings.refuse.length !== 1) {
    problems.push("does not import refuse from src/server/guard");
  }

  let actions = 0;
  for (const statement of file.statements) {
    const text = statement.getText(file).split("\n")[0]!.trim();
    const exported =
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isExportDeclaration(statement) || ts.isExportAssignment(statement)) {
      problems.push(`an export is not made by guard(): ${text}`);
    } else if (!exported) {
      continue;
    } else if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
      continue;
    } else if (!ts.isVariableStatement(statement)) {
      problems.push(`an export is not made by guard(): ${text}`);
    } else {
      const list = statement.declarationList;
      const only = list.declarations.length === 1 ? list.declarations[0] : undefined;
      const call = only?.initializer;
      if (
        !(list.flags & ts.NodeFlags.Const) ||
        !only ||
        !ts.isIdentifier(only.name) ||
        !call ||
        !ts.isCallExpression(call) ||
        !ts.isIdentifier(call.expression) ||
        call.expression.text !== "guard"
      ) {
        problems.push(`an export is not one const made by guard(): ${text}`);
      } else if (call.arguments.length !== 2 || call.arguments.some(ts.isSpreadElement)) {
        problems.push(`guard() takes exactly the options and the handler: ${text}`);
      } else {
        actions += 1;
      }
    }
  }
  if (actions === 0) problems.push("exports no action");
  return problems;
}

const WRITING_METHODS = /^(POST|PUT|PATCH|DELETE)$/;

/**
 * What is wrong with how a file under src/ (its path from there, with forward slashes)
 * uses the guard module, in words; empty when nothing is. `authorize` has no Origin check,
 * so only a route.ts under src/app may import it, and not beside a handler that changes
 * something; `createGuard` and `createAuthorize` are for guard.ts and tests.
 */
export function guardImportProblems(name: string, source: string): string[] {
  const file = parse(name, source);
  const problems: string[] = [];
  let authorizes = false;
  for (const { text, node } of specifierNodes(file)) {
    if (text === null || !GUARD_MODULE.test(text)) continue;
    const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
    const named =
      clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
        ? clause.namedBindings.elements
        : undefined;
    if (!ts.isImportDeclaration(node) || clause?.name || (clause?.namedBindings && !named)) {
      problems.push("the guard module may be reached only by a named, static import");
    }
    for (const element of named ?? []) {
      const imported = (element.propertyName ?? element.name).text;
      if (imported === "createGuard" || imported === "createAuthorize") {
        problems.push(`${imported} is for guard.ts and tests`);
      }
      if (imported !== "authorize") continue;
      authorizes = true;
      if (!/^app\/(.+\/)?route\.ts$/.test(name)) {
        problems.push("only a route.ts file under src/app may import authorize");
      }
    }
  }
  if (!authorizes) return problems;
  const beside = (exported: string) => {
    if (WRITING_METHODS.test(exported)) {
      problems.push(`authorize must not sit beside a ${exported} handler: it has no Origin check`);
    }
  };
  for (const statement of file.statements) {
    const isExported =
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (clause && ts.isNamedExports(clause)) clause.elements.forEach((e) => beside(e.name.text));
      else problems.push("authorize must not sit beside a re-export of everything");
    } else if (isExported && ts.isFunctionDeclaration(statement) && statement.name) {
      beside(statement.name.text);
    } else if (isExported && ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) beside(declaration.name.text);
        else problems.push("authorize must not sit beside a destructured export");
      }
    }
  }
  return problems;
}

const names = (statement: ts.Statement): string[] | null => {
  const exported =
    ts.canHaveModifiers(statement) &&
    ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  if (ts.isExportAssignment(statement)) return null;
  if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause;
    return clause && ts.isNamedExports(clause) ? clause.elements.map((e) => e.name.text) : null;
  }
  if (!exported) return [];
  if (ts.isFunctionDeclaration(statement)) return statement.name ? [statement.name.text] : null;
  if (!ts.isVariableStatement(statement)) return [];
  const found: string[] = [];
  for (const declaration of statement.declarationList.declarations) {
    if (!ts.isIdentifier(declaration.name)) return null;
    found.push(declaration.name.text);
  }
  return found;
};

const HTTP_METHOD = /^(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE)$/;

/**
 * What is wrong with a route handler file (a route.ts under src/app; its path from src/),
 * in words; empty when nothing is. A route is an endpoint anyone can call, as an action
 * is: one that changes something must do it inside `guard` (Origin, session, validation,
 * limit, access; database errors reported scrubbed), one that only reads goes through
 * `authorize`, and neither may reach the database, a repository, the content or the
 * access layer by itself. Handlers are declared in the file, one by one, so that this can
 * see them. The few routes that are deliberately open are listed by the caller.
 */
export function routeFileProblems(name: string, source: string): string[] {
  const file = parse(name, source);
  const problems: string[] = [];
  const imported = new Set<string>();
  for (const { text, node } of specifierNodes(file)) {
    if (text === null) problems.push("imports a computed path");
    else if (DATABASE_CLIENT.test(text)) problems.push(`imports the database client (${text})`);
    else if (HANDED_BY_GUARD.test(text)) {
      problems.push(`imports ${text}: a handler gets access and repos from the guard`);
    } else if (GUARD_MODULE.test(text) && ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings;
      if (text !== "@/server/guard") problems.push(`imports a guard from ${text}`);
      if (node.importClause?.isTypeOnly || !bindings || !ts.isNamedImports(bindings)) continue;
      for (const element of bindings.elements) {
        if (!element.isTypeOnly && !element.propertyName) imported.add(element.name.text);
      }
    }
  }
  /** Whether the imported name is called somewhere, and never used any other way. */
  const calls = (wanted: string) => {
    let called = 0;
    let other = 0;
    walk(file, (node) => {
      if (!ts.isIdentifier(node) || node.text !== wanted) return;
      if (ts.isImportSpecifier(node.parent)) return;
      if (ts.isCallExpression(node.parent) && node.parent.expression === node) called += 1;
      else other += 1;
    });
    return imported.has(wanted) && called > 0 && other === 0;
  };
  const methods: string[] = [];
  for (const statement of file.statements) {
    const exported = names(statement);
    if (exported === null) {
      problems.push("exports in a way that hides which handlers there are");
      continue;
    }
    methods.push(...exported.filter((exportedName) => HTTP_METHOD.test(exportedName)));
    if (exported.some((n) => HTTP_METHOD.test(n)) && !ts.isFunctionDeclaration(statement)) {
      problems.push("a handler must be declared as `export async function`");
    }
  }
  if (methods.length === 0) problems.push("exports no handler");
  if (methods.some((method) => WRITING_METHODS.test(method)) && !calls("guard")) {
    problems.push("changes something without guard() from @/server/guard");
  }
  if (methods.some((method) => !WRITING_METHODS.test(method)) && !calls("authorize")) {
    problems.push("answers a read without authorize() from @/server/guard");
  }
  return problems;
}

/** What is wrong with the folder src/server/actions/ as a whole, given every file in it. */
export function actionFolderProblems(files: { name: string; source: string }[]): string[] {
  const problems: string[] = [];
  for (const { name, source } of files) {
    if (!/\.ts$/.test(name) || /\.d\.ts$/.test(name)) {
      problems.push(`${name}: only .ts action files may be in this folder`);
    } else {
      for (const problem of actionFileProblems(name, source)) problems.push(`${name}: ${problem}`);
    }
  }
  if (!files.some(({ name }) => /\.ts$/.test(name))) problems.push("the folder has no action file");
  return problems;
}

const CODE_RUNNING_MODULE = /^(node:)?(vm|child_process|worker_threads|module|cluster)$/;

/** Ways to run code from text or to start a process, as they appear in a source file. */
export function bannedApis(name: string, source: string): string[] {
  const found = new Set<string>();
  for (const specifier of moduleSpecifiers(name, source)) {
    if (specifier === null) found.add("a computed import path");
    else if (CODE_RUNNING_MODULE.test(specifier)) found.add(`the ${specifier} module`);
    else if (/^(data|blob|https?):/.test(specifier)) found.add("an import from a URL");
  }
  const inType = (node: ts.Node): boolean =>
    node.parent !== undefined && (ts.isTypeNode(node.parent) || inType(node.parent));
  walk(parse(name, source), (node) => {
    if (ts.isIdentifier(node)) {
      if (node.text === "eval") found.add("eval");
      if (node.text === "Function" && !inType(node)) found.add("Function");
      if (node.text === "createRequire") found.add("createRequire");
    }
    if (
      (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "constructor"
    ) {
      found.add("a constructor called by name");
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "process" &&
      /^(binding|dlopen|_linkedBinding)$/.test(node.name.text)
    ) {
      found.add(`process.${node.name.text}`);
    }
  });
  return [...found].sort();
}
