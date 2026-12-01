import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { ArrowRight, Download, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/shared/copy-button'
import { MockWorkspacePreview } from '@/app/preview/mock/mock-workspace-preview'
import { MockSettingsPreview } from '@/app/preview/mock/mock-settings-preview'

type QuickStartStep = {
  title: string
  zhTitle: string
  description: string
  zhDescription: string
  commands: readonly string[]
  note?: string
  zhNote?: string
}

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

type NavigatorWithStandalone = Navigator & { standalone?: boolean }

function isInstallPromptEvent(event: Event): event is InstallPromptEvent {
  return (
    'prompt' in event &&
    typeof event.prompt === 'function' &&
    'userChoice' in event &&
    event.userChoice instanceof Promise
  )
}

const quickStartSteps: readonly QuickStartStep[] = [
  {
    title: 'Prepare the project',
    zhTitle: '准备项目',
    description:
      'Use Node.js 20.19+ or 22.12+, pnpm, and a platform supported by the local SQLite dependency. Clone the project and install dependencies.',
    zhDescription:
      '准备 Node.js 20.19+ 或 22.12+、pnpm，以及本地 SQLite 依赖支持的平台。克隆项目并安装依赖。',
    commands: [
      'git clone https://github.com/vixinox/codex-web.git',
      'cd codex-web',
      'pnpm install',
    ],
    note: 'Local use needs no .env file or manual database setup. Owner initializes its data in .data/codex by default; set CODEX_DATA_ROOT to use another directory.',
    zhNote:
      '本机使用无需配置 .env 或手动建库。Owner 默认在 .data/codex 初始化数据，可通过 CODEX_DATA_ROOT 指定其他目录。',
  },
  {
    title: 'Start Codex Web',
    zhTitle: '启动 Codex Web',
    description:
      'Run the frontend and Owner in two separate terminals on the computer where you want Codex to work.',
    zhDescription: '在准备运行 Codex 任务的电脑上，使用两个独立终端分别启动前端和 Owner。',
    commands: ['pnpm dev', 'pnpm server'],
    note: 'Once Owner is ready, open http://localhost:5173 or http://127.0.0.1:5173 on that same computer to enter the workspace.',
    zhNote:
      'Owner 就绪后，在同一台电脑上打开 http://localhost:5173 或 http://127.0.0.1:5173，进入工作台。',
  },
  {
    title: 'Configure and start Codex',
    zhTitle: '配置并启动 Codex',
    description:
      'On first use, open Settings → General → Saved credentials to add and select your provider credentials. Then start Codex from the sidebar.',
    zhDescription:
      '首次使用时，进入 Settings → General → Saved credentials，添加并选择服务商凭据，再从侧栏启动 Codex。',
    commands: [],
    note: 'Opening the workspace does not start Codex. Tasks run on the Owner computer with full access to its environment; use a workspace you trust.',
    zhNote:
      '进入工作台不会自动启动 Codex。任务以完整访问权限在 Owner 电脑上执行，请使用可信的工作环境。',
  },
] as const

export function StartupScreen() {
  const navigate = useNavigate()
  const isZh = typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language)

  return (
    <div className="relative w-full overflow-x-hidden bg-background">
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] mask-[radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)] bg-size-[24px_24px] opacity-[0.15]" />
      <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-20 px-5 py-10 text-foreground selection:bg-foreground selection:text-background sm:px-8 sm:py-14 lg:px-12 lg:py-16">
        <div className="relative mt-12 space-y-6 pl-0 md:pl-8">
          <h1 className="split hero-text text-3xl font-medium tracking-tight text-foreground sm:text-4xl lg:text-5xl">
            Codex Web
          </h1>
          <p className="split hero-text text-xl leading-relaxed text-muted-foreground">
            {isZh
              ? '在自己的电脑上运行 Owner，通过本机浏览器或已授权的远程设备，使用同一个 Codex 工作台。'
              : 'Run Owner on your own computer and use the same Codex workspace from a local browser or an authorized remote device.'}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button
              size="lg"
              className="group rounded-full bg-foreground px-6 font-medium text-background transition-all hover:bg-foreground/90"
              onClick={() => navigate('/')}
            >
              {isZh ? '开始使用' : 'Get started'}
              <ArrowRight className="ml-1.5 size-4" />
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="rounded-full border-border px-6 font-medium hover:bg-muted/50"
              onClick={() =>
                window.open('https://github.com/vixinox/codex-web', '_blank', 'noopener,noreferrer')
              }
            >
              GitHub
            </Button>
          </div>
          <PwaInstallBanner isZh={isZh} />
        </div>
        <div className="relative flex flex-col gap-20 pl-0 md:pl-8">
          <section className="quick-start-section relative w-full space-y-8">
            <div className="space-y-2">
              <h2 className="split quick-start-title text-2xl font-medium tracking-tight text-foreground">
                {isZh ? '在本机开始使用' : 'Get started locally'}
              </h2>
              <p className="split quick-start-description max-w-3xl leading-relaxed text-muted-foreground">
                {isZh
                  ? '按照步骤准备本地环境，再进入 Codex Web 工作区。'
                  : 'Prepare your local environment, then open the Codex Web workspace.'}
              </p>
            </div>
            <div className="relative">
              <div
                className="absolute top-7 bottom-7 left-5 w-px bg-border sm:left-6"
                aria-hidden="true"
              />
              <div className="relative space-y-12">
                {quickStartSteps.map((step, index) => (
                  <QuickStartStepView key={step.title} step={step} index={index} isZh={isZh} />
                ))}
              </div>
            </div>
          </section>
          <section
            className="relative w-full max-w-3xl space-y-4"
            aria-labelledby="remote-access-title"
          >
            <h2 id="remote-access-title" className="text-2xl font-medium tracking-tight">
              {isZh ? '在其他设备使用' : 'Use another device'}
            </h2>
            <ol className="list-decimal space-y-3 pl-5 leading-relaxed text-muted-foreground">
              <li>
                {isZh
                  ? '先按远程访问指南配置 Owner、Relay 和远程 App。手机上的 localhost 指向手机自身，不能用来连接电脑上的 Owner。'
                  : 'Configure Owner, Relay, and the remote App using the remote access guide. Localhost on your phone refers to the phone itself, not the Owner computer.'}{' '}
                <a
                  href="https://github.com/vixinox/codex-web/blob/HEAD/docs/remote-access.md"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-foreground underline underline-offset-4"
                >
                  {isZh ? '远程访问指南' : 'Remote access guide'}
                </a>
              </li>
              <li>
                {isZh
                  ? '在已登录设备的 Settings → Connection 中生成一次性登录链接，或在运行 Owner 的电脑上执行下方命令。'
                  : 'Create a one-time sign-in link in Settings → Connection on a signed-in device, or run the command below on the computer running Owner.'}
                <div className="mt-3">
                  <CommandBlock command="pnpm manage enrollment issue" isZh={isZh} />
                </div>
              </li>
              <li>
                {isZh
                  ? '在目标浏览器打开链接，完成设备登记。已登记设备之后可恢复会话；需要重新登录时，可使用已配置的 Passkey 或新的登录链接。'
                  : 'Open the link in your target browser to register that device. Registered devices can restore their session; when sign-in is needed again, use a configured Passkey or a new sign-in link.'}
              </li>
            </ol>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {isZh
                ? '远程访问时，任务仍在 Owner 电脑上执行；请保持 Owner 和 Relay 运行。'
                : 'Remote tasks still run on the Owner computer. Keep Owner and Relay running.'}
            </p>
          </section>
          <section className="workspace-section relative w-full space-y-4">
            <div className="space-y-1.5">
              <h2 className="split workspace-title text-2xl font-medium tracking-tight text-foreground">
                {isZh ? '工作区预览' : 'Workspace preview'}
              </h2>
              <p className="split workspace-description max-w-3xl leading-relaxed text-muted-foreground">
                {isZh
                  ? '以下为示例对话，可展开详情查看 Agent 工作过程。侧栏仅作展示，预览不可发送消息，也不代表实际连接或运行状态。'
                  : 'Explore an example conversation and expand its details to see the Agent at work. The sidebar is a static illustration; this preview cannot send messages or show live connection or runtime status.'}
              </p>
            </div>
            <MockWorkspacePreview className="workspace-component" isZh={isZh} />
          </section>
          <section className="settings-section relative w-full space-y-4">
            <div className="space-y-1.5">
              <h2 className="split settings-title text-2xl font-medium tracking-tight text-foreground">
                {isZh ? '外观' : 'Appearance'}
              </h2>
              <p className="split settings-description max-w-3xl leading-relaxed text-muted-foreground">
                {isZh
                  ? '在下方面板中切换外观。主题会应用并保存到当前浏览器，进入工作台后继续使用；设置侧栏仅作展示。'
                  : 'Try the appearance controls below. Theme changes apply to this browser and are saved for your next visit to the workspace. The settings sidebar is a static illustration.'}
              </p>
            </div>
            <MockSettingsPreview className="settings-component" />
          </section>
        </div>
      </main>
    </div>
  )
}

function PwaInstallBanner({ isZh }: { isZh: boolean }) {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null)
  const [isInstalled, setIsInstalled] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [installError, setInstallError] = useState(false)

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as NavigatorWithStandalone).standalone === true

    setIsInstalled(isStandalone)

    const handleBeforeInstallPrompt = (event: Event) => {
      if (!isInstallPromptEvent(event)) return
      event.preventDefault()
      setInstallError(false)
      setInstallPrompt(event)
    }
    const handleAppInstalled = () => {
      setInstallPrompt(null)
      setIsInstalled(true)
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    window.addEventListener('appinstalled', handleAppInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  if (isInstalled) return null

  const handleInstall = async () => {
    if (!installPrompt || installing) return
    const prompt = installPrompt
    setInstallPrompt(null)
    setInstalling(true)
    setInstallError(false)
    try {
      await prompt.prompt()
      await prompt.userChoice
    } catch {
      setInstallError(true)
    } finally {
      setInstalling(false)
    }
  }

  return (
    <section className="mt-8 flex w-fit max-w-4xl flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div className="flex min-w-0 items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-foreground">
          <Smartphone className="size-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-1">
          <h2 className="font-medium text-foreground">
            {isZh ? '连接后添加到主屏幕' : 'Add to your home screen after connecting'}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {isZh
              ? '先通过 Relay 和一次性登录链接连接工作台，再添加快捷入口。添加到主屏幕不会启动 Owner、完成设备配对或提供离线任务。'
              : 'Connect through Relay with a one-time sign-in link first, then add a shortcut. Adding it to your home screen does not start Owner, pair your device, or enable offline tasks.'}
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {installPrompt
              ? isZh
                ? '添加到主屏幕，像应用一样快速打开。'
                : 'Add it to your home screen for quick app-like access.'
              : isZh
                ? '如果浏览器支持，可在菜单中选择“添加到主屏幕”。'
                : 'If your browser supports it, choose “Add to home screen” from its menu.'}
          </p>
          {installError ? (
            <p role="status" className="text-sm text-muted-foreground">
              {isZh
                ? '暂时无法打开安装提示，请使用浏览器菜单添加。'
                : 'The install prompt could not open. Try adding it from your browser menu.'}
            </p>
          ) : null}
        </div>
      </div>
      {installPrompt || installing ? (
        <Button
          type="button"
          className="w-full gap-2 sm:w-auto"
          onClick={handleInstall}
          disabled={installing}
          aria-label={isZh ? '安装 Codex Web 快捷入口' : 'Install Codex Web shortcut'}
        >
          <Download aria-hidden="true" />
          {isZh ? '添加快捷入口' : 'Add shortcut'}
        </Button>
      ) : null}
    </section>
  )
}

function QuickStartStepView({
  step,
  index,
  isZh,
}: {
  step: QuickStartStep
  index: number
  isZh: boolean
}) {
  return (
    <article className="relative grid grid-cols-[2.75rem_minmax(0,1fr)] gap-4 sm:grid-cols-[3rem_minmax(0,1fr)] sm:gap-6">
      <div className="relative z-10 grid size-10 place-items-center rounded-full border border-border bg-background text-sm font-medium sm:size-12">
        {index + 1}
      </div>
      <div className="min-w-0 space-y-4 pt-1 sm:pt-2">
        <h3 className="text-xl font-medium tracking-tight text-foreground sm:text-2xl">
          {isZh ? step.zhTitle : step.title}
        </h3>
        <p className="max-w-3xl leading-relaxed text-muted-foreground">
          {isZh ? step.zhDescription : step.description}
        </p>
        {step.commands.length ? (
          <div className="space-y-2">
            {step.commands.map((command) => (
              <CommandBlock key={command} command={command} isZh={isZh} />
            ))}
          </div>
        ) : null}
        {step.note ? (
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            {isZh ? step.zhNote : step.note}
          </p>
        ) : null}
      </div>
    </article>
  )
}

function CommandBlock({ command, isZh }: { command: string; isZh: boolean }) {
  return (
    <div className="flex w-full max-w-3xl min-w-0 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 sm:px-4">
      <code className="min-w-0 flex-1 scrollbar-none overflow-x-auto font-mono text-sm whitespace-nowrap text-foreground [&::-webkit-scrollbar]:hidden">
        {command}
      </code>
      <CopyButton
        variant="ghost"
        text={command}
        aria-label={isZh ? `复制命令 ${command}` : `Copy ${command}`}
      />
    </div>
  )
}
