/** Tiny, safe markdown renderer for coach text (headings, bold, italics, lists, code). */
import { Fragment, type ReactNode } from "react";

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|_[^_]+_|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith("**")) out.push(<strong key={k}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else out.push(<em key={k}>{t.slice(1, -1)}</em>);
    last = m.index! + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function Markdown({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  return (
    <>
      {blocks.map((block, bi) => {
        const lines = block.split("\n").filter((l) => l.trim() !== "");
        if (!lines.length) return null;
        const k = `b${bi}`;
        if (/^#{1,4}\s/.test(lines[0]) && lines.length === 1) {
          return <h4 key={k}>{inline(lines[0].replace(/^#+\s*/, ""), k)}</h4>;
        }
        if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l))) {
          const ordered = /^\s*\d+\./.test(lines[0]);
          const items = lines.map((l, li) => <li key={li}>{inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ""), `${k}-${li}`)}</li>);
          return ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>;
        }
        if (lines[0] === "---") return <hr key={k} />;
        return (
          <p key={k}>
            {lines.map((l, li) => (
              <Fragment key={li}>
                {li > 0 && <br />}
                {/^#{1,4}\s/.test(l) ? <strong>{inline(l.replace(/^#+\s*/, ""), `${k}-${li}`)}</strong> : inline(l, `${k}-${li}`)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}
