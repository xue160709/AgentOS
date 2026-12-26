# 给项目界面添加二级菜单

在「新增项目」或「项目设置」里勾选「显示在导航栏」，项目就会移到聊天操作和「项目」标题之间。取消勾选会移回项目列表。两个位置都能展开二级菜单。

「允许添加对话」默认开启。桌面端把鼠标移入项目行，或用 Tab 聚焦，便能看到新建对话的加号。关闭后仍能读取原有对话。此设置不改变应用的文件权限。

## 声明菜单

在应用的 `agentos.json` 增加 `navigation`。下面是一个原生应用清单。

```json
{
  "id": "planning",
  "api": 1,
  "name": "计划",
  "version": "1.0.0",
  "permissions": [],
  "navigation": [
    { "id": "day", "label": "日视图", "icon": "calendar" },
    { "id": "week", "label": "周视图", "icon": "chart" }
  ]
}
```

菜单按数组顺序显示，最多 48 项。每项的 `id` 在本应用中唯一，使用 1 到 64 个英文字母、数字、下划线或短横线。`label` 必填，最长 60 个字符。`icon` 可选，支持 `home`、`file`、`calendar`、`chart`、`book`。省略时显示文件图标。

## 响应选择

单击子项会重新挂载应用。宿主负责高亮，并通过 `project.get()` 返回该项的 `navigationId`。单击项目名进入默认首页，此时没有该字段。应用自行处理对应的页面与操作，需要保留的编辑状态应及时保存。

```tsx
import { useEffect, useState } from 'react'
import { project } from '@agentos/sdk'
import { Page } from '@agentos/ui'

export default function App() {
  const [title, setTitle] = useState('加载中…')
  useEffect(() => {
    project.get().then(({ navigationId }) => {
      setTitle(navigationId === 'day' ? '今日安排' : navigationId === 'week' ? '本周计划' : '计划首页')
    }).catch(() => setTitle('无法读取项目'))
  }, [])
  return <Page title={title} />
}
```

新导入的应用可直接展示清单中的菜单。已开发的应用更新版本后，打开项目首页会刷新该版本的菜单。宿主只向应用传递当前版本已声明的标识。清单不能指定其他项目、外部网址或任意脚本。情报中心的跨项目跳转由宿主根据已注册的栏目表解析，仍逐个执行原项目的授权。
