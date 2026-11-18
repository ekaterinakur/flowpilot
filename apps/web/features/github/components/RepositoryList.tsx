import type { GitHubRepositoryDto } from '@flowpilot/contracts/github';

interface RepositoryListProps {
  repositories: readonly GitHubRepositoryDto[];
}

export function RepositoryList({ repositories }: RepositoryListProps) {
  return (
    <ul className="mt-4 divide-y divide-slate-100">
      {repositories.map((repository) => (
        <li
          key={repository.id}
          className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
        >
          <div className="min-w-0">
            <p className="break-all font-medium">{repository.fullName}</p>
            <p className="text-slate-500">{repository.defaultBranch ?? 'No default branch'}</p>
          </div>
          <span className="rounded border border-slate-200 px-2 py-0.5 text-xs">
            {repository.isPrivate ? 'Private' : 'Public'}
          </span>
        </li>
      ))}
    </ul>
  );
}
