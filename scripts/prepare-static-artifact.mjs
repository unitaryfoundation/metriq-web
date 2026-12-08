import { cp, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pagePaths } from "./generate-search-pages.mjs";

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const outputDirectory = path.join(rootDirectory, "build");
const staticFiles = [
  "robots.txt",
  "sitemap.xml",
  "footer.html",
  "styles.css",
  "tour.css",
  "main.js",
  "caption-links.js",
  "dataset-metadata.js",
  "graph-labels.js",
  "platform-components.js",
  "platform-scoring.js",
  "platform-records.js",
  "platform-route.js",
  "results-route.js",
  "records.js",
  "tour.js",
  "feed.xml",
];

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

await Promise.all(
  staticFiles.map((file) =>
    copyFile(path.join(rootDirectory, file), path.join(outputDirectory, file)),
  ),
);
await Promise.all(
  ["data", "public"].map((directory) =>
    cp(path.join(rootDirectory, directory), path.join(outputDirectory, directory), {
      recursive: true,
    }),
  ),
);

await writeFile(path.join(outputDirectory, ".nojekyll"), "");

// Copy exactly the current routes, even when an older local build left other
// generated pages in the working directory.
for (const route of pagePaths) {
  const source = path.join(rootDirectory, route, "index.html");
  const destination = path.join(outputDirectory, route);
  await mkdir(destination, { recursive: true });
  let html = await readFile(source, "utf8");
  if (process.env.METRIQ_PREVIEW === "true") {
    html = html.replace("</head>", '<meta name="robots" content="noindex" />\n  </head>');
  }
  await writeFile(path.join(destination, "index.html"), html);
}

const pagesCname = process.env.PAGES_CNAME?.trim();
if (pagesCname) {
  await writeFile(path.join(outputDirectory, "CNAME"), `${pagesCname}\n`);
}
