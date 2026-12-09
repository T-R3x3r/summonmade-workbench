/**
 * Pictures in an assembly guide: a relative path shows only through the picture function of the
 * caller, and a path that leaves the folder of the guide never reaches that function.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { guidePictures, Markdown } from "@summonmade/workbench-core/guide";

const GUIDE = [
  "# Assemble the clock.",
  "",
  "![](renders/front.webp)",
  "",
  "Put the panel in the frame, as in ![the back](renders/back.webp \"The back\").",
  "",
  "![](renders/front.webp)",
  "",
  "![](../secret.png) ![](/site.png) ![](https://example.com/a.png) ![](file:///c/a.png) ![](a\\b.png) ![](data:image/png;base64,AAAA)",
].join("\n");

test("lists each relative picture of a guide once, and no path that leaves the folder", () => {
  assert.deepEqual(guidePictures(GUIDE), ["renders/front.webp", "renders/back.webp"]);
});

test("shows a relative picture through the picture function, and no other relative path", () => {
  const asked: string[] = [];
  const picture = (path: string) => {
    asked.push(path);
    return path === "renders/front.webp" ? "blob:front" : undefined;
  };
  const html = renderToStaticMarkup(createElement(Markdown, { source: GUIDE, picture }));
  assert.match(html, /<figure><img src="blob:front" alt=""/);
  assert.doesNotMatch(html, /src="renders\//);
  assert.match(html, /!\[the back\]\(renders\/back\.webp &quot;The back&quot;\)/);
  assert.match(html, /<img src="\/site\.png"/);
  assert.match(html, /<img src="https:\/\/example\.com\/a\.png"/);
  assert.doesNotMatch(html, /src="(\.\.|file:|data:)/);
  assert.deepEqual([...new Set(asked)].sort(), ["renders/back.webp", "renders/front.webp"]);
});

test("shows a relative picture as text when the caller has no picture function", () => {
  const html = renderToStaticMarkup(createElement(Markdown, { source: "![](renders/front.webp)" }));
  assert.equal(html, '<div class="md"><p>![](renders/front.webp)</p></div>');
});
