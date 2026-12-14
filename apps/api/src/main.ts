import { loadRootEnv, readApiConfig } from './config';
import { startServer } from './server';

async function main(): Promise<void> {
  loadRootEnv(__dirname);
  const config = readApiConfig(process.env);
  const app = await startServer(config);
  const url = await app.getUrl();
  console.log(`API listening on ${url}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`API failed to start: ${message}`);
  process.exit(1);
});
