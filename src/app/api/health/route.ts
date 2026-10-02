import { integrationStatus } from "@/lib/config";

export async function GET() {
  return Response.json(integrationStatus());
}
