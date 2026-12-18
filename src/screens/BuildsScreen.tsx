import { useEffect, useRef, useState } from 'react'
import { buildListTitle, overrideSummary, parseGitlabProject } from '@/build/config'
import { loadGitlabReleases, type GitlabRelease } from '@/build/gitlab'
import { useSession } from '@/build/session'
import type { DraftEntry } from '@/build/model'
import { AppIcon } from '@/ui/indicators'
import { Icon } from '@/ui/icons'
import { Scaffold, SectionHeader, TopAppBar } from '@/ui/layout'
import { useNavigation } from '@/ui/navigation'
import { Badge, BottomSheet, Button, Card, ListItem, Switch, TextField, useSnackbar } from '@/ui/primitives'

export function BuildsScreen() {
  const session = useSession()
  const { openApp } = useNavigation()
  const { show } = useSnackbar()
  const [confirm, setConfirm] = useState(false)
  const [pushing, setPushing] = useState(false)
  const pushingRef = useRef(false)
  const [force, setForce] = useState(false)
  const [manual, setManual] = useState<DraftEntry | null>(null)
  const [version, setVersion] = useState('')
  const [replace, setReplace] = useState(true)
  const [releases, setReleases] = useState<GitlabRelease[] | null>(null)
  const [releasePage, setReleasePage] = useState<string | null>(null)
  const changes = session.plannedChanges()
  const listTitle = buildListTitle({
    hasSnapshot: session.snapshot != null,
    draftCount: session.draft.length,
    changeCount: changes.length,
  })
  const hasPendingChanges = listTitle === 'Draft'
  const project = session.snapshot ? parseGitlabProject(session.snapshot.workflowYml) : null

  useEffect(() => {
    setManual(session.draft[0] ?? null)
  }, [session.draft])

  const push = async () => {
    // The commit takes a few seconds and the button does not change until React
    // paints, so a second tap in that gap has to be ignored here.
    if (pushingRef.current) return
    pushingRef.current = true
    setPushing(true)
    try {
      await session.push('Update auto-build configuration')
      setConfirm(false)
      show({ message: 'Pushed to the default branch.' })
    } catch (error) {
      show({ message: error instanceof Error ? error.message : 'The commit failed.' })
    } finally {
      pushingRef.current = false
      setPushing(false)
    }
  }

  const loadReleases = async () => {
    if (!project) {
      show({ message: 'patch.yml does not name a GitLab project.' })
      return
    }
    try {
      const token = await session.gitlabToken()
      const listing = await loadGitlabReleases(project.id, project.path, token)
      setReleases(listing.releases)
      setReleasePage(listing.pageUrl)
    } catch (error) {
      show({ message: error instanceof Error ? error.message : 'Could not load releases.' })
    }
  }

  return (
    <Scaffold appBar={<TopAppBar title="Builds" subtitle={session.repo ?? 'No repository'} />}>
      {session.error && <p className="md-body-medium px-4 pt-4 text-error">{session.error}</p>}
      {session.busy && <p className="md-body-medium px-4 pt-4 text-on-surface-variant">{session.busy}</p>}

      <SectionHeader>{listTitle}</SectionHeader>
      {session.draft.length === 0 ? (
        <p className="md-body-medium px-4 text-on-surface-variant">
          {hasPendingChanges
            ? 'Nothing is in this draft. Push to update the auto build.'
            : 'No apps are in the auto build. Open an app and add it.'}
        </p>
      ) : (
        <Card variant="outlined" className="mx-4 overflow-hidden p-0">
          {session.draft.map((entry) => (
            <ListItem
              key={`${entry.packageName}:${entry.appName}:${entry.sourceName}`}
              leading={
                <AppIcon packageName={entry.packageName} label={entry.displayName} size={40} clip />
              }
              headline={entry.displayName}
              supporting={`${entry.appName} · ${entry.sourceName} · ${entry.arches.join(', ')} · ${overrideSummary(entry.overrides)}`}
              trailing={<Icon name="chevron-right" size={20} className="flex-none text-on-surface-variant" />}
              onClick={() => openApp(entry.packageName || entry.appName)}
            />
          ))}
        </Card>
      )}
      <div className="mx-4 mt-3">
        <Button
          fullWidth
          icon="send"
          loading={pushing}
          disabled={!session.repo || changes.length === 0 || Boolean(session.busy) || pushing}
          onClick={() => setConfirm(true)}
        >
          {pushing ? 'Pushing…' : 'Push configuration'}
        </Button>
        <p className="md-body-small mt-2 text-on-surface-variant">
          {!session.repo
            ? 'Sign in and choose a repository before this can be pushed.'
            : changes.length === 0
              ? 'Nothing to push.'
              : `${changes.length} file${changes.length === 1 ? '' : 's'} will change on ${session.snapshot?.branch ?? 'the default branch'}.`}
        </p>
      </div>

      <SectionHeader>Actions</SectionHeader>
      <Card variant="outlined" className="mx-4 overflow-hidden p-0">
        {(session.snapshot?.workflows.length ?? 0) === 0 && (
          <ListItem headline="No workflows" supporting="Choose a repository to load its GitHub Actions." />
        )}
        {(session.snapshot?.workflows ?? []).map((workflow) => (
          <ListItem
            key={workflow.id}
            headline={workflow.name}
            supporting={workflow.path}
            trailing={
              <Switch
                checked={workflow.state === 'active'}
                label={workflow.name}
                onCheckedChange={(enabled) => void session.enableWorkflow(workflow.id, enabled)}
              />
            }
          />
        ))}
      </Card>
      <div className="mx-4 mt-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <p className="md-body-medium text-on-surface">Force a full rebuild</p>
          <Switch checked={force} label="Force a full rebuild" onCheckedChange={setForce} />
        </div>
        <Button
          variant="tonal"
          icon="refresh"
          disabled={!session.repo || Boolean(session.busy)}
          onClick={() =>
            void session.runWorkflow('patch.yml', { force_full_rebuild: force ? 'true' : 'false' }).then(
              () => show({ message: 'Daily build queued.' }),
              (error: unknown) => show({ message: error instanceof Error ? error.message : 'Could not start the daily build.' }),
            )
          }
        >
          Run daily build
        </Button>
      </div>

      {session.draft.length > 0 && manual && (
        <Card variant="outlined" className="mx-4 mt-3 p-3">
          <p className="md-title-small mb-2 text-on-surface">Build one app</p>
          <div className="mb-2 flex flex-wrap gap-2">
            {session.draft.map((entry) => (
              <Button
                key={`${entry.packageName}:${entry.appName}:${entry.sourceName}`}
                variant={manual.packageName === entry.packageName && manual.appName === entry.appName ? 'filled' : 'outlined'}
                className="px-4"
                onClick={() => setManual(entry)}
              >
                <AppIcon packageName={entry.packageName} label={entry.displayName} size={20} clip />
                {entry.displayName}
              </Button>
            ))}
          </div>
          <TextField label="Version" value={version} onChange={(event) => setVersion(event.target.value)} helper="Leave empty for the latest download." />
          <div className="mt-3 flex items-center justify-between">
            <p className="md-body-medium">Replace the release asset</p>
            <Switch checked={replace} label="Replace the release asset" onCheckedChange={setReplace} />
          </div>
          <Button
            className="mt-3"
            icon="send"
            disabled={!session.repo || Boolean(session.busy)}
            onClick={() =>
              void session
                .runWorkflow('manual-patch.yml', {
                  app_name: manual.appName,
                  source: manual.sourceName,
                  version,
                  architecture: manual.arches[0] ?? 'arm64-v8a',
                  replace_in_release: replace ? 'true' : 'false',
                })
                .then(
                  () => show({ message: `Queued ${manual.displayName}.` }),
                  (error: unknown) => show({ message: error instanceof Error ? error.message : 'Could not start the manual build.' }),
                )
            }
          >
            Run manual build
          </Button>
        </Card>
      )}

      <SectionHeader>Recent runs</SectionHeader>
      <Card variant="outlined" className="mx-4 overflow-hidden p-0">
        {(session.snapshot?.runs ?? []).slice(0, 8).map((run) => (
          <ListItem
            key={run.id}
            headline={run.name}
            supporting={`${run.status}${run.conclusion ? ` · ${run.conclusion}` : ''} · ${run.event}`}
            onClick={() => window.open(run.htmlUrl, '_blank', 'noopener')}
          />
        ))}
        {(session.snapshot?.runs.length ?? 0) === 0 && <ListItem headline="No runs yet" />}
      </Card>

      <SectionHeader>Releases</SectionHeader>
      <div className="mx-4">
        <p className="md-body-small mb-2 text-on-surface-variant">
          {project ? `GitLab project ${project.id}${project.path ? ` (${project.path})` : ''}. ` : 'No GitLab project id in the workflows. '}
          Set the release project in Settings.
        </p>
        <Button variant="tonal" icon="download" onClick={() => void loadReleases()} disabled={!project}>
          Load releases
        </Button>
        {releasePage && (
          <Button className="ml-2" variant="outlined" icon="open-in-new" onClick={() => window.open(releasePage, '_blank', 'noopener')}>
            Open page
          </Button>
        )}
        {releases && (
          <div className="mt-3 flex flex-col gap-2">
            {releases.map((release) => (
              <Card key={release.tag || release.name} variant="outlined" className="p-3">
                <p className="md-title-small">{release.name}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {release.assets.map((asset) => (
                    <Badge key={asset.url} tone="neutral">
                      <a href={asset.url} target="_blank" rel="noreferrer">
                        {asset.name}
                      </a>
                    </Badge>
                  ))}
                  {release.assets.length === 0 && <span className="md-body-small text-on-surface-variant">No assets</span>}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      <BottomSheet open={confirm} locked={pushing} onClose={() => setConfirm(false)} title="Push configuration">
        <div className="px-6 pb-6">
          <p className="md-body-medium text-on-surface-variant">
            {pushing
              ? `Pushing one commit to ${session.snapshot?.branch ?? 'the default branch'} of ${session.repo}.`
              : `One commit on ${session.snapshot?.branch ?? 'the default branch'} of ${session.repo}.`}
          </p>
          <ul className="md-body-small mt-3 list-disc pl-5 text-on-surface">
            {changes.map((change) => (
              <li key={change.path}>{change.content == null ? `Delete ${change.path}` : change.path}</li>
            ))}
          </ul>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="text" disabled={pushing} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button icon="send" loading={pushing} onClick={() => void push()}>
              {pushing ? 'Pushing…' : 'Push'}
            </Button>
          </div>
        </div>
      </BottomSheet>
      <div className="h-6" />
    </Scaffold>
  )
}
