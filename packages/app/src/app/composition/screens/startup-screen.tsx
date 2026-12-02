import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/shared/copy-button'
import { useTheme } from '@/components/shared/theme-provider'
import { highlightCode } from '@/app/chat/content/shiki-highlighter'
import { MockWorkspacePreview } from '@/app/preview/mock/mock-workspace-preview'

type QuickStartStep = {
  title: string
  zhTitle: string
  description: string
  zhDescription: string
  commands: readonly { command: string; label?: string; zhLabel?: string }[]
  note?: string
  zhNote?: string
}

const quickStartSteps: readonly QuickStartStep[] = [
  {
    title: 'Clone and install',
    zhTitle: '克隆并安装依赖',
    description: 'Install Node.js 20.19+ or 22.12+ and pnpm, then run:',
    zhDescription: '先安装 Node.js 20.19+ 或 22.12+ 和 pnpm，再运行以下命令：',
    commands: [
      { command: 'git clone https://github.com/vixinox/codex-web.git' },
      { command: 'cd codex-web' },
      { command: 'pnpm install' },
    ],
  },
  {
    title: 'Start Codex Web',
    zhTitle: '启动 Codex Web',
    description:
      'Start the backend server, which will automatically connect to the default remote service. Follow the terminal instructions to open the link or scan the QR code to log in.',
    zhDescription: '启动后端，会自动连接默认远程服务。按终端指引，打开链接或扫码登录。',
    commands: [{ command: 'pnpm server' }],
  },
  {
    title: 'Add an API key and start Codex',
    zhTitle: '添加 API Key 后启动 Codex',
    description:
      'In Settings → General → Saved credentials, add your provider’s API key, then save and select it.',
    zhDescription: '在 Settings → General → Saved credentials 中添加服务商的 API Key，保存并选中。',
    commands: [],
    note: 'Tasks run with full access on this computer; use a trusted environment.',
    zhNote: '任务会以完整访问权限在这台电脑上运行，请在可信环境中使用。',
  },
] as const

export function StartupScreen() {
  const navigate = useNavigate()
  const isZh = typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language)

  return (
    <div className="relative w-full overflow-x-hidden bg-background">
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] mask-[radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)] bg-size-[24px_24px] opacity-[0.15]" />
      <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-14 px-5 py-10 text-foreground selection:bg-foreground selection:text-background sm:gap-16 sm:px-8 sm:py-14 lg:gap-20 lg:px-12 lg:py-16">
        <div className="relative mt-8 flex flex-col gap-6 pl-0 sm:mt-10 md:pl-8 lg:mt-12">
          <h1 className="split hero-text text-3xl font-medium tracking-tight text-foreground sm:text-4xl lg:text-5xl">
            Codex Web
          </h1>
          <p className="split hero-text max-w-2xl text-lg leading-7 text-muted-foreground sm:text-xl sm:leading-8">
            {isZh
              ? '在浏览器里使用你电脑上的 Codex。'
              : 'Run Codex on your own machine, right from the browser.'}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button
              size="lg"
              className="group rounded-full bg-foreground px-6 font-medium text-background transition-all hover:bg-foreground/90"
              onClick={() => navigate('/')}
            >
              {isZh ? '进入工作台' : 'Open workspace'}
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
        </div>
        <div className="relative flex flex-col gap-14 pl-0 sm:gap-16 md:pl-8 lg:gap-20">
          <section className="quick-start-section relative flex w-full flex-col gap-8">
            <div className="flex flex-col gap-2">
              <h2 className="split quick-start-title text-2xl font-medium tracking-tight text-foreground">
                {isZh ? '开始使用' : 'Get started'}
              </h2>
            </div>
            <div className="relative">
              <div
                className="absolute top-7 bottom-7 left-5 w-px bg-border sm:left-6"
                aria-hidden="true"
              />
              <div className="relative flex flex-col gap-10 sm:gap-12">
                {quickStartSteps.map((step, index) => (
                  <QuickStartStepView key={step.title} step={step} index={index} isZh={isZh} />
                ))}
              </div>
            </div>
            <StartupResources isZh={isZh} />
          </section>
          <section className="workspace-section relative flex w-full flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <h2 className="split workspace-title text-2xl font-medium tracking-tight text-foreground">
                {isZh ? '界面预览' : 'Workspace preview'}
              </h2>
              <p className="split workspace-description max-w-3xl leading-relaxed text-muted-foreground">
                {isZh
                  ? '展开示例对话，查看 Codex 的执行过程。'
                  : 'Expand the example conversation to see Codex at work.'}
              </p>
            </div>
            <MockWorkspacePreview className="workspace-component" isZh={isZh} />
          </section>
        </div>
      </main>
    </div>
  )
}

function StartupResources({ isZh }: { isZh: boolean }) {
  return (
    <div className="flex flex-col items-start gap-2 text-sm">
      <h2 className="font-medium text-foreground">{isZh ? '可选步骤' : 'Optional steps'}</h2>
      <a
        href="https://github.com/vixinox/codex-web/blob/HEAD/docs/remote-access.md"
        target="_blank"
        rel="noopener noreferrer"
        className="text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        {isZh ? '本机访问与自定义部署' : 'Local access and custom deployments'}
      </a>
    </div>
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
      <div className="relative z-10 grid size-10 place-items-center rounded-full border border-border bg-background text-lg font-medium sm:size-12">
        {index + 1}
      </div>
      <div className="flex min-w-0 flex-col gap-4 pt-1.5 sm:pt-2.5">
        <div className="flex flex-col gap-2">
          <h3 className="text-lg leading-7 font-medium tracking-tight text-foreground sm:text-xl">
            {isZh ? step.zhTitle : step.title}
          </h3>
          <p className="max-w-3xl leading-relaxed text-muted-foreground">
            {isZh ? step.zhDescription : step.description}
          </p>
        </div>
        {step.commands.length ? (
          <div className="flex flex-col gap-2">
            {step.commands.map(({ command, label, zhLabel }) => (
              <div key={command} className="flex flex-col gap-1.5">
                {label ? (
                  <p className="text-xs font-medium text-muted-foreground">
                    {isZh ? zhLabel : label}
                  </p>
                ) : null}
                <CommandBlock command={command} isZh={isZh} />
              </div>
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
  const { resolvedVariant } = useTheme()
  const highlightKey = `${resolvedVariant}:${command}`
  const [highlightedCode, setHighlightedCode] = useState<{ key: string; html: string }>()

  useEffect(() => {
    let cancelled = false
    void highlightCode(command, 'bash', resolvedVariant)
      .then((html) => {
        if (!cancelled && html !== undefined) setHighlightedCode({ key: highlightKey, html })
        return undefined
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [command, highlightKey, resolvedVariant])

  return (
    <div className="flex w-full max-w-3xl min-w-0 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 sm:px-4">
      <div
        className="min-w-0 flex-1 scrollbar-none overflow-x-auto font-mono text-sm leading-7 text-foreground [&::-webkit-scrollbar]:hidden [&_pre]:m-0 [&_pre]:bg-transparent [&_pre]:whitespace-pre [&_pre]:text-inherit"
        {...(highlightedCode?.key === highlightKey
          ? {
              // Shiki generates this HTML from the command; it is not user-authored HTML.
              dangerouslySetInnerHTML: { __html: highlightedCode.html },
            }
          : {})}
      >
        {highlightedCode?.key !== highlightKey ? (
          <pre>
            <code>{command}</code>
          </pre>
        ) : null}
      </div>
      <CopyButton
        variant="ghost"
        text={command}
        aria-label={isZh ? `复制命令 ${command}` : `Copy ${command}`}
      />
    </div>
  )
}
