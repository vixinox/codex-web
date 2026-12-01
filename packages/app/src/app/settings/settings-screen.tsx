import { useState } from 'react'
import { AppearanceSection } from '@/app/settings/appearance-section'
import { CredentialPanel } from '@/app/settings/credential/credential-panel'
import { useSettingsController } from '@/app/settings/credential/use-settings-controller'
import { ArchivedChats } from '@/app/settings/archived-chats'
import { SettingsPageLayout } from '@/app/settings/settings-page-layout'
import { createConnectionClient } from '@/app/settings/connection/connection-client'
import { ConnectionScreen } from '@/app/settings/connection/connection-screen'
import type { CodexRuntimeController } from '@/app/workspace/runtime/use-codex-runtime-controller'
import { getOwnerBridge } from '@/lib/bridge/owner-runtime'
import { ownerTargetKind } from '@/lib/owner-ws/target'

export function SettingsScreen({
  runtime,
  archived = false,
  connection = false,
}: {
  runtime?: CodexRuntimeController
  archived?: boolean
  connection?: boolean
}) {
  return (
    <SettingsPageLayout resetKey={connection ? 'connection' : archived ? 'archived' : 'general'}>
      {connection ? (
        <OwnerConnectionSection />
      ) : archived ? (
        <ArchivedChats />
      ) : (
        <>
          <AppearanceSection />
          {runtime ? <OwnerCredentialSection runtime={runtime} /> : null}
        </>
      )}
    </SettingsPageLayout>
  )
}

function OwnerConnectionSection() {
  const [client] = useState(() =>
    createConnectionClient({
      request: (method, params) => getOwnerBridge().request(method, params),
      requirePasskeyStepUp: ownerTargetKind(window.location.origin) === 'remote',
    }),
  )
  return <ConnectionScreen client={client} />
}

function OwnerCredentialSection({ runtime }: { runtime: CodexRuntimeController }) {
  const controller = useSettingsController(runtime)
  return <CredentialPanel controller={controller} />
}
