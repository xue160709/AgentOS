#!/usr/bin/env node
import { constants } from "node:fs";
import { access, copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { pages, nativeFiles } from "../../src/project-app/collection-entries.mjs";

const READER_SECTIONS = pages.filter(page => page.initialUrl);
const TEMPLATE_SLUGS = pages.filter(page => !page.initialUrl).map(page => page.slug);

async function pathExists(targetPath) {
  try {
    await access(targetPath, constants.F_OK);
    return true;
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return false;
    }
    throw err;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    console.error("Usage: node prepare-collection.mjs <non-existent-absolute-dir>");
    process.exit(1);
  }

  const targetDir = args[0];
  if (!path.isAbsolute(targetDir)) {
    console.error(`Error: Target directory must be an absolute path: ${targetDir}`);
    process.exit(1);
  }

  if (await pathExists(targetDir)) {
    console.error(`Error: Target directory already exists: ${targetDir}`);
    process.exit(1);
  }

  const scriptDir = import.meta.dirname;
  const templateFiles = [];
  for (const slug of TEMPLATE_SLUGS) {
    const manifestSrc = path.join(scriptDir, slug, "agentos.json");
    const appSrc = path.join(scriptDir, slug, "client", "App.tsx");
    await access(manifestSrc, constants.R_OK);
    await access(appSrc, constants.R_OK);
    templateFiles.push({ slug, manifestSrc, appSrc });
  }

  await mkdir(targetDir, { mode: 0o700 });

  for (const { slug } of READER_SECTIONS) {
    const files = nativeFiles(slug);
    const agentosDir = path.join(targetDir, slug, ".agentos");
    const clientDir = path.join(agentosDir, "client");
    await mkdir(clientDir, { recursive: true });

    await writeFile(
      path.join(agentosDir, "agentos.json"),
      files["agentos.json"],
      { encoding: "utf8", flag: "wx" },
    );
    await writeFile(
      path.join(clientDir, "App.tsx"),
      files["client/App.tsx"],
      { encoding: "utf8", flag: "wx" },
    );
  }

  for (const { slug, manifestSrc, appSrc } of templateFiles) {
    const agentosDir = path.join(targetDir, slug, ".agentos");
    const clientDir = path.join(agentosDir, "client");
    await mkdir(clientDir, { recursive: true });

    await copyFile(
      manifestSrc,
      path.join(agentosDir, "agentos.json"),
      constants.COPYFILE_EXCL,
    );
    await copyFile(
      appSrc,
      path.join(clientDir, "App.tsx"),
      constants.COPYFILE_EXCL,
    );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
