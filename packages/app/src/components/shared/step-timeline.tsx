import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function StepTimeline({ className, ...props }: ComponentProps<'ol'>) {
  return (
    <ol
      className={cn(
        'relative flex list-none flex-col gap-10 before:absolute before:top-7 before:bottom-7 before:left-5 before:w-px before:bg-border sm:gap-12 sm:before:left-6',
        className,
      )}
      {...props}
    />
  )
}

type StepTimelineItemProps = Omit<ComponentProps<'li'>, 'title'> & {
  step: number
  title: ReactNode
  description?: ReactNode
}

export function StepTimelineItem({
  step,
  title,
  description,
  children,
  className,
  ...props
}: StepTimelineItemProps) {
  return (
    <li
      className={cn(
        'relative grid grid-cols-[2.75rem_minmax(0,1fr)] gap-4 sm:grid-cols-[3rem_minmax(0,1fr)] sm:gap-6',
        className,
      )}
      {...props}
    >
      <div
        aria-hidden="true"
        className="relative z-10 grid size-10 place-items-center rounded-full border border-border bg-background text-lg font-medium sm:size-12"
      >
        {step}
      </div>
      <div className="flex min-w-0 flex-col gap-4 pt-1.5 sm:pt-2.5">
        <div className="flex flex-col gap-2">
          <h3 className="text-lg leading-7 font-medium tracking-tight text-foreground sm:text-xl">
            {title}
          </h3>
          {description ? (
            <p className="max-w-3xl leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {children}
      </div>
    </li>
  )
}
