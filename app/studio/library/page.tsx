import type { Metadata } from "next";
import { Library } from "@/components/studio/library/Library";

export const metadata: Metadata = { title: "Library" };

// Every picture and video uploaded or made in the Studio: look, download, or
// pick some for a new post (/create?add=<id>,<id>…) instead of uploading again.
export default function LibraryPage() {
  return <Library />;
}
