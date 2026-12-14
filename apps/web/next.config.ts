import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { NextConfig } from 'next';

// The API port lives in the workspace root .env. It is read on the server only and never sent to the browser.
const rootEnv = join(process.cwd(), '..', '..', '.env');
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // The repository keeps its own agent instructions; do not let `next dev` write AGENTS.md files.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
