import { webQueries } from "./columns/web.mjs";
import { articleReviewQueries } from "./columns/article-review.mjs";
import { deskQueries } from "./columns/desk.mjs";
import { pitchQueries } from "./columns/pitches.mjs";
import { statusQueries } from "./columns/status.mjs";
import { libraryQueries } from "./columns/library.mjs";
import { researchColumnQueries } from "./columns/research.mjs";
import { socialQueries } from "./columns/social.mjs";
import { worldQueries } from "./columns/world.mjs";
import { ontologyQueries } from "./columns/ontology.mjs";
import { hciQueries } from "./columns/hci.mjs";

const COLUMN_QUERY_FACTORIES = [
  ["web", webQueries],
  ["review", articleReviewQueries],
  ["desk", deskQueries],
  ["pitches", pitchQueries],
  ["status", statusQueries],
  ["library", libraryQueries],
  ["research", researchColumnQueries],
  ["social", socialQueries],
  ["world", worldQueries, "knowledge"],
  ["ontology", ontologyQueries, "knowledge"],
  ["hci", hciQueries, "atlas"],
];

export function columnHandlers(library) {
  const merged = Object.create(null);
  const owners = new Map();

  for (const [column, factory, role = "reader"] of COLUMN_QUERY_FACTORIES) {
    const handlers = factory(library.forSource?.(role) ?? library) ?? {};
    for (const [key, handler] of Object.entries(handlers)) {
      if (!key.startsWith("column") || typeof handler !== "function" || Object.hasOwn(merged, key)) {
        throw new Error(
          `Duplicate column handler "${key}" in "${column}" (already registered by "${owners.get(key)}")`
        );
      }
      merged[key] = handler;
      owners.set(key, column);
    }
  }

  return merged;
}
