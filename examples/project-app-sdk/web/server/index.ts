import { metrics } from './metrics'

export default async function handle(method: string) {
  if (method === 'metrics') return metrics()
  throw new Error('不支持该请求。')
}
