import { BaseModule } from "base";
import { Core, getModule } from "modules";
import { ModuleCategory } from "Settings/setting_definitions";
import { escapeHtml, getCharacter, getDominance, GetItemNameAndDescriptionConcat, GetMetadata, getRandomInt, GetTargetCharacter, hookFunction, IsIncapacitated, isPhraseInString, LSCG_SendLocal, OnAction, OnActivity, removeAllHooksByModule, SendAction, sendLSCGCommand, sendLSCGMessage } from "../utils";
import { ActivityBundle, ActivityModule, ActivityTarget } from "./activities";
import { CollarModule } from "./collar";
import { BREATH_MAX, breathImpairment, estimateBreath } from "./breath";
import { InjectorModule } from "./injector";
import { CommandListener } from "./core";
import type { PhotoArtModule } from "./photo-art";
import { distanceTo } from "PhotoArt/duo";
import { customRoomURL, frameAtArmsLength, frameSelfie, heldCamera } from "PhotoArt/describe";
import { PhotoZone, ZONE_ACTIVITIES } from "PhotoArt/framing";
import { ICONS } from "../utils";

export const ScreenItems: string[] = [
	"Phone1",
	"Phone2",
	"PortalTablet",
	"Smartphone",
];

export const CameraItems: string[] = [
	"Camera1",
].concat(ScreenItems);

export const MagicWandItems: string[] = [
	"RainbowWand",
	"VibratingWand",
	"SmallVibratingWand",
	"ShockWand",
	"Baguette",
	"AnimeGirlWand", // the Cosplay Girl Power Staff
];

/** Handheld items the base game doesn't allow SipItem on, but we do. */
export const AdditionalSippableItems: string[] = [
	"PotionBottle",
];

export const PourableItems: string[] = [
	"GlassFilled",
	"Mug",
].concat(AdditionalSippableItems);

export const AdditionalPenetrateItems: string[] = [

];

export const EdibleItems: string[] = [
	"Baguette",
];

export const ChewableItems: string[] = [
	"BallGag",
	"BoneGag",
	"PonyGag",
	"CaneGag",
	"CropGag",
	"BitGag",
	"RopeGag",
	"RopeBallGag",
	"ClothGag",
	"Ball",
	"XLBoneGag",
	"HarnessBallGag1",
	"ClothStuffing",
	"ClothGag",
	"PantyStuffing",
	"PacifierGag",
	"PaciGag",
	"ShoeGag",
	"WiffleGag",
	"CarrotGag",
	"SockStuffing",
	"ScarfGag",
];

export const EnhancedItemActivityNames: string[] = [
	"LSCG_Eat",
	"LSCG_FunnelPour",
	"SipItem",
	"EatItem",
	"ThrowItem",
];

export const TamperProofKeywords: string[] = [
	"tamper-proof",
	"tamperproof",
	"tamper proof",
];

export const ElectricKeywords: string[] = [
	"electric",
	"electrified",
	"shocking",
];

export const SelfTighteningKeywords: string[] = [
	"self-tightening",
	"selftightening",
	"self tightening",
	"self tighten",
	"self-tighten",
	"selftighten",
	"auto-tightening",
	"auto tightening",
	"auto-tighten",
	"auto tighten",
	"autotighten",
];

export const SubduingKeywords: string[] = [
	"sedating",
	"numbing",
	"subduing",
];

export const ExplicitSqueezableItems: string[] = [
	"Shark",
	"Karl",
];

export function IsActivityEnhanced(data: ServerChatRoomMessage) {
	const meta = GetMetadata(data);
	const activityName = meta?.ActivityName;
	return meta?.GroupName == "ItemMouth" && EnhancedItemActivityNames.indexOf(activityName ?? "") > -1;
}

export class ActivityRoll {
	constructor(raw: number, mod: number) {
		this.Raw = raw;
		this.Modifier = mod;
	}
	Raw: number = 0;
	Modifier: number = 0;
	get Total(): number { return Math.max(0, this.Raw + this.Modifier); }
	get TotalStr(): string {
		if (!Player.LSCG?.GlobalModule?.showCheckRolls)
			return "";
		return `[${this.Raw + (this.Modifier < 0 ? "" : "+") + this.Modifier }] `;
	}
}

export interface ActivityCheck {
	AttackerRoll: ActivityRoll;
	DefenderRoll: ActivityRoll;
}

export interface RopeTarget {
	Location: AssetGroupName;
	LocationLabel: string;
	ItemName: string;
	Type?: number;
}

export interface GagTarget {
	MouthItemName: string;
	HandItemName?: string;
	NeckItemName?: string;
	//SourceItemName: string;
	OverrideNeckLocation?: AssetGroupName;
	LeaveHandItem?: boolean;
	CraftedKeys?: string[];
	PreferredTypes?: {Location: string, Type: number}[];
	UsedAssetOverride?: string;
}

declare global {
	interface CraftingSlotModeData {
		LSCGShare: CraftingSlotsMode.Data;
	}
}

interface QuickAccessButton {
	label: string;
	showWhen: (item: Item) => boolean;
	apply: (item: Item, C: Character) => boolean;
}

interface QuickAccessItemConfig {
	assetName: string;
	assetGroup: AssetGroupName;
	displayLabel: string;
	buttons: QuickAccessButton[];
}

/**
 * Resolves the previous/next full ItemProperties for a state change on a single TypeRecord key.
 * Works for both modular items (via ModularItemDataLookup, merging all modules) and typed items
 * (via TypedItemDataLookup, treated as a single-module item whose key is data.name).
 */
function resolveStateChange(
	item: Item,
	moduleKey: string,
	targetIndex: number,
): { previous: ItemProperties; next: ItemProperties } | null {
	const currentIndex = (item.Property?.TypeRecord?.[moduleKey] as number) ?? 0;
	if (currentIndex === targetIndex) return null;
	const lookupKey = `${item.Asset.Group.Name}${item.Asset.Name}`;

	const modularData = ModularItemDataLookup[lookupKey];
	if (modularData) {
		const moduleIndex = modularData.modules.findIndex(m => m.Key === moduleKey);
		if (moduleIndex < 0) return null;
		const previousValues = ModularItemParseCurrent(modularData, item.Property?.TypeRecord ?? null);
		const newValues = [...previousValues];
		newValues[moduleIndex] = targetIndex;
		return {
			previous: ModularItemMergeModuleValues(modularData, previousValues),
			next:     ModularItemMergeModuleValues(modularData, newValues),
		};
	}

	const typedData = TypedItemDataLookup[lookupKey];
	if (typedData && typedData.name === moduleKey) {
		const newOpt = typedData.options[targetIndex];
		if (!newOpt) return null;
		return {
			previous: typedData.options[currentIndex]?.Property ?? {},
			next:     newOpt.Property,
		};
	}

	return null;
}

/**
 * Single button factory for both typed and modular items.
 * moduleKey is the TypeRecord key to change ("typed" for typed items, or the module Key for modular).
 * getTarget receives the current index and returns the desired target index.
 */
function makeButton(
	label: string,
	showWhen: (typeRecord: Record<string, number>) => boolean,
	moduleKey: string,
	getTarget: number | ((current: number) => number),
	chatAction: string,
): QuickAccessButton {
	const resolveTarget = typeof getTarget === "number" ? () => getTarget : getTarget;
	return {
		label,
		showWhen: (item) => showWhen((item.Property?.TypeRecord ?? {}) as Record<string, number>),
		apply: (item, C) => {
			item.Property = item.Property ?? {};
			const currentIndex = (item.Property.TypeRecord?.[moduleKey] as number) ?? 0;
			const props = resolveStateChange(item, moduleKey, resolveTarget(currentIndex));
			if (!props) return false;
			SendAction(chatAction, C);
            ItemPropertiesDifference([props.previous], item.Asset, { output: item.Property });
            ItemPropertiesUnion([props.next], item.Asset, { output: item.Property });
			CharacterRefresh(C, false, false);
			ChatRoomCharacterItemUpdate(C, item.Asset.Group.Name);
			return true;
		},
	};
}

/**
 * All items that get quick-access state buttons in the dialog UI.
 * - TYPED items: state is item.Property.TypeRecord.typed (numeric index)
 * - MODULAR items: state is item.Property.TypeRecord keyed by module Key (e.g. { h: 0, l: 1 })
 */
const QUICK_ACCESS_ITEMS: QuickAccessItemConfig[] = [
	{
		assetName: "PullDownPanties",
		assetGroup: "Panties" as AssetGroupName,
		displayLabel: "Pulldown Panties",
		buttons: [
			// typed 0=On, 1=Aside, 2=Exposed, 3=Thighs, 4=Knees, 5=Ankles
			makeButton("Aside",   tr => (tr.typed ?? 0) === 0, "typed", 1,                         "%NAME% moves %OPP_NAME_POSSESSIVE% panties aside, exposing %OPP_INTENSIVE%."),
			makeButton("Restore", tr => (tr.typed ?? 0) === 1, "typed", 0,                         "%NAME% restores %OPP_NAME_POSSESSIVE% panties to the normal position."),
			makeButton("Up",      tr => (tr.typed ?? 0) >= 2,  "typed", s => s === 2 ? 0 : s - 1, "%NAME% pulls %OPP_NAME_POSSESSIVE% panties up."),
			makeButton("Down",    tr => (tr.typed ?? 0) < 5,   "typed", s => s <= 1 ? 2 : s + 1,  "%NAME% pulls %OPP_NAME_POSSESSIVE% panties down."),
		],
	},
	{
		assetName: "BusinessTrousers",
		assetGroup: "ClothLower" as AssetGroupName,
		displayLabel: "Business Trousers",
		buttons: [
			// typed 0=Zipped, 1=Unzipped, 2=Down
			makeButton("Zipped", tr => (tr.typed ?? 0) === 1, "typed", 0, "%NAME% zips up %OPP_NAME_POSSESSIVE% trousers."),
			makeButton("Unzip",  tr => (tr.typed ?? 0) === 0, "typed", 1, "%NAME% unzips %OPP_NAME_POSSESSIVE% trousers."),
			makeButton("Up",     tr => (tr.typed ?? 0) > 1,   "typed", 1, "%NAME% pulls %OPP_NAME_POSSESSIVE% trousers back up."),
			makeButton("Down",   tr => (tr.typed ?? 0) <= 1,  "typed", 2, "%NAME% pulls %OPP_NAME_POSSESSIVE% trousers down."),
		],
	},
	{
		assetName: "Hoodie",
		assetGroup: "Cloth" as AssetGroupName,
		displayLabel: "Hoodie",
		buttons: [
			// Hood module (h): 0=Down, 1=Up Regular, 2=Up Ears
			// Length module (l): 0=Full Length, 1=Cropped, 2=Bolero
			makeButton("Full",      tr => (tr.l ?? 0) !== 0, "l", 0, "%NAME% lets %OPP_NAME_POSSESSIVE% hoodie fall to its full length."),
			makeButton("Cropped",   tr => (tr.l ?? 0) !== 1, "l", 1, "%NAME% adjusts %OPP_NAME_POSSESSIVE% hoodie to a cropped length."),
			makeButton("Bolero",    tr => (tr.l ?? 0) !== 2, "l", 2, "%NAME% adjusts %OPP_NAME_POSSESSIVE% hoodie to a bolero style."),
			makeButton("Hood Up",   tr => (tr.h ?? 0) === 0, "h", 1, "%NAME% pulls %OPP_NAME_POSSESSIVE% hood up."),
			makeButton("Ears Up",   tr => (tr.h ?? 0) === 0, "h", 2, "%NAME% pulls %OPP_NAME_POSSESSIVE% hood ears up."),
			makeButton("Hood Down", tr => (tr.h ?? 0) !== 0, "h", 0, "%NAME% pulls %OPP_NAME_POSSESSIVE% hood down."),
		],
	},
	{
		assetName: "SexyBikini1",
		assetGroup: "Bra" as AssetGroupName,
		displayLabel: "Demonique Bikini",
		buttons: [
			// typed 0=Open, 1=Closed
			makeButton("Open",  tr => (tr.typed ?? 0) === 1, "typed", 0, "%NAME% opens %OPP_NAME_POSSESSIVE% bikini."),
			makeButton("Close", tr => (tr.typed ?? 0) === 0, "typed", 1, "%NAME% closes %OPP_NAME_POSSESSIVE% bikini."),
		],
	},
	{
		assetName: "CuteBikini1",
		assetGroup: "Bra" as AssetGroupName,
		displayLabel: "Cute Bikini",
		buttons: [
			// typed 0=Open, 1=Closed
			makeButton("Open",  tr => (tr.typed ?? 0) === 1, "typed", 0, "%NAME% opens %OPP_NAME_POSSESSIVE% bikini."),
			makeButton("Close", tr => (tr.typed ?? 0) === 0, "typed", 1, "%NAME% closes %OPP_NAME_POSSESSIVE% bikini."),
		],
	},
	{
		assetName: "JacketHoodie",
		assetGroup: "ClothOuter" as AssetGroupName,
		displayLabel: "Jacket Hoodie",
		buttons: [
			// h module: 0=HoodUp, 1=HoodDown
			makeButton("Hood Up",   tr => (tr.h ?? 0) === 0, "h", 1, "%NAME% pulls %OPP_NAME_POSSESSIVE% hood up."),
			makeButton("Hood Down", tr => (tr.h ?? 0) === 1, "h", 0, "%NAME% pushes %OPP_NAME_POSSESSIVE% hood down."),
		],
	},
	{
		assetName: "PVCHobbleSkirt",
		assetGroup: "ClothLower" as AssetGroupName,
		displayLabel: "PVC Hobble Skirt",
		buttons: [
			// s module: 0=Normal, 1=ZipperDown (legs closed)
			makeButton("Zip Legs",  tr => (tr.s ?? 0) === 0, "s", 1, "%NAME% zips the bottom of %OPP_NAME_POSSESSIVE% skirt closed around %OPP_INTENSIVE%."),
			makeButton("Unzip",     tr => (tr.s ?? 0) === 1, "s", 0, "%NAME% unzips the bottom of %OPP_NAME_POSSESSIVE% skirt, freeing %OPP_INTENSIVE%."),
		],
	},
	{
		assetName: "Scarf",
		assetGroup: "ClothAccessory" as AssetGroupName,
		displayLabel: "Scarf",
		buttons: [
			// typed 0=ShowMouth, 1=Bundled, 2=HideMouth
			makeButton("Let Down",     tr => (tr.typed ?? 0) !== 0, "typed", 0, "%NAME% loosens %OPP_NAME_POSSESSIVE% scarf so it hangs down."),
			makeButton("Cover Mouth",  tr => (tr.typed ?? 0) !== 2, "typed", 2, "%NAME% pulls %OPP_NAME_POSSESSIVE% scarf up over %OPP_POSSESSIVE% mouth."),
		],
	},
	{
		assetName: "NecklaceKey",
		assetGroup: "Necklace" as AssetGroupName,
		displayLabel: "Key Necklace",
		buttons: [
			// typed 0=Normal, 1=Tucked
			makeButton("Tuck In",   tr => (tr.typed ?? 0) === 0, "typed", 1, "%NAME% tucks %OPP_NAME_POSSESSIVE% key necklace under %OPP_POSSESSIVE% clothing."),
			makeButton("Pull Out",  tr => (tr.typed ?? 0) === 1, "typed", 0, "%NAME% pulls %OPP_NAME_POSSESSIVE% key necklace out."),
		],
	},
	{
		assetName: "NecklaceLock",
		assetGroup: "Necklace" as AssetGroupName,
		displayLabel: "Lock Necklace",
		buttons: [
			// typed 0=Normal, 1=Tucked
			makeButton("Tuck In",  tr => (tr.typed ?? 0) === 0, "typed", 1, "%NAME% tucks %OPP_NAME_POSSESSIVE% lock necklace under %OPP_POSSESSIVE% clothing."),
			makeButton("Pull Out", tr => (tr.typed ?? 0) === 1, "typed", 0, "%NAME% pulls %OPP_NAME_POSSESSIVE% lock necklace out."),
		],
	},
	{
		assetName: "LatexTankTop",
		assetGroup: "Cloth" as AssetGroupName,
		displayLabel: "Latex Tank Top",
		buttons: [
			// lh module: 0=None, 1=Down, 2=PulledUp
			makeButton("Hood Down",      tr => (tr.lh ?? 0) === 2, "lh", 1, "%NAME% pulls %OPP_NAME_POSSESSIVE% tank top hood down."),
			makeButton("Hood Pulled Up", tr => (tr.lh ?? 0) === 1, "lh", 2, "%NAME% pulls %OPP_NAME_POSSESSIVE% tank top hood fully up."),
			// rh module: 0=None, 1=Loose, 2=PulledUp
			makeButton("Front Loose",      tr => (tr.rh ?? 0) === 2, "rh", 1, "%NAME% loosens the front of %OPP_NAME_POSSESSIVE% tank top hood."),
			makeButton("Front Pulled Up",  tr => (tr.rh ?? 0) === 1, "rh", 2, "%NAME% pulls the front of %OPP_NAME_POSSESSIVE% tank top hood fully up."),
		],
	},
	{
		assetName: "HoodedCloak",
		assetGroup: "ClothAccessory" as AssetGroupName,
		displayLabel: "Hooded Cloak",
		buttons: [
			// h module: 0=Off, 1=Over head, 2=Over eyes
			makeButton("Hood Up",     tr => (tr.h ?? 0) === 0, "h", 1, "%NAME% raises %OPP_NAME_POSSESSIVE% cloak hood up over %OPP_POSSESSIVE% head."),
			makeButton("Over Eyes",   tr => (tr.h ?? 0) === 1, "h", 2, "%NAME% pulls %OPP_NAME_POSSESSIVE% cloak hood down over %OPP_POSSESSIVE% eyes."),
			makeButton("Hood Back",   tr => (tr.h ?? 0) === 2, "h", 1, "%NAME% pushes %OPP_NAME_POSSESSIVE% cloak hood back from %OPP_POSSESSIVE% eyes."),
			makeButton("Hood Down",   tr => (tr.h ?? 0) !== 0, "h", 0, "%NAME% lets %OPP_NAME_POSSESSIVE% cloak hood fall back."),
		],
	},
	{
		assetName: "LatexHobbleDress",
		assetGroup: "Cloth" as AssetGroupName,
		displayLabel: "Latex Hobble Dress",
		buttons: [
			// b module: 0=None, 1=Knee Strap (+Slow), 2=Ankle Strap (+Slow), 3=Both Straps (+Slow)
			makeButton("Knee Strap",   tr => (tr.b ?? 0) === 0, "b", 1, "%NAME% cinches the knee strap on %OPP_NAME_POSSESSIVE% dress."),
			makeButton("Ankle Strap",  tr => (tr.b ?? 0) === 0, "b", 2, "%NAME% cinches the ankle strap on %OPP_NAME_POSSESSIVE% dress."),
			makeButton("Both Straps",  tr => (tr.b ?? 0) !== 3 && (tr.b ?? 0) !== 0, "b", 3, "%NAME% cinches both straps on %OPP_NAME_POSSESSIVE% dress."),
			makeButton("Remove Straps", tr => (tr.b ?? 0) !== 0, "b", 0, "%NAME% releases the straps on %OPP_NAME_POSSESSIVE% dress."),
		],
	},
];

type QARenderItem =
	| { kind: "header"; config: QuickAccessItemConfig; expanded: boolean }
	| { kind: "button"; button: QuickAccessButton; item: Item; config: QuickAccessItemConfig };

// Remote UI Module to handle configuration on other characters
// Can be used to "program" another character's hypnosis, collar, etc.
// Framework inspired from BCX
export class ItemUseModule extends BaseModule {
	activities: ActivityModule | undefined;
	failedStealTime: number = 0;

	GagTargets: GagTarget[] = [
		{
			MouthItemName: "BallGag",
			HandItemName: "Ballgag",
			NeckItemName: "NecklaceBallGag",
			PreferredTypes: [{Location: "ItemMouth", Type: 2}],
		},{
			MouthItemName: "PantyStuffing",
			HandItemName: "Panties",
		},{
			MouthItemName: "LargeDildo",
			HandItemName: "LargeDildo",
		},{
			MouthItemName: "CaneGag",
			HandItemName: "Cane",
		},{
			MouthItemName: "CropGag",
			HandItemName: "Crop",
		},{
			MouthItemName: "SockStuffing",
			HandItemName: "LongSock",
		},{
			MouthItemName: "ClothStuffing",
			HandItemName: "Towel",
			UsedAssetOverride: "towel",
		},{
			MouthItemName: "RopeBallGag",
			HandItemName: "RopeCoilLong",
			NeckItemName: "NecklaceRope",
			//LeaveHandItem: true,
			PreferredTypes: [
				{Location: "ItemMouth", Type: 2},
				{Location: "Necklace", Type: 1},
			],
		},{
			MouthItemName: "RopeGag",
			HandItemName: "RopeCoilShort",
			NeckItemName: "NecklaceRope",
			//LeaveHandItem: true
		},{
			MouthItemName: "DuctTape",
			HandItemName: "TapeRoll",
			LeaveHandItem: true,
			PreferredTypes: [
				{Location: "ItemMouth", Type: 1},
				{Location: "ItemMouth2", Type: 3},
				{Location: "ItemMouth3", Type: 4},
			],
		},{
			MouthItemName: "ScarfGag",
			NeckItemName: "Bandana",
			PreferredTypes: [{Location: "ItemMouth", Type: 1}],
			UsedAssetOverride: "bandana",
		},{
			MouthItemName: "FurScarf",
			NeckItemName: "FurScarf",
		},{
			MouthItemName: "ClothGag",
			NeckItemName: "SatinScarf",
			PreferredTypes: [{Location: "ItemMouth", Type: 2}, {Location: "Necklace", Type: 3}],
		},
	];

	readonly quickAccessItems: QuickAccessItemConfig[] = QUICK_ACCESS_ITEMS;

	collapsedItems: Set<string> = new Set(QUICK_ACCESS_ITEMS.map(c => c.assetName));

	private qaPanel: HTMLDivElement | null = null;

	private updateQAPanel(C: Character): void {
		if (!C || !Player.CanChangeClothesOn(C)) {
			this.removeQAPanel();
			return;
		}
		const renderItems = this.getQuickAccessRenderItems(C);
		if (renderItems.length === 0) {
			this.removeQAPanel();
			return;
		}

		const widthRatio = MainCanvas.canvas.clientWidth / 2000;
		const heightRatio = MainCanvas.canvas.clientHeight / 1000;

		let panel = this.qaPanel;
		if (!panel || !document.contains(panel)) {
			panel = document.createElement("div");
			panel.id = "lscg-quick-access";
			panel.style.cssText = "position:absolute;display:flex;flex-direction:column;gap:3px;z-index:10;pointer-events:all;";
			document.body.appendChild(panel);
			this.qaPanel = panel;
		}
		panel.style.left = `${MainCanvas.canvas.offsetLeft + 975 * widthRatio}px`;
		panel.style.top  = `${MainCanvas.canvas.offsetTop  +  80 * heightRatio}px`;

		const btnW  = Math.round(130 * widthRatio);
		const btnH  = Math.round(36  * heightRatio);
		const fSize = Math.round(13  * heightRatio);
		const baseStyle = `width:${btnW}px;height:${btnH}px;font-size:${fSize}px;border:1px solid #999;border-radius:3px;cursor:pointer;font-family:${CommonGetFontName()};box-sizing:border-box;`;

		panel.replaceChildren();
		for (const ri of renderItems) {
			const btn = document.createElement("button");
			if (ri.kind === "header") {
				btn.textContent = (ri.expanded ? "▼ " : "▶ ") + ri.config.displayLabel;
				btn.style.cssText = baseStyle + "background:#DDEEFF;font-weight:bold;";
				btn.addEventListener("click", (e) => {
					e.stopPropagation();
					if (this.collapsedItems.has(ri.config.assetName))
						this.collapsedItems.delete(ri.config.assetName);
					else
						this.collapsedItems.add(ri.config.assetName);
					// Use C from render time — CharacterGetCurrent() may be null after BC processes a state change
					this.updateQAPanel(C);
				});
			} else {
				btn.textContent = ri.button.label;
				btn.style.cssText = baseStyle + "background:white;margin-left:4px;width:" + (btnW - 4) + "px;";
					btn.addEventListener("click", (e) => {
					e.stopPropagation();
					const c = C;
					ri.button.apply(ri.item, c);
					this.updateQAPanel(c);
				});
			}
			panel.appendChild(btn);
		}
	}

	removeQAPanel(): void {
		this.qaPanel?.remove();
		this.qaPanel = null;
	}

	getQuickAccessRenderItems(C: Character): QARenderItem[] {
		const result: QARenderItem[] = [];
		for (const config of this.quickAccessItems) {
			const item = InventoryGet(C, config.assetGroup);
			if (item?.Asset.Name !== config.assetName) continue;
			const activeButtons = config.buttons.filter(b => b.showWhen(item));
			if (activeButtons.length === 0) continue;
			const expanded = !this.collapsedItems.has(config.assetName);
			result.push({ kind: "header", config, expanded });
			if (expanded) {
				for (const button of activeButtons) {
					result.push({ kind: "button", button, item, config });
				}
			}
		}
		return result;
	}

    load(): void {
		hookFunction("DialogLoad", 10, (args, next) => {
			next(args);
			const C = CharacterGetCurrent();
			if (this.Enabled && !!C)
				this.updateQAPanel(C);
		}, ModuleCategory.ItemUse);

		hookFunction("DialogLeave", 10, (args, next) => {
			this.removeQAPanel();
			next(args);
		}, ModuleCategory.ItemUse);

		hookFunction("DialogResize", 10, (args, next) => {
			next(args);
			const C = CharacterGetCurrent();
			if (this.Enabled && !!C)
				this.updateQAPanel(C);
		}, ModuleCategory.ItemUse);

		hookFunction("ActivityGenerateItemActivitiesFromNeed", 1, (args, next) => {
			const activity = args[3] as Activity;

			//(Player, character, needsItemActivity, activity, group)
			const acting = args[0] as Character;
			const acted = args[1] as Character;
			const needsItem = args[2] as string;
			const targetGroup = args[4] as AssetGroup;
			if (targetGroup == null) {
				return next(args);
			}


			let res;
			if (["GagGiveItem", "GagTakeItem","GagToNecklace", "NecklaceToGag"].indexOf(needsItem) > -1) {
				res = this.ManualGenerateItemActivitiesForNecklaceActivity(acting, acted, needsItem, activity, targetGroup as AssetGroup);
			} else {
				res = next(args);
				// On our own mouth, only what we hold: vanilla also offers the penis, a strap-on, and a dildo gag in that very mouth
				if (["PenetrateFast", "PenetrateSlow"].includes(activity.Name) && targetGroup.Name === "ItemMouth" && acting.MemberNumber === acted.MemberNumber)
					res = (res as ItemActivity[]).filter(a => a.Item?.Asset.Group.Name === "ItemHandheld");
			}
			return res;
		}, ModuleCategory.ItemUse);

        hookFunction("CharacterItemsForActivity", 1, (args: [C: Character, act: LSCGActivityName], next) => {
			const C = args[0];
			const itemType = args[1];
			const results = next(args as [C: Character, act: ActivityName]);
			return this.getItemsForActivityNeed(C, itemType, results);
		}, ModuleCategory.ItemUse);

		hookFunction("StruggleMinigameStart", 1, (args, next) => {
			if (args[0].IsPlayer()) this.Struggling = true;
			next(args);
		});

		hookFunction("StruggleMinigameStop", 1, (args, next) => {
			if (this.Struggling) {
				this.Struggling = false;
				if (StruggleProgressPrevItem) {
					const itemStr = GetItemNameAndDescriptionConcat(StruggleProgressPrevItem) ?? "";
					if (StruggleProgress < 100 && TamperProofKeywords.some(kw => isPhraseInString(itemStr, kw))) {
						this.PerformTamperProtection("minigame", StruggleProgressPrevItem);
					}
				}
			}
			next(args);
		}, ModuleCategory.ItemUse);

		CraftingSlots.modeData.LSCGShare = {
			selectLabel: "Share",
			/** @type {CraftingSlotsMode.Callback} */
			callback: (crafts: readonly { craft: null | CraftingItem, button: HTMLButtonElement }[]) => {
				crafts.forEach(({ craft, button }) => {
					if (craft) {
						button.addEventListener("click", () => {
							this.DisplayCraft(craft);
							CraftingExit(false);
						});
					} else {
						button.disabled = true;
					}
				});
				return {
					heading: "LSCG: Share craft in chat",
					modeAcceptTooltip: "Click on a craft to share it in the chat",
					modeAcceptImgSrc: ICONS.BOUND_GIRL,
					modeAcceptQuestionColor: "cyan",
				};
			},
		};

		Core().RegisterCommandListener(<CommandListener>{
            id: "craft_share_display",
            command: "craft-share",
            func: (sender: number, msg: LSCGMessageModel) => {
				const senderChar = getCharacter(sender);
				const craft = msg.command?.args.find(a => a.name == "craft")?.value;
				this.ShowCraftImage(senderChar, craft);
			},
        });

		Core().RegisterCommandListener(<CommandListener>{
			id: "item_swap_ask_listener",
			command: "swap-ask",
			func: (sender: number, msg: LSCGMessageModel) => {
				const c = getCharacter(sender);
				if (!c)
					return;
				const senderItem = InventoryGet(c, "ItemHandheld");
				const myItem = InventoryGet(Player, "ItemHandheld");
				if (!senderItem || !myItem)
					return;
				const str = escapeHtml(`${CharacterNickname(c)} would like to swap their ${this.getItemName(senderItem)} for your ${this.getItemName(myItem)}`);
				LSCG_SendLocal(`<span>${str}</span><button style="background-color:green;border-radius:5px;margin:5px" id="swap-accept">Accept</button><button style="background-color:red;border-radius:5px;margin:5px" id="swap-deny">Deny</button>`, false, 10000);

				const timeout = setTimeout(() => {
					if (!c)
						return;
					sendLSCGCommand(c, "swap-respond");
					acceptEle?.remove();
					denyEle?.remove();
				}, 10000);

				const acceptEle = document.getElementById("swap-accept");
				if (acceptEle) {
					acceptEle.addEventListener("click", (evt) => {
						clearTimeout(timeout);
						SendAction(`${CharacterNickname(Player)} agrees and swaps with ${CharacterNickname(c!)}.`);
						this.DoSwap(c!, senderItem!, myItem!);
						acceptEle?.remove();
						denyEle?.remove();
					});
				}
				const denyEle = document.getElementById("swap-deny");
				if (denyEle) {
					denyEle.addEventListener("click", (evt) => {
						clearTimeout(timeout);
						SendAction(`${CharacterNickname(Player)} refuses to swap with ${CharacterNickname(c!)}.`);
						sendLSCGCommand(c!, "swap-respond");
						acceptEle?.remove();
						denyEle?.remove();
					});
				}
			},
		});

		Core().RegisterCommandListener(<CommandListener>{
			id: "item_swap_resp_listener",
			command: "swap-respond",
			func: (sender: number, msg: LSCGMessageModel) => {
				const c = getCharacter(sender);
				if (!c)
					return;
				const senderItem = InventoryGet(c, "ItemHandheld");
				const myItem = InventoryGet(Player, "ItemHandheld");
				if (!senderItem || !myItem)
					return;
				const str = escapeHtml(`${CharacterNickname(c)} refuses to swap with you. Attempt to steal?`);
				LSCG_SendLocal(`<span>${str}</span><button style="background-color:orange;border-radius:5px;margin:5px" id="swap-theft">Theft!</button><button style="background-color:green;border-radius:5px;margin:5px" id="swap-leave">Leave it</button>`, false, 10000);

				const theftEle = document.getElementById("swap-theft");
				if (theftEle) {
					theftEle.addEventListener("click", (evt) => {
						this.SwapRoll(c!, senderItem!);
						theftEle?.remove();
						leaveEle?.remove();
					});
				}

				const leaveEle = document.getElementById("swap-leave");
				if (leaveEle) {
					leaveEle.addEventListener("click", (evt) => {
						theftEle?.remove();
						leaveEle?.remove();
					});
				}
			},
		});

		OnActivity(1, ModuleCategory.ItemUse, (data, sender, msg, metadata) => {
			if (sender?.IsPlayer() && msg == "ChatSelf-ItemArms-StruggleArms") {
				this.PerformTamperProtection("activity");
			}
		});

		OnAction(1, ModuleCategory.ItemUse, (data, sender, msg, metadata) => {
			const target = GetTargetCharacter(data);
			if (!sender?.IsPlayer() && target == Player.MemberNumber && msg == "StruggleAssist") {
				this.PerformTamperProtection("assist", undefined, sender);
			}
		});
    }

	/** Everything C could slap with right now: the penis, a penetrate item in hand, or anything worn that allows it (dildo gag, strap-on panties, horns...). Each has
	 *  its own conditions, which is why this isn't a plain activity prerequisite. */
	SlapItems(C: Character): Item[] {
		const isPenetrate = (item: Item | null): item is Item =>
			!!item && (AdditionalPenetrateItems.includes(item.Asset.Name) || !!InventoryGetItemProperty(item, "AllowActivity")?.includes("PenetrateItem"));
		const items: Item[] = [];

		// The penis is an item in BC, which is where its preview comes from. Like CanUsePenis, it needs the vulva reachable
		const penis = C.Appearance.find(i => i.Asset.Name === "Penis");
		if (penis && C.HasPenis() && !C.HasEffect("Chaste") && !C.IsVulvaChaste() && InventoryPrerequisiteMessage(C, "AccessVulva") === "")
			items.push(penis);

		// Anything else that allows it, wherever it is: a dildo gag, strap-on panties, a horn and so on. Only the hand needs a
		// free hand to swing it. The penis was looked at above, with its own conditions
		for (const item of C.Appearance) {
			const group = item.Asset.Group.Name;
			if (item === penis || item.Asset.Name === "Penis" || !isPenetrate(item))
				continue;
			if (group === "ItemHandheld" && (!C.CanInteract() || C.Effect.includes("MergedFingers")))
				continue;
			items.push(item);
		}
		return items;
	}

	/** The `CharacterItemsForActivity` hook's own logic, extracted unchanged so it can be
	 *  exercised directly by a test without going through the real, hooked global. `results`
	 *  is whatever the real BC implementation (or an earlier-priority hook) already
	 *  produced for `itemType`; this only ever pushes onto it, never replaces it. */
	getItemsForActivityNeed(C: Character, itemType: LSCGActivityName, results: Item[]): Item[] {
		let focusGroup: AssetGroupName | undefined = C?.FocusGroup?.Name ?? undefined;

		const gagTargets = this.GagTargets.filter(t => !!t.MouthItemName).map(t => t.MouthItemName!);
		const neckTargets = this.GagTargets.filter(t => !!t.NeckItemName).map(t => t.NeckItemName!);
		const handTargets = this.GagTargets.filter(t => !!t.HandItemName).map(t => t.HandItemName!);

		if (itemType == "AnyItem") {
			const item = InventoryGet(C, "ItemHandheld");
			if (item) results.push(item);
		} else if (itemType == "GagTakeItem") {
			let item = InventoryGet(C, focusGroup);
			if (focusGroup == "ItemNeck") {
				focusGroup = "Necklace";
				item = InventoryGet(C, focusGroup);
				if (!item || !neckTargets.includes(item.Asset.Name)) {
					focusGroup = "ClothAccessory";
					item = InventoryGet(C, focusGroup);
				}
				if (item && neckTargets.includes(item.Asset.Name))
					results.push(item);
			} else {
				if (item && gagTargets.includes(item.Asset.Name))
					results.push(item);
			}
		} else if (itemType == "GagGiveItem") {
			const item = InventoryGet(C, "ItemHandheld");
			if (item && handTargets.includes(item.Asset.Name)) results.push(item);
		}else if (itemType == "GagToNecklace") {
			const item = InventoryGet(C, focusGroup);
			if (item && gagTargets.includes(item.Asset.Name)) results.push(item);
		} else if (itemType == "NecklaceToGag") {
			const item = InventoryGet(C, "Necklace");
			const altItem = InventoryGet(C, "ClothAccessory");
			if (item && neckTargets.includes(item.Asset.Name))
				results.push(item);
			if (altItem && neckTargets.includes(altItem.Asset.Name))
				results.push(altItem);
		} else if (itemType == "RopeCoil") {
			const item = InventoryGet(C, "ItemHandheld");
			if (item && item.Asset.Name.startsWith("RopeCoil"))
				results.push(item);
		} else if (itemType == "PlushItem") {
			const teddy = InventoryGet(C, "ItemMisc");
			const itemHand = InventoryGet(C, "ItemHandheld");
			if (teddy && teddy.Asset.Name == "TeddyBear")
				results.push(teddy);
			if (itemHand && (ExplicitSqueezableItems.includes(itemHand.Asset.Name) || itemHand.Asset.Name.toLocaleLowerCase().indexOf("plush") > -1 || itemHand.Asset.Name.toLocaleLowerCase().indexOf("pet") > -1))
				results.push(itemHand);
		} else if (itemType == "CameraItem") {
			const item = InventoryGet(C, "ItemHandheld");
			const acc = InventoryGet(C, "ClothAccessory");
			if (item && CameraItems.includes(item.Asset.Name))
				results.push(item);
			else if (acc && CameraItems.includes(acc.Asset.Name))
				results.push(acc);
		} else if (itemType == "MagicItem") {
			const item = InventoryGet(C, "ItemHandheld");
			if (item && MagicWandItems.includes(item.Asset.Name))
				results.push(item);
		} else if (itemType == "SipItem") {
			const item = InventoryGet(C, "ItemHandheld");
			if (item && AdditionalSippableItems.includes(item.Asset.Name) && !results.includes(item))
				results.push(item);
		} else if (itemType == "PourableItem") {
			const item = InventoryGet(C, "ItemHandheld");
			if (item && PourableItems.includes(item.Asset.Name))
				results.push(item);
		} else if (itemType == "FellatioItem") {
			const item = InventoryGet(C, focusGroup);
			if (item && (AdditionalPenetrateItems.includes(item.Asset.Name) || InventoryGetItemProperty(item, "AllowActivity")?.includes("PenetrateItem")))
				results.push(item);
		} else if (itemType == "HeldPenetrateItem") {
			// Only what's in the hand: vanilla's own PenetrateItem also counts a dildo that's stuck in the mouth
			const item = InventoryGet(C, "ItemHandheld");
			if (item && (AdditionalPenetrateItems.includes(item.Asset.Name) || InventoryGetItemProperty(item, "AllowActivity")?.includes("PenetrateItem")))
				results.push(item);
		} else if (itemType == "SlapItem") {
			results.push(...this.SlapItems(C));
		} else if (itemType == "EdibleItem") {
			const item = InventoryGet(C, "ItemHandheld");
			if (item && EdibleItems.includes(item.Asset.Name))
				results.push(item);
			else if (item && isPhraseInString(GetItemNameAndDescriptionConcat(item) ?? "", "edible", true))
				results.push(item);
		} else if (itemType == "ChewableItem") {
			const handItem = InventoryGet(C, "ItemHandheld");
			const mouthItem = InventoryGet(C, "ItemMouth") || InventoryGet(C, "ItemMouth2") || InventoryGet(C, "ItemMouth3");

			if (mouthItem && ChewableItems.includes(mouthItem.Asset.Name))
				results.push(mouthItem);
			else if (mouthItem && isPhraseInString(GetItemNameAndDescriptionConcat(mouthItem) ?? "", "chewable", true))
				results.push(mouthItem);
			else if (!C.IsMouthBlocked() && C.CanTalk()) {
				if (handItem && ChewableItems.includes(handItem.Asset.Name))
					results.push(handItem);
				else if (handItem && isPhraseInString(GetItemNameAndDescriptionConcat(handItem) ?? "", "chewable", true))
					results.push(handItem);
			}
		}
		return results;
	}

	Struggling: boolean = false;

	run(): void {
		this.activities = getModule<ActivityModule>("ActivityModule");

		// Put gag on mouth or neck
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "UseGag" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 80,
				Prerequisite: ["ZoneAccessible", "ZoneNaked", "UseHands", "Needs-GagGiveItem"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemMouth",
					TargetLabel: "Gag Mouth",
					TargetAction: "SourceCharacter gags TargetCharacter with PronounPossessive ActivityAsset.",
					TargetSelfAction: "SourceCharacter gags PronounSelf with PronounPossessive own ActivityAsset.",
					SelfAllowed: true,
				},<ActivityTarget>{
					Name: "ItemNeck",
					TargetLabel: "Place around Neck",
					TargetAction: "SourceCharacter places PronounPossessive ActivityAsset around TargetCharacter's neck.",
					TargetSelfAction: "SourceCharacter places PronounPossessive ActivityAsset around PronounPossessive own neck.",
					SelfAllowed: true,
				},
			],
			CustomPrereqs: [
				{
					Name: "HoldingGag",
					Func: (acting, acted, group) => {
						const location = acted.FocusGroup?.Name ?? group.Name;
						const heldItemName = InventoryGet(acting, "ItemHandheld")?.Asset.Name ?? "";
						const gagTarget = this.GagTargets.find(t => t.HandItemName == heldItemName);

						if (!gagTarget)
							return false;

						if (group.Name == "ItemMouth") {
							const existing = InventoryGet(acted, location);
							if (existing)
								return false;

							const mouthItemName = gagTarget.MouthItemName ?? "";
							const assetGroup = AssetFemale3DCG.find(a => a.Group == location);
							const allowedAssetNames = assetGroup?.Asset.map(a => (<AssetDefinition>a)?.Name ?? a);
							const targetMouthAssetAllowed = (allowedAssetNames?.indexOf(mouthItemName) ?? -1) > -1;

							const itemAlreadyInMouth = InventoryGet(acted, "ItemMouth")?.Asset.Name == gagTarget.MouthItemName 	||
								InventoryGet(acted, "ItemMouth2")?.Asset.Name == gagTarget.MouthItemName 						||
								InventoryGet(acted, "ItemMouth3")?.Asset.Name == gagTarget.MouthItemName;

							return targetMouthAssetAllowed && !itemAlreadyInMouth;
						} else if (location == "ItemNeck") {
							const existing = InventoryGet(acted, gagTarget.OverrideNeckLocation ?? "Necklace");
							return !existing && !!gagTarget.NeckItemName;
						}
						return false;
					},
				},
			],
			CustomAction: {
				Func: (target, data, meta) => {
					if (!target) return false;
					let location: AssetGroupName | undefined = target.FocusGroup?.Name ?? meta?.FocusGroup?.Name;
					const heldItemName = InventoryGet(Player, "ItemHandheld")?.Asset.Name ?? "";
					const gagTarget = this.GagTargets.find(t => t.HandItemName == heldItemName);
					if (gagTarget) {
						if (location == "ItemNeck")
							location = gagTarget.OverrideNeckLocation ?? "Necklace";
						if (location) {
							this.ApplyGag(target, Player, gagTarget, location);
						}
					}
					return true;
				},
			},
			CustomImage: "Assets/Female3DCG/ItemHandheld/Preview/Ballgag.png",
		});

		// Take Gag
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "TakeGag" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 80,
				Prerequisite: ["TargetNeeds-GagTakeItem" as ActivityPrerequisite],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemMouth",
					TargetLabel: "Take Gag",
					TargetAction: "SourceCharacter removes TargetCharacter's ActivityAsset.",
					TargetSelfAction: "SourceCharacter pulls the ActivityAsset from PronounPossessive mouth.",
					SelfAllowed: true,
				}, <ActivityTarget>{
					Name: "ItemNeck",
					TargetLabel: "Take Gag",
					TargetAction: "SourceCharacter takes TargetCharacter's ActivityAsset from around TargetPronounPossessive neck.",
					TargetSelfAction: "SourceCharacter takes PronounPossessive own ActivityAsset from around PronounPossessive neck.",
					SelfAllowed: true,
				},
			],
			CustomPrereqs: [
				{
					Name: "TargetIsGagged",
					Func: (acting, acted, group) => {
						let location = acted.FocusGroup?.Name! as AssetGroupName;
						let item: Item | null;
						let gagTarget: GagTarget | undefined;

						if (acting.IsRestrained())
							return false;

						if (location == "ItemNeck") {
							location = "Necklace";
							item = InventoryGet(acted, location);
							gagTarget = this.GagTargets.find(t => !!item && t.NeckItemName == item?.Asset.Name && !!t.HandItemName);
							if (!gagTarget) {
								location = "ClothAccessory";
								item = InventoryGet(acted, location);
								gagTarget = this.GagTargets.find(t => !!item && t.NeckItemName == item?.Asset.Name && !!t.HandItemName);
							}
						} else {
							if (InventoryGroupIsBlocked(acted, location as AssetGroupItemName))
								return false;
							item = InventoryGet(acted, location);
							gagTarget = this.GagTargets.find(t => !!item && t.MouthItemName == item?.Asset.Name && !!t.HandItemName);
						}

						if (!!item && !!gagTarget) {
							if (!!item.Property && item.Property.Effect && item.Property.Effect.indexOf("Lock") > -1)
								return false;

							const validParams = ValidationCreateDiffParams(acted, acting.MemberNumber!);
							if (!ValidationCanRemoveItem(item!, validParams, false))
								return false;
						}

						return !InventoryGet(acting, "ItemHandheld") && !!gagTarget;
					},
				},
			],
			CustomAction: {
				Func: (target, data, meta) => {
					if (!target)
						return;
					let location: AssetGroupName | undefined = target.FocusGroup?.Name ?? meta?.FocusGroup?.Name;
					let itemName: string | undefined;
					let gagTarget: GagTarget | undefined;
					if (location == "ItemNeck") {
						location = "Necklace";
						itemName = InventoryGet(target, location)?.Asset.Name ?? undefined;
						gagTarget = this.GagTargets.find(t => !!itemName && t.NeckItemName == itemName);
						if (!gagTarget) {
							location = "ClothAccessory";
							itemName = InventoryGet(target, location)?.Asset.Name ?? undefined;
							gagTarget = this.GagTargets.find(t => !!itemName && t.NeckItemName == itemName);
						}
					} else {
						itemName = InventoryGet(target, location)?.Asset.Name ?? undefined;
						gagTarget = this.GagTargets.find(t => !!itemName && t.MouthItemName == itemName);
					}

					if (!!gagTarget && location)
						this.TakeGag(target, Player, gagTarget, location);
				},
			},
			CustomImage: "Assets/Female3DCG/ItemMouth/Preview/BallGag.png",
		});

		// Gag With Necklace
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "NecklaceToGag" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 80,
				Prerequisite: ["UseHands", "TargetNeeds-NecklaceToGag"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemMouth",
					TargetLabel: "Move to Mouth",
					TargetAction: "SourceCharacter moves TargetCharacter's ActivityAsset up to TargetPronounPossessive mouth.",
					TargetSelfAction: "SourceCharacter moves PronounPossessive own ActivityAsset up to PronounPossessive mouth.",
					SelfAllowed: true,
				},
			],
			CustomPrereqs: [
				{
					Name: "TargetIsWearingGagNecklace",
					Func: (acting, acted, group) => {
						const location = acted.FocusGroup?.Name ?? group.Name;
						const existing = InventoryGet(acted, location);
						if (existing)
							return false;
						let gagTarget = this.GagTargets.find(t => t.NeckItemName == (InventoryGet(acted, "Necklace")?.Asset.Name ?? ""));
						if (!gagTarget) gagTarget = this.GagTargets.find(t => t.NeckItemName == (InventoryGet(acted, "ClothAccessory")?.Asset.Name ?? "") && t.OverrideNeckLocation == "ClothAccessory");
						if (!gagTarget)
							return false;
						const mouthItemName = gagTarget.MouthItemName ?? "";
						const assetGroup = AssetFemale3DCG.find(a => a.Group == location);
						const allowedAssetNames = assetGroup?.Asset.map(a => (<AssetDefinition>a)?.Name ?? a);
						const targetMouthAssetAllowed = (allowedAssetNames?.indexOf(mouthItemName) ?? -1) > -1;
						return targetMouthAssetAllowed;
					},
				},
			],
			CustomAction: {
				Func: (target, data, meta) => {
					if (!target) return;
					const activityAsset = meta?.ActivityAsset;
					const location = target.FocusGroup?.Name ?? meta?.FocusGroup?.Name;
					if (!location || !activityAsset) return;
					const heldItemName = InventoryGet(target, activityAsset.Group.Name)?.Asset.Name ?? "";
					const gagTarget = this.GagTargets.find(t => t.NeckItemName == heldItemName);
					//if (!gagTarget) gagTarget = this.GagTargets.find(t => t.NeckItemName == (InventoryGet(target, "ClothAccessory")?.Asset.Name ?? "") && t.OverrideNeckLocation == "ClothAccessory");
					if (gagTarget) {
						this.ApplyGag(target, target, gagTarget, location, gagTarget.OverrideNeckLocation ?? "Necklace");
					}
				},
			},
			CustomImage: "Assets/Female3DCG/Necklace/Preview/NecklaceBallGag.png",
		});

		// Move Gag to Necklace
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "GagToNecklace" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 80,
				Prerequisite: ["UseHands", "TargetNeeds-GagToNecklace" as ActivityPrerequisite],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemMouth",
					TargetLabel: "Wear around Neck",
					TargetAction: "SourceCharacter removes TargetCharacter's ActivityAsset, letting it hang around their neck.",
					TargetSelfAction: "SourceCharacter removes the ActivityAsset from PronounPossessive mouth and lets it hang around PronounPossessive neck.",
					SelfAllowed: true,
				},
			],
			CustomPrereqs: [
				{
					Name: "TargetIsGaggedWithNecklace",
					Func: (acting, acted, group) => {
						const location = acted.FocusGroup?.Name ?? group.Name;
						const item = InventoryGet(acted, location);

						if (InventoryGroupIsBlocked(acted, location as AssetGroupItemName))
							return false;

						if (item) {
							if (!!item.Property && item.Property.Effect && item.Property.Effect.indexOf("Lock") > -1)
								return false;

							const validParams = ValidationCreateDiffParams(acted, acting.MemberNumber!);
							if (!ValidationCanRemoveItem(item!, validParams, false))
								return false;
						}

						const gagTarget = this.GagTargets.find(t => t.MouthItemName == item?.Asset.Name && !!t.NeckItemName);

						return !!gagTarget &&
						!InventoryGet(acted, gagTarget?.OverrideNeckLocation ?? "Necklace") &&
						this.GagTargets.map(t => t.MouthItemName).indexOf(item?.Asset.Name ?? "") > -1;
					},
				},
			],
			CustomAction: {
				Func: (target, data, meta) => {
					if (!target)
						return;
					const location = target.FocusGroup?.Name ?? meta?.FocusGroup?.Name;
					if (!location) return;
					const mouthItemName = InventoryGet(target, location)?.Asset.Name ?? "";
					const gagTarget = this.GagTargets.find(t => t.MouthItemName == mouthItemName);
					if (gagTarget)
						this.TakeGag(target, target, gagTarget, location, gagTarget?.OverrideNeckLocation ?? "Necklace");
				},
			},
			CustomImage: "Assets/Female3DCG/ItemMouth/Preview/BallGag.png",
		});

		// Tie Up
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "TieUp" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 80,
				Prerequisite: ["UseHands", "ZoneAccessible", "Needs-RopeCoil" as ActivityPrerequisite],
			},
			Targets: this.GetHempRopeLocations().map(loc => <ActivityTarget>{
						Name: loc.Location,
						TargetLabel: "Tie Up",
						TargetAction: `SourceCharacter swiftly wraps PronounPossessive rope around TargetCharacter's ${loc.LocationLabel}, binding TargetPronounPossessive tightly.`,
						TargetSelfAction: `SourceCharacter wraps PronounPossessive rope around PronounPossessive ${loc.LocationLabel} tightly.`,
						SelfAllowed: true,
					}),
			CustomPrereqs: [
				{
					Name: "HasCoiledRope",
					Func: (acting, acted, group) => {
						const location = acted.FocusGroup?.Name ?? group.Name;
						if (!location)
							return false;
						const blocked = (location.startsWith("ItemTorso") || location == "ItemPelvis") ? !InventoryDoItemsExposeGroup(acted, "ItemTorso", ["Cloth"]) : false;

						return !blocked &&
							InventoryGet(acting, "ItemHandheld")?.Asset.Name.startsWith("RopeCoil") &&
							!InventoryGet(acted, location);
					},
				},
			],
			CustomAction: {
				Func: (target, data, meta) => {
					if (!target)
						return;
					const location = target.FocusGroup?.Name ?? meta?.FocusGroup?.Name;
					const ropeTarget = this.GetHempRopeLocations().find(loc => loc.Location == location);
					if (ropeTarget)
						this.TieUp(target, Player, ropeTarget);
				},
			},
			CustomImage: "Assets/Female3DCG/ItemArms/Preview/HempRope.png",
		});

		// Steal
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "Steal" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 50,
				Prerequisite: ["UseHands", "TargetNeeds-AnyItem"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemHands",
					TargetLabel: "Steal",
					TargetAction: "SourceCharacter grabs at TargetCharacters hands, trying to steal TargetPronounPossessive item.",
					SelfAllowed: false,
				},
			],
			CustomPrereqs: [
				{
					Name: "CanSteal",
					Func: (acting, acted, group) => { // Clip acting and acted here due to reverse == true
						if (acted.FocusGroup?.Name != "ItemHandheld" || InventoryGet(acted, "ItemHands") != null)
							return false;
						const item = InventoryGet(acted, "ItemHandheld");
						if (!item)
							return false;
						const OnCooldown = this.failedStealTime > 0 && (this.failedStealTime + 60000) > CommonTime(); // 1 minute cooldown on steal attempts.
						const validParams = ValidationCreateDiffParams(acted, acting.MemberNumber!);
						const allowed = ValidationCanRemoveItem(item!, validParams, false);
						return !OnCooldown && allowed && !InventoryGet(acting, "ItemHandheld");
					},
				},
			],
			CustomAction: {
				Func: (target) => {
					// Sends its own message; suppress the generic activity text (#812)
					if (target)
						this.TrySteal(target, Player, InventoryGet(target, "ItemHandheld")!);
					return false;
				},
			},
			CustomImage: "Icons/Dress.png",
		});

		// Swap
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "Swap" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 50,
				Prerequisite: ["Needs-AnyItem", "TargetNeeds-AnyItem", "UseHands"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemHands",
					TargetLabel: "Swap",
					TargetAction: "SourceCharacter trades with TargetCharacter, taking TargetPronounPossessive item.",
					SelfAllowed: false,
				},
			],
			CustomPrereqs: [
				{
					Name: "CanSwap",
					Func: (acting, acted, group) => { // Clip acting and acted here due to reverse == true
						if (acted.FocusGroup?.Name != "ItemHandheld" || InventoryGet(acted, "ItemHands") != null)
							return false;
						const tgtItem = InventoryGet(acted, "ItemHandheld");
						const srcItem = InventoryGet(acting, "ItemHandheld");
						if (!tgtItem || !srcItem)
							return false;
						const OnCooldown = this.failedStealTime > 0 && (this.failedStealTime + 60000) > CommonTime(); // 1 minute cooldown on steal attempts.
						const tgtValidParams = ValidationCreateDiffParams(acted, acting.MemberNumber!);
						const srcValidParams = ValidationCreateDiffParams(acting, acting.MemberNumber!);
						const allowed = ValidationCanRemoveItem(tgtItem!, tgtValidParams, false) && ValidationCanRemoveItem(srcItem!, srcValidParams, false);
						return !OnCooldown && allowed;
					},
				},
			],
			CustomAction: {
				Func: (target) => {
					// Sends its own message; suppress the generic activity text (#812)
					if (target)
						this.TrySwap(target, InventoryGet(target, "ItemHandheld")!);
					return false;
				},
			},
			CustomImage: "Icons/Dress.png",
		});

		// Give
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "Give" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 50,
				Prerequisite: ["UseHands", "ZoneAccessible", "TargetZoneAccessible", "Needs-AnyItem"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemHands",
					TargetLabel: "Give Item",
					TargetAction: "SourceCharacter gives PronounPossessive ActivityAsset to TargetCharacter.",
					SelfAllowed: false,
				},
			],
			CustomPrereqs: [
				{
					Name: "CanGive",
					Func: (acting, acted, group) => {
						if (acted.FocusGroup?.Name != "ItemHandheld" || InventoryGet(acted, "ItemHands") != null)
							return false;
						const emptyTargetHands = !InventoryGet(acted, "ItemHandheld");
						const sourceItem = InventoryGet(acting, "ItemHandheld");
						return emptyTargetHands && !!sourceItem;
					},
				},
			],
			CustomAction: {
				Func: (target) => {
					// Sends its own message; suppress the generic activity text (#812)
					if (target)
						this.GiveItem(target, Player);
				},
			},
			CustomImage: "Icons/Dress.png",
		});

		// Shark Bite
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "SharkBite" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 50,
				Prerequisite: ["UseHands", "Needs-AnyItem"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemArms",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter's arm.",
					SelfAllowed: false,
				}, <ActivityTarget>{
					Name: "ItemBoots",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter's foot.",
					SelfAllowed: false,
				}, <ActivityTarget>{
					Name: "ItemBreast",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter's breast.",
					SelfAllowed: false,
				}, <ActivityTarget>{
					Name: "ItemButt",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter's butt.",
					SelfAllowed: false,
				}, <ActivityTarget>{
					Name: "ItemEars",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter's ear.",
					SelfAllowed: false,
				}, <ActivityTarget>{
					Name: "ItemFeet",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter's leg.",
					SelfAllowed: false,
				},  <ActivityTarget>{
					Name: "ItemHands",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter on the hand.",
					SelfAllowed: false,
				},  <ActivityTarget>{
					Name: "ItemLegs",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter in the thigh.",
					SelfAllowed: false,
				},  <ActivityTarget>{
					Name: "ItemNeck",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter on the neck.",
					SelfAllowed: false,
				},  <ActivityTarget>{
					Name: "ItemNipples",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset bites TargetCharacter's nipple.",
					SelfAllowed: false,
				},  <ActivityTarget>{
					Name: "ItemTorso",
					TargetLabel: "Shark Bite",
					TargetAction: "SourceCharacter's ActivityAsset chomps on TargetCharacter.",
					SelfAllowed: false,
				},
			],
			CustomPrereqs: [
				{
					Name: "HasShark",
					Func: (acting, acted, group) => {
						const sourceItem = InventoryGet(acting, "ItemHandheld");
						return !!sourceItem && sourceItem.Asset.Name == "Shark";
					},
				},
			],
			CustomImage: "Assets/Female3DCG/ItemHandheld/Preview/Shark.png",
		});

		// Item Boop
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "ItemBoop" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 50,
				Prerequisite: ["UseHands", "Needs-AnyItem"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemNose",
					TargetLabel: "Boop",
					TargetAction: "SourceCharacter boops TargetCharacter's nose with PronounPossessive ActivityAsset.",
					SelfAllowed: false,
				},
			],
		});

		// Plush Hug
		this.activities.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "PlushHug" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 50,
				Prerequisite: ["UseHands", "Needs-PlushItem"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemHands",
					TargetLabel: "Squeeze",
					TargetAction: "SourceCharacter hugs PronounPossessive ActivityAsset tightly.",
					SelfAllowed: true,
					SelfOnly: true,
				},
			],
		});

		this.activities.AddActivity({
            Activity: <Activity>{
                Name: "TakePhoto" as ActivityName,
                MaxProgress: 50,
                MaxProgressSelf: 50,
                Prerequisite: ["UseHands", "Needs-CameraItem"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemArms",
					TargetLabel: "Take Photo",
					TargetSelfLabel: "Take Selfie",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter snaps a photo of TargetCharacter.",
                    TargetSelfAction: "SourceCharacter takes a selfie.",
                },
            ],
            CustomAction: {
                Func: (target) => {
                    this.TakePhoto(target, "body", this.quiet);
                    return !this.quiet; // quiet: nothing is sent to the room
                },
            },
            CustomImage: "Assets/Female3DCG/ClothAccessory/Preview/Camera1.png",
        });

		// One photo, sent once for each part picked in the flyout. Only with somewhere to send it.
		this.activities.AddActivity({
			Activity: <Activity>{
				Name: "TakePhotoSuite" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 50,
				Prerequisite: ["UseHands", "Needs-CameraItem"],
			},
			CustomPrereqs: [{ Name: "CanPhotoSuite", Func: () => !!getModule<PhotoArtModule>("PhotoArtModule")?.Enabled }],
			Targets: [
				<ActivityTarget>{
					Name: "ItemArms",
					TargetLabel: "Take Photo Suite",
					TargetSelfLabel: "Take Selfie Suite",
					SelfAllowed: true,
					TargetAction: "SourceCharacter snaps a set of photos of TargetCharacter.",
					TargetSelfAction: "SourceCharacter takes a set of selfies.",
				},
			],
			CustomAction: {
				Func: (target) => {
					this.TakePhotoSuite(target, this.quiet);
					return !this.quiet;
				},
			},
			CustomImage: "Assets/Female3DCG/ClothAccessory/Preview/Camera1.png",
		});

		// A photo of one part of someone: the picture still shows the whole of them, and the prompt says what to frame.
		for (const zone of ZONE_ACTIVITIES) {
			this.activities.AddActivity({
				Activity: <Activity>{
					Name: zone.name as ActivityName,
					MaxProgress: 50,
					MaxProgressSelf: 50,
					Prerequisite: ["UseHands", "Needs-CameraItem"],
				},
				Targets: zone.groups.map(group => <ActivityTarget>{
					Name: group,
					TargetLabel: zone.label,
					TargetSelfLabel: zone.selfLabel,
					SelfAllowed: true,
					TargetAction: zone.action,
					TargetSelfAction: zone.selfAction,
				}),
				CustomAction: {
					Func: (target) => {
						this.TakePhoto(target, zone.zone, this.quiet);
						return !this.quiet;
					},
				},
				CustomImage: "Assets/Female3DCG/ClothAccessory/Preview/Camera1.png",
			});
		}

		this.activities.AddActivity({
			Activity: <Activity>{
				Name: "SelfieWith" as ActivityName,
				MaxProgress: 50,
				Prerequisite: ["UseHands", "Needs-CameraItem"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemArms",
					TargetLabel: "Take Selfie With",
					SelfAllowed: false,
					TargetAction: "SourceCharacter takes a selfie with TargetCharacter.",
				},
			],
			CustomAction: {
				Func: (target) => {
					this.TakeSelfieWith(target, this.quiet);
					return !this.quiet;
				},
			},
			CustomImage: "Assets/Female3DCG/ClothAccessory/Preview/Camera1.png",
		});
	}

	/** Whether the player's phone is set to take photos quietly: nothing is said in the room, and only the one photographed is told. */
	private get quiet(): boolean {
		return !!getModule<PhotoArtModule>("PhotoArtModule")?.settings.quiet;
	}

	/** `silent`: nothing is said in the room, and only they are told, privately. */
	TakeSelfieWith(C: Character | null, silent = false) {
		if (!C || C.IsPlayer()) return;
		const distance = distanceTo(C);
		frameSelfie();
		const photo = this.RenderSelfie(C);
		this.notifyPhoto(C, silent);
		getModule<PhotoArtModule>("PhotoArtModule")?.OnSelfieWith(C, photo, distance);
	}

	/** Flashes their screen, and when the room wasn't told, says in private that it happened. */
	private notifyPhoto(C: Character, silent: boolean): void {
		if (silent && C.IsPlayer()) return; // a quiet selfie has no one to tell
		sendLSCGCommand(C, "photo", silent ? [{ name: "silent", value: true }] : []);
		if (silent) LSCG_SendLocal(`You quietly took a photo of ${CharacterNickname(C)}. Only they were told.`);
	}

	TakePhoto(C: Character | null, zone: PhotoZone = "body", silent = false) {
		if (!C) {
			return;
		}

		frameSelfie(zone);
		this.notifyPhoto(C, silent);
		this.finishPhoto(C, zone);
	}

	TakePhotoSuite(C: Character | null, silent = false) {
		if (!C) return;
		frameAtArmsLength();
		this.notifyPhoto(C, silent);
		getModule<PhotoArtModule>("PhotoArtModule")?.OnPhotoSuite(C, this.RenderPhoto(C), this.RenderPhoto(C, false));
	}

	/** Draws the pictures and hands them over: a flyout with the options to send it out, if those are on. */
	private finishPhoto(C: Character, zone: PhotoZone): void {
		const PhotoImg = this.RenderPhoto(C);
		getModule<PhotoArtModule>("PhotoArtModule")?.OnPhoto(C, PhotoImg, this.RenderPhoto(C, false), zone);
	}

	/** `C` in front of the room's blurred background, or alone on white, as a PNG data URL. Draws over MainCanvas, which
	 *  BC redraws next frame. */
	RenderPhoto(C: Character, backdrop = true): string {
		return this.capture(500, [C], backdrop, () => DrawCharacter(C, 0, 0, 1));
	}

	/** You on the left and `other` on the right, both in full: how far apart they are is left to the prompt. */
	RenderSelfie(other: Character): string {
		return this.capture(1000, [Player, other], true, () => {
			DrawCharacter(Player, 0, 0, 1);
			DrawCharacter(other, 500, 0, 1);
		});
	}

	private capture(width: number, characters: Character[], backdrop: boolean, draw: () => void): string {
		// Your own camera is redrawn out of your hand, which it's only missing from while the picture is built.
		const redrawn = characters.filter(c => c.Appearance.some(item => heldCamera(c, item)));
		redrawn.forEach(c => {
			const appearance = c.Appearance;
			c.Appearance = appearance.filter(item => !heldCamera(c, item));
			try {
				CharacterLoadCanvas(c);
			} finally {
				c.Appearance = appearance;
			}
		});

		CommonPhotoMode = true;

		const focused = characters.map(c => c.FocusGroup);
		characters.forEach(c => c.FocusGroup = null);

		const tempIcons = ChatRoomHideIconState;
		ChatRoomHideIconState = 3;

		const bgRect = RectMakeRect(0, 0, ChatRoomCharacterViewWidth, ChatRoomCharacterViewHeight);
		let backgroundURL = "";
		const bgName = ChatRoomData?.Background ?? "";
		const itemBackground = DrawGetCustomBackground(Player);
		const roomImage = customRoomURL();
		if (itemBackground) {
			backgroundURL = `Backgrounds/${itemBackground}.jpg`;
		} else if (roomImage) {
			backgroundURL = roomImage;
		} else if (bgName) {
			backgroundURL = `Backgrounds/${bgName}.jpg`;
		}

		DrawRect(0, 0, 1000, 1000, "White");
		if (backdrop) DrawRoomBackground(backgroundURL, bgRect, {
			blur: 4,
			darken: .8,
			inverted: false,
		});
		//ChatRoomCharacterViewDrawBackground(ChatRoomData?.Background ?? "", 0, 1, 1, false);
		draw();

		// Capture screen as image URL
		const ImgData = /** @type {HTMLCanvasElement} */ (<any>document?.getElementById("MainCanvas"))?.getContext("2d").getImageData(0, 0, width, 1000);
		const PhotoCanvas = document.createElement("canvas");
		PhotoCanvas.width = width;
		PhotoCanvas.height = 1000;
		PhotoCanvas?.getContext("2d")?.putImageData(ImgData, 0, 0);
		const PhotoImg = PhotoCanvas.toDataURL("image/png");

		CommonPhotoMode = false;
		characters.forEach((c, i) => c.FocusGroup = focused[i]);
		ChatRoomHideIconState = tempIcons;
		redrawn.forEach(c => CharacterLoadCanvas(c));

		return PhotoImg;
	}

    unload(): void {
        removeAllHooksByModule(ModuleCategory.ItemUse);
        this.removeQAPanel();
    }

	get d20(): number {
		return getRandomInt(20) + 1;
	}

	getRollMod(C: Character, Opponent?: Character, isAggressor: boolean = false): number {
		const buffState = (C as OtherCharacter)?.LSCG?.StateModule?.states?.find(s => s.type == "buffed");
		const protectedState = (C as OtherCharacter)?.LSCG?.StateModule?.states?.find(s => s.type == "protected");

		// Dominant vs Submissive ==> -3 to +3 modifier
		const dominanceMod = Math.floor(getDominance(C) / 33);
		// +5 if we own our opponent
		const ownershipMod = Opponent?.IsOwnedByMemberNumber(C.MemberNumber!) ? 5 : 0;
		// -4 if we're restrained
		const restrainedMod = C.IsRestrained() ? -4 : 0;
		// If edged, -0 to -4 based on arousal
		const edgingMod = C.IsEdged() ? (Math.floor((C.ArousalSettings?.Progress ?? 0) / 25) * -1) : 0;
		// -5 if we're incapacitated, automatic failure if we're also defending
		const incapacitatedMod = IsIncapacitated(C.IsPlayer() ? C as PlayerCharacter : C as OtherCharacter) ? (isAggressor ? 5 : 100) * -1 : 0;
		// -2 for each level of choking, or of being short of breath
		const collar = C.IsPlayer() ? getModule<CollarModule>("CollarModule") : null;
		const theirs = collar ? undefined : (C as OtherCharacter).LSCG?.CollarModule;
		const choke = collar ? collar.totalChokeLevel : theirs?.breath?.choke ?? theirs?.chokeLevel ?? 0;
		const air = collar ? collar.breath : estimateBreath(theirs?.breath, theirs?.breathReceivedAt);
		const breathMod = breathImpairment(choke, air ?? BREATH_MAX) * -2;
		// +/- 5 for buff state
		const buffMod = (!buffState || !buffState.active) ? 0 : ((buffState.extensions["negative"] ?? false) ? -5 : 5);
		// +5 magic barrier
		const protectedMod = (!protectedState || !protectedState.active) ? 0 : +5;

		const finalMod = dominanceMod + ownershipMod + restrainedMod + edgingMod + incapacitatedMod + breathMod + buffMod + protectedMod;

		console.debug(`${CharacterNickname(C)} is ${isAggressor ? "rolling against" : "defending against"} ${!Opponent ? "nobody" : CharacterNickname(Opponent)} [${finalMod}] --
		dominanceMod: ${dominanceMod}
		ownershipMod: ${ownershipMod}
		restrainedMod: ${restrainedMod}
		edgingMod: ${edgingMod}
		incapacitatedMod: ${incapacitatedMod}
		breathMod: ${breathMod}
		buffMod: ${buffMod}
		`);

		return finalMod;
	}

	UnopposedActivityRoll(C: Character) {
		const roll = new ActivityRoll(this.d20, this.getRollMod(C));
		console.debug(`LSCG Roll: ${CharacterNickname(C)} [${roll.Total}]`);
		return roll;
	}

	MakeActivityCheck(attacker: Character, defender: Character): ActivityCheck {
		const attackRoll = new ActivityRoll(this.d20, this.getRollMod(attacker, defender, true));
		const defendRoll = new ActivityRoll(this.d20, this.getRollMod(defender, attacker, false));
		console.debug(`LSCG Roll: ${CharacterNickname(attacker)} [${attackRoll.Total}] -- ${CharacterNickname(defender)} [${defendRoll.Total}]`);
		return <ActivityCheck>{
			AttackerRoll: attackRoll,
			DefenderRoll: defendRoll,
		};
	}

	GetHempRopeLocations(): RopeTarget[] {
		return AssetFemale3DCG.filter(g => g.Asset.some(a => (a as AssetDefinition)?.Name == "HempRope")).map(g => <RopeTarget>{
			Location: g.Group,
			LocationLabel: g.Group.substring(4).toLocaleLowerCase(),
			ItemName: "HempRope",
		}).concat([
			{
				Location: "ItemHead",
				LocationLabel: "eyes",
				ItemName: "RopeBlindfold",
			},{
				Location: "ItemNeck",
				LocationLabel: "neck",
				ItemName: "NeckRope",
			},{
				Location: "ItemTorso",
				LocationLabel: "breasts",
				ItemName: "HempRopeHarness",
				Type: 3,
			},{
				Location: "ItemTorso2",
				LocationLabel: "waist",
				ItemName: "HempRopeHarness",
				Type: 1,
			},{
				Location: "ItemBoots",
				LocationLabel: "toes",
				ItemName: "ToeTie",
			},
		]);
	}

	/** The ball gag's colorable layer names, in ColorIndex order, per slot. The mouth, necklace and hand versions are
	 *  different assets with different layers and orders. Read live from the asset when possible; this is the fallback. */
	static readonly BallGagLayers: Record<"mouth" | "neck" | "hand", string[]> = {
		mouth: ["Ball", "Strap", "Lock"],
		neck: ["Strap", "Ball"],
		hand: ["Ball"], // a single unnamed layer: the ball
	};

	private _ballGagSlot(location: string): "mouth" | "neck" | "hand" | undefined {
		if (location?.startsWith("ItemMouth")) return "mouth";
		if (location == "Necklace") return "neck";
		if (location == "ItemHandheld") return "hand";
		return undefined;
	}

	/** Colorable layer names for the ball gag asset in a slot, ordered by ColorIndex. Unnamed layers are the ball. */
	private _ballGagLayerNames(slot: "mouth" | "neck" | "hand", assetName?: string): string[] {
		const fallback = ItemUseModule.BallGagLayers[slot];
		const group = slot == "mouth" ? "ItemMouth" : slot == "neck" ? "Necklace" : "ItemHandheld";
		const name = assetName ?? (slot == "mouth" ? "BallGag" : slot == "neck" ? "NecklaceBallGag" : "Ballgag");
		try {
			const layers = AssetGet("Female3DCG", group as AssetGroupName, name)?.Layer?.filter(l => l.AllowColorize);
			if (!layers?.length) return fallback;
			const names: string[] = [];
			for (const l of layers) names[l.ColorIndex ?? names.length] ??= l.Name ?? "Ball";
			return names.length ? names : fallback;
		} catch {
			return fallback;
		}
	}

	_handleWeirdColorStuff(itemToMove: Item, gagTarget: GagTarget, sourceLocation: string, targetLocation: string): ItemColor | undefined {
		const color = itemToMove?.Color;
		const srcSlot = this._ballGagSlot(sourceLocation);
		const tgtSlot = this._ballGagSlot(targetLocation);
		if (!color || gagTarget.MouthItemName != "BallGag" || !srcSlot || !tgtSlot)
			return color;

		// Colors by layer name, from the source asset's layers. A lone string colors every layer.
		const srcNames = this._ballGagLayerNames(srcSlot, itemToMove?.Asset?.Name);
		const byName: Record<string, string> = {};
		srcNames.forEach((n, i) => byName[n] = (Array.isArray(color) ? color[i] : color) ?? "Default");
		// A hand ball gag has one color for the whole thing, so it paints the strap as well as the ball.
		if (srcSlot == "hand") byName["Strap"] = byName["Ball"];

		let result: string[] = this._ballGagLayerNames(tgtSlot).map(n => byName[n] ?? "Default");
		if (tgtSlot == "neck" && result.every(c => c == "Default"))
			result = this._ballGagLayerNames("neck").map(n => n == "Ball" ? "#BC3030" : "#828282"); // necklace's real defaults
		return result as ItemColor;
	}

	ApplyGag(target: Character, source: Character, gagTarget: GagTarget, targetLocation: AssetGroupName, sourceLocation: AssetGroupName = "ItemHandheld") {
		const gagItem = InventoryGet(source, sourceLocation);
		const sourceItemName = (sourceLocation == "ItemHandheld" ? gagTarget.HandItemName : gagTarget.NeckItemName) ?? "";
		const targetItemName = (targetLocation?.startsWith("ItemMouth") ? gagTarget.MouthItemName : gagTarget.NeckItemName) ?? "";
		if (!!gagItem && gagItem.Asset.Name == sourceItemName) {
			if (!(gagTarget.LeaveHandItem && sourceLocation == "ItemHandheld")) InventoryRemove(source, sourceLocation, source.MemberNumber != target.MemberNumber);
			const color = this._handleWeirdColorStuff(gagItem, gagTarget, sourceLocation, targetLocation);
			InventoryWear(target, targetItemName, targetLocation, color, undefined, source.MemberNumber, gagItem?.Craft, false);
			const gag = InventoryGet(target, targetLocation);
			//if (!!gag) gag.Color = color;
			if (!!gagTarget.PreferredTypes && gagTarget.PreferredTypes.length > 0) {
				const prefType = gagTarget.PreferredTypes.find(tgt => tgt.Location == targetLocation) ?? gagTarget.PreferredTypes.find(tgt => targetLocation.startsWith(tgt.Location));
				if (!!gag && !!prefType) {
					if (!gag.Property) gag.Property = {};
					if (!gag.Property.TypeRecord)
						gag.Property.TypeRecord = {"typed": prefType.Type};
					else
						gag!.Property!.TypeRecord["typed"] = prefType.Type;
				}
			}
			// Stamp the source neck item so TakeGag can restore the exact scarf type
			if (sourceLocation !== "ItemHandheld" && !!gagTarget.NeckItemName && !!gag) {
				if (!gag.Property) gag.Property = {};
				(gag.Property as any).LSCGNeckSource = gagTarget.NeckItemName;
			}
			ChatRoomCharacterUpdate(source);
			ChatRoomCharacterUpdate(target);
		}
    }

	TakeGag(target: Character, source: Character, gagTarget: GagTarget, sourceLocation: AssetGroupName, targetLocation: AssetGroupName = "ItemHandheld") {
		const gag = InventoryGet(target, sourceLocation);
		const existing = InventoryGet(source, targetLocation);
		const sourceItemName = (sourceLocation.startsWith("ItemMouth") ? gagTarget.MouthItemName : gagTarget.NeckItemName) ?? "";
		let targetItemName = (targetLocation == "ItemHandheld" ? gagTarget.HandItemName : gagTarget.NeckItemName) ?? "";
		// Restore original neck item if it was stamped when the gag was applied
		if (targetLocation !== "ItemHandheld") {
			const neckSource = (gag?.Property as any)?.LSCGNeckSource as string | undefined;
			if (neckSource && this.GagTargets.some(t => t.NeckItemName === neckSource))
				targetItemName = neckSource;
		}
		if (!gag || !!existing || gag.Asset.Name != sourceItemName)
			return;
		const validParams = ValidationCreateDiffParams(target, source.MemberNumber!);
		if (ValidationCanRemoveItem(gag!, validParams, false)) {
			InventoryRemove(target, sourceLocation, true);
			const craft = gag.Craft;
			if (craft) {
				delete craft.Effects.Large;
				delete craft.Effects.Small;
			}
			const color = this._handleWeirdColorStuff(gag, gagTarget, sourceLocation, targetLocation);
			const item = InventoryWear(source, targetItemName, targetLocation, color, undefined, source.MemberNumber, craft, false);
			//if (!!item) item.Color = color;
			if (!!gagTarget.PreferredTypes && gagTarget.PreferredTypes.length > 0) {
				const prefType = gagTarget.PreferredTypes.find(tgt => tgt.Location == targetLocation) ?? gagTarget.PreferredTypes.find(tgt => targetLocation.startsWith(tgt.Location));
				if (!!item && !!prefType) {
					if (!item.Property) item.Property = {};
					if (!item.Property.TypeRecord)
						item.Property.TypeRecord = {"typed": prefType.Type};
					else
						item!.Property!.TypeRecord["typed"] = prefType.Type;
				}
			}
			ChatRoomCharacterUpdate(target);
			ChatRoomCharacterUpdate(source);
		}
	}

	TieUp(target: Character, source: Character, rope: RopeTarget) {
		const handRope = InventoryGet(source, "ItemHandheld");
		if (handRope?.Asset.Name.startsWith("RopeCoil")) {
			const ropeTie = InventoryWear(target, rope.ItemName, rope.Location, handRope?.Color, SkillGetWithRatio(Player, "Bondage"), source.MemberNumber, handRope?.Craft);
			if (!!rope.Type && !!ropeTie)
				(<any>ropeTie!.Property!.TypeRecord) = {"typed": rope.Type};
			ChatRoomCharacterUpdate(target);
		}
	}

	getItemName(item: Item) {
		return item.Craft?.Name ?? item.Asset.Description.toLocaleLowerCase();
	}

	GiveItem(target: Character, source: Character) {
		const item = InventoryGet(source, "ItemHandheld");
		if (!item)
			return;
		InventoryRemove(source, "ItemHandheld", false);
		const newItem = InventoryWear(target, item?.Asset.Name!, "ItemHandheld", item?.Color, item?.Difficulty, source.MemberNumber, item?.Craft, false);
		if (newItem) newItem.Property = item.Property;
		setTimeout(() => ChatRoomCharacterUpdate(source));
		setTimeout(() => ChatRoomCharacterUpdate(target));
	}

	TrySteal(target: Character, source: Character, item: Item) {
		SendAction(`${CharacterNickname(Player)} grabs at ${CharacterNickname(target)}'s ${this.getItemName(item)}, trying to steal it!`);
		setTimeout(() => this.Steal_Roll(target, source, item), 5000);
	}

	Steal_Roll(target: Character, source: Character, item: Item) {
		const check = this.MakeActivityCheck(Player, target);

		if (check.AttackerRoll.Total >= check.DefenderRoll.Total) {
			SendAction(`%NAME% ${check.AttackerRoll.TotalStr}manages to wrest %OPP_NAME%'s ${check.DefenderRoll.TotalStr}${this.getItemName(item)} out of %OPP_POSSESSIVE% grasp!`, target);
			InventoryRemove(target, "ItemHandheld", false);
			const newItem = InventoryWear(Player, item.Asset.Name, "ItemHandheld", item.Color, item.Difficulty, Player.MemberNumber, item.Craft, false);
			if (newItem) newItem.Property = item.Property;
			setTimeout(() => ChatRoomCharacterUpdate(Player));
			setTimeout(() => ChatRoomCharacterUpdate(target));
		}
		else {
			SendAction(`%NAME% ${check.AttackerRoll.TotalStr}fails to steal %OPP_NAME%'s ${check.DefenderRoll.TotalStr}${this.getItemName(item)} and is dazed from the attempt!`, target);
			this.failedStealTime = CommonTime();
		}
	}

	TrySwap(target: Character, tgtItem: Item) {
		const srcItem = InventoryGet(Player, "ItemHandheld");
		if (!srcItem)
			return;
		SendAction(`${CharacterNickname(Player)} offers to swap their ${this.getItemName(srcItem)} with ${CharacterNickname(target)}'s ${this.getItemName(tgtItem)}.`);
		sendLSCGCommand(target, "swap-ask");
	}

	SwapRoll(target: Character, tgtItem: Item) {
		const srcItem = InventoryGet(Player, "ItemHandheld");
		if (!srcItem)
			return;
		const check = this.MakeActivityCheck(Player, target);
		if (check.AttackerRoll.Total >= check.DefenderRoll.Total) {
			SendAction(`%NAME% ${check.AttackerRoll.TotalStr}manages to wrest %OPP_NAME%'s ${check.DefenderRoll.TotalStr}${this.getItemName(tgtItem)} out of %OPP_POSSESSIVE% grasp, replacing it with %POSSESSIVE% ${this.getItemName(srcItem)}!`, target);
			this.DoSwap(target, tgtItem, srcItem);
		}
		else {
			SendAction(`%NAME% ${check.AttackerRoll.TotalStr}fails to take %OPP_NAME%'s ${check.DefenderRoll.TotalStr}${this.getItemName(tgtItem)} and is dazed from the attempt, dropping their ${this.getItemName(srcItem)}!`, target);
			InventoryRemove(Player, "ItemHandheld", false);
			setTimeout(() => ChatRoomCharacterUpdate(Player));
			this.failedStealTime = CommonTime();
		}
		return;
	}

	DoSwap(target: Character, tgtItem: Item, srcItem: Item) {
		InventoryRemove(Player, "ItemHandheld", false);
		InventoryRemove(target, "ItemHandheld", false);

		const takeItem = InventoryWear(Player, tgtItem.Asset.Name, "ItemHandheld", tgtItem.Color, tgtItem.Difficulty, tgtItem.Craft?.MemberNumber ?? target.MemberNumber, tgtItem.Craft, false);
		if (takeItem) takeItem.Property = tgtItem.Property;

		const giveItem = InventoryWear(target, srcItem.Asset.Name, "ItemHandheld", srcItem.Color, srcItem.Difficulty, srcItem.Craft?.MemberNumber ?? Player.MemberNumber, srcItem.Craft, false);
		if (giveItem) giveItem.Property = srcItem.Property;

		setTimeout(() => ChatRoomCharacterUpdate(Player));
		setTimeout(() => ChatRoomCharacterUpdate(target));
	}

	ManualGenerateItemActivitiesForNecklaceActivity(acting: Character, acted: Character, needsItem: string, activity: Activity, targetGroup: AssetGroup) {
		const itemOwner = needsItem == "GagGiveItem" ? acting : acted;
		const items = CharacterItemsForActivity(itemOwner, needsItem as ActivityName);
		if (items.length === 0) return [] as ItemActivity[];

		const allowed = [] as ItemActivity[];

		for (const item of items) {
			const types = (!!item.Property && CommonIsObject(item.Property?.TypeRecord)) ? PropertyTypeRecordToStrings(item.Property?.TypeRecord ?? <TypeRecord>{}) : [null];

			let blocked: ItemActivityRestriction | null = null;
			const focusGroup = acted.FocusGroup?.Name;
			const itemName = item.Asset.Name;
			const gagTarget = this.GagTargets.find(t => [t.MouthItemName, t.HandItemName, t.NeckItemName].indexOf(itemName) > -1);

			let targetItemName = gagTarget?.MouthItemName;
			if (focusGroup == "ItemNeck" || needsItem == "GagToNecklace") targetItemName = gagTarget?.NeckItemName;
			else if (needsItem == "GagTakeItem") targetItemName = gagTarget?.HandItemName;

			let targetAssetGroup = "ItemMouth" as AssetGroupName;
			if (focusGroup == "ItemNeck" || needsItem == "GagToNecklace") targetAssetGroup = gagTarget?.OverrideNeckLocation ?? "Necklace";
			else if (needsItem == "GagTakeItem") targetAssetGroup = "ItemHandheld";

			const targetItem = targetItemName ? AppearanceItem.fromName(targetAssetGroup, targetItemName) : null;
			const targetOwner = needsItem == "GagTakeItem" ? acting : acted;
			if (targetItem) {
				if (types.some((type) => InventoryIsAllowedLimited(targetOwner, targetItem, type ?? ""))) {
					blocked = "limited";
				} else if (types.some((type) => InventoryBlockedOrLimited(targetOwner, targetItem, type ?? ""))) {
					blocked = "blocked";
				} else if (InventoryGroupIsBlocked(targetOwner, /** @type {AssetGroupItemName} */(targetItem.Asset.Group.Name) as AssetGroupItemName)) {
					continue;
				}
			} else {
				continue;
			}

			if (blocked) {
				allowed.push({
					Activity: activity,
					Item: item,
					Blocked: blocked,
					Group: targetGroup.MirrorActivitiesFrom ?? targetGroup.Name,
				} as ItemActivity);
			} else
				allowed.push({
					Activity: activity,
					Item: item,
					Group: targetGroup.MirrorActivitiesFrom ?? targetGroup.Name,
				} as ItemActivity);
		}
		return allowed;
	}

	lastTamperProtectionFired: number = 0;

	PerformTamperProtection(source: "minigame" | "activity" | "assist", item: Item | undefined = undefined, sender: Character | null = null) {
		if (this.lastTamperProtectionFired + 5000 > CurrentTime) { // Skip tamper protection if within 5s of last trigger
			return;
		}
		this.lastTamperProtectionFired = CurrentTime;

		if (!Player.LSCG.GlobalModule.tamperproofEnabled)
			return;

		if (!item) {
			const tamperProofItems = Player.Appearance.filter(a => {
				const itemStr = GetItemNameAndDescriptionConcat(a) ?? "";
				return a.Asset.Group.Name != "ItemHandheld" && TamperProofKeywords.some(k => isPhraseInString(itemStr, k));
			});
			if (tamperProofItems.length > 0)
				item = tamperProofItems[getRandomInt(tamperProofItems.length)];
		}
		if (!item)
			return;

		const itemStr = GetItemNameAndDescriptionConcat(item) ?? "";
		const itemName = item.Craft?.Name ?? item.Asset.Name;
		let itemTypes: string[] = [];

		if (ElectricKeywords.some(k => isPhraseInString(itemStr, k)) && (Player.LSCG.GlobalModule.tamperproofElectricityEnabled ?? true))
			itemTypes.push("electric");
		if (SelfTighteningKeywords.some(k => isPhraseInString(itemStr, k)))
			itemTypes.push("tightening");
		if (SubduingKeywords.some(k => isPhraseInString(itemStr, k)))
			itemTypes.push("subduing");
		if (itemTypes.length <= 0)
			itemTypes = ["generic"];

		const selectedType = itemTypes[getRandomInt(itemTypes.length)];
		switch (selectedType) {
			case "electric":
				const shockLevel = (getRandomInt(50)/50)+0.5;
				SendAction(`%NAME%'s ${itemName} punishes ${!sender ? "%POSSESSIVE%" : CharacterNickname(sender) + "'s"} meddling with a sharp jolt.`);
				AudioPlaySoundEffect("Shocks", 3 + (3 * shockLevel));
				const duration = (Math.random() + shockLevel * 1.5) * 500;
				DrawFlashScreen("#FFFFFF", duration, 500);
				break;
			case "tightening":
				SendAction(`%NAME%'s ${itemName} tightens around %INTENSIVE%, countering ${!sender ? "%POSSESSIVE%" : CharacterNickname(sender) + "'s"} tampering.`);
				const itemUpdate = Player.Appearance.find(i => i.Asset.Name == item?.Asset.Name);
				if (itemUpdate) {
					itemUpdate.Difficulty = (itemUpdate.Difficulty ?? 0) + 5;
				}

				if (item.Asset.Group.Name == "ItemNeck" && getModule<CollarModule>("CollarModule").WearingCorrectCollar(Player)) {
					getModule<CollarModule>("CollarModule").IncreaseCollarChoke();
				} else {
					AudioPlaySoundEffect("ZipTie", 1);
				}
				ChatRoomCharacterUpdate(Player);
				break;
			case "subduing":
				SendAction(`%NAME%'s ${itemName} releases a sedating spray, resisting ${!sender ? "%POSSESSIVE%" : CharacterNickname(sender) + "'s"} meddling, and weakening %POSSESSIVE% muscles.`);
				AudioPlaySoundEffect("Deflation", 1);
				const injectModule = getModule<InjectorModule>("InjectorModule");
				if (injectModule.Enabled && injectModule.settings.enableSedative)
					getModule<InjectorModule>("InjectorModule").AddSedative(1, getRandomInt(3) != 0);
				break;
			case "generic":
			default:
				SendAction(`%NAME%'s ${itemName} clicks menacingly as it resists ${!sender ? "%POSSESSIVE%" : CharacterNickname(sender) + "'s"} tampering.`);
				AudioPlaySoundEffect("LockLarge");
				break;
		}
	}

	DisplayCraft(craft: CraftingItem) {
		SendAction(`%NAME% holds up %POSSESSIVE% ${craft.Name} to the room` + (craft.Description ? `: ${CraftingDescription.Decode(craft.Description)}` : ""));
		sendLSCGMessage(<LSCGMessageModel>{
			reply: false,
			type: "broadcast",
			command: {
				name: "craft-share",
				args: [{
					name: "craft",
					value: craft,
				}],
			},
		});
	}

	ShowCraftImage(C: Character | null, craft: CraftingItem | null) {
		if (!!C && !!craft) {
			let itemSrc = "";
			let lockSrc = "";
			for (const Item of C.Inventory ?? []) {
				if (Item.Asset.Name == craft.Item) {
					itemSrc = "Assets/" + Player.AssetFamily + "/" + Item.Asset.DynamicGroupName + "/Preview/" + Item.Asset.Name + ".png";
					// Only a real lock: the name goes into the image's address, and comes from whoever shared the craft
					if (typeof craft.Lock === "string" && craft.Lock != "" && AssetGet(Player.AssetFamily, "ItemMisc", craft.Lock))
						lockSrc = "Assets/" + Player.AssetFamily + "/ItemMisc/Preview/" + craft.Lock + ".png";
					break;
				}
			}
			if (itemSrc){
				LSCG_SendLocal(`<div style="position:relative;width:100px;height:100px">
					<img src="${itemSrc}" height="100px" width="100px" style="position:absolute;top:0px;left:0px"/>
					${!lockSrc ? "" : `<img src="${lockSrc}" height="50px" width="50px" style="position:absolute;top:50px;left:50px"/>`}
				</div>`, false);
			}
		}
	}
}