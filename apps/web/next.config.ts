import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { NextConfig } from 'next';
import { webSettings } from './src/config';

// The web settings live in the workspace root .env. They are read on the server only and never sent to the
// browser. An invalid value stops the server at start with the variable's name (docs/settings.md).
const rootEnv = join(process.cwd(), '..', '..', '.env');
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}
webSettings();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // The repository keeps its own agent instructions; do not let `next dev` write AGENTS.md files.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
