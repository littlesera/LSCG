import { getModule } from "modules";
import { BoopsModule } from "Modules/boops";
import { LipstickModule } from "Modules/lipstick";
import { MiscModule } from "Modules/misc";
import { ICONS } from "utils";
import { MapSettingsModel } from "./Models/base";
import { GuiSubscreen, HelpInfo } from "./settingBase";
import { DomSettingsHost } from "./domSettingsHost";
import { CheckboxRow, Chip, KitContext, Panel, SelectRow } from "Dom/kit";
import { OpacityModule } from "Modules/opacity";
import { LeashingModule } from "Modules/leashing";
import { ChaoticItemModule } from "Modules/chaotic-item";
import { SplatterModule } from "Modules/splatter";
import { MapModule } from "Modules/map";
import { isDevBuild } from "Utilities/dev";

export class GuiMaps extends GuiSubscreen {
	private _host = new DomSettingsHost("lscg-map-settings", this, () => this.build());

	get name(): string {
		return "Map Enhancements";
	}

	get icon(): string {
		return ICONS.LIGHTBULB;
	}

	get settings(): MapSettingsModel {
        return super.settings as MapSettingsModel;
    }

	get help(): HelpInfo {
		return {
			label: "Open Enhanced Lighting Wiki on GitHub",
			link: "https://github.com/littlesera/LSCG/wiki/Enhanced-Lighting",
		};
	}

	private build(): Node {
		const s = this.settings;
		const ctx = new KitContext();
		// A tag at the end of the row, as on Photolab's.
		const experimental = () => {
			const chip = Chip("Experimental", { tooltip: "Still being tried out: it may change, or not work well everywhere." });
			chip.classList.add("lscg-kit-chip-end");
			return chip;
		};
		return Panel([
			CheckboxRow(ctx, {
				label: "Enhance map lighting", description: "If checked, map lighting will become more dynamic based on light sources.",
				inline: [experimental()],
				get: () => s.enhancedLighting ?? true, set: v => s.enhancedLighting = v,
			}),
			CheckboxRow(ctx, {
				label: "Disable lighting animation", description: "If checked, lighting animations will be disabled (Enable if maps running slow).",
				get: () => s.disableLightAnimation ?? false, set: v => s.disableLightAnimation = v,
				disabled: () => !s.enhancedLighting,
			}),
			CheckboxRow(ctx, {
				label: "Use room's ambient darkness", description: "If checked, will use the room customization filter as ambient darkness (Recommended).",
				get: () => s.useRoomCustomization ?? true, set: v => s.useRoomCustomization = v,
				disabled: () => !s.enhancedLighting,
			}),
			CheckboxRow(ctx, {
				label: "Use alternate blinding effect", description: "If checked, you will use an alternate blinding effect while in maps.",
				get: () => s.useEnhancedBlinding ?? true, set: v => s.useEnhancedBlinding = v,
			}),
			CheckboxRow(ctx, {
				label: "Hide vanilla fog squares", description: "If checked, the vanilla fog squares will be hidden leaving just the enhanced vision lines.",
				get: () => s.hideVanillaFog ?? false, set: v => s.hideVanillaFog = v,
			}),
			CheckboxRow(ctx, {
				label: "Hide dark lights", description: "If checked, lights that emit 'darkness' will not be used.",
				get: () => s.hideDarkLights ?? false, set: v => s.hideDarkLights = v,
			}),
			CheckboxRow(ctx, {
				label: "Faster map drawing", description: "If checked, the map's images are drawn through a shortcut that skips some of the game's per-image work. Helps most when zoomed out. Turn off if the map looks wrong.",
				inline: [experimental()],
				get: () => s.perfDrawImageFastPath ?? false, set: v => s.perfDrawImageFastPath = v,
			}),
			SelectRow(ctx, {
				label: "Light quality", description: "Half draws the lighting at half resolution, which is quicker on slow devices and makes shadow edges a little softer.",
				options: [{ value: "full", label: "Full" }, { value: "half", label: "Half (faster)" }],
				get: () => s.perfLightQuality ?? "full", set: v => s.perfLightQuality = v === "half" ? "half" : "full",
				disabled: () => !s.enhancedLighting,
			}),
			SelectRow(ctx, {
				label: "Map statistics overlay (developer)", description: "Shows frame timings and lighting counts on the map. Stats adds the lighting geometry. Also Alt+Shift+L on the map, or lscgPerf.hud() in the console.",
				options: [{ value: "off", label: "Off" }, { value: "stats", label: "Stats" }, { value: "debug", label: "Stats and geometry" }],
				get: () => getModule<MapModule>("MapModule")?.StatsMode ?? "off", set: v => getModule<MapModule>("MapModule")?.SetStatsMode(v),
				hidden: () => !isDevBuild(),
			}),
		]);
	}

	Load(): void {
		// Load up module settings to ensure defaults..
		void getModule<MiscModule>("MiscModule")?.settings;
		void getModule<LipstickModule>("LipstickModule")?.settings;
		void getModule<LeashingModule>("LeashingModule")?.settings;
		void getModule<BoopsModule>("BoopsModule")?.settings;
		void getModule<OpacityModule>("OpacityModule")?.settings;
		void getModule<ChaoticItemModule>("ChaoticItemModule")?.settings;
		void getModule<SplatterModule>("SplatterModule")?.settings;
		void getModule<MapModule>("MapModule")?.settings;
		super.Load();
		this._host.mount();
	}

	Exit(): void {
		this._host.unmount();
		super.Exit();
	}

	Unload(): void {
		this._host.unmount();
	}
}