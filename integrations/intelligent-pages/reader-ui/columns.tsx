import { lazy, type ComponentType, type ReactElement } from "react";

type ColumnComponent = ComponentType<{ url: URL }>;

const PeopleColumn = lazy<ColumnComponent>(() => import("./columns/web/people"));
const DeepColumn = lazy<ColumnComponent>(() => import("./columns/web/deep"));
const MonthlyColumn = lazy<ColumnComponent>(() => import("./columns/web/monthly"));
const PitchColumn = lazy<ColumnComponent>(() => import("./columns/pitches/index"));
const LibraryColumn = lazy<ColumnComponent>(() => import("./columns/library/index"));
const ResearchColumn = lazy<ColumnComponent>(() => import("./columns/research/index"));
const SocialColumn = lazy<ColumnComponent>(() => import("./columns/social/index"));
const WorldColumn = lazy<ColumnComponent>(() => import("./columns/world/index"));
const OntologyColumn = lazy<ColumnComponent>(() => import("./columns/ontology/index"));
const HciColumn = lazy<ColumnComponent>(() => import("./columns/hci/index"));

const SOCIAL_PREFIXES = ["/attention", "/novelty", "/followers", "/discovery"] as const;

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function renderColumn(Component: ColumnComponent, url: URL): ReactElement {
  return <Component url={url} />;
}

function isLibraryRoute(pathname: string): boolean {
  if (matchesPrefix(pathname, "/library")) {
    const sub = pathname.slice("/library/".length).split("/")[0];
    return sub !== "report" && sub !== "thread";
  }
  return false;
}

function isResearchRoute(url: URL, board: boolean): boolean {
  const { pathname, searchParams } = url;
  if (matchesPrefix(pathname, "/today") || matchesPrefix(pathname, "/decisions")) {
    return true;
  }
  if (!matchesPrefix(pathname, "/research")) {
    return false;
  }
  if ((pathname === "/research" || pathname === "/research/") && searchParams.get("view") === "methods") {
    return false;
  }
  if (pathname.startsWith("/research/B-")) {
    return false;
  }
  if (
    (pathname.startsWith("/research/judgment-") || pathname.startsWith("/research/q-")) &&
    (!board || searchParams.has("entry"))
  ) {
    return false;
  }
  return true;
}

export function columnRoute(url: URL, board = false): ReactElement | null {
  const { pathname } = url;

  if (matchesPrefix(pathname, "/people")) return renderColumn(PeopleColumn, url);
  if (matchesPrefix(pathname, "/deep")) return renderColumn(DeepColumn, url);
  if (matchesPrefix(pathname, "/monthly")) return renderColumn(MonthlyColumn, url);
  if (matchesPrefix(pathname, "/pitches")) return renderColumn(PitchColumn, url);
  if (/^\/library\/(interview|voice|opinion|check|novelty)(?:\/|$)/.test(pathname)) {
    return renderColumn(SocialColumn, url);
  }
  if (isLibraryRoute(pathname)) {
    return renderColumn(LibraryColumn, url);
  }
  if (isResearchRoute(url, board)) {
    return renderColumn(ResearchColumn, url);
  }
  if (SOCIAL_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix))) {
    return renderColumn(SocialColumn, url);
  }
  if (matchesPrefix(pathname, "/worldState")) {
    return renderColumn(WorldColumn, url);
  }
  if (matchesPrefix(pathname, "/Ontology")) {
    return renderColumn(OntologyColumn, url);
  }
  if (matchesPrefix(pathname, "/hci")) {
    return renderColumn(HciColumn, url);
  }

  return null;
}
