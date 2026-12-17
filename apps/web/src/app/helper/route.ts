import { helperStatus } from '../../helper/helper-api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The local model helper's status for the page that follows a request (`HelperControl`); read only. */
export async function GET() {
  return Response.json(await helperStatus(), { headers: { 'cache-control': 'no-store' } });
}
