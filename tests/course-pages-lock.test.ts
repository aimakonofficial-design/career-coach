import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// Issue #103 (security, conditions for K1, J1, X1), security S3 on #154 and security's pass on
// #159: every page under a course asks whether the course opens (`getCourse`), then whether it
// is locked (`lockOf`), and lets the answer decide, before it reads anything else of the course.
// Plan item J1b-1 made this pin fail when the order does not hold: it parses each file with the
// TypeScript compiler (comments and strings are not code), so a reader is seen however it is
// named in the source, and the lock's answer must gate the read, not merely come first.
// Shapes the pin refuses, so write pages without them (reviewer and security on #221):
// - `courseAccess` is imported by that name alone, and awaited on its own into a name
//   (`const access = await courseAccess(id)`), not inside `Promise.all` or a helper;
// - a reader names the lock's course by the same text that `lockOf` was given, on the same
//   object, and a reader that names no course (`doneCourseIds`, `pathState`) is not used here;
// - no read sits in a nested `function` declaration, which is hoisted and can run first;
// - a component under a course takes no prop named like a `CourseAccess` member.
const root = path.join(__dirname, "..");
const courseDir = path.join(root, "src", "app", "[locale]", "courses", "[courseId]");

/**
 * The members of `CourseAccess`, read from its declaration, so a new reader is covered at once,
 * each with whether it takes a course: a parameter named `id` or `courseId`.
 */
function accessMembers(): Map<string, boolean> {
  const file = path.join(root, "src", "server", "course-access.ts");
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const found = source.statements.find(
    (s): s is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(s) && s.name.text === "CourseAccess",
  );
  if (!found || !ts.isTypeLiteralNode(found.type)) throw new Error("CourseAccess not found");
  return new Map(
    found.type.members.flatMap((m) =>
      m.name && ts.isIdentifier(m.name)
        ? [
            [
              m.name.text,
              ts.isMethodSignature(m) &&
                m.parameters.some((p) => ["id", "courseId"].includes(p.name.getText(source))),
            ] as const,
          ]
        : [],
    ),
  );
}
const TAKES_COURSE = accessMembers();
const MEMBERS = new Set(TAKES_COURSE.keys());
/** The two questions asked first; every other member reads something of the course. */
const GATES = new Set(["getCourse", "lockOf"]);
/**
 * Read after the lock whatever it answers: the course page's outline of a locked course needs
 * the language of the lesson titles, and this answers that and nothing else (#154, S1).
 */
const UNGATED = new Set(["lessonsLocale"]);

type Fn = ts.FunctionLikeDeclaration;
const isFn = (n: ts.Node): n is Fn =>
  ts.isFunctionDeclaration(n) ||
  ts.isFunctionExpression(n) ||
  ts.isArrowFunction(n) ||
  ts.isMethodDeclaration(n);
const exported = (n: ts.Node) =>
  ts.canHaveModifiers(n) &&
  (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** The exported function a node is in, or null: a helper or module-level code is not one. */
function unitOf(node: ts.Node): Fn | null {
  let outer: Fn | null = null;
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) if (isFn(n)) outer = n;
  if (!outer) return null;
  if (ts.isFunctionDeclaration(outer)) return exported(outer) ? outer : null;
  const declaration = outer.parent;
  const statement = declaration?.parent?.parent;
  return declaration && ts.isVariableDeclaration(declaration) && statement && exported(statement)
    ? outer
    : null;
}

/** A use of a member of the access object: `a.name` or `a["name"]`. */
function memberUse(node: ts.Node): string | null {
  if (ts.isPropertyAccessExpression(node) && MEMBERS.has(node.name.text)) return node.name.text;
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    MEMBERS.has(node.argumentExpression.text)
  )
    return node.argumentExpression.text;
  return null;
}

const exits = (s: ts.Statement): boolean =>
  ts.isReturnStatement(s) ||
  ts.isThrowStatement(s) ||
  (ts.isExpressionStatement(s) &&
    ts.isCallExpression(s.expression) &&
    ts.isIdentifier(s.expression.expression) &&
    ["notFound", "redirect"].includes(s.expression.expression.text)) ||
  (ts.isBlock(s) && s.statements.length > 0 && exits(s.statements[s.statements.length - 1]!));

/** The object a member is used on, as text: `access` in `access.projectState`. */
const objectOf = (use: ts.Node) =>
  ts.isPropertyAccessExpression(use) || ts.isElementAccessExpression(use)
    ? use.expression.getText()
    : null;

/** `await <x>.lockOf(...)`, exactly. */
const awaitedLock = (n: ts.Node) =>
  ts.isAwaitExpression(n) &&
  ts.isCallExpression(n.expression) &&
  memberUse(n.expression.expression) === "lockOf";
const contains = (n: ts.Node, test: (m: ts.Node) => boolean): boolean =>
  test(n) || (n.forEachChild((c) => (contains(c, test) ? true : undefined)) ?? false);
const unwrap = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) ? unwrap(e.expression) : e;
/**
 * Whether an if's condition exits on a lock: the awaited `lockOf` itself, or an operand of a
 * top-level `||` chain (parentheses allowed), as in `!course || (await a.lockOf(id))`. Never
 * under `&&`, `!`, a ternary or a call (security S1 and reviewer 1 on #221).
 */
const lockDecides = (condition: ts.Expression): boolean => {
  const e = unwrap(condition);
  if (awaitedLock(e)) return true;
  return (
    ts.isBinaryExpression(e) &&
    e.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
    (lockDecides(e.left) || lockDecides(e.right))
  );
};
/** The text of the course argument `lockOf` was asked with. */
const lockArgument = (gate: ts.Statement): string | null => {
  let found: string | null = null;
  contains(gate, (n) => {
    if (!awaitedLock(n)) return false;
    const call = (n as ts.AwaitExpression).expression as ts.CallExpression;
    found = call.arguments[0]?.getText() ?? null;
    return true;
  });
  return found;
};

/** What breaks the rule in one exported function, or null. */
function unitProblem(fn: Fn, reads: { name: string; node: ts.Node }[]): string | null {
  const body = fn.body && ts.isBlock(fn.body) ? fn.body.statements : null;
  if (!body) return "reads in a function without a block body";
  const at = (test: (n: ts.Node) => boolean) => body.findIndex((s) => contains(s, test));
  for (const { name: reader, node } of reads) {
    if (!TAKES_COURSE.get(reader))
      return `reads ${reader}, which names no course, on a page of one course`;
    for (let n = node.parent; n && n !== fn; n = n.parent)
      if (ts.isFunctionDeclaration(n))
        return `reads ${reader} in a nested function declaration, which can run before the lock`;
  }
  const lock = at(awaitedLock);
  // The object the lock is asked of: getCourse and every read must be on the same one.
  let on: string | null = null;
  if (lock >= 0)
    contains(body[lock]!, (n) => {
      if (!awaitedLock(n)) return false;
      on = objectOf(((n as ts.AwaitExpression).expression as ts.CallExpression).expression);
      return true;
    });
  const asked = at((n) => memberUse(n) === "getCourse" && (lock < 0 || objectOf(n) === on));
  if (asked < 0) return "reads without asking getCourse first";
  if (lock < 0) return "reads without awaiting lockOf as a statement of its own function";
  if (asked > lock) return "asks lockOf before getCourse";
  const gate = body[lock]!;
  // Either `if (... await a.lockOf(id) ...) <exit>`, after which every read is gated, or
  // `const lock = await a.lockOf(id)`, whose name must then decide each gated read.
  let name: string | null = null;
  if (ts.isIfStatement(gate)) {
    if (!lockDecides(gate.expression)) return "the lock's answer does not decide the if";
    if (!exits(gate.thenStatement) || gate.elseStatement) return "the lock's if does not exit";
  } else if (ts.isVariableStatement(gate)) {
    const [d] = gate.declarationList.declarations;
    if (!d || !ts.isIdentifier(d.name) || !d.initializer || !awaitedLock(d.initializer))
      return "the lock's answer is not kept in a name of its own";
    if (!(gate.declarationList.flags & ts.NodeFlags.Const))
      return "the lock's answer is kept in a name that can change (not const)";
    name = d.name.text;
  } else return "the lock's answer is not used (neither an if that exits nor a name)";
  const course = lockArgument(gate);
  for (const { name: reader, node } of reads) {
    if (node.getStart() < gate.getEnd()) return `reads ${reader} before the lock is answered`;
    if (objectOf(node) !== on)
      return `reads ${reader} of another access object than the lock was asked of`;
    // The read names the course the lock was asked about (the same argument text).
    const args = ts.isCallExpression(node.parent) ? node.parent.arguments : [];
    if (!args.some((a) => a.getText() === course))
      return `reads ${reader} of another course than the lock was asked about`;
    if (name === null || UNGATED.has(reader)) continue;
    if (!gatedBy(node, name, body, lock)) return `reads ${reader} without the lock deciding it`;
  }
  return null;
}

/** Whether the lock's name `name` keeps the read from a locked course. */
function gatedBy(read: ts.Node, name: string, body: ts.NodeArray<ts.Statement>, from: number) {
  const is = (e: ts.Expression, negated: boolean): boolean =>
    negated
      ? ts.isPrefixUnaryExpression(e) &&
        e.operator === ts.SyntaxKind.ExclamationToken &&
        is(e.operand, false)
      : ts.isIdentifier(e) && e.text === name;
  // An `if (lock) <exit>` between the lock and the read.
  for (const s of body.slice(from + 1)) {
    if (s.getStart() > read.getStart()) break;
    if (ts.isIfStatement(s) && is(s.expression, false) && exits(s.thenStatement)) return true;
  }
  // Or the read sits on the unlocked side of `lock ? … : read`, `!lock ? read : …`, or an if.
  for (let n: ts.Node = read; n.parent; n = n.parent) {
    const p = n.parent;
    if (ts.isConditionalExpression(p)) {
      if (n === p.whenFalse && is(p.condition, false)) return true;
      if (n === p.whenTrue && is(p.condition, true)) return true;
    }
    if (ts.isIfStatement(p)) {
      if (n === p.elseStatement && is(p.expression, false)) return true;
      if (n === p.thenStatement && is(p.expression, true)) return true;
    }
  }
  return false;
}

/** `courseAccess(…)`, the call that makes the access object. */
const makesAccess = (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "courseAccess";

/**
 * Security S2 on #221: the access object is used only as `x.member`. A name bound from
 * `await courseAccess(…)` may appear only as the object of a property access; the call itself
 * only as such a name's initializer or as `(await courseAccess(…)).member`. Anything else (an
 * argument, a JSX attribute, a spread, an alias or assignment, a computed key) could hand the
 * object to code this pin does not read.
 */
function accessProblems(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const names = new Set<string>();
  const ofProperty = (n: ts.Node) =>
    ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n;
  const visitCalls = (n: ts.Node) => {
    if (makesAccess(n)) {
      const awaited = ts.isAwaitExpression(n.parent) ? n.parent : null;
      const declaration = awaited?.parent;
      if (
        awaited &&
        declaration &&
        ts.isVariableDeclaration(declaration) &&
        declaration.initializer === awaited &&
        ts.isIdentifier(declaration.name)
      )
        names.add(declaration.name.text);
      else if (!(
        awaited &&
        ts.isParenthesizedExpression(awaited.parent) &&
        ofProperty(awaited.parent)
      ))
        found.push("uses courseAccess(…) other than as a name or (await courseAccess(…)).member");
    }
    n.forEachChild(visitCalls);
  };
  visitCalls(source);
  const visitNames = (n: ts.Node) => {
    if (ts.isIdentifier(n) && names.has(n.text)) {
      const p = n.parent;
      const declared =
        (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) &&
        p.name === n;
      if (!declared && !ofProperty(n)) found.push(`uses ${n.text} other than as ${n.text}.member`);
    }
    n.forEachChild(visitNames);
  };
  visitNames(source);
  return found;
}

const ONLY_IMPORT = 'import { courseAccess } from "@/server/course-access"';
/**
 * Security F2 on #221: the access object is tracked by the name `courseAccess`, so the module
 * is imported only as `import { courseAccess } from "@/server/course-access"`: no other name,
 * path, member, re-export or dynamic import of it.
 */
function importProblems(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) && /course-access/.test(n.text)) {
      const d = n.parent;
      const named = ts.isImportDeclaration(d) && d.importClause?.namedBindings;
      const exact =
        ts.isImportDeclaration(d) &&
        n.text === "@/server/course-access" &&
        !d.importClause?.name &&
        !d.importClause?.isTypeOnly &&
        named &&
        ts.isNamedImports(named) &&
        named.elements.length === 1 &&
        !named.elements[0]!.propertyName &&
        !named.elements[0]!.isTypeOnly &&
        named.elements[0]!.name.text === "courseAccess";
      if (!exact) found.push(`imports from @/server/course-access other than \`${ONLY_IMPORT}\``);
    }
    n.forEachChild(visit);
  };
  visit(source);
  return found;
}

/** Every problem in one source text. */
function problems(text: string, file = "page.tsx"): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [...importProblems(source), ...accessProblems(source)];
  const units = new Map<Fn, { name: string; node: ts.Node }[]>();
  const visit = (node: ts.Node) => {
    if (ts.isBindingElement(node)) {
      const key = node.propertyName ?? node.name;
      if (ts.isIdentifier(key) && MEMBERS.has(key.text))
        found.push(`takes ${key.text} out of an object by destructuring`);
    }
    const name = memberUse(node);
    // Reviewer 3 on #221: a member is only ever called, never taken as a value.
    if (name && !(ts.isCallExpression(node.parent) && node.parent.expression === node))
      found.push(`takes ${name} as a value`);
    if (name) {
      const unit = unitOf(node);
      if (!unit) found.push(`uses ${name} outside an exported function`);
      else if (!GATES.has(name)) units.set(unit, [...(units.get(unit) ?? []), { name, node }]);
    }
    node.forEachChild(visit);
  };
  visit(source);
  for (const [unit, reads] of units) {
    const problem = unitProblem(unit, reads);
    if (problem) found.push(problem);
  }
  return found;
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("pages under a course ask getCourse, then lockOf, and let its answer gate every read", () => {
  const found = files(courseDir);

  it("reads the readers from CourseAccess, the project page's included", () => {
    for (const reader of ["getScreens", "getScreen", "getTests", "lessonState", "courseState"])
      expect(MEMBERS).toContain(reader);
    expect(MEMBERS).toContain("projectState");
    expect(MEMBERS).toContain("lessonsLocale");
  });

  it("finds every file under a course: the course, lesson and project pages", () => {
    const names = found.map((file) => path.relative(courseDir, file)).sort();
    expect(names).toEqual([
      "lessons/[n]/page.tsx",
      "page.tsx",
      "project/not-found.tsx",
      "project/page.tsx",
    ]);
  });

  it.each(found.map((file) => [path.relative(courseDir, file), file]))("%s", (_name, file) => {
    expect(problems(readFileSync(file, "utf8"), file)).toEqual([]);
  });

  it("the course page reads no lesson at all: only titles (getCourse) and their language", () => {
    const source = readFileSync(path.join(courseDir, "page.tsx"), "utf8");
    expect(source).not.toContain(".getScreens(");
    expect(source).not.toContain(".getScreen(");
  });
});

describe("the rule notices each way of breaking it (security on #159)", () => {
  const page = (body: string) =>
    `export default async function P() {\n  const access = await courseAccess(id);\n${body}\n}`;
  const ok = [
    page(`const course = access.getCourse(l, id);
  if (!course) notFound();
  if (await access.lockOf(id)) return redirect(x);
  const state = await access.projectState(id);`),
    page(`const course = access.getCourse(l, id);
  const lock = await access.lockOf(id);
  const state = lock ? null : await access.courseState(id);
  const from = access.lessonsLocale(l, id);`),
    page(`const course = access.getCourse(l, id);
  const lock = await access.lockOf(id);
  if (lock) return redirect(x);
  const state = await access.projectState(id);`),
    `export async function generateMetadata() {
  const course = access.getCourse(l, id);
  if (!course || (await access.lockOf(id))) return {};
  return access.getScreen(l, id, n);
}
export const Meta = async () => {
  access.getCourse(l, id);
  if (await access.lockOf(id)) { return null; }
  return access.projectState(id);
};`,
  ];

  it("passes the orders the pages use", () => {
    for (const text of ok) expect(problems(text)).toEqual([]);
  });

  it("fails a mutation that reads the project before lockOf (plan item J1b-1)", () => {
    const mutated = page(`const course = access.getCourse(l, id);
  const state = await access.projectState(id);
  if (await access.lockOf(id)) return redirect(x);`);
    expect(problems(mutated)).toEqual(["reads projectState before the lock is answered"]);
  });

  it("fails on each way a text search was fooled", () => {
    const cases: [string, string][] = [
      // A comment or a string naming the gates.
      [
        page(`// access.getCourse(l, id); await access.lockOf(id);
  const s = "access.lockOf(";
  const state = await access.projectState(id);`),
        "reads without asking getCourse first",
      ],
      // The lock asked and its answer thrown away.
      [
        page(`access.getCourse(l, id);
  void access.lockOf(id);
  const state = await access.projectState(id);`),
        "reads without awaiting lockOf as a statement of its own function",
      ],
      [
        page(`access.getCourse(l, id);
  await access.lockOf(id);
  const state = await access.projectState(id);`),
        "the lock's answer is not used (neither an if that exits nor a name)",
      ],
      // Kept in a name that decides nothing.
      [
        page(`access.getCourse(l, id);
  const lock = await access.lockOf(id);
  const state = await access.projectState(id);`),
        "reads projectState without the lock deciding it",
      ],
      // On the locked side of the condition.
      [
        page(`access.getCourse(l, id);
  const lock = await access.lockOf(id);
  const state = lock ? await access.projectState(id) : null;`),
        "reads projectState without the lock deciding it",
      ],
      // An if on the lock that does not leave.
      [
        page(`access.getCourse(l, id);
  if (await access.lockOf(id)) console.log(1);
  const state = await access.projectState(id);`),
        "the lock's if does not exit",
      ],
      // lockOf before getCourse.
      [
        page(`if (await access.lockOf(id)) return redirect(x);
  access.getCourse(l, id);
  const state = await access.projectState(id);`),
        "asks lockOf before getCourse",
      ],
    ];
    for (const [text, problem] of cases) expect(problems(text)).toEqual([problem]);
    // Bracket access: the read is still seen, and the access object used other than `x.member`.
    expect(
      problems(
        page(`const state = await access["projectState"](id);
  access.getCourse(l, id);
  if (await access.lockOf(id)) return redirect(x);`),
      ),
    ).toEqual([
      "uses access other than as access.member",
      "reads projectState before the lock is answered",
    ]);
  });

  it("fails when the lock does not decide the if's exit (security S1 and reviewer 1 on #221)", () => {
    const read = "\n  const state = await access.projectState(id);";
    const cases: [string, string][] = [
      [
        `access.getCourse(l, id);\n  if (!(await access.lockOf(id))) return redirect(x);${read}`,
        "the lock's answer does not decide the if",
      ],
      [
        `access.getCourse(l, id);\n  if (cond) { await access.lockOf(id); return null; }${read}`,
        "the lock's answer does not decide the if",
      ],
      [
        `access.getCourse(l, id);\n  if ((await access.lockOf(id)) && never) return redirect(x);${read}`,
        "the lock's answer does not decide the if",
      ],
      [
        `access.getCourse(l, id);\n  if (isNull(await access.lockOf(id))) return redirect(x);${read}`,
        "the lock's answer does not decide the if",
      ],
      [
        `access.getCourse(l, id);\n  if (false && (await access.lockOf(id))) return redirect(x);${read}`,
        "the lock's answer does not decide the if",
      ],
      [
        `access.getCourse(l, id);\n  if (preview) { await access.lockOf(id); return null; }${read}`,
        "the lock's answer does not decide the if",
      ],
      [
        `access.getCourse(l, id);\n  if (lockedAnyway ? await access.lockOf(id) : null) return redirect(x);${read}`,
        "the lock's answer does not decide the if",
      ],
    ];
    for (const [body, problem] of cases) expect(problems(page(body)), body).toEqual([problem]);
    // Kept: the lesson page's form, a top-level || chain in parentheses.
    expect(
      problems(
        page(
          `access.getCourse(l, id);\n  if (!course || (await access.lockOf(id))) return {};${read}`,
        ),
      ),
    ).toEqual([]);
  });

  it("fails when the lock is kept in a name that can change (reviewer 2 on #221)", () => {
    expect(
      problems(
        page(`access.getCourse(l, id);
  let lock = await access.lockOf(id);
  lock = null;
  if (lock) return redirect(x);
  const state = await access.projectState(id);`),
      ),
    ).toEqual(["the lock's answer is kept in a name that can change (not const)"]);
  });

  it("fails on a reader taken as a value, and on a read of another course than the lock's", () => {
    expect(
      problems(
        page(`access.getCourse(l, id);
  if (await access.lockOf(id)) return redirect(x);
  const read = access.projectState;
  const state = await read(id);`),
      ),
    ).toEqual([
      "takes projectState as a value",
      "reads projectState of another course than the lock was asked about",
    ]);
    const b = `export default async function P() {
  b.getCourse(l, id);
  if (await b.lockOf(id)) return redirect(x);
  const read = b.projectState;
  await read(id);
}`;
    expect(problems(b)).toEqual([
      "takes projectState as a value",
      "reads projectState of another course than the lock was asked about",
    ]);
    expect(
      problems(
        page(`access.getCourse(l, id);
  if (await access.lockOf(id)) return redirect(x);
  const state = await access.projectState(other);`),
      ),
    ).toEqual(["reads projectState of another course than the lock was asked about"]);
  });

  it("fails on every use of the access object but x.member (security S2 on #221)", () => {
    const gate = `access.getCourse(l, id);\n  if (await access.lockOf(id)) return redirect(x);\n  `;
    const cases = [
      "await load(access, id);",
      "return <Checklist access={access} />;",
      "const copy = { ...access };",
      "const other = access;",
      "let other; other = access;",
      "const k = 'projectState'; await access[k](id);",
      "Reflect.get(access, 'projectState');",
      "Object.values(access);",
      "const { projectState: read } = access;",
      "return { access };",
    ];
    for (const use of cases)
      expect(problems(page(gate + use)), use).toContain("uses access other than as access.member");
    // The call itself only as a name's initializer or (await courseAccess(…)).member.
    expect(
      problems(`export async function M() { return helper(await courseAccess(id)); }`),
    ).toEqual(["uses courseAccess(…) other than as a name or (await courseAccess(…)).member"]);
    expect(
      problems(`export async function M() { return (await courseAccess(id)).getCourse(l, id); }`),
    ).toEqual([]);
  });

  it("fails on a read in a nested function declaration, which is hoisted (security F1 on #221)", () => {
    const gate = `access.getCourse(l, id);\n  if (await access.lockOf(id)) return redirect(x);`;
    expect(
      problems(
        page(`const s = await load();
  ${gate}
  async function load() { return access.projectState(id); }`),
      ),
    ).toEqual([
      "reads projectState in a nested function declaration, which can run before the lock",
    ]);
    // An arrow or a function expression made after the gate is made only once the lock is answered.
    expect(problems(page(`${gate}\n  const load = async () => access.projectState(id);`))).toEqual(
      [],
    );
    expect(
      problems(
        page(`${gate}\n  const load = async function () { return access.projectState(id); };`),
      ),
    ).toEqual([]);
  });

  it("fails on courseAccess under another name, and on a lock asked of another object (security F2 on #221)", () => {
    const aliased = `import { courseAccess as ca } from "@/server/course-access";
export default async function P() {
  const a2 = await ca(uid);
  return load(a2, id);
}`;
    expect(problems(aliased)).toEqual([
      'imports from @/server/course-access other than `import { courseAccess } from "@/server/course-access"`',
    ]);
    for (const text of [
      `import { courseAccess, type CourseAccess } from "@/server/course-access";`,
      `import * as access from "@/server/course-access";`,
      `import access from "@/server/course-access";`,
      `import { courseAccess } from "../../../../server/course-access";`,
      `export { courseAccess } from "@/server/course-access";`,
      `export async function P() { const m = await import("@/server/course-access"); }`,
    ])
      expect(problems(text), text).toContain(
        'imports from @/server/course-access other than `import { courseAccess } from "@/server/course-access"`',
      );
    expect(problems(`import { courseAccess } from "@/server/course-access";`)).toEqual([]);
    // The lock asked of one object gates no read of another.
    const two = (lockOn: string, askOn: string) => `export default async function P() {
  const access = await courseAccess(uid);
  const other = await courseAccess(uid);
  ${askOn}.getCourse(l, id);
  if (await ${lockOn}.lockOf(id)) return redirect(x);
  return access.projectState(id);
}`;
    expect(problems(two("other", "other"))).toEqual([
      "reads projectState of another access object than the lock was asked of",
    ]);
    expect(problems(two("access", "other"))).toEqual(["reads without asking getCourse first"]);
    expect(problems(two("access", "access"))).toEqual([]);
  });

  it("fails on a reader that names no course: a page of one course reads only that course (reviewer on #221)", () => {
    const gate = `access.getCourse(l, id);\n  if (await access.lockOf(id)) return redirect(x);\n  `;
    expect(problems(page(`${gate}return access.doneCourseIds(passed);`))).toEqual([
      "reads doneCourseIds, which names no course, on a page of one course",
    ]);
    expect(problems(page(`${gate}return access.pathState(l);`))).toEqual([
      "reads pathState, which names no course, on a page of one course",
    ]);
    // Before the lock too: the same message, whatever its place.
    expect(problems(page(`const d = access.doneCourseIds(passed);\n  ${gate}`))).toEqual([
      "reads doneCourseIds, which names no course, on a page of one course",
    ]);
  });

  it("still refuses everything the text search it replaces refused (plan item J1b-1a)", () => {
    // The old test's own cases, each as the body of an exported function.
    const fn = (body: string) => `export default async function P() { ${body} }`;
    expect(problems(fn("a.getScreen(x); a.getCourse(x); await a.lockOf(x);"))).not.toEqual([]);
    expect(problems(fn("a.getCourse(x); a.courseState(x); await a.lockOf(x);"))).not.toEqual([]);
    expect(problems(fn("a.getCourse(x); a.lessonState(x);"))).not.toEqual([]);
    expect(problems(fn("await a.lockOf(x); a.getCourse(x); a.lessonsLocale(x);"))).not.toEqual([]);
    expect(problems(fn("nothing read"))).toEqual([]);
    const two = `export async function generateMetadata() { a.getScreen(x) }
export default async function P() { a.getCourse(x); await a.lockOf(x) }`;
    expect(problems(two)).toEqual(["reads without asking getCourse first"]);
    // The old rule let the lock's answer go unused; this one refuses that too.
    expect(problems(fn("a.getCourse(x); await a.lockOf(x); a.getScreen(x);"))).toEqual([
      "the lock's answer is not used (neither an if that exits nor a name)",
    ]);
  });

  it("fails on destructuring and on reads outside an exported function", () => {
    expect(problems(page(`const { projectState } = access;`))).toEqual([
      "uses access other than as access.member",
      "takes projectState out of an object by destructuring",
    ]);
    expect(problems(page(`const { getScreen: read } = access;`))).toEqual([
      "uses access other than as access.member",
      "takes getScreen out of an object by destructuring",
    ]);
    const helper = `async function load(access) { return access.projectState(id); }
${ok[0]}`;
    expect(problems(helper)).toEqual(["uses projectState outside an exported function"]);
    expect(problems(`const top = access.getTests(l, id, 1);`)).toEqual([
      "uses getTests outside an exported function",
    ]);
  });
});
