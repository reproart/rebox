import NiceModal from '@ebay/nice-modal-react'
import CopilotSettingsModal from '../routes/copilots/-components/CopilotSettingsModal'
import AppStoreRating from './AppStoreRating'
import ArtifactPreview from './ArtifactPreview'
import AttachLink from './AttachLink'
import ClearSessionList from './ClearSessionList'
import ContentViewer from './ContentViewer'
import DrawPicture from './DrawPicture'
import RequestViewer from './RequestViewer'
import EdgeOneDeploySuccess from './EdgeOneDeploySuccess'
import ExportChat from './ExportChat'
import FileParseError from './FileParseError'
import JsonViewer from './JsonViewer'
import MCPToolApproval from './MCPToolApproval'
import MessageEdit from './MessageEdit'
import ModelEdit from './ModelEdit'
import NewKnowledgeBase from './NewKnowledgeBase'
import NotesAccess from './NotesAccess'
import SessionSettings from './SessionSettings'
import ThreadNameEdit from './ThreadNameEdit'
import Welcome from './Welcome'

NiceModal.register('welcome', Welcome)
NiceModal.register('file-parse-error', FileParseError)
NiceModal.register('content-viewer', ContentViewer)
NiceModal.register('session-settings', SessionSettings)
NiceModal.register('app-store-rating', AppStoreRating)
NiceModal.register('artifact-preview', ArtifactPreview)
NiceModal.register('clear-session-list', ClearSessionList)
NiceModal.register('notes-access', NotesAccess)
NiceModal.register('new-knowledge-base', NewKnowledgeBase)
NiceModal.register('export-chat', ExportChat)
NiceModal.register('message-edit', MessageEdit)
NiceModal.register('request-viewer', RequestViewer)
NiceModal.register('json-viewer', JsonViewer)
NiceModal.register('draw-picture', DrawPicture)
NiceModal.register('mcp-tool-approval', MCPToolApproval)
NiceModal.register('attach-link', AttachLink)
NiceModal.register('model-edit', ModelEdit)
NiceModal.register('thread-name-edit', ThreadNameEdit)
NiceModal.register('edgeone-deploy-success', EdgeOneDeploySuccess)
NiceModal.register('copilot-settings', CopilotSettingsModal)
