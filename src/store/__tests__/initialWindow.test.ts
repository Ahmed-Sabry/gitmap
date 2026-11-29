import { describe, expect, it } from "vitest";
import { chooseInitialWindow, LARGE_REPO_COMMITS } from "../initialWindow";

const big = LARGE_REPO_COMMITS + 1;
const small = 9_000;

describe("chooseInitialWindow", () => {
  it("opens large repositories on the last year instead of all history", () => {
    expect(chooseInitialWindow({ kind: "all" }, false, big)).toEqual({
      window: { kind: "year1" },
      auto: true,
    });
  });

  it("keeps all history for repositories at or under the threshold", () => {
    expect(chooseInitialWindow({ kind: "all" }, false, LARGE_REPO_COMMITS)).toEqual({
      window: { kind: "all" },
      auto: false,
    });
  });

  it("keeps a window the user picked", () => {
    expect(chooseInitialWindow({ kind: "months3" }, false, big)).toEqual({
      window: { kind: "months3" },
      auto: false,
    });
  });

  it("does not carry an automatic window over to a small repository", () => {
    expect(chooseInitialWindow({ kind: "year1" }, true, small)).toEqual({
      window: { kind: "all" },
      auto: false,
    });
  });
});
