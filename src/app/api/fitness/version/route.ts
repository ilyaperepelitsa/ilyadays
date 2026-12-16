/** Public build marker only. Never return session or account data. */
export const dynamic = "force-static";

export function GET() {
  return Response.json({ version: process.env.NEXT_PUBLIC_FITNESS_VERSION });
}
