import type {Attributes} from '../ui/client/types'
export const priorityReports: string[]
export function reportBody(md:string):string
export function reportPending(md:string):boolean
export function language(x:Attributes):string | undefined
export function groupsForReports<T>(items:T[]):[string,T[]][]
export function periodGroups<T>(periods:T[]):[string,T[]][]
