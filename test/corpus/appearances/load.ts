// Puts a captured appearance (see capture.console.js) on a test character: its groups, assets, layers and item settings
// as BC had them, the order BC drew its layers in, its poses, and which items BC drew at all.
import { vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { FixtureCharacter, makeAsset, makeGroup, makeItem } from "../../harness/fixtures";

/* eslint-disable @typescript-eslint/no-explicit-any */
interface CapturedLayer {
	name: string | null; priority: number; opacity?: number; min?: number; max?: number; hasImage?: boolean;
	colorIndex?: number; allowColorize?: boolean; allowTypes: any; drawn: boolean;
}
interface CapturedItem {
	group: string; groupLabel: string; category?: string; allowNone?: boolean; groupPriority: number; groupHide?: string[];
	name: string; label: string; visibleByBC: boolean; assetVisible?: boolean; isRestraint?: boolean; effect?: string[];
	color?: string | string[]; property: Record<string, any> | null; hides?: string[]; hidesItems?: string[]; layers: CapturedLayer[];
}
export interface Captured {
	version: number;
	/** What the game's own picture of them shows, in words: what a case's expectations are checked against. */
	reference?: string;
	notes?: string;
	poses: { draw?: string[]; active?: string[] };
	drawnLayers: { group: string; item: string; layer: string | null }[];
	items: CapturedItem[];
}

const DIR = "test/corpus/appearances";
/** Every capture in the corpus, by file name. */
export const CAPTURES: string[] = readdirSync(DIR).filter(f => f.endsWith(".json")).map(f => f.replace(/\.json$/, ""));
export const readCapture = (name: string): Captured => JSON.parse(readFileSync(`${DIR}/${name}.json`, "utf8")) as Captured;

/** Groups that are the body, which can't be emptied. Version 1 captures didn't record AllowNone. */
const BODY = ["BodyUpper", "BodyLower", "Eyes", "Eyes2", "Mouth", "Head", "Pussy", "Nipples", "Eyebrows", "HairFront", "HairBack",
	"Pronouns", "Height", "BodyStyle", "ArmsLeft", "ArmsRight", "HandsLeft", "HandsRight"];

/** A layer's AllowTypes as BC loads it, with its Sets back. A version 1 capture lost the ids in each Set, so they're rebuilt:
 *  each option is in every combination that needs its key. */
function allowTypes(data: any): AllowTypes.Data | null {
	if (!data) return null;
	const ids = Object.entries(data.IDToTypeKey as Record<string, string[]>);
	const TypeToID: Record<string, Set<number>> = {};
	const AllTypes: Record<string, Set<number>> = {};
	for (const [key, value] of Object.entries(data.TypeToID as Record<string, unknown>)) {
		const [, k, n] = /^(\D+)(\d+)$/.exec(key)!;
		TypeToID[key] = new Set<number>(Array.isArray(value) ? value as number[] : ids.filter(([, keys]) => keys.includes(k)).map(([id]) => Number(id)));
		(AllTypes[k] ??= new Set()).add(Number(n));
	}
	return { TypeToID, IDToTypeKey: data.IDToTypeKey, AllTypes } as unknown as AllowTypes.Data;
}

/** Dresses `C` in the capture, replacing what they wore, and has BC's visibility answer as it did when captured. */
export function wearCapture(C: FixtureCharacter, captured: Captured): FixtureCharacter {
	const visible = new Map<string, boolean>();
	C.Appearance = captured.items.map(it => {
		const group = makeGroup({
			Name: it.group, Category: it.category ?? (it.group.startsWith("Item") ? "Item" : "Appearance"),
			AllowNone: it.allowNone ?? !BODY.includes(it.group), Description: it.groupLabel, DrawingPriority: it.groupPriority, Hide: it.groupHide,
		} as never);
		const asset = makeAsset(group, {
			Name: it.name, Description: it.label, Visible: it.assetVisible, IsRestraint: it.isRestraint, Effect: it.effect, Hide: it.hides, HideItem: it.hidesItems,
			Layer: it.layers.map(l => ({
				Name: l.name, Priority: l.priority, Opacity: l.opacity, MinOpacity: l.min, MaxOpacity: l.max, HasImage: l.hasImage,
				ColorIndex: l.colorIndex, AllowColorize: l.allowColorize ?? true, AllowTypes: allowTypes(l.allowTypes),
			})),
		} as never);
		for (const layer of (asset as any).Layer) layer.Asset = asset;
		visible.set(`${it.group}/${it.name}`, it.visibleByBC);
		const item = makeItem(asset, { Property: it.property ?? undefined });
		(item as any).Color = it.color;
		return item;
	}) as never;
	(C as any).AppearanceLayers = captured.drawnLayers.flatMap(d => {
		const item = C.Appearance.find(i => i.Asset.Group.Name === d.group && i.Asset.Name === d.item);
		const layer = (item?.Asset as any)?.Layer?.find((l: any) => (l.Name ?? null) === d.layer);
		return layer ? [layer] : [];
	});
	(C as any).ActivePose = captured.poses.active ?? [];
	(C as any).DrawPose = captured.poses.draw ?? [];
	vi.stubGlobal("CharacterAppearanceVisible", (_C: unknown, name: string, group: string) => visible.get(`${group}/${name}`) ?? true);
	vi.stubGlobal("CharacterAppearanceItemIsHidden", (name: string, group: string) => !(visible.get(`${group}/${name}`) ?? true));
	return C;
}
