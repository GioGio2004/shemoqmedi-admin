import type { Metadata } from "next";
import { Create } from "@/components/studio/create/Create";

export const metadata: Metadata = { title: "Create" };

type Params = { shape?: string | string[]; output?: string | string[] };

// A new post: the site, its pictures (as they are or in a photo-mockup
// scene, with the award badge), a video, captions, publish. ?shape=story
// starts a story (the Home quick action; the older ?output=story too).
export default async function CreatePage({ searchParams }: { searchParams: Promise<Params> }) {
  const { shape, output } = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const story = first(shape) === "story" || first(output) === "story";
  return <Create key={story ? "story" : "feed"} startAsStory={story} />;
}
