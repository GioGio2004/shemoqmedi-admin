// The scene picker's folders (components/admin/mockup/parts.tsx, used by the
// admin Cover tool and the Studio's Look step): a scene's kind comes from its
// recipe id's prefix, the kinds show in a fixed order with Other last, empty
// kinds are left out, and names inside a folder drop the kind they repeat.
import { describe, expect, it } from "vitest";
import { SCENE_KINDS, groupScenes, sceneKind, sceneShortLabel } from "../lib/mockup/library";

const scene = (id: string) => ({ recipe: { id } });

// The mockup folder's scenes (Desktop/shemoqmedi-brand/mockups-lib, 37 of them).
const LIBRARY = [
  "laptop-front",
  "laptop-angle",
  "laptop-float",
  "laptop-sun-right",
  "laptop-front-dark",
  "laptop-sun-side",
  "laptop-sun-left",
  "desktop-front",
  "desktop-front-close",
  "desktop-angle-left",
  "desktop-angle-right",
  "monitor-front",
  "monitor-float",
  "monitor-angle",
  "tablet-block",
  "tablet-block-angle",
  "tablet-block-side",
  "phone-front",
  "phone-angle",
  "phone-tilted",
  "phone-tiles-left",
  "phone-tiles-right",
  "phone-tiles-up",
  "stage-front",
  "stage-angle",
  "stage-seats",
  "poster-floor-shadow",
  "poster-stand-angle",
  "poster-stand-front",
  "poster-stand-full",
  "poster-wall-angle",
  "poster-wall-landscape",
  "poster-wall-portrait",
  "card-front-back",
  "card-pair",
  "card-single",
  "card-stack",
];

describe("scene kinds", () => {
  it("reads the kind from the recipe id's prefix", () => {
    expect(sceneKind("laptop-front")).toBe("laptop");
    expect(sceneKind("desktop-angle-left")).toBe("desktop");
    expect(sceneKind("monitor-float")).toBe("monitor");
    expect(sceneKind("tablet-block")).toBe("tablet");
    expect(sceneKind("phone-tiles-up")).toBe("phone");
    expect(sceneKind("stage-seats")).toBe("stage");
    expect(sceneKind("poster-wall-angle")).toBe("poster");
    expect(sceneKind("card-pair")).toBe("card");
    expect(sceneKind("Laptop-Front")).toBe("laptop");
  });

  it("puts anything else in Other", () => {
    expect(sceneKind("watch-front")).toBe("other");
    expect(sceneKind("laptop")).toBe("other");
    expect(sceneKind("laptops-front")).toBe("other");
    expect(sceneKind("front-laptop")).toBe("other");
    expect(sceneKind("")).toBe("other");
  });

  it("lists the folders in the picker's order, Other last", () => {
    expect(SCENE_KINDS.map((k) => k.label)).toEqual(["Laptops", "Desktops", "Monitors", "Tablets", "Phones", "Stage screens", "Posters", "Business cards", "Other"]);
    expect(new Set(SCENE_KINDS.map((k) => k.id)).size).toBe(SCENE_KINDS.length);
  });

  it("groups scenes in that order, keeps the folder's order inside a kind and hides empty kinds", () => {
    const groups = groupScenes([scene("phone-front"), scene("laptop-front"), scene("card-pair"), scene("laptop-angle"), scene("odd-one"), scene("phone-angle")]);
    expect(groups.map((g) => g.kind.id)).toEqual(["laptop", "phone", "card", "other"]);
    expect(groups[0].items.map((m) => m.recipe.id)).toEqual(["laptop-front", "laptop-angle"]);
    expect(groups[1].items.map((m) => m.recipe.id)).toEqual(["phone-front", "phone-angle"]);
    expect(groups[3].items.map((m) => m.recipe.id)).toEqual(["odd-one"]);
    expect(groupScenes([])).toEqual([]);
  });

  it("files every scene of the mockup folder exactly once, none in Other", () => {
    const groups = groupScenes(LIBRARY.map(scene));
    expect(groups.map((g) => [g.kind.id, g.items.length])).toEqual([
      ["laptop", 7],
      ["desktop", 4],
      ["monitor", 3],
      ["tablet", 3],
      ["phone", 6],
      ["stage", 3],
      ["poster", 7],
      ["card", 4],
    ]);
    expect(groups.flatMap((g) => g.items.map((m) => m.recipe.id)).sort()).toEqual([...LIBRARY].sort());
  });

  it("drops the kind a scene's name repeats inside its folder", () => {
    expect(sceneShortLabel("Laptop · front, on stone", "laptop")).toBe("Front, on stone");
    expect(sceneShortLabel("Desktop monitor · front, keyboard", "monitor")).toBe("Front, keyboard");
    expect(sceneShortLabel("Stage screen · from the seats", "stage")).toBe("From the seats");
    expect(sceneShortLabel("Business card · stack", "card")).toBe("Stack");
  });

  it("keeps names that say something else whole", () => {
    expect(sceneShortLabel("Poster stand · angled", "poster")).toBe("Poster stand · angled");
    expect(sceneShortLabel("Framed poster · wall, angled", "poster")).toBe("Framed poster · wall, angled");
    expect(sceneShortLabel("Phone · front", "laptop")).toBe("Phone · front");
    expect(sceneShortLabel("Laptop front", "laptop")).toBe("Laptop front");
    expect(sceneShortLabel("Laptop · ", "laptop")).toBe("Laptop · ");
    expect(sceneShortLabel("Odd · thing", "other")).toBe("Odd · thing");
  });
});
