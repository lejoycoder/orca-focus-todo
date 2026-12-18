import { assert, test } from 'orca/testing'
import {
  findBotHomeWorkspace,
  isNoWorkspaceError,
  resolveFallbackWorkspace,
  type ListedWorkspace
} from './workspaces.ts'

const sampleWorkspaces: ListedWorkspace[] = [
  { id: 'r1', kind: 'folder', name: 'Shirley', project: null, path: '/remote/.orca/bots/shirley', branch: null, hostId: 'ssh:office' },
  { id: 'w1', kind: 'worktree', name: 'web', project: 'web', path: 'D:\\Codes\\web', branch: 'main', hostId: 'local' },
  { id: 'b-ceo', kind: 'folder', name: 'CEO', project: null, path: 'C:\\Users\\me\\.orca\\bots\\one', branch: null, hostId: null },
  { id: 'b-shirley', kind: 'folder', name: 'shirley-home', project: null, path: 'C:\\Users\\me\\.orca\\bots\\shirley', branch: null, hostId: 'local' },
  { id: 'f-notes', kind: 'folder', name: 'notes', project: 'personal', path: 'D:\\Notes', branch: null, hostId: null }
]

const localBots = [
  { id: 'bot-ceo', name: 'CEO' },
  { id: 'bot-shirley', name: 'Shirley' }
]

test('resolveFallbackWorkspace matches fallbackWorkspace setting by name, project, path suffix or bot name', () => {
  // Case-insensitive match on path basename / bot name.
  assert.equal(
    resolveFallbackWorkspace({ workspaces: sampleWorkspaces, fallbackSetting: 'shirley', lastWorkspaceId: 'w1', bots: localBots })?.id,
    'b-shirley'
  )
  // Tilde path suffix match.
  assert.equal(
    resolveFallbackWorkspace({ workspaces: sampleWorkspaces, fallbackSetting: '~/.orca/bots/shirley', lastWorkspaceId: 'w1', bots: localBots })?.id,
    'b-shirley'
  )
  // Exact workspace name (case-insensitive) skips remote host matches.
  assert.equal(
    resolveFallbackWorkspace({ workspaces: sampleWorkspaces, fallbackSetting: 'ceo', lastWorkspaceId: 'w1', bots: localBots })?.id,
    'b-ceo'
  )
  // Project name match.
  assert.equal(
    resolveFallbackWorkspace({ workspaces: sampleWorkspaces, fallbackSetting: 'PERSONAL', lastWorkspaceId: 'w1', bots: localBots })?.id,
    'f-notes'
  )
})

test('resolveFallbackWorkspace uses last focused workspace when fallbackSetting is empty, then bot home, then first local workspace', () => {
  // Priority 2: remembered last focused workspace (when still listed).
  assert.equal(
    resolveFallbackWorkspace({ workspaces: sampleWorkspaces, fallbackSetting: '', lastWorkspaceId: 'w1', bots: localBots })?.id,
    'w1'
  )
  // Priority 3: when lastWorkspaceId is absent or gone, prefers first local Bot Home folder.
  assert.equal(
    resolveFallbackWorkspace({ workspaces: sampleWorkspaces, fallbackSetting: '', lastWorkspaceId: 'deleted-id', bots: localBots })?.id,
    'b-ceo'
  )
  // Falls back to first local workspace when no Bot Home folder exists.
  const noBots: ListedWorkspace[] = [
    { id: 'r1', kind: 'worktree', name: 'remote', project: 'r', path: '/r', branch: 'main', hostId: 'ssh:box' },
    { id: 'w1', kind: 'worktree', name: 'web', project: 'web', path: 'D:\\Codes\\web', branch: 'main', hostId: 'local' }
  ]
  assert.equal(resolveFallbackWorkspace({ workspaces: noBots, fallbackSetting: '' })?.id, 'w1')
  // Returns undefined when there are no local workspaces at all.
  assert.equal(resolveFallbackWorkspace({ workspaces: [noBots[0]], fallbackSetting: '' }), undefined)
})

test('findBotHomeWorkspace finds local Bot Home folder by display name or .orca/bots path', () => {
  assert.equal(findBotHomeWorkspace(sampleWorkspaces, 'CEO')?.id, 'b-ceo')
  assert.equal(findBotHomeWorkspace(sampleWorkspaces, 'Shirley')?.id, 'b-shirley')
  // Never returns a remote SSH workspace or non-folder worktree.
  assert.equal(findBotHomeWorkspace(sampleWorkspaces, 'web'), undefined)
  assert.equal(findBotHomeWorkspace([sampleWorkspaces[0]], 'Shirley'), undefined)
})

test('isNoWorkspaceError recognises both structured CLI codes and plain messages', () => {
  assert.equal(isNoWorkspaceError(Object.assign(new Error('No active workspace'), { code: 'no_workspace' })), true)
  assert.equal(isNoWorkspaceError(new Error('Command failed: no_workspace')), true)
  assert.equal(isNoWorkspaceError(new Error('Network timeout')), false)
})
