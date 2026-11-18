import type { NextConfig } from 'next';
import { apiOrigin, loadWebEnvironment } from './config/web.config';

loadWebEnvironment();

const nextConfig: NextConfig = {
  logging: {
    // OAuth callback queries contain short-lived credentials; omit these development access logs.
    incomingRequests: { ignore: [/^\/api\/auth\/github(?:\/callback)?(?:\?|$)/] },
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin()}/api/:path*` }];
  },
  experimental: {
    agentFeedback: true,
    agentUpgrade: 'security',
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
