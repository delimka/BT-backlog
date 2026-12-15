import { proxyRunStream } from '../../../../../runs/stream-proxy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return proxyRunStream(request, (await params).id);
}
