# AgentOS

**中文版本 / Chinese version: [README.md](./README.md)**

![AgentOS 界面预览](images/introduction.png)

AgentOS is a desktop app for personal chats and local projects. Start with a question, then add a folder when you need project files, skills, visual cards, tasks or project memory.

AgentOS runs tasks with a local installation of **Claude Code, Codex, DeepSeek Harness, or Antigravity**. The Electron main process manages streaming, session recovery, permissions and tool calls. AgentOS looks for these tools on startup. Connect one to send messages.

The vision is simple: every project should be able to grow its own Agent operating system. You choose a local folder, and AgentOS helps the Agent understand that folder, remember project context, run Skills, render interactive dashboards, and collaborate with you over time.

## Preview

![Preview 1](images/image1.png)
![Preview 2](images/image2.png)
![Preview 3](images/image3.png)
![Preview 4](images/image4.png)
![Preview 5](images/image5.png)

## Vision

Useful Agents should not live only inside one-off chat sessions.

A useful Agent needs to know which project it is serving. It needs to remember conventions, understand local files, show results as readable and interactive interfaces, and run multiple skills on demand or on a schedule. AgentOS therefore puts the Agent boundary in the place users already understand: the folder.

A folder in AgentOS can gradually accumulate instructions, memory, skills, task cards, data cards, and conversation history. You can use it as a personal Agent workspace, or as a framework for building your own Agent product.

## Branches

This project has three branches with different goals:

| Branch | Purpose | Best for |
| --- | --- | --- |
| `main` | Product branch. More user-friendly product features will land here, and stable builds are published through GitHub Releases. | Users who want to install and use AgentOS directly. |
| `AgentOS-Framework` | Framework branch. This branch keeps the framework structure clearer for developers who want to build their own Agent products on top of AgentOS. | Developers and product builders. |
| `AgentOS-Experimental` | Experimental branch. This branch explores more possibilities around human-agent collaboration, memory, visual interaction, and automation. | People who want to follow early experiments and co-create. |

If you only want to use the app, start with Releases from `main`.  
If you want to build your own product, start from `AgentOS-Framework`.  
If you want to follow unstable explorations, watch `AgentOS-Experimental`.

## What Makes AgentOS Different

### Chat first and add a project when needed

Type a question as soon as you open the app. If a tool needs installation or sign-in, select **Connect AI** or the action next to your draft. AgentOS respects a saved choice. When several tools are available and no default is set, you choose the account to use.

Add a local folder from the sidebar when you want to work with project files, instructions, memory, skills, or task plans. Personal conversations and drafts stay in Personal chat.

### Agent = Chat + Data Visualization + Interactive Content + Memory

In AgentOS, an Agent is more than text replies:

- **Chat**: understand requests, run tasks, and explain process.
- **Data visualization**: render project state, data outputs, task progress, and custom panels through Home Plugins and A2UI cards.
- **Interactive content**: cards can include actions such as refresh, open file, run task, and stop task.
- **Memory**: project instructions, memory files, and daily memory help the Agent understand the project over time.

This is the main difference between AgentOS and a normal chat app: AgentOS is designed around Agents living inside projects for the long run.

## Current Features

### Multi-Agent, Multi-Project, Multi-Session

- Add multiple local project folders as independent Agent workspaces.
- Create multiple conversation threads under each project.
- Pin, archive, sort, and persist threads.
- Resume conversations using saved session IDs. History stays available when a tool is missing or disabled.
- Organize conversations and project Skills in the sidebar.

### Scheduled and Repeated Skill Orchestration

- Discover project Skills from `.agents/skills/`, `.claude/skills/`, and compatible folders.
- Run project Skills directly from the sidebar.
- Create task cards that run either the current `AGENT.md` or an ordered set of Skills.
- Repeat a task up to 100 times.
- Schedule tasks by time and interval: 1h, 2h, 3h, 6h, 12h, or 1d.
- Mirror task runs into dedicated conversation threads, with stop support.

Current scheduling requires the Electron process to stay alive. It is not a system-level background daemon yet.

### Visual and Interactive Content

- Project home supports a Home Plugin card system.
- Supports data cards and task cards.
- Cards render A2UI v0.9 output.
- Supports small, medium, and large card sizes.
- Supports card sorting, resizing, refresh, and single-card editing.
- Card actions can open files, refresh content, run tasks, or stop tasks.

### Agent Mode Scaffolding

- Generate or repair `CLAUDE.md`, `AGENT.md`, `SOUL.md`, `MEMORY.md`, and `memory/`.
- Enable TODO mode and manage `TODO.md`.
- Edit project-level USER and IDENTITY content in settings.
- Inject Agent Mode context into the Agent runtime.

### Local File Context

- Pick a local project directory.
- Browse, expand, refresh, and preview the project file tree.
- Preview Markdown, JSON, text, and images.
- Use `@` in the composer to search and mention project files, folders, or sub-agents.
- Attach text and image files to chat. Image availability depends on the selected model configuration.

### Slash Commands, Skills, and Sub-Agents

- Use `/` to open built-in commands, project Skills, and project Commands.
- Supports global and project-level context from `.claude`, `.agent`, `.agents`, and `.cursor`.
- Reads `AGENT.md` and `AGENTS.md` as project instructions.
- Discovers sub-agent definitions and exposes them through `@` mention.

### Visible Agent Runtime

- The transcript shows model responses, tool calls, thinking, activity status, and elapsed time.
- Permission modes include Plan, Auto, Default, Accept Edits, and Bypass Permissions.
- Interactive prompts appear when the Agent needs user confirmation or additional input.
- File diffs can be reviewed and reverted.

### Model Settings and Desktop Experience

- Detect, install, enable and update local tools in Settings. Updates wait for that tool’s active AgentOS tasks. Custom installations keep their original update channel.
- Use a compatible API account across Claude Code, Codex and DeepSeek Harness. Antigravity uses its own account and models.
- Configure API Key, Base URL, model, and model-tier mappings in settings.
- Switch the active chat model from the composer.
- Chinese and English UI, with Chinese as the default.
- macOS hidden titlebar, sidebar vibrancy, tray menu, close-to-tray, and open-at-login preferences.
- In-app update checks, downloads, and installation through GitHub Releases.

## Download and Install

### For Users

1. Open [AgentOS Releases](https://github.com/xue160709/AgentOS/releases).
2. Download the installer for your platform:
   - macOS: `AgentOS-Mac-x.y.z-Installer.dmg`
   - Windows: `AgentOS-Windows-x.y.z-Setup.exe`
   - Linux: `AgentOS-Linux-x.y.z.AppImage`, if provided by the current Release
3. Install and launch AgentOS.
4. Type a question in a personal chat. If you have no saved preference and only one enabled tool has a confirmed sign-in, AgentOS preselects it. If you see several choices, pick the model you want to use.
5. If you cannot send yet, use **Connect AI** or the suggested action in the composer. Select your account to install a tool, sign in or add a compatible API account. Review your draft and send it when ready. Add a folder from the sidebar when you need project files.

You can open the desktop app without Node.js, npm or Git. If a tool needs its own runtime, AgentOS prepares it after you approve the installation. Startup checks do not send a prompt. To check for a reply, choose **Test connection** in the model menu. After you confirm, AgentOS sends one short, fixed message. It may use your quota. The test leaves out your draft, chat history and project files.

### Gemini Live voice calls

Save a personal [Google AI Studio API key](https://aistudio.google.com/apikey) in Settings → General → Live voice · Gemini Live. AgentOS encrypts it on this device and uses it across projects. Open the command window with your shortcut (default `⌥ Space`), choose Gemini Live and start a call. The window can take you straight to the key field on first use.

Calls send microphone audio and typed messages to Google and may incur API charges. Collapse the window to keep talking or mute the microphone. Hiding or closing the window ends the call. Local dictation works without a key.

Project access is off by default. Enable it for one call to ask about task status or send work to the selected Agent. The window asks for confirmation before actions and before sharing excerpts. Submitted tasks keep running after you hang up.

### For Developers

For framework development, start from `AgentOS-Framework`:

```bash
git clone https://github.com/xue160709/AgentOS.git
cd AgentOS
git checkout AgentOS-Framework
npm install
npm run dev
```

For the product branch:

```bash
git checkout main
npm install
npm run dev
```

For the experimental branch:

```bash
git checkout AgentOS-Experimental
npm install
npm run dev
```

## Development

### Requirements

- Node.js 22+ for the build and OmniUI directory checks
- npm

### Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite + Electron development mode |
| `npm run typecheck` | Run TypeScript type checking |
| `npm run test:electron` | Run Electron tests |
| `npm run test:home-plugin` | Validate Home Plugin structure |
| `npm run build:local` | Build local installers without publishing |
| `npm run test:omni` | Check voice commands, confirmations, interface discovery and ASAR loading |
| `npm run verify:omni-discovery` | Replay simulated transcripts in isolated background windows after a build |
| `npm run verify:omni-coverage` | After building both fixtures, [verify navigation, selection, confirmation and business effects](scripts/omni/README.md) offscreen |
| `npm run build` | Build and package with electron-builder |
| `npm run release` | Build and publish to GitHub Releases |

### Model Environment Variables

For development, copy `.env.example`:

```bash
cp .env.example .env.local
```

Common variables:

| Variable | Description |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude API key |
| `ANTHROPIC_BASE_URL` | Anthropic-compatible API base URL |
| `ANTHROPIC_MODEL` | Default model |
| `ANTHROPIC_DEFAULT_HAIKU_MODEL` | Haiku-tier model |
| `ANTHROPIC_DEFAULT_SONNET_MODEL` | Sonnet-tier model |
| `ANTHROPIC_DEFAULT_OPUS_MODEL` | Opus-tier model |
| `ANTHROPIC_AUTH_TOKEN` | Optional auth token |

Environment variables configure the model service. Claude Code requires a local installation that supports the current CLI options. If prompted, update it or choose a newer executable in Advanced settings. AgentOS does not bundle the Claude Code executable.

## Project Convention

AgentOS reads and generates project context around the selected folder. A typical project may look like this:

```text
your-project/
├── CLAUDE.md                 # Claude-native entry pointing to AgentOS context
├── AGENT.md                  # Project Agent instructions
├── SOUL.md                   # Project vision, values, and long-term identity
├── MEMORY.md                 # Project-level memory
├── TODO.md                   # TODO mode task file
├── memory/                   # Daily memory
├── .agents/
│   ├── skills/               # Project Skills
│   ├── agents/               # Project sub-agents
│   └── home-plugins/         # Project home cards
├── .claude/                  # Optional Claude-native context
└── .cursor/                  # Optional Cursor rules or compatible context
```

`.agents/home-plugins/` powers the project home card system. Each card can read project files, generate A2UI output, and render as a data card or task card in AgentOS.

## Tech Stack

- Electron
- React
- TypeScript
- Vite
- Local CLI adapters and Electron process messaging
- A2UI
- electron-builder
- marked + DOMPurify

## Future Direction

### Product branch

- Automatically generate Skills and Agents.
- Preload more model provider data.

### Framework branch

- Integrate a memory module.
- Strengthen the link between Chat and data cards.
- Let the system optimize Skills on its own.

### Experimental branch

- Rebuild all UI components to support intent understanding.

## Author

- **Author**: xuezhirong
- **Email**: [xue160709@gmail.com](mailto:xue160709@gmail.com)
- **GitHub**: [@xue160709](https://github.com/xue160709)
- **WeChat**: xuezhirong233

## Contact

For discussion, feedback, or co-creation, reach out via the author details above, or add WeChat: **xuezhirong233**.

## Acknowledgements

- Thanks to Anthropic for providing the Claude Code binary. Without it, it would be much harder to bring the local Agent runtime into a desktop workspace like this.
- Thanks to 歸藏 for sharing the interactive UI approach inside chat, [https://x.com/op7418/status/2033113845120807170](https://x.com/op7418/status/2033113845120807170). Without that, it would be much harder to make the in-chat interaction feel this smooth.
- Thanks to OpenClaw for inspiring `SOUL.md`, `USER.md`, and `Identify.md`, [https://openclaw.ai/](https://openclaw.ai/). Without that, it would be much harder to shape the project identity, user model, and boundaries so clearly.
- Thanks to the Codex app for offering so much reference and inspiration on UI framework design, which helped shape the shell layout, hierarchy, and interactions more naturally.

## License

[MIT](LICENSE)
