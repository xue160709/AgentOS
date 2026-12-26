import { socialLibraryQueries } from './social-library.mjs'
import { attentionQueries } from "./social-attention.mjs";
import { noveltyQueries } from "./social-novelty.mjs";
import { problemsQueries } from "./social-problems.mjs";

export function socialQueries(library) {
  return {
    ...attentionQueries(library),
    ...socialLibraryQueries(library),
    ...noveltyQueries(library),
    ...problemsQueries(library),
  };
}
