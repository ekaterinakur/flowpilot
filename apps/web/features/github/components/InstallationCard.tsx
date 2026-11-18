'use client';

import { useState } from 'react';
import type { GitHubInstallationDto } from '@flowpilot/contracts/github';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { RepositoryPanel } from './RepositoryPanel';

interface InstallationCardProps {
  session: AuthSessionDto;
  installation: GitHubInstallationDto;
  pending: boolean;
  onDisconnect: (installation: GitHubInstallationDto) => Promise<void>;
}

export function InstallationCard({
  session,
  installation,
  pending,
  onDisconnect,
}: InstallationCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [opened, setOpened] = useState(false);
  const lastSyncedAt = installation.lastSyncedAt;

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-all text-lg font-semibold">{installation.accountLogin}</h3>
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${installation.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}
            >
              {installation.status === 'ACTIVE'
                ? 'Active'
                : installation.status === 'SUSPENDED'
                  ? 'Suspended'
                  : 'Revoked'}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {installation.accountType === 'USER' ? 'Personal account' : 'Organization'} ·{' '}
            {installation.repositorySelection === 'ALL'
              ? 'All repositories'
              : 'Selected repositories'}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            {lastSyncedAt ? (
              <>
                Last synchronized{' '}
                <time dateTime={lastSyncedAt}>{new Date(lastSyncedAt).toLocaleString()}</time>
              </>
            ) : (
              'Not synchronized yet'
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {installation.status === 'ACTIVE' && (
            <button
              className="button-secondary"
              aria-expanded={expanded}
              aria-controls={`repositories-${installation.id}`}
              onClick={() => {
                setOpened(true);
                setExpanded((value) => !value);
              }}
            >
              {expanded ? 'Hide repositories' : 'View repositories'}
            </button>
          )}
          <button
            className="button-danger"
            disabled={pending}
            aria-label={`Disconnect ${installation.accountLogin}`}
            onClick={() => {
              if (
                window.confirm(
                  `Disconnect ${installation.accountLogin} from FlowPilot? This removes its local repository snapshot. The GitHub App will remain installed.`,
                )
              )
                void onDisconnect(installation);
            }}
          >
            Disconnect
          </button>
        </div>
      </div>
      {installation.status !== 'ACTIVE' && (
        <p className="mt-4 text-sm text-amber-900">
          Repository access is unavailable. Restore GitHub access, then discover and reconnect this
          installation, or disconnect it locally.
        </p>
      )}
      <div id={`repositories-${installation.id}`} hidden={!expanded}>
        {opened && installation.status === 'ACTIVE' && (
          <RepositoryPanel session={session} installation={installation} />
        )}
      </div>
    </article>
  );
}
