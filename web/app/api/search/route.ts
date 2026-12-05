import { scraperFetch } from "@/lib/scraper";

/** A full search runs up to the scraper's 60 s deadline, retries included. */
export const maxDuration = 90;

export async function POST(request: Request) {
  const body = await request.text();
  return scraperFetch("/search", { method: "POST", body, headers: { "content-type": "application/json" } });
}
