'use client';

import { useSearchParams } from 'next/navigation';
import { FeedbackMessage } from '@/components/feedback/FeedbackMessage';
import { PageLoading } from '@/components/feedback/PageLoading';
import { ApiError, errorMessage } from '../api/github-api.error';
import { useGitHubSession } from '../hooks/use-github-session';
import { WorkspaceConnections } from './WorkspaceConnections';

interface GitHubConnectionsProps {
  installationUrl: string | null;
}

export function GitHubConnections({ installationUrl }: GitHubConnectionsProps) {
  const { session, loading, error, loggingOut, refresh, logout } = useGitHubSession();
  const status = useSearchParams().get('authError');

  const oauthError =
    status === '400'
      ? 'This sign-in attempt is invalid or expired. Start a new GitHub sign-in.'
      : status === '403' || status === '401'
        ? 'GitHub sign-in was denied. You can try again.'
        : status
          ? errorMessage(new ApiError(Number(status)))
          : null;
  const message = error ?? oauthError;

  return (
    <>
      <div className="mb-10 flex flex-wrap items-start justify-between gap-5">
        <div>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">
            FlowPilot / Connections
          </p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Connect GitHub</h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-slate-600">
            Choose which GitHub installations and repository metadata to connect to your workspace.
          </p>
        </div>
        {session && (
          <div className="flex items-center gap-3 text-sm">
            <span>
              Signed in as <strong>{session.user.login}</strong>
            </span>
            <button
              className="button-secondary"
              disabled={loggingOut}
              onClick={() => void logout()}
            >
              {loggingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        )}
      </div>
      {message && (
        <FeedbackMessage variant="error" className="mb-6">
          {message}{' '}
          <button className="underline" onClick={() => void refresh()}>
            Check session
          </button>
        </FeedbackMessage>
      )}
      {loading || loggingOut ? (
        <PageLoading label="Checking your session…" />
      ) : session ? (
        <WorkspaceConnections
          key={`${session.user.id}:${session.workspace.id}:${session.expiresAt}`}
          session={session}
          installationUrl={installationUrl}
        />
      ) : (
        <section className="rounded-xl border border-slate-200 bg-white p-8 sm:p-12">
          <h2 className="text-xl font-semibold">Sign in to your workspace</h2>
          <p className="mt-3 max-w-xl text-sm leading-6 text-slate-600">
            Use GitHub to sign in securely. FlowPilot verifies ownership before connecting an
            installation and keeps GitHub credentials on the server.
          </p>
          <a className="button-primary mt-6 inline-flex" href="/api/auth/github">
            Sign in with GitHub
          </a>
        </section>
      )}
    </>
  );
}
