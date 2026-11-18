'use client';

import type { GitHubInstallationDto } from '@flowpilot/contracts/github';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { FeedbackMessage } from '@/components/feedback/FeedbackMessage';
import { useGitHubRepositories } from '../hooks/use-github-repositories';
import { RepositoryList } from './RepositoryList';

interface RepositoryPanelProps {
  session: AuthSessionDto;
  installation: GitHubInstallationDto;
}

export function RepositoryPanel({ session, installation }: RepositoryPanelProps) {
  const {
    repositories,
    loading,
    syncing,
    error,
    notice,
    page,
    hasNextPage,
    nextPage,
    previousPage,
    synchronize,
    retry,
  } = useGitHubRepositories(session, installation.id);

  return (
    <section
      aria-label={`Repositories for ${installation.accountLogin}`}
      className="mt-5 border-t border-slate-200 pt-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold">Repositories</h3>
        <button className="button-secondary" disabled={syncing} onClick={() => void synchronize()}>
          {syncing ? 'Synchronizing…' : 'Synchronize repositories'}
        </button>
      </div>
      {error && (
        <FeedbackMessage variant="error" className="mt-3">
          {error}{' '}
          <button className="underline" disabled={syncing} onClick={() => void retry()}>
            Retry listing
          </button>
        </FeedbackMessage>
      )}
      {notice && (
        <FeedbackMessage variant="success" className="mt-3">
          {notice}
        </FeedbackMessage>
      )}
      {loading ? (
        <p role="status" className="mt-4 text-sm text-slate-500">
          Loading repositories…
        </p>
      ) : (
        <>
          {repositories.length === 0 && !error && page === 0 && (
            <p className="mt-4 text-sm text-slate-500">
              No repositories in the local snapshot. Synchronize to fetch the App’s current
              repository selection.
            </p>
          )}
          {repositories.length === 0 && !error && page > 0 && (
            <p className="mt-4 text-sm text-slate-500">
              No repositories on this page. Go back or synchronize to refresh the snapshot.
            </p>
          )}
          <RepositoryList repositories={repositories} />
          {(page > 0 || hasNextPage) && (
            <nav
              aria-label="Repository pages"
              className="mt-4 flex items-center justify-between gap-3 text-sm"
            >
              <button
                className="button-secondary"
                disabled={page === 0 || syncing}
                onClick={previousPage}
              >
                Previous
              </button>
              <span aria-live="polite">Page {page + 1}</span>
              <button
                className="button-secondary"
                disabled={!hasNextPage || syncing}
                onClick={nextPage}
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
