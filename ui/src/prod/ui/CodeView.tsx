import { Fragment } from "react";
import { useProdT } from "../i18n";
import CopyButton from "./CopyButton";

type Token = { kind: "key" | "string" | "number" | "literal" | "plain"; text: string };

/** JSON split into coloured parts: keys, strings, numbers, true / false / null, the rest. */
export function tokenize(json: string): Token[] {
  const tokens: Token[] = [];
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
  let last = 0;
  for (let m = re.exec(json); m; m = re.exec(json)) {
    if (m.index > last) tokens.push({ kind: "plain", text: json.slice(last, m.index) });
    if (m[1] !== undefined) {
      tokens.push({ kind: m[2] ? "key" : "string", text: m[1] });
      if (m[2]) tokens.push({ kind: "plain", text: m[2] });
    } else if (m[3] !== undefined) tokens.push({ kind: "number", text: m[3] });
    else if (m[4] !== undefined) tokens.push({ kind: "literal", text: m[4] });
    last = re.lastIndex;
  }
  if (last < json.length) tokens.push({ kind: "plain", text: json.slice(last) });
  return tokens;
}

/**
 * Data shown as code, with line numbers and colours, and a copy button: a visit copy, a proof file,
 * a request code. JSON is laid out and coloured; anything else is shown as it is.
 */
export default function CodeView({ text, label }: { text: string; label: string }) {
  const { t } = useProdT();
  let pretty = text;
  let json = false;
  try {
    pretty = JSON.stringify(JSON.parse(text), null, 2);
    json = true;
  } catch {}
  const lines = pretty.split("\n");
  return (
    <figure className="code-view">
      <figcaption className="code-view__bar">
        <span>{label}</span>
        <CopyButton text={text} label={t("ui.copyWhat", { what: label })} />
      </figcaption>
      <pre className="code-view__body">
        <code>
          {lines.map((line, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a line's number is its identity here
            <Fragment key={n}>
              <span className="code-view__n" aria-hidden="true">
                {n + 1}
              </span>
              {json
                ? tokenize(line).map((tok, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: tokens are positional
                    <span key={i} className={`tok tok--${tok.kind}`}>
                      {tok.text}
                    </span>
                  ))
                : line}
              {"\n"}
            </Fragment>
          ))}
        </code>
      </pre>
    </figure>
  );
}
