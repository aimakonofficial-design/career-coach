import { describe, expect, it } from "vitest";
import { findDuplicateKeys } from "@/content/json";

describe("findDuplicateKeys", () => {
  it.each([
    ['{"a":1,"b":2}', []],
    ['{"a":1,"a":2}', ["/a"]],
    ['{"a":{"x":1},"b":{"x":2}}', []],
    ['[{"k":1},{"k":2}]', []],
    ['{ "a" : [ 1 , { "b" : null , "b" : true } ] , "a" : "x" }', ["/a/1/b", "/a"]],
    ['{"a\\"b":1,"a\\u0022b":2}', ['/a"b']],
    ['{"a/b":1,"a/b":2,"t~":0,"t~":1}', ["/a~1b", "/t~0"]],
    ['{"s":"{\\"a\\":1,\\"a\\":2}","n":-1.5e3,"e":{},"l":[]}', []],
    ['"just a string"', []],
    ["[]", []],
    ['{"a":1,"a":2,"a":3}', ["/a"]],
    ['{"":1,"":2}', ["/"]],
  ])("%s", (text, expected) => {
    JSON.parse(text); // the function's precondition
    expect(findDuplicateKeys(text)).toEqual(expected);
  });
});
