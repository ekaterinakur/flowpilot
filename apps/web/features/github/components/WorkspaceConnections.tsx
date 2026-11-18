'use client';

import { FeedbackMessage } from '@/components/feedback/FeedbackMessage';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { useGitHubConnections } from '../hooks/use-github-connections';
import { InstallationCard } from './InstallationCard';
import { InstallationDiscovery } from './InstallationDiscovery';

interface WorkspaceConnectionsProps {
  session: AuthSessionDto;
  installationUrl: string | null;
}

export function WorkspaceConnections({ session, installationUrl }: WorkspaceConnectionsProps) {
  const connections = useGitHubConnections(session);
  const { installations, discovered, loading, loaded, pending, error, notice } = connections;
  const eligible = discovered?.filter(
    (candidate) =>
      !installations.some(
        (value) =>
          value.githubInstallationId === candidate.githubInstallationId &&
          value.status === 'ACTIVE',
      ),
  );

  return (
    <div className="space-y-8">
      {error && <FeedbackMessage variant="error">{error}</FeedbackMessage>}
      {notice && <FeedbackMessage variant="success">{notice}</FeedbackMessage>}
      <section aria-labelledby="connected-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="connected-heading" className="text-xl font-semibold">
            Connected installations
          </h2>
          <button
            className="button-secondary"
            disabled={loading || !!pending}
            onClick={() => void connections.refresh()}
          >
            Refresh connections
          </button>
        </div>
        {loading && (
          <p role="status" className="text-sm text-slate-500">
            Loading connections…
          </p>
        )}
        {!loaded ? (
          !loading && (
            <p className="text-sm text-slate-500">
              Connections could not be loaded. Refresh to try again.
            </p>
          )
        ) : installations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <h3 className="font-medium">No GitHub installations connected</h3>
            <p className="mt-2 text-sm text-slate-500">
              Discover an existing installation or install the FlowPilot App below.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {installations.map((installation) => (
              <InstallationCard
                key={installation.id}
                session={session}
                installation={installation}
                pending={!!pending || loading}
                onDisconnect={connections.disconnect}
              />
            ))}
          </div>
        )}
      </section>
      <InstallationDiscovery
        installationUrl={installationUrl}
        installations={eligible ?? null}
        pending={pending}
        disabled={!!pending || loading}
        discoveryDisabled={!!pending || loading || !loaded}
        onDiscover={connections.discover}
        onConnect={connections.connect}
      />
    </div>
  );
}
