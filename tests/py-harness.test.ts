import { describe, expect, it } from "vitest";
import { HOST_IMPORT, PY_HARNESS, withoutFinalNewline } from "@/content/py-harness";

describe("py-harness (the parts that need no interpreter)", () => {
  it("withoutFinalNewline removes one line break at most", () => {
    expect(["a\n", "a\n\n", "a", "", "\n", "a\r\n"].map(withoutFinalNewline)).toEqual([
      "a",
      "a\n",
      "a",
      "",
      "",
      "a\r",
    ]);
  });

  it("the harness defines its entry point and leaves no factory behind", () => {
    expect(PY_HARNESS).toContain("__run_job = __make_run_job()");
    expect(PY_HARNESS).toContain("del __make_run_job");
    expect(HOST_IMPORT).toBe("HostImport");
  });
});
