// The scene picker's folders (components/admin/mockup/parts.tsx, used by the
// admin Cover tool and the Studio's Look step): a scene's kind comes from its
// recipe id's prefix, the kinds show in a fixed order with Other last, empty
// kinds are left out, and names inside a folder drop the kind they repeat.
import { describe, expect, it } from "vitest";
import { SCENE_KINDS, bestShot, groupScenes, placeholderTitle, ratioName, sceneKind, sceneShortLabel } from "../lib/mockup/library";
import type { MockupRecipe } from "../lib/mockup/compose";

const scene = (id: string) => ({ recipe: { id } });

// The mockup folder's scenes (Desktop/shemoqmedi-brand/mockups-lib, 59 of them).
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
  "poster-stool-front",
  "poster-stool-left",
  "poster-stool-right",
  "poster-sofa-room",
  "poster-sofa-closer",
  "poster-warm-wall",
  "poster-chair-sun",
  "poster-seat-sun",
  "poster-chair-low",
  "poster-hanging-landscape",
  "poster-hanging-square",
  "poster-hanging-portrait",
  "poster-rail-front",
  "poster-rail-angle",
  "poster-rail-close",
  "poster-stone-corner",
  "poster-stone-plinth",
  "poster-stone-chair",
  "poster-stone-wall",
  "poster-stone-curtain",
  "poster-stone-wood",
  "poster-stone-steps",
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
      ["poster", 29],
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

// What the placeholder asks for before a picture is added, and the shape it names.
describe("scene placeholder", () => {
  const recipe = (id: string, inner: [number, number]) => ({ id, inner }) as MockupRecipe;

  it("asks posters and cards for a design, screens for a screenshot", () => {
    expect(placeholderTitle({ id: "poster-stool-front" })).toBe("Your poster design");
    expect(placeholderTitle({ id: "poster-stand-front" })).toBe("Your poster design");
    expect(placeholderTitle({ id: "card-single" })).toBe("Your card design");
    expect(placeholderTitle({ id: "laptop-front" })).toBe("Your screenshot");
    expect(placeholderTitle({ id: "odd-one" })).toBe("Your screenshot");
  });

  it("names the poster shapes", () => {
    expect(bestShot(recipe("poster-stool-front", [2480, 3508])).ratio).toBe("A-size portrait");
    expect(bestShot(recipe("poster-hanging-landscape", [3508, 2480])).ratio).toBe("A-size landscape");
    expect(bestShot(recipe("poster-hanging-square", [3508, 3508]))).toEqual({ size: "1440 × 1440", ratio: "square 1:1" });
    // 50 x 70 cm and 70 x 100 cm frames are within 2 % of A-size.
    expect(bestShot(recipe("poster-chair-sun", [1417, 1984])).ratio).toBe("A-size portrait");
    expect(bestShot(recipe("poster-stone-wall", [1985, 2835])).ratio).toBe("A-size portrait");
  });

  it("keeps the other names", () => {
    expect(ratioName(16 / 9)).toBe("16:9");
    expect(ratioName(1.75)).toBe("business card 3.5 × 2");
    expect(ratioName(0.98)).toBe("square 1:1");
    expect(ratioName(2.5)).toBe("2.50:1");
  });
});
