import type { Metadata } from "next";
import { Create } from "@/components/studio/create/Create";

export const metadata: Metadata = { title: "Create" };

/** The most ?add= ids read: a post's most items (MEDIA_MAX), and what media.libraryByIds reads. */
const ADD_MAX = 10;

type Params = { shape?: string | string[]; output?: string | string[]; add?: string | string[] };

/** The media ids in ?add=<id>,<id> (or repeated ?add=), each once, a post's worth at most; anything that can't be an id is dropped. */
function addIdsOf(add: string | string[] | undefined) {
  const ids = (Array.isArray(add) ? add : add ? [add] : []).flatMap((v) => v.split(",")).map((id) => id.trim());
  return [...new Set(ids.filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id)))].slice(0, ADD_MAX);
}

// A new post: the site, its pictures (as they are or in a photo-mockup
// scene, with the award badge), a video, captions, publish. ?shape=story
// starts a story (the Home quick action; the older ?output=story too).
// ?add=<id>,<id> adds those library items (the Library page); Create drops
// the parameter from the address once they are in.
export default async function CreatePage({ searchParams }: { searchParams: Promise<Params> }) {
  const { shape, output, add } = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const story = first(shape) === "story" || first(output) === "story";
  return <Create key={story ? "story" : "feed"} startAsStory={story} addIds={addIdsOf(add)} />;
}
