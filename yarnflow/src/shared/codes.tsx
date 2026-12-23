import { Fragment, type ReactNode } from 'react';

/** A reference code inside running text: "LOT-1024", "SO-2026-F38B0B51", "RCV-2041" (capitals, then hyphen-joined parts). */
const CODE = /[A-Z]{2,}(?:-[A-Z0-9]+)+/g;

/** Keeps each reference code in a string on one line (`.yf-code`), so "batch LOT-1024" never breaks as "LOT-" / "1024"
 * at the end of a narrow line. Display only: the text is the same, letter for letter; anything that is not a string
 * (an element, a number) is returned as it is. */
export function keepCodes(node: ReactNode): ReactNode {
  if (typeof node !== 'string' || !CODE.test(node)) return node;
  CODE.lastIndex = 0;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of node.matchAll(CODE)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(node.slice(last, at));
    parts.push(<span key={at} className="yf-code">{match[0]}</span>);
    last = at + match[0].length;
  }
  if (last < node.length) parts.push(node.slice(last));
  return <Fragment>{parts}</Fragment>;
}
