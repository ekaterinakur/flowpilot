import { Module } from '@nestjs/common';
import { GitHubApiAdapter, GITHUB_FETCH } from './github-api.adapter.js';
import { GITHUB_CONFIG, loadGitHubConfig } from './github.config.js';

// Outbound transport only; identity and connection services own authorization decisions.
@Module({
  providers: [
    { provide: GITHUB_CONFIG, useFactory: loadGitHubConfig },
    { provide: GITHUB_FETCH, useValue: globalThis.fetch },
    GitHubApiAdapter,
  ],
  exports: [GitHubApiAdapter, GITHUB_CONFIG],
})
export class GitHubApiModule {}
