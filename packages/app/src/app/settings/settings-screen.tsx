import { useState } from 'react'
import { AppearanceSection } from '@/app/settings/appearance-section'
import { ArchivedChats } from '@/app/settings/archived-chats'
import { SettingsPageLayout } from '@/app/settings/settings-page-layout'
import { createConnectionClient } from '@/app/settings/connection/connection-client'
import { ConnectionScreen } from '@/app/settings/connection/connection-screen'
import { getOwnerBridge } from '@/lib/bridge/owner-runtime'

export function SettingsScreen({
  archived = false,
  connection = false,
}: {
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
        <AppearanceSection />
      )}
    </SettingsPageLayout>
  )
}

function OwnerConnectionSection() {
  const [client] = useState(() =>
    createConnectionClient({
      request: (method, params) => getOwnerBridge().request(method, params),
    }),
  )
  return <ConnectionScreen client={client} />
}
