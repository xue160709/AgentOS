import { knowledgeSource, linkPapers } from './world/reading-links.mjs';
import { createStore } from './world/store.mjs';
import { createData } from './world/data.mjs';

const ROOT = '';
const REFRESH = true;

const PROBLEMS = Object.freeze({
  dashboard: '世界状态总览数据暂不可用。',
  domain: '领域状态数据暂不可用。',
  domainMissingId: '请提供有效的领域标识。',
  evidence: '证据数据暂不可用。',
  updates: '最新动态数据暂不可用。',
  research: '研究进展数据暂不可用。',
  papers: '论文列表数据暂不可用。',
  paperEvidence: '论文证据数据暂不可用。',
  paperEvidenceMissingId: '请提供有效的论文标识。',
});

function normalizeIds(store, raw) {
  if (Array.isArray(raw)) {
    return raw.map((item) => store.param(item)).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((item) => store.param(item))
      .filter(Boolean);
  }
  return [];
}

function runSafe(problem, execute) {
  try {
    const value = execute();
    if (value === undefined) {
      return { problem };
    }
    return { data: value };
  } catch {
    return { problem };
  }
}

export function worldQueries(library) {
  const knowledge = knowledgeSource(library);
  if (!knowledge) {
    const unavailable = () => ({ problem: '未授权 HCI 知识库，请检查已关联的阅读项目。' });
    return Object.freeze(Object.fromEntries(
      ['dashboard', 'domain', 'evidence', 'updates', 'research', 'papers', 'paperEvidence']
        .map(name => ['columnWorld.' + name, unavailable]),
    ));
  }
  const store = createStore(knowledge);
  const data = createData(store);

  return Object.freeze({
    'columnWorld.dashboard'() {
      return runSafe(PROBLEMS.dashboard, () => {
        const worldState = data.world(ROOT, REFRESH);
        return worldState?.dashboard ?? null;
      });
    },

    'columnWorld.domain'(req) {
      const id = store.param(typeof req === 'string' ? req : req?.id);
      if (!id) {
        return { problem: PROBLEMS.domainMissingId };
      }
      return runSafe(PROBLEMS.domain, () => data.domainData(ROOT, id));
    },

    'columnWorld.evidence'(req, atArg) {
      const isPositional = Array.isArray(req) || typeof req === 'string';
      const ids = normalizeIds(store, isPositional ? req : req?.ids);
      const at = store.param(isPositional ? atArg : req?.at);
      return runSafe(PROBLEMS.evidence, () => data.evidence(ROOT, ids, at));
    },

    'columnWorld.updates'() {
      return runSafe(PROBLEMS.updates, () => data.updates(ROOT));
    },

    'columnWorld.research'() {
      return runSafe(PROBLEMS.research, () => {
        const research = data.research(ROOT, REFRESH);
        linkPapers(library, knowledge, [...research.speech, ...research.pilots.flatMap(p => p.cases)]);
        return research;
      });
    },

    'columnWorld.papers'(req) {
      const safeReq = req && typeof req === 'object' && !Array.isArray(req) ? req : {};
      return runSafe(PROBLEMS.papers, () => {
        const result = data.papers(ROOT, safeReq);
        linkPapers(library, knowledge, result.items);
        return result;
      });
    },

    'columnWorld.paperEvidence'(req) {
      const id = store.param(typeof req === 'string' ? req : req?.id);
      if (!id) {
        return { problem: PROBLEMS.paperEvidenceMissingId };
      }
      return runSafe(PROBLEMS.paperEvidence, () => data.paperEvidence(ROOT, id));
    },
  });
}
