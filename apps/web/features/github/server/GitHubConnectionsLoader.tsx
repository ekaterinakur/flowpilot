import 'server-only';

import { headers } from 'next/headers';
import { connection } from 'next/server';
import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { createQueryClient } from '@/lib/query/query-client';
import { FeedbackMessage } from '@/components/feedback/FeedbackMessage';
import { installationUrl } from '@/config/web.config';
import { errorMessage } from '../api/github-api.error';
import { GitHubConnections } from '../components/GitHubConnections';
import { sessionKey } from '../queries/github-queries';
import { getServerSession } from './github-api.server';

export async function GitHubConnectionsLoader() {
  // Authentication snapshots and query timestamps belong to the current request.
  await connection();
  const cookieHeader = (await headers()).get('cookie');
  const client = createQueryClient();
  try {
    const session = await getServerSession(cookieHeader);
    client.setQueryData(sessionKey, session);
  } catch (error) {
    return (
      <FeedbackMessage variant="error">
        {errorMessage(error)}{' '}
        <a className="underline" href="/connections/github">
          Try again
        </a>
      </FeedbackMessage>
    );
  }
  return (
    <HydrationBoundary state={dehydrate(client)}>
      <GitHubConnections installationUrl={installationUrl()} />
    </HydrationBoundary>
  );
}
