import type {Item, Attributes} from '../ui/client/types'
export const labels: Record<string,string>
export const crossLabels: Record<string,string>
export const rooms: [string,string,string[]][]
export const roomFor: (kind:string)=>typeof rooms[number] | undefined
export const number: (n:unknown)=>string
export const route: (id:string)=>string
export const kindUrl: (kind:string)=>string
export const shortDay: (day?:string)=>string
export const cut: (value:unknown)=>string
export const summary: (text?:string)=>string
export function href(base:string, values?: Record<string,unknown>):string
export const similarSearch: (title:string)=>string
export function shortItem(item:Attributes):Pick<Item,'title'|'id'|'kind'|'day'|'grp'>
export function automatic(item:Attributes):boolean
export const drafts:string[]
export function prominent(id:string, item:Attributes):boolean
export function threadReports(x:Attributes):Item[]
export function dossierLeg(kind:string, reason:string):boolean
export function bridge<T extends Attributes>(items:T[], order:string[]):T[]
