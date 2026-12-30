declare const LSCG_VERSION: string;

interface Window {
	LSCG_Loaded?: boolean;
	LSCG_Version?: string;
}

// TODO: Remove once >= R125 types are installed
interface CraftingItem {
	/** The crafted item effects mapped to their effect strength. */
	Effects: Partial<Record<CraftingPropertyType, number>>;
}

// bc-stubs types InventoryWear's Craft as a full CraftingItem, but Item.Craft is a CraftingPartialItem
// (BC validates/fills partial crafts at runtime). Overload so passing an item's Craft type-checks.
declare function InventoryWear(C: Character, AssetName: AssetName, AssetGroup: AssetGroupName, ItemColor?: null | ItemColor, Difficulty?: null | number, MemberNumber?: null | number, Craft?: null | CraftingPartialItem, Refresh?: boolean): Item | null;

declare let ChatRoomMapViewWidth: number;
declare let ChatRoomMapViewHeight: number;
/** BC R134 and later: width in canvas pixels of the area the map is drawn in. Not defined on R133, so test it with typeof. */
declare let ChatRoomMapViewSplitPosition: number | undefined;
/** True in a development build (see vite.config.ts); undefined where the build did not define it, e.g. some tests. */
declare const LSCG_DEV: boolean | undefined;
declare let MapManager: {
	Map: {
		getTileId(index: number): number | null;
		getEffects(x: number, y: number): ChatRoomMapEffect[];
	};
};
// >= R135
declare const InventoryWearItems: (C: Character, items: Item | readonly Item[], options?: {}) => Item[];

declare module "web-worker:*" {
    const WorkerFactory: new () => Worker;
    export default WorkerFactory;
}