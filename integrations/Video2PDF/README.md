# video2pdf

图片、PDF 和 Markdown 可直接转成统一排版的 MD、HTML、PDF。视频链接、本地视频或本地音频可转成带时间戳的中文逐字稿，输出 Markdown、PDF、HTML 和 SRT。视频默认附关键截图和图文校对记录。通常只需要一条命令，无须手写简介、指定讲者或整理词表。

```sh
./video2pdf 'https://www.bilibili.com/video/BV1pMkszAE44/?spm_id_from=333.1391.0.0'
./video2pdf '/Users/me/Movies/访谈.mp4'
./video2pdf '/Users/me/Movies/课程.mp4' --subtitle '/Users/me/Movies/课程.en.srt'
./video2pdf 'https://www.youtube.com/watch?v=VIDEO_ID' --youtube-browser chrome:Default
./video2pdf 'https://www.douyin.com/video/作品编号'
./video2pdf 'https://x.com/用户名/status/帖子编号'
```

URL 请加引号。默认输出到 `pipeline.py` 所在项目下的 `downloads/`，从任何目录运行全局命令都使用同一份视频、转写缓存和成品。显式传入 `-o ./out` 时相对启动命令的目录解析，也可传入绝对路径。本地视频和字幕的相对路径仍从当前目录计算。命令执行结束时打印成品目录。

## 多模态输入与统一排版

```sh
video2pdf '讲稿长图.png' -o './资料'
video2pdf '扫描讲稿.pdf' -o './资料'
video2pdf '混合讲稿.pdf' --ocr -o './资料'
video2pdf '编辑过的逐字稿.md' -o './排版成品'
```

- Markdown 是正文源。音视频先生成带时间戳的 Markdown，图片和 PDF 先生成文字 Markdown。Pandoc 分别从同一份 Markdown 导出 HTML 和 PDF，两次都使用固定的 `book.html`、`book.css` 和 `book.lua`。PDF 用 Pandoc 的 `--pdf-engine=weasyprint`，无需 Chrome。浏览器与 PDF 分页可能不同。
- 支持本地 JPG、PNG、WebP、TIFF（首页）。纯图片使用 PaddleOCR-VL-1.8。长截图按空隙分块，识别结果按从上到下的顺序合并。手机界面、广告和评论可能混入正文，保留原文供核对。多张图仍需分别传入。
- PDF 用 Poppler 逐页提取。含至少 40 个文字或数字且无替换字符的页面直接使用文字层，其余页面本地 OCR。图文混排时可能漏掉图片里的文字，可加 `--ocr` 强制整份 PDF 识别，单独存放在 `ocr/` 子目录。每页结果保存在任务的 `.ocr/`。图像识别使用社区 MLX 8 位模型的 OCR 任务，不做课件解析、表格重建、公式转换或音频配套检索。
- 输入已有 Markdown 时，仅重新排版，不调用 ASR、Neon 或 OCR。输出目录仍按源文件区分。支持标题、列表、表格、引用、粗体、时间戳与本工具生成的相对截图路径 `screenshots/数字.jpg`。其他图片显示替代文字，原始 HTML 作为文字处理，保留本工具的章节锚点。编辑稿请另存后传入，重新转换原媒体会重新生成其 Markdown。
- PDF、图片和 Markdown 只输出三种文档及元数据，不生成字幕和压缩包。默认不向外部服务发送这些文档。

### 本机安装（Apple Silicon）

在项目目录运行。使用独立环境，已有安装可跳过。模型下载固定版本，仅取数据和模板，不运行模型仓库中的 Python 文件。

```sh
brew install pandoc poppler pango
uv venv --python 3.12 .venv-pdf
uv pip install --python .venv-pdf/bin/python weasyprint==70.0
uv venv --python 3.12 .venv-ocr
uv pip install --python .venv-ocr/bin/python mlx-vlm==0.8.6
.venv-ocr/bin/hf download mlx-community/PaddleOCR-VL-1.8-8bit \
  --revision 4c7db27f2445ca044fd9fca33096ad1e1733e166 \
  --include '*.json' '*.jinja' '*.safetensors' LICENSE --local-dir .venv-ocr/vl18
```

模型约 1.09 GB，推理需要本机 Metal。运行时禁止模型联网下载。仅排版或直接提取 PDF 文字时无需加载模型。可用系统 PATH 中的 weasyprint 替代项目的 PDF 环境。

## 音频与输出目录

```sh
video2pdf '课程/第一讲.MP3' --output-dir './文字版/第一季'
video2pdf '课程/第二讲.m4a' -o './文字版/第一季'
video2pdf '课程/第三讲.mp4' --output './文字版/第四季'
video2pdf '课程/第三讲.mp4' --audio-only -o './文字版/第四季'
```

- `-o`、`--output`、`--output-dir` 等价，指定输出根目录，缺失时自动创建。本地每个文件写入其下的 `local/文件名 [标识]/`，同名不同路径的输入各自保存。最后一行显示实际成品目录。
- 按媒体轨自动识别本地音频，忽略专辑封面。保留字幕读取、本地 ASR、Neon 文字整理、人工修订和说话人映射。跳过截图、图版和读图复核。无图包仍沿用 `图文资料.zip`，包含三种文档和两份 SRT。音频模式仍会向 agy 提交文字材料。
- 视频默认出图文稿。显式传入 `--audio-only` 或 `--audio` 可出无图版，单独写入该视频目录下的 `audio-only/`，保留原图文稿。该选项只控制文档模式，需要强制从原声识别时另加 `--asr`。`--skip-review` 单独使用时视频仍会截图。
- 每次传入一个文件。处理课程合集时，先按清单筛选主媒体，同一课只传视频，其余音频直接传入。可按系列指定不同的输出根目录。CLI 不自动扫描目录、去重或识别配套 PDF 和图片。

## 如何处理

1. **获取视频和来源资料。** 链接优先用 yt-dlp 下载，按域名和带短标识的标题存放。文件名经过清理，单独保存完整标题、发布人、去掉链接的视频简介和来源章节。旧缓存首次重跑只补取资料，失败时沿用现有资料，下次再试。本地视频直接读取，不联网查找视频，自动读取容器内的标题、作者、简介和章节。
2. **确定字幕来源。** 指定的字幕优先，随后查找同名 SRT、VTT、ASS 和内嵌字幕，优先简体中文、其他中文，再用原语。无可用字幕时走本机 Qwen3-ASR、pyannote 全片多人分离和 Qwen3 ForcedAligner 字词对齐。硬字幕属于画面，可以用于后续校对。用 `--asr` 强制采用语音转写，不能同时传 `--subtitle`。
3. **整理逐字稿。** agy 的 `gemini-4-neon-high` 逐批读取原始字幕、前后文和来源资料，核对术语，翻译成简体中文，整理断句、要点、章节和截图时间。程序检查每条原字幕的编号，防止整段漏掉。
4. **选取正文截图。** 常规视频每半秒比较缩略图，默认每 10 秒、明显变化处和模型标记处选取候选帧，`--interval 5` 可加密。长课件与教程每秒取样，避开过渡帧，优先保留展开完成的页面。候选去重后，正文两张图片之间可能超过 10 秒。
5. **自动读图校对。** CLI 从项目根目录调用 agy 的 [video-subtitle-review](.agents/skills/video-subtitle-review/SKILL.md) 技能。复核图版包含正文截图、补充全帧和逐秒采集后去重的字幕区域。每批都提供带时码的原文和初稿、相邻语句、全片章节、发布人及视频简介。模型结合画面、语境和领域知识校对。程序核对模型、技能协议、文件读取记录、图片内的校验码和字幕编号。缺图或格式错误会自动重试。无法完成时明确报错并保留已验证的批次。
6. **决定是否修改。** 初稿后的自动替换必须能在原句唯一定位，有时间相符的画面引文，且没有重叠、数字、否定或讲者冲突。证据不足的建议保留初稿并列为待核。跨讲者合并会单独标为待核。知识可以帮助辨别误听，不能凭知识改写讲者观点。自动读图不能保证识别无误，复核阶段没有重新听原声。
7. **发布与校验。** 中文 SRT、Markdown、HTML 和 PDF 使用同一份定稿。单人讲课的正文隐藏重复编号，多人对话保留讲者。短视频自动收紧版式。检查校对覆盖范围、Markdown 正文顺序、图片引用和压缩包完整性。装有 pdftotext 时还会逐条核对 PDF 是否保留了定稿正文，统计页数并检查空页。

## 下载策略与隐私

- 先公开下载视频，再单独尝试字幕，避免遇到受限字幕时重下整段视频。YouTube 专用的 `--youtube-browser` 仅在公开下载失败时尝试指定的浏览器会话。会员站内离线缓存不能直接作为视频文件传入。可直接传入自己已经获得的本地视频。
- 加 `--extra` 可在网页回退前尝试已安装的 BBDown（B 站）和 Lux。常规方式失败时，agy Neon 调用 Ego Lite，先根据页面资料和画面判断是否为多人播客。若命中，跳过网页和内嵌字幕，走本地转写。登录验证、权限限制或只支持站内播放都可能阻止下载。仅处理有权使用的内容。
- 语音识别在本机完成。默认会把字幕、来源文字、可选备注和视频截图交给 agy。网页回退还要提供视频链接。下载索引只保存必要资料，不保存完整的 yt-dlp 响应或浏览器 Cookie。敏感视频请先评估是否适合交给模型。
- `--skip-review` 可跳过图文校对，仍会把文字交给 agy。该次资料包不会混入以前的校对报告。网页下载回退可能涉及浏览器画面。

## 查看结果和断点续跑

打开成品目录下的 PDF，或解压 `图文资料.zip` 后打开 Markdown、HTML。移动 Markdown 或 HTML 时一起复制 `screenshots`。B 站和 YouTube 的正文时间戳链接带秒数，其他平台回到视频来源。

| 文件 | 用途 |
| --- | --- |
| `subtitles/original.srt`、`subtitles/zh.srt` | 原始字幕和最终中文字幕 |
| `review/index.html` | 离线查看来源资料、原句、初稿、采用版本、判定原因和相关截图，可搜索全部原句或筛选待核项 |
| `review/report.json` | 每批读取记录及逐项决定，图版保留在成品目录的 `review/evidence` |
| `metadata.json` | 下载方式、字幕来源、来源资料、人工输入计数、校对状态和成品统计 |
| `analysis.json`、`frames.json` | 文字初稿与逐帧筛选记录，帧记录依次为秒数、原因、差异、是否保留 |
| `图文资料.zip` | 成品文档、引用的截图、两份字幕和本次校对记录，不含视频、转写缓存或全部图版 |

重复执行相同命令会复用视频、转写检查点和输入未变的模型结果。来源文字、字幕、图版或技能变化后重新处理受影响的批次。不要同时运行同一个视频任务。切换到空的输出目录可以重新处理。

### 可选人工修订

这些文件都放在包含成品的单个视频目录，默认无需创建。改后重跑原命令。

- `notes.txt` 提供额外的专名或背景线索。
- `speakers.json` 映射经核实的姓名，例如 `{"说话人1":"讲者甲","说话人2":"讲者乙"}`。发布人不一定是发言人。
- `corrections.json` 以从 0 开始的原字幕编号指定整条修订，例如 `{"0":["说话人1：原文。","说话人1：修订。"]}`。原文有变时停止，防止错位覆盖。人工修订优先于模型建议，之后才替换讲者标签。

## 本机依赖

在项目目录使用现有环境，或单独创建虚拟环境安装 Python 依赖。

```sh
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements.txt
./video2pdf --help
```

Python 3.11+、Pillow、NumPy、FFmpeg 和 ffprobe、已登录并能使用 Neon 的 agy、Pandoc、WeasyPrint、Poppler。URL 下载需要 yt-dlp，网页回退需要 ego-browser。项目自带的技能位于隐藏目录 `.agents/skills/`，复制项目时请保留。运行时无需 Web 服务。

缺字幕时使用本机已有的多说话人转写环境，默认 `V2P_ASR_HOME=/Volumes/macOS/小红书`。该目录需包含 `.asr-venv/bin/python`、`.agents/skills/podcast-transcribe-translate/scripts/podcast.py` 和 `.asr-cache` 下的 `Qwen3-ASR-1.7B-mlx-mixed4bit`、`Qwen3-ForcedAligner-0.6B`、`pyannote-community-1`。模型通过符号链接复用，检查点写入输出根目录的 `转写/播客`。需要能访问 Metal 的 Apple Silicon 环境。仓库没有内置模型和第三方 CLI。

用 `python3 -m unittest -v` 运行测试。测试不需要登录视频平台或消耗模型额度。

下载器资料见 [yt-dlp](https://github.com/yt-dlp/yt-dlp)、[BBDown](https://github.com/nilaoda/BBDown)、[Lux](https://github.com/iawia002/lux) 和 [YouTube Premium 离线播放](https://support.google.com/youtube/answer/11977233?hl=zh-Hans)。

### 多人访谈的身份和归属

当原文含有多个「说话人N」编号时，同一个 video-subtitle-review 技能先读全片原文、简介和代表图版，建立人物与术语表，再分批逐句检查归属，最后通读原文和中文稿复核。姓名需要来源中出现原名和多条发言支持。只确定角色时可显示主持人 A 等，混剪预告和证据不足的声道保留编号。全片复核可以撤销命名。语义判断仍可能有误，不能视作声纹鉴定。

改词和换人分别判断。换人需分批和全片两次同意、有相邻目标声道的原文佐证、没有歧义或人工改稿。只换标签，保留文字和时码。跨人合并、短插话等可在复核页查看。自动结果写入 review/ 下的 speakers.json、assignments.json、glossary.json 和 corrections.json，编号从 0 开始。任务根目录同名人工文件仍优先。使用 --skip-review 时跳过自动人物推断。重跑同一命令可复用相同输入下已经验证的批次。
