import { Module } from '@nestjs/common';
import { GitHubApiAdapter, GITHUB_FETCH } from './github-api.adapter.js';
import { GITHUB_CONFIG, loadGitHubConfig } from './github.config.js';

// Imported by the identity/connection modules in the next checkpoint; no HTTP routes yet.
@Module({
  providers: [
    { provide: GITHUB_CONFIG, useFactory: loadGitHubConfig },
    { provide: GITHUB_FETCH, useValue: globalThis.fetch },
    GitHubApiAdapter,
  ],
  exports: [GitHubApiAdapter],
})
export class GitHubApiModule {}
