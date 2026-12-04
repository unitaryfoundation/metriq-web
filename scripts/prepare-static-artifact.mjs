import { cp, copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const outputDirectory = path.join(rootDirectory, "build");
const staticFiles = [
  "index.html",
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

const pagesCname = process.env.PAGES_CNAME?.trim();
if (pagesCname) {
  await writeFile(path.join(outputDirectory, "CNAME"), `${pagesCname}\n`);
}
