import * as React from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { presentAppError } from '@/lib/errors/presentation'

export function ProjectNameDialog({
  open,
  onOpenChange,
  mode,
  initialName = '',
  initialPath = '',
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: 'create' | 'rename'
  initialName?: string
  initialPath?: string
  onSubmit: (name: string, path?: string) => Promise<void>
}) {
  if (!open) return null
  return (
    <OpenProjectNameDialog
      onOpenChange={onOpenChange}
      mode={mode}
      initialName={initialName}
      initialPath={initialPath}
      onSubmit={onSubmit}
    />
  )
}

function OpenProjectNameDialog({
  onOpenChange,
  mode,
  initialName,
  initialPath,
  onSubmit,
}: {
  onOpenChange: (open: boolean) => void
  mode: 'create' | 'rename'
  initialName: string
  initialPath: string
  onSubmit: (name: string, path?: string) => Promise<void>
}) {
  const [name, setName] = React.useState(initialName)
  const [directory, setDirectory] = React.useState(initialPath)
  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const inputId = React.useId()
  const pathId = React.useId()

  const valid = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name.trim())
  const validPath = mode === 'rename' || /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(directory.trim())
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid || !validPath || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await onSubmit(name.trim(), mode === 'create' ? directory.trim() : undefined)
      onOpenChange(false)
    } catch (submitError) {
      setError(presentAppError(submitError, 'Could not save this project.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onOpenChange={submitting ? undefined : onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{mode === 'create' ? 'Create project' : 'Rename project'}</DialogTitle>
            <DialogDescription>
              {mode === 'create'
                ? 'Choose a name and an existing directory for this Codex project.'
                : 'Change the name shown for this Codex project.'}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={Boolean(error) || (!valid && name.length > 0)}>
              <FieldLabel htmlFor={inputId}>Project name</FieldLabel>
              <Input
                id={inputId}
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  setError(null)
                }}
                autoFocus
                autoComplete="off"
                aria-invalid={Boolean(error) || (!valid && name.length > 0)}
                disabled={submitting}
              />
              <FieldDescription>
                Use letters, numbers, dots, underscores, or hyphens.
              </FieldDescription>
              <FieldError>{error}</FieldError>
            </Field>
          </FieldGroup>
          {mode === 'create' ? (
            <FieldGroup>
              <Field data-invalid={!validPath && directory.length > 0}>
                <FieldLabel htmlFor={pathId}>Existing directory</FieldLabel>
                <Input
                  id={pathId}
                  value={directory}
                  onChange={(event) => setDirectory(event.target.value)}
                  placeholder="C:\\work\\project"
                  autoComplete="off"
                  aria-invalid={!validPath && directory.length > 0}
                  disabled={submitting}
                />
                <FieldDescription>
                  Enter an absolute path to an existing directory.
                </FieldDescription>
              </Field>
            </FieldGroup>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || !validPath || submitting}>
              {submitting ? <Spinner data-icon="inline-start" /> : null}
              {submitting ? 'Saving...' : mode === 'create' ? 'Create project' : 'Save name'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
