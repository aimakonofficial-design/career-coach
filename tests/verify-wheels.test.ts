import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { verifyWheels } from "../scripts/content/verify-wheels";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

function folder(files: Record<string, string>, locked: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "wheels-"));
  temps.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  const packages = Object.fromEntries(
    Object.entries(locked).map(([file_name, sha256], i) => [`p${i}`, { file_name, sha256 }]),
  );
  writeFileSync(path.join(dir, "pyodide-lock.json"), JSON.stringify({ packages }));
  return dir;
}

describe("verifyWheels", () => {
  it("passes when every package file has the hash the lock file gives", () => {
    const dir = folder(
      { "numpy-1.whl": "numpy", "python_stdlib.zip": "stdlib", "pyodide.mjs": "code" },
      { "numpy-1.whl": sha("numpy"), "other-2.whl": sha("not downloaded") },
    );
    expect(verifyWheels(dir)).toEqual({ ok: true, checked: 1, problems: [] });
  });

  it("reports a file whose content differs from the lock file", () => {
    const dir = folder({ "numpy-1.whl": "tampered" }, { "numpy-1.whl": sha("numpy") });
    expect(verifyWheels(dir)).toEqual({
      ok: false,
      checked: 1,
      problems: [
        `numpy-1.whl: SHA-256 is ${sha("tampered")}, pyodide-lock.json says ${sha("numpy")}`,
      ],
    });
  });

  it("reports a package file the lock file does not name", () => {
    const dir = folder({ "extra-9.whl": "x", "data.tar": "y" }, {});
    expect(verifyWheels(dir).problems).toEqual([
      "data.tar: not named in pyodide-lock.json",
      "extra-9.whl: not named in pyodide-lock.json",
    ]);
  });

  it("sees a package file whatever the case of its extension", () => {
    const dir = folder({ "NUMPY-1.WHL": "tampered" }, { "numpy-1.whl": sha("numpy") });
    expect(verifyWheels(dir).problems).toEqual(["NUMPY-1.WHL: not named in pyodide-lock.json"]);
  });

  it("with nothing downloaded there is nothing to check", () => {
    expect(verifyWheels(folder({ "python_stdlib.zip": "stdlib" }, {}))).toEqual({
      ok: true,
      checked: 0,
      problems: [],
    });
  });
});
