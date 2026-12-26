import { href } from '../world/ui/shared'
type Params = NonNullable<Parameters<typeof href>[1]>

export const hciUrl = (params: Params = {}) => href('/hci', params)
// 独立 HCI 子页保留原链接。跨栏进入痛点库，沿用其当前筛选和业务返回。
export const hciNeedsUrl = (params: Params = {}) => href('/hci/needs', params)
export const needsUrl = (params: Params = {}) => href('/library/need', { view: 'atlas', ...params })
export const hciTopic = (family: string, id: string) => href('/hci', { family, id })
export const hciPaper = (pid: string | number) => href('/hci', { tab: 'papers', focus: pid })
export const hciDoi = (doi: string) => href('/hci', { tab: 'papers', doi })
export const hciPapers = (topic: string) => href('/hci', { tab: 'papers', topic })
