import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/AdminShell";
import { CaptureInbox } from "@/components/admin/CaptureInbox";

export const metadata: Metadata = { title: "Captures | Shemoqmedi Admin" };

// Protected by proxy.ts; admin-only content is gated inside AdminShell.
// ?host=kencho.ge puts that site's captures first (the extension's "Open admin inbox").
export default async function CapturesPage({ searchParams }: { searchParams: Promise<{ host?: string }> }) {
  const { host } = await searchParams;
  return (
    <AdminShell>
      <CaptureInbox focusHost={typeof host === "string" ? host : undefined} />
    </AdminShell>
  );
}
