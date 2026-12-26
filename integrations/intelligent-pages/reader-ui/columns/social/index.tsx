import DiscoveryLibrary, { DiscoveryNav, discoveryKind } from './DiscoveryLibrary'
import type { ReactElement } from "react";
import { useReaderHost } from "../../host";
import Attention from "./Attention";
import Findings from "./Findings";
import Followers from "./Followers";
import Problems from "./Problems";

function matchesRoute(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export default function SocialApp({ url }: { url: URL }): ReactElement {
  const { pathname } = url;
  const { sourceSelector } = useReaderHost();

  if (matchesRoute(pathname, "/attention")) {
    return <>{sourceSelector}<Attention url={url} /></>;
  }

  const kind = discoveryKind(pathname);
  if (kind) return <DiscoveryNav active={kind}><DiscoveryLibrary key={url.pathname+url.search} kind={kind} url={url}/></DiscoveryNav>;
  if (matchesRoute(pathname, "/novelty")) {
    return <DiscoveryNav active="novelty"><Findings url={url} /></DiscoveryNav>;
  }

  if (matchesRoute(pathname, "/followers")) {
    return <Followers key={url.pathname+url.search} url={url} />;
  }

  if (matchesRoute(pathname, "/discovery")) {
    return <DiscoveryNav active="discovery"><Problems url={url} /></DiscoveryNav>;
  }

  return (
    <section className="ag-social-pb" aria-label="页面导航">
      <div className="ag-social-pb__empty" role="alert">
        <h1 className="ag-social-pb__empty-title">未匹配到对应栏目页面</h1>
        <p className="ag-social-pb__empty-desc">
          请选择以下受支持的只读栏目入口继续浏览。
        </p>
        <nav className="ag-social-pb__nav-links" aria-label="栏目入口">
          <a className="ag-social-pb__back-link" href="/attention">
            关注动态
          </a>
          <a className="ag-social-pb__back-link" href="/novelty">
            新发现
          </a>
          <a className="ag-social-pb__back-link" href="/followers">
            粉丝看板
          </a>
          <a className="ag-social-pb__back-link" href="/discovery">
            问题回查
          </a>
        </nav>
      </div>
    </section>
  );
}
