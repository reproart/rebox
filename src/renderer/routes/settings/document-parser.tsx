import { createFileRoute } from '@tanstack/react-router'
import { ChatSettings } from './chat'

// it was a page of its own; now an address for the message about a file that could not be read
export const Route = createFileRoute('/settings/document-parser')({
  component: RouteComponent,
})

export function RouteComponent() {
  return <ChatSettings toFiles />
}
