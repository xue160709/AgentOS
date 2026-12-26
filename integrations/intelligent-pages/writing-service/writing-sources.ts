import path from "node:path";

export interface ReadingFolder {
  name: string;
  path: string;
  kind: "article";
  writable: false;
}

const ALLOWED_READING_FOLDERS = new Set(["ai-writing", "daily-reports"]);

export function readingFolders(
  root: string,
  children: import("node:fs").Dirent[],
): ReadingFolder[] | undefined {
  if (path.basename(root).toLowerCase() !== "newagentos") {
    return undefined;
  }

  return children
    .filter(
      (entry) =>
        ALLOWED_READING_FOLDERS.has(entry.name) &&
        entry.isDirectory() &&
        !entry.isSymbolicLink(),
    )
    .map((entry) => ({
      name: entry.name,
      path: path.join(root, entry.name),
      kind: "article" as const,
      writable: false as const,
    }));
}
