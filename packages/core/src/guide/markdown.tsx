import { Fragment, type ReactNode } from "react";

/**
 * A small, safe Markdown renderer for assembly guides. It builds React elements, never HTML
 * strings, so any HTML in the text shows as text. Blocks: headings, paragraphs, numbered steps,
 * lists (nested by indentation), quotes, code blocks, tables and rules. Inline: bold, italic, code,
 * links and images. Links and images take only http(s), mailto (links only), site paths and
 * anchors; any other address shows as text. A site path with a backslash shows as text, because
 * browsers read "/\host" as another site. With `remoteImages` false, an image from another host
 * shows as a link, so that the host does not see the reader. An image with a relative path, such as
 * a picture in the folder of the guide, shows only through the `picture` function of the caller.
 */

type Options = { remoteImages: boolean; picture?: (path: string) => string | undefined };

/** A relative path inside the folder of the guide: no scheme, no leading slash, no backslash and no "..". */
const relativePath = /^(?![a-z][a-z0-9+.-]*:)(?!\/)(?!(?:.*\/)?\.\.(?:\/|$))[^\s\\]+$/i;
const imagePattern = /!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?(?:\s+"([^"]*)")?\s*\)/;

/** The relative paths of the pictures in a guide, for a caller that loads them before it renders the guide. */
export function guidePictures(source: string): string[] {
  const found = new Set<string>();
  for (const m of source.matchAll(new RegExp(imagePattern, "g"))) if (relativePath.test(m[2])) found.add(m[2]);
  return [...found];
}

function imageUrl(raw: string, options: Options) {
  return safeUrl(raw, true) ?? (relativePath.test(raw) ? options.picture?.(raw) : undefined) ?? null;
}

function safeUrl(raw: string, image = false) {
  const url = raw.trim();
  if (/^https?:\/\/[^\s]+$/i.test(url)) return url;
  if (!image && /^mailto:[^\s]+$/i.test(url)) return url;
  if (/^\/(?![/\\])[^\s\\]*$/.test(url)) return url;
  if (!image && /^#[\w-]+$/.test(url)) return url;
  return null;
}

/** The end of an emphasis that starts before `from`: the next marker after a non-space character. */
function closing(src: string, from: number, marker: string) {
  for (let i = src.indexOf(marker, from); i >= 0; i = src.indexOf(marker, i + 1)) {
    if (i > from && !/\s/.test(src[i - 1]) && (marker.length === 2 || src[i + 1] !== marker)) return i;
  }
  return -1;
}

function inline(src: string, options: Options): ReactNode[] {
  const nodes: ReactNode[] = [];
  let text = "";
  const flush = () => {
    if (text) nodes.push(text);
    text = "";
  };
  const push = (node: ReactNode) => {
    flush();
    nodes.push(<Fragment key={nodes.length}>{node}</Fragment>);
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const rest = src.slice(i);
    if (c === "\\" && /[\\`*_{}[\]()#+\-.!>|]/.test(src[i + 1] ?? "")) {
      text += src[i + 1];
      i += 2;
      continue;
    }
    if (c === "\\" && src[i + 1] === "\n") {
      push(<br />);
      i += 2;
      continue;
    }
    if (c === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) {
        push(<code>{src.slice(i + 1, end)}</code>);
        i = end + 1;
        continue;
      }
    }
    if (c === "!" && src[i + 1] === "[") {
      const m = new RegExp(`^${imagePattern.source}`).exec(rest);
      if (m) {
        const url = imageUrl(m[2], options);
        if (url && !options.remoteImages && /^https?:/i.test(url))
          push(
            <a href={url} target="_blank" rel="noopener noreferrer nofollow">
              {m[1] || url}
            </a>,
          );
        else push(url ? <img src={url} alt={m[1]} title={m[3]} loading="lazy" referrerPolicy="no-referrer" /> : m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (c === "[") {
      const m = /^\[((?:[^\]\\]|\\.)+)\]\(\s*<?([^\s)>]+)>?(?:\s+"([^"]*)")?\s*\)/.exec(rest);
      if (m) {
        const url = safeUrl(m[2]);
        const external = !!url && /^https?:/i.test(url);
        push(
          url ? (
            <a href={url} title={m[3]} {...(external && { target: "_blank", rel: "noopener noreferrer nofollow" })}>
              {inline(m[1], options)}
            </a>
          ) : (
            inline(m[1], options)
          ),
        );
        i += m[0].length;
        continue;
      }
    }
    if (c === "<") {
      const m = /^<(https?:\/\/[^\s>]+)>/.exec(rest);
      if (m) {
        push(
          <a href={m[1]} target="_blank" rel="noopener noreferrer nofollow">
            {m[1]}
          </a>,
        );
        i += m[0].length;
        continue;
      }
    }
    if ((c === "*" || c === "_") && !(c === "_" && /\w/.test(src[i - 1] ?? ""))) {
      const marker = src[i + 1] === c ? c + c : c;
      const start = i + marker.length;
      const end = /\s/.test(src[start] ?? " ") ? -1 : closing(src, start, marker);
      if (end > start) {
        const inner = inline(src.slice(start, end), options);
        push(marker.length === 2 ? <strong>{inner}</strong> : <em>{inner}</em>);
        i = end + marker.length;
        continue;
      }
    }
    if (c === "\n") {
      // Two spaces before a line break keep the break; otherwise it is a space.
      if (text.endsWith("  ")) {
        text = text.trimEnd();
        push(<br />);
      } else text += " ";
      i++;
      continue;
    }
    text += c;
    i++;
  }
  flush();
  return nodes;
}

interface ListItem {
  text: string[];
  children: string[];
}

const listMarker = /^( {0,3})([-*+]|\d{1,9}[.)])\s+(.*)$/;
const headingLevel = (hashes: number) => (hashes <= 2 ? "h3" : hashes === 3 ? "h4" : "h5");

function blocks(source: string, options: Options): ReactNode[] {
  const lines = source.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  const out: ReactNode[] = [];
  const add = (node: ReactNode) => out.push(<Fragment key={out.length}>{node}</Fragment>);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      add(
        <pre>
          <code>{body.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const Tag = headingLevel(heading[1].length);
      add(<Tag>{inline(heading[2], options)}</Tag>);
      i++;
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      add(<hr />);
      i++;
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) body.push(lines[i++].replace(/^\s{0,3}>\s?/, ""));
      add(<blockquote>{blocks(body.join("\n"), options)}</blockquote>);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? "")) {
      const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      add(
        <div className="md-table">
          <table>
            <thead>
              <tr>
                {head.map((c, k) => (
                  <th key={k}>{inline(c, options)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {head.map((_, k) => (
                    <td key={k}>{inline(row[k] ?? "", options)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const first = listMarker.exec(line);
    if (first) {
      const ordered = /\d/.test(first[2]);
      const start = ordered ? parseInt(first[2], 10) : 1;
      const items: ListItem[] = [];
      while (i < lines.length) {
        const current = lines[i];
        const marker = listMarker.exec(current);
        if (marker && /\d/.test(marker[2]) === ordered) {
          items.push({ text: [marker[3]], children: [] });
          i++;
          continue;
        }
        if (!current.trim()) {
          // A blank line ends the list unless the next line belongs to it.
          const next = lines[i + 1] ?? "";
          if (/^\s{2,}\S/.test(next) || (listMarker.exec(next) && /\d/.test(listMarker.exec(next)![2]) === ordered)) {
            items.at(-1)?.children.push("");
            i++;
            continue;
          }
          break;
        }
        if (/^\s{2,}\S/.test(current)) {
          const item = items.at(-1)!;
          if (item.children.length || listMarker.test(current.trim())) item.children.push(current.replace(/^\s{2,4}/, ""));
          else item.text.push(current.trim());
          i++;
          continue;
        }
        if (marker) break;
        items.at(-1)!.text.push(current.trim());
        i++;
      }
      const body = items.map((item, k) => (
        <li key={k}>
          {item.children.some((c) => c.trim()) ? (
            <>
              <p>{inline(item.text.join("\n"), options)}</p>
              {blocks(item.children.join("\n"), options)}
            </>
          ) : (
            inline(item.text.join("\n"), options)
          )}
        </li>
      ));
      add(ordered ? <ol start={start === 1 ? undefined : start} style={start === 1 ? undefined : { counterReset: `step ${start - 1}` }}>{body}</ol> : <ul>{body}</ul>);
      continue;
    }
    const paragraph: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|~~~|#{1,6}\s|>)/.test(lines[i]) &&
      !(paragraph.length && listMarker.test(lines[i]))
    )
      paragraph.push(lines[i++]);
    const only = new RegExp(`^${imagePattern.source}$`).exec(paragraph.join(" ").trim());
    const url = only && imageUrl(only[2], options);
    if (only && url && (options.remoteImages || !/^https?:/i.test(url)))
      add(
        <figure>
          <img src={url} alt={only[1]} loading="lazy" referrerPolicy="no-referrer" />
          {(only[3] || only[1]) && <figcaption>{only[3] || only[1]}</figcaption>}
        </figure>,
      );
    else add(<p>{inline(paragraph.join("\n"), options)}</p>);
  }
  return out;
}

export function Markdown({ source, remoteImages = true, picture }: { source: string; remoteImages?: boolean; picture?: Options["picture"] }) {
  return <div className="md">{blocks(source, { remoteImages, picture })}</div>;
}
