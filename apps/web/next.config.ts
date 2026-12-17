import type { NextConfig } from 'next';
import { webSettings } from './src/config';

// The web settings live in backlog.config.json at the repository root (docs/settings.md). They are read on the
// server only and never sent to the browser. An invalid value stops the server at start, naming the setting.
webSettings();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // The repository keeps its own agent instructions; do not let `next dev` write AGENTS.md files.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
