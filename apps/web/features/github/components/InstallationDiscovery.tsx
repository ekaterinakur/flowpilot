import type { DiscoveredGitHubInstallation } from '@flowpilot/contracts/github';

interface InstallationDiscoveryProps {
  installationUrl: string | null;
  installations: readonly DiscoveredGitHubInstallation[] | null;
  pending: string | null;
  disabled: boolean;
  discoveryDisabled: boolean;
  onDiscover: () => Promise<void>;
  onConnect: (githubInstallationId: string) => Promise<void>;
}

export function InstallationDiscovery({
  installationUrl,
  installations,
  pending,
  disabled,
  discoveryDisabled,
  onDiscover,
  onConnect,
}: InstallationDiscoveryProps) {
  return (
    <section
      aria-labelledby="discover-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <h2 id="discover-heading" className="text-xl font-semibold">
        Add a GitHub connection
      </h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
        Connect your personal installation or an organization where GitHub verifies you as an owner.
        Installation access alone does not grant permission to connect it.
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <button
          className="button-primary"
          disabled={discoveryDisabled}
          onClick={() => void onDiscover()}
        >
          {pending === 'discover' ? 'Discovering…' : 'Discover installations'}
        </button>
        {installationUrl && (
          <a
            className="button-secondary"
            href={installationUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Install GitHub App <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>
      {!installationUrl && (
        <p className="mt-3 text-sm text-slate-500">
          The App installation link has not been configured. Existing installations can still be
          discovered.
        </p>
      )}
      <p className="mt-3 text-xs text-slate-500">
        After installing on GitHub, return here and choose Discover installations. Installation
        callback parameters never establish ownership.
      </p>
      {installations &&
        (installations.length === 0 ? (
          <p role="status" className="mt-5 text-sm text-slate-500">
            No additional eligible installations found. Check your GitHub account, organization
            ownership, and App permissions.
          </p>
        ) : (
          <ul className="mt-5 divide-y divide-slate-100">
            {installations.map((candidate) => (
              <li
                key={candidate.githubInstallationId}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div>
                  <h3 className="break-all font-medium">{candidate.accountLogin}</h3>
                  <p className="text-xs text-slate-500">
                    {candidate.accountType === 'User' ? 'Personal account' : 'Organization'}
                  </p>
                </div>
                <button
                  className="button-secondary"
                  disabled={disabled}
                  aria-label={`Connect ${candidate.accountLogin}`}
                  onClick={() => void onConnect(candidate.githubInstallationId)}
                >
                  {pending === `connect:${candidate.githubInstallationId}`
                    ? 'Connecting…'
                    : 'Connect'}
                </button>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
