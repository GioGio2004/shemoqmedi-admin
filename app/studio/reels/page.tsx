import { redirect } from "next/navigation";

// The reel editor is gone: videos are uploaded in Create ("Upload video").
// Old links and push notifications to /reels land there.
export default function ReelsPage(): never {
  redirect("/create");
}
