/** One displayed line of a commit message body. */
export interface MessageLine {
  text: string;
  /** A list item ("- ", "* ", "1. "): rendered with a hanging indent. */
  bullet: boolean;
  /** Kept verbatim (code or other deliberately indented text). */
  verbatim: boolean;
}

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;
const VERBATIM = /^(?: {4}|\t)/;

/**
 * Undoes the ~72-column hard wrap of a git message body so the panel can wrap it to its own
 * width. Lines of a paragraph are joined; a list item starts a new line and swallows its
 * continuation lines; blank lines separate paragraphs (returned as `null`); lines indented by
 * four spaces or a tab outside a list item stay as they are.
 */
export function reflowMessage(body: string): (MessageLine | null)[] {
  const out: (MessageLine | null)[] = [];
  let current: MessageLine | null = null;

  for (const raw of body.replace(/\r\n?/g, "\n").trim().split("\n")) {
    const line = raw.trimEnd();
    if (line.trim() === "") {
      if (out.length > 0 && out[out.length - 1] !== null) out.push(null);
      current = null;
      continue;
    }
    if (BULLET.test(line)) {
      current = { text: line.trim(), bullet: true, verbatim: false };
      out.push(current);
    } else if (VERBATIM.test(line) && !current?.bullet) {
      current = null;
      out.push({ text: line, bullet: false, verbatim: true });
    } else if (current && !current.verbatim) {
      current.text += ` ${line.trim()}`;
    } else {
      current = { text: line.trim(), bullet: false, verbatim: false };
      out.push(current);
    }
  }
  return out;
}
