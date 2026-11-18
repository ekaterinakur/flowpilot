import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/feedback/PageLoading';
import { GitHubConnectionsLoader } from '@/features/github/server/GitHubConnectionsLoader';

export const metadata: Metadata = {
  title: 'GitHub connections | FlowPilot',
  description: 'Manage GitHub App installations and repository connections.',
};

export default function GitHubConnectionsPage() {
  return (
    <Suspense fallback={<PageLoading label="Loading GitHub connections…" />}>
      <GitHubConnectionsLoader />
    </Suspense>
  );
}
