import { describe, expect, it } from "vitest";
import { reflowMessage } from "../commitMessage";

const text = (body: string) => reflowMessage(body).map((l) => l && l.text);

describe("reflowMessage", () => {
  it("joins a hard-wrapped paragraph and keeps paragraph breaks", () => {
    expect(text("Split the renderer into\ncomposable layers.\n\nSecond para.")).toEqual([
      "Split the renderer into composable layers.",
      null,
      "Second para.",
    ]);
  });

  it("starts each list item on its own line and folds in its continuations", () => {
    const lines = reflowMessage(
      "Changes:\n- timeTicks.ts reduces each\n  layout column\n- renderScene accepts\n    spotlightProgress\n1. numbered",
    );
    expect(lines).toEqual([
      { text: "Changes:", bullet: false, verbatim: false },
      { text: "- timeTicks.ts reduces each layout column", bullet: true, verbatim: false },
      { text: "- renderScene accepts spotlightProgress", bullet: true, verbatim: false },
      { text: "1. numbered", bullet: true, verbatim: false },
    ]);
  });

  it("keeps indented code verbatim", () => {
    expect(reflowMessage("Run:\n\n    cargo test\n    npm test\nDone")).toEqual([
      { text: "Run:", bullet: false, verbatim: false },
      null,
      { text: "    cargo test", bullet: false, verbatim: true },
      { text: "    npm test", bullet: false, verbatim: true },
      { text: "Done", bullet: false, verbatim: false },
    ]);
  });

  it("normalises CRLF and collapses repeated blank lines", () => {
    expect(text("a\r\nb\r\n\r\n\r\nc\n")).toEqual(["a b", null, "c"]);
  });
});
