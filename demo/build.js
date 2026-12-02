// Builds the online demo into _site/: the pages of public/ + demo/host.js.
import { cpSync, copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const OUT = "_site";
const BANNER = `<div class="demo-banner">Demo with an invented account. <a href="https://github.com/clembesso/makerworld-stats">Install your own</a> to follow your MakerWorld account.</div>`;
rmSync(OUT, { recursive: true, force: true });
cpSync("public", OUT, { recursive: true, filter: (f) => !/[\\/](connect|login)\.(html|js)$/.test(f) });
copyFileSync("demo/host.js", `${OUT}/host.js`);
for (const page of ["index.html", "settings.html"]) {
  const file = `${OUT}/${page}`;
  let html = readFileSync(file, "utf8");
  const tag = '<link rel="stylesheet" href="css/style.css">';
  if (!html.includes(tag)) throw new Error(`${page}: stylesheet link not found`);
  html = html.replace(tag, `${tag}\n<script src="host.js"></script>\n<style>.demo-banner{background:#0f1a2e;color:#fff;text-align:center;padding:10px 16px;font-size:14px}.demo-banner a{color:#7ff0e0}</style>`)
    .replace(/<body([^>]*)>/, `<body$1>\n${BANNER}`)
    .replace('content="noindex, nofollow"', 'content="index, follow"');
  writeFileSync(file, html);
}
console.log(`demo built in ${OUT}/`);
