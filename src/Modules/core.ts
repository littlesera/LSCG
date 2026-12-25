import { BaseModule } from "base";
import { getModule, modules } from "modules";
import { BaseSettingsModel, GlobalSettingsModel } from "Settings/Models/base";
import { IPublicSettingsModel, PublicSettingsModel, SettingsModel } from "Settings/Models/settings";
import { ModuleCategory } from "Settings/setting_definitions";
import { removeAllHooksByModule, hookFunction, getCharacter, drawSvg, SVG_ICONS, sendLSCGMessage, settingsSave, LSCG_SendLocal, mouseTooltip, IsBlockedSender, isAllowedMember } from "../utils";
import { HypnoModule } from "./hypno";
import { CollarModule } from "./collar";

//import * as semver from "semver";
import { lt } from "semver";
import { BaseMigrator } from "./Migrators/BaseMigrator";
import { StateMigrator } from "./Migrators/StateMigrator";
import { MagicModule } from "./magic";
import type { PhotoArtModule } from "./photo-art";
import { StateModule } from "./states";
import type { StateConfig } from "Settings/Models/states";
import { GrabType, LeashingModule } from "./leashing";
import { OpacityMigrator } from "./Migrators/OpacityMigrator";
import { SuggestionSettingMigrator } from "./Migrators/SuggestionSettingMigrator";
import { RemoteLevelMigrator } from "./Migrators/RemoteLevelMigrator";
import { OutfitMigrator } from "./Migrators/OutfitMigrator";
import { CursedItemMigrator } from "./Migrators/CursedItemMigrator";
import { emit } from "api/events";
import { advertisedEffectIds } from "./Magic/spellEffects";
import type { InjectorModule } from "./injector";
import { publishedExtensionData } from "api/publish";
import { dispatchExtensionCommand } from "api/network";
import { initGuideState } from "changelog/updateState";
import { ANSWER_AGAIN_MS, ASK_AGAIN_MS, HEAL_EVERY_MS, PublicSyncSession, WIRE_PROTO, hashOf, pack, partsOf, unpack } from "./publicSync";
import { DEFAULT_REMOTE_LEVEL, canRemoteCollar, canRemoteHypno, canRemoteMagic, remoteCollarChanges, remoteHypnoChanges, remoteMagicChanges } from "./remoteAccess";

/** The state extension keys other clients read, by state: what the others draw or check (the ghost, who someone is paired with, whether
 *  a buff is a curse, the effects a spell could lift). Everything else a state keeps there is the wearer's own bookkeeping: outfit snapshots,
 *  the eyes a trance puts back, the height to return to. A key someone adds is private until it is listed here. */
const PUBLIC_STATE_EXTENSIONS: Partial<Record<LSCGState, string[]>> = {
    "astral-projection": ["ghost"],
    "buffed": ["negative"],
    "resized": ["enlarged"],
    "arousal-paired": ["pairings"],
    "orgasm-siphoned": ["pairings"],
    "spell-effects": ["active-effects"],
};

/** What another client reads of a state. When it began, how often and for how long are only read by the wearer's own client, and who
 *  activated it only for the trance, where a remote screen set to the hypnotizer checks it. A reader indexes into `extensions`, so it stays. */
function publicState(state: StateConfig): Partial<StateConfig> {
    const extensions: Record<string, unknown> = {};
    for (const key of PUBLIC_STATE_EXTENSIONS[state.type] ?? [])
        if (state.extensions && Object.hasOwn(state.extensions, key)) extensions[key] = state.extensions[key];
    // The ghost is its outfit, pose and current expressions: its expressions from before the projection only put the wearer's own face back
    const ghost = extensions["ghost"] as Record<string, unknown> | undefined;
    if (state.type === "astral-projection" && ghost) {
        const { z, p, ge, gm } = ghost;
        extensions["ghost"] = { z, p, ge, gm };
    }
    return { type: state.type, active: state.active, ...(state.type === "hypnotized" ? { activatedBy: state.activatedBy } : {}), extensions };
}

declare let DialogMenuMapping: { items: ScreenFunctions & { C: null | Character } };

// Core Module that can handle basic functionality like server handshakes etc.
export class CoreModule extends BaseModule {

    toggleSharedButton = {
        x: 1898,
        y: 120,
        width: 40,
        height: 40,
        id: "lscg-share-crafts",
    };

    get publicSettings(): IPublicSettingsModel {
        const settings = new PublicSettingsModel();
        for (const m of modules()) {
            const moduleSettings = m.settings ?? <BaseSettingsModel>{enabled:false};
            const moduleSettingStorage = m.settingsStorage ?? "";
            if (Object.hasOwn(settings, moduleSettingStorage)) {
                const publicModuleSetting = (<any>settings)[moduleSettingStorage];
                for (const k of Object.keys(moduleSettings)) {
                    if (Object.hasOwn(publicModuleSetting, k))
                        publicModuleSetting[k] = (<any>moduleSettings)[k];
                }
            }
            settings.enabled = Player.LSCG.GlobalModule.enabled;
        }
        // A state that isn't in effect is only the owner's own bookkeeping, and everyone reads a missing entry as inactive. Hypnotized is the
        // exception: who last hypnotized the wearer still decides who a remote screen set to the hypnotizer lets in, trance or not.
        // And of those, only what others read (outfit snapshots stay out of every room broadcast, #680)
        if (settings.StateModule?.states)
            settings.StateModule.states = settings.StateModule.states.filter(state => state.active || state.type === "hypnotized").map(state => publicState(state) as StateConfig);
        // Runtime capability, not a stored setting: which non-legacy spell effects this client can apply.
        if (settings.MagicModule)
            settings.MagicModule.knownEffects = advertisedEffectIds();
        // Likewise who we're clasped to.
        if (settings.LeashingModule) {
            const leashing = getModule<LeashingModule>("LeashingModule");
            settings.LeashingModule.clasps = leashing?.ClaspPartners(Player) ?? [];
            settings.LeashingModule.claspSlots = leashing?.ClaspLinks(Player) ?? [];
        }
        // Likewise the data extensions share with the room.
        settings.ExtensionData = publishedExtensionData();
        // Likewise how much air is left.
        if (settings.CollarModule)
            settings.CollarModule.breath = getModule<CollarModule>("CollarModule")?.PublicBreath();
        // Likewise the extension drug bars: derived from the registry and current levels, never stored.
        if (settings.InjectorModule) {
            const injector = getModule<InjectorModule>("InjectorModule");
            settings.InjectorModule.drugLevels = injector?.PublicExtensionBars() ?? [];
            settings.InjectorModule.drugDecay = injector?.DecayRatesPerSec();
        }
        return settings;
    }

    get settingsStorage(): string | null {
		return "GlobalModule";
	}

    get settings(): GlobalSettingsModel {
        return super.settings as GlobalSettingsModel;
	}

    get defaultSettings(): GlobalSettingsModel | null {
		return <GlobalSettingsModel>{
            enabled: false,
            blockSettingsWhileRestrained: false,
            edgeBlur: false,
            gallerySingle: false,
            seeSharedCrafts: true,
            sharePublicCrafting: false,
            showCheckRolls: true,
            blockDOGS: false,
            outfitCopy: "Public",
            remoteLevel: DEFAULT_REMOTE_LEVEL,
            remoteMemberIds: "",
        };
	}

    load(): void {
        // R134 calls a minigame's return as a function, where R133 took the name of one. LSCG's sleepy/brainwash/suggestion
        // games still pass names, so on R134 the game called a string when it ended. Turn a name into its function there.
        const resolveMiniGameReturn = (name: unknown) => {
            if (typeof name !== "string") return name;
            const target = (window as any)[name.trim().replace(/\(\)$/, "")];
            return typeof target === "function" ? () => target() : name;
        };
        const isR134Plus = () => parseInt(/R(\d+)/.exec(String((window as any).GameVersion ?? ""))?.[1] ?? "0") >= 134;
        // ModSDK throws for a function that doesn't exist, so only hook what this BC build actually has.
        const has = (name: string) => typeof (globalThis as any)[name] === "function";
        // Only MiniGameEnd is hooked (not MiniGameStart, which tests and other mods spy on): the name BC stored is converted when the game ends.
        if (has("MiniGameEnd")) {
            hookFunction("MiniGameEnd", 1, (args, next) => {
                if (isR134Plus()) (window as any).MiniGameReturnFunction = resolveMiniGameReturn((window as any).MiniGameReturnFunction);
                return next(args);
            }, ModuleCategory.Core);
        }

        // R134 only bundles item properties from its own allowlist and drops names it has no rules for when validating. Layer
        // translation, scale, rotation and opacity are BC's own now (the opacity UI already uses them), so only LSCGLeadLined, a real
        // LSCG setting, needs putting back on save. The legacy LayerOverrides (BC allowlists it for save already) is only kept
        // through validation so old data survives until the opacity UI migrates it to LayerTranslationX/Y.
        // Anything the game already kept is left alone, so this does nothing on R133 or once BC keeps them.
        if (has("ItemPropertiesCompress")) {
            hookFunction("ItemPropertiesCompress", 1, (args, next) => {
                const out = next(args) as Record<string, unknown> | undefined;
                const source = (args[0] as Item | undefined)?.Property as Record<string, unknown> | undefined;
                if (source?.LSCGLeadLined === undefined || (out && "LSCGLeadLined" in out)) return out as ReturnType<typeof ItemPropertiesCompress>;
                return { ...out, LSCGLeadLined: source.LSCGLeadLined } as ReturnType<typeof ItemPropertiesCompress>;
            }, ModuleCategory.Core);
        }
        if (has("ItemPropertiesValidate")) {
            hookFunction("ItemPropertiesValidate", 1, (args, next) => {
                const res = next(args);
                const input = args[0] as Record<string, unknown> | undefined;
                const value = (res as any)?.value as Record<string, unknown> | undefined;
                if (!value || !input || typeof input !== "object" || Array.isArray(input)) return res;
                for (const key of ["LSCGLeadLined", "LayerOverrides"]) {
                    if (input[key] !== undefined && !(key in value)) value[key] = input[key];
                }
                return res;
            }, ModuleCategory.Core);
        }

        hookFunction("ChatRoomSync", 1, (args, next) => {
            this.Announce(true);
            return next(args);
        }, ModuleCategory.Core);

        hookFunction("ChatRoomLeave", 1, (args, next) => {
            this.ForgetRoom();
            return next(args);
        }, ModuleCategory.Core);

        hookFunction("ChatRoomMessage", 1, (args, next) => {
            if (IsBlockedSender(args[0].Sender) && args[0].Content == "LSCGMsg") {
                this.session.missedFrom.add(args[0].Sender as number); // what they changed in the meantime, we were not told
                return next(args);
            }
            this.CheckForPublicPacket(args[0]);
            return next(args);
        }, ModuleCategory.Core);

        hookFunction("ServerAccountBeep", 10, (args, next) => {
            const data = args[0];
            // Intercept LSCG beeps directly
            const msg = data.Message as unknown as LSCGMessageModel;
            if (data.BeepType === "Leash" && msg && msg.IsLSCG === true) {
                if (msg.type == "command" && !IsBlockedSender(data.MemberNumber))
                    this.Command(data.MemberNumber, msg);
            }
            else
                return next(args);
        }, ModuleCategory.Core);

        hookFunction("ChatRoomDrawCharacterStatusIcons", 1, (args, next) => {
            next(args);
            const [C, CharX, CharY, Zoom] = args as [Character, number, number, number];
            const Char = getCharacter(C.MemberNumber!) as OtherCharacter | PlayerCharacter;
            const ModUser = !!Char?.LSCG;
            const Ghosted = (Player.GhostList ?? []).includes(C.MemberNumber!);
            const isAdmin = (Array.isArray(ChatRoomData?.Admin) && ChatRoomData?.Admin.includes(C.MemberNumber!));
            if (ModUser && ChatRoomHideIconState === 0 && !Ghosted) {
                const version = C.IsPlayer() ? LSCG_VERSION : (C as OtherCharacter).LSCG?.Version;
                let starColor = isAdmin ? "#008080" : "#00AEAE";
                if (version != LSCG_VERSION)
                    starColor = "#ff4545";
                drawSvg(MainCanvas, SVG_ICONS.STAR, CharX + 400 * Zoom, CharY + 8 * Zoom, 40 * Zoom, 40 * Zoom, 50, 0.8, 1, starColor);
                if (MouseIn(CharX + 385 * Zoom, CharY + 3 * Zoom, 50 * Zoom, 50 * Zoom)) {
                    mouseTooltip(version, CharX + 425 * Zoom, CharY + 50 * Zoom);
                }
            }
        }, ModuleCategory.Core);

        // Pull other public crafts from the room
        hookFunction("DialogInventoryBuild", 1, (args, next) => {
            next(args);
            if (this.settings.seeSharedCrafts && DialogMenuMode !== "permissions") {
                const [target, focusGroup, , locks] = args;
                if (!focusGroup || locks)
                    return;
                ChatRoomCharacter.forEach(C => {
                    if (C.Crafting != null && !C.IsPlayer() && C.MemberNumber != target.MemberNumber && (C as OtherCharacter).LSCG && (C as OtherCharacter).LSCG.GlobalModule.sharePublicCrafting) {
                        for (const original of C.Crafting)
                            if ((original != null) && (original.Item != null))
                                if ((original.Private == null) || (original.Private == false)) {
                                    // Copy, so the other player's own crafting data isn't altered
                                    const Craft = { ...original, MemberName: CharacterNickname(C), MemberNumber: C.MemberNumber };

                                    const canUseCraftedItem = DialogCanUseCraftedItem as (C: Character, Craft: CraftingItem, asset: Asset) => boolean;
                                    for (const Asset of (CraftingAssets[Craft.Item] ?? [])) {
                                        if (Asset.Group.Name === focusGroup.Name && canUseCraftedItem(target, Craft, Asset)) {
                                            DialogInventoryAdd(target, AppearanceItem.fromAsset(Asset), false, undefined, Craft);
                                        }
                                    }
                                }
                    }
                });
                DialogInventorySort();
            }
        }, ModuleCategory.Core);

        const loadHook = () => {
            const elem = document.getElementById(this.toggleSharedButton.id);
            if (elem) {
                elem.style.display = "";
                return;
            }

            const coreModule = this;
            ElementButton.Create(
                this.toggleSharedButton.id,
                function () {
                    const C = DialogMenuMapping.items.C;
                    if (!C)
                        return;

                    coreModule.settings.seeSharedCrafts = this.getAttribute("aria-checked") === "true";
                    settingsSave();
                    if (C.FocusGroup) {
                        DialogInventoryBuild(C, C.FocusGroup, true, false, false);
                    }
                },
                { image: "./Icons/Online.png", role: "checkbox", tooltip: "Toggle Shared Crafts", tooltipPosition: "left" },
                { button: { parent: document.body, attributes: { "aria-checked": this.settings.seeSharedCrafts } } },
            );
        };

        hookFunction("DialogMenuMapping.items.Load", 0, (args, next) => {
            const ret = next(args);
            loadHook();
            return ret;
        });

        hookFunction("DialogMenuMapping.items.Resize", 0, (args, next) => {
            ElementPositionFixed(this.toggleSharedButton.id, this.toggleSharedButton.x, this.toggleSharedButton.y, this.toggleSharedButton.width, this.toggleSharedButton.height);
            return next(args);
        });

        hookFunction("DialogMenuMapping.items.Exit", 0, (args, next) => {
            ElementRemove(this.toggleSharedButton.id);
            return next(args);
        });

        hookFunction("DialogMenuMapping.items.Unload", 0, (args, next) => {
            const elem = document.getElementById(this.toggleSharedButton.id);
            if (elem) { elem.style.display = "none"; }
            return next(args);
        });

        // Manually fire up the load hook if the dialog-items sub screen is already open upon loading LSCG
        if (DialogMenuMode === "items") {
            loadHook();
        }
    }

    unload(): void {
        clearTimeout(this.healTimer);
        this.healTimer = undefined;
        removeAllHooksByModule(ModuleCategory.Core);
    }

    CheckVersionUpdate() {
        const previousVersion = Player.LSCG?.Version;
        let saveRequired = false;
        if (!previousVersion || previousVersion != LSCG_VERSION) {
            if (!Player.LSCG) {
                Player.LSCG = <SettingsModel>{};
                this.registerDefaultSettings();
            }
            console.info(`LSCG updated: ${previousVersion ?? "new install"} -> ${LSCG_VERSION}`);
            Player.LSCG.Version = LSCG_VERSION;
            saveRequired = true;
        }
        saveRequired = initGuideState(previousVersion) || saveRequired;
        saveRequired = this.CheckForMigrations(previousVersion) || saveRequired;
        if (saveRequired) settingsSave();
    }

    Migrators: BaseMigrator[] = [
        new StateMigrator(),
        new OpacityMigrator(),
        new SuggestionSettingMigrator(),
        new OutfitMigrator(),
        new CursedItemMigrator(),
        new RemoteLevelMigrator(),
    ];

    CheckForMigrations(fromVersion: string): boolean {
        if (!fromVersion)
            return false;
        if (fromVersion[0] == "v")
            fromVersion = fromVersion.substring(1);

        let saveRequired = false;
        this.Migrators.forEach(m => {
            if (lt(fromVersion, m.Version)) {
                saveRequired = m.Migrate(fromVersion) || saveRequired;
            }
        });

        return saveRequired;
    }

    /** What this client knows of the room's settings traffic: what it holds of the other players, and what the room holds of it. */
    session = new PublicSyncSession();

    /** Nobody in the next room has heard from us yet: the first thing sent there is everything. */
    ForgetRoom() {
        this.session.forgetRoom();
        clearTimeout(this.healTimer);
        this.healTimer = undefined;
    }

    private healTimer: ReturnType<typeof setTimeout> | undefined;

    /** While we are owed all of anyone's settings, looks every few seconds at who is due to be asked again. */
    private WatchOwed() {
        if (this.healTimer !== undefined || !this.session.owed.size) return;
        this.healTimer = setTimeout(() => this.Heal(), HEAL_EVERY_MS);
    }

    /** A request for a player's settings, or its answer, can be lost, or held back by the wait between asks, and nothing else would ask again
     *  until that player changed something. So those we are still owed are asked again, further apart each time, and for a limited time. */
    private Heal() {
        this.healTimer = undefined;
        const here = new Set(ChatRoomCharacter.map(C => C.MemberNumber));
        for (const member of [...this.session.owed.keys()])
            if (!here.has(member)) this.session.settle(member);
        const now = Date.now();
        for (const member of this.session.ripe(now))
            this.AskAgain(member, now);
        this.WatchOwed();
    }

    /** Asks a player for all of their settings, in the form they can read. */
    private AskAgain(member: number, now: number) {
        this.session.askedAt.set(member, now);
        this.session.asked(member, now);
        if (this.session.legacy.has(member))
            this.SendPublicPacket(true, "sync", member); // ours go with the question, so each side is left with the other's
        else
            sendLSCGMessage(CoreModule.Message({ type: "want" }), member);
    }

    private static OthersInRoom(): boolean {
        return ChatRoomCharacter.some(C => C.MemberNumber !== Player.MemberNumber);
    }

    /** Whether someone here still speaks the form from before hello and psync, and so can read nothing else. */
    private LegacyInRoom(): boolean {
        return ChatRoomCharacter.some(C => this.session.legacy.has(C.MemberNumber as number));
    }

    private static Message(fields: Partial<LSCGMessageModel>): LSCGMessageModel {
        return <LSCGMessageModel>{ version: LSCG_VERSION, proto: WIRE_PROTO, settings: null, target: null, reply: false, ...fields };
    }

    /** Our public settings whole, in the original form: to the whole room, or only to `to`. What a client from before hello and psync can
     *  read, and what answers one. */
    SendPublicPacket(replyRequested: boolean, type: LSCGMessageModelType = "init", to?: number) {
        const settings = this.publicSettings;
        // Everyone in the room has all of it now, so a later change only has to say what changed
        if (to === undefined) this.session.roomHas = partsOf(settings);
        sendLSCGMessage(CoreModule.Message({ type, settings, reply: replyRequested }), to);
    }

    /** Says who we are and what our settings hash to, and no more: whoever already holds that copy of us needs nothing else. */
    Announce(replyRequested: boolean, to?: number) {
        const parts = partsOf(this.publicSettings);
        if (to === undefined) this.session.roomHas = parts;
        sendLSCGMessage(CoreModule.Message({ type: "hello", reply: replyRequested, hash: hashOf(parts) }), to);
    }

    /** All of our public settings to one player, compressed (or in the original form, for one who cannot read that). */
    SendAll(to: number) {
        const parts = partsOf(this.publicSettings);
        const packed = this.session.legacy.has(to) ? undefined : pack(parts);
        if (!packed) return this.SendPublicPacket(false, "sync", to);
        sendLSCGMessage(CoreModule.Message({ type: "psync", packed, hash: hashOf(parts) }), to);
    }

    /** Tells the room what changed in our public settings since it last heard: only the parts that differ, and nothing at all if none do
     *  or nobody is there to hear. Whoever joins later is sent everything, and a receiver merges what arrives part by part. */
    SendPublicChanges() {
        const settings = this.publicSettings as unknown as Record<string, unknown>;
        const now = partsOf(settings);
        const before = this.session.roomHas;
        this.session.roomHas = now;
        if (!CoreModule.OthersInRoom()) return;
        const keys = Object.keys(now).filter(key => !before || now[key] !== before[key]);
        if (!keys.length) return;
        const packed = this.LegacyInRoom() ? undefined : pack(now, keys);
        if (packed)
            sendLSCGMessage(CoreModule.Message({ type: "psync", packed, hash: hashOf(now) }));
        else
            sendLSCGMessage(CoreModule.Message({ type: "sync", settings: Object.fromEntries(keys.map(key => [key, settings[key]])) as never }));
    }

    CheckForPublicPacket(data: ServerChatRoomMessage) {
        if (!!data.Sender && data.Type == "Hidden" && data.Content == "LSCGMsg" && !!data.Dictionary && !!data.Dictionary[0]) {
            const C = getCharacter(data.Sender) as OtherCharacter;
            const msg = (data.Dictionary[0] as unknown as LSCGMessageDictionaryEntry).message;
            if (data.Sender != Player.MemberNumber) { // LSCG messages that must come from another user
                switch (msg.type) {
                    case "init":
                        this.Init(C, msg);
                        break;
                    case "sync":
                        this.Sync(C, msg);
                        break;
                    case "hello":
                        this.Hello(C, msg);
                        break;
                    case "psync":
                        this.PartSync(C, msg);
                        break;
                    case "want":
                        this.IncomingWant(C, msg);
                        break;
                    case "command":
                        this.Command(data.Sender, msg);
                        break;
                    case "broadcast":
                        this.Broadcast(data.Sender, msg);
                        break;
                }
            }
            else { // LSCG messages that are self-consumed
                switch (msg.type) {
                    case "broadcast":
                        this.Broadcast(data.Sender, msg);
                        break;
                }
            }

        }
    }

    Init(Sender: OtherCharacter | null, msg: LSCGMessageModel) {
        this.Sync(Sender, msg);
    }

    /** A player's settings from our copy of them, or what they sent, merged onto the character: part by part, as a change names only the parts it changed. */
    private Hydrate(Sender: OtherCharacter, settings: Record<string, unknown>, at: Record<string, number>) {
        const held = (Sender.LSCG ?? {}) as unknown as Record<string, Record<string, unknown>>;
        for (const key of Object.keys(settings)) {
            if (key === "__proto__") continue; // an own key of that name would set the prototype of what we hold of them
            held[key] = settings[key] as Record<string, unknown>;
        }
        Sender.LSCG = held as unknown as typeof Sender.LSCG;
        // Their drug levels and breath were current when this told us them: bars animate from there until they are told again.
        if (settings.InjectorModule && Sender.LSCG.InjectorModule)
            Sender.LSCG.InjectorModule.receivedAt = at.InjectorModule ?? Date.now();
        if (settings.CollarModule && Sender.LSCG.CollarModule)
            Sender.LSCG.CollarModule.breathReceivedAt = at.CollarModule ?? Date.now();
    }

    private Refresh(Sender: OtherCharacter) {
        CharacterRefresh(Sender, false);
        // An open spell menu shows what each spell can do to its target; keep that current.
        if (CurrentCharacter === Sender)
            getModule<MagicModule>("MagicModule")?.spellMenu.refreshStatus();
    }

    /** Asks a player for all of their settings, them alone. At most every few seconds, so that two clients that cannot agree do not keep at it. */
    private Want(member: number) {
        const now = Date.now();
        this.session.owe(member, now); // asked now or not, we are still owed them
        const last = this.session.askedAt.get(member);
        if (!(last !== undefined && now - last < ASK_AGAIN_MS))
            this.AskAgain(member, now);
        this.WatchOwed();
    }

    IncomingWant(Sender: OtherCharacter | null, msg: LSCGMessageModel) {
        if (!Sender) return;
        const member = Sender.MemberNumber as number;
        const now = Date.now();
        const last = this.session.answeredAt.get(member);
        if (last !== undefined && now - last < ANSWER_AGAIN_MS) return;
        this.session.answeredAt.set(member, now);
        this.SendAll(member);
    }

    /** Someone says who they are and what their settings hash to. If we hold exactly that copy of them there is nothing to receive. */
    Hello(Sender: OtherCharacter | null, msg: LSCGMessageModel) {
        if (!Sender || typeof msg.hash !== "string" || msg.hash.length > 32) return;
        const member = Sender.MemberNumber as number;
        this.session.legacy.delete(member);
        const copy = this.session.copyOf(member);
        if (copy && copy.hash === msg.hash) {
            if (!Sender.LSCG || !Object.hasOwn(Sender.LSCG, "Version")) {
                this.Hydrate(Sender, Object.fromEntries(Object.entries(copy.parts).map(([key, text]) => [key, JSON.parse(text)])), copy.at);
                this.Refresh(Sender);
            }
            this.session.askedAt.delete(member);
            this.session.settle(member);
        } else
            this.Want(member);
        // The answer is only a hello: theirs to compare, and to ask us for what they lack
        if (msg.reply)
            this.Announce(false, member);
    }

    /** Someone's settings, whole or only the parts that changed, with the hash of the whole they add up to: if what we hold of them adds up
     *  to something else, we missed something, and we ask for all of it. */
    PartSync(Sender: OtherCharacter | null, msg: LSCGMessageModel) {
        if (!Sender || typeof msg.hash !== "string" || msg.hash.length > 32) return;
        const member = Sender.MemberNumber as number;
        const settings = unpack(msg.packed);
        if (!settings) return;
        this.session.legacy.delete(member);
        const copy = Object.hasOwn(settings, "Version") ? undefined : this.session.copyOf(member);
        const parts = { ...(copy?.parts ?? {}), ...partsOf(settings) };
        const now = Date.now();
        const at = { ...(copy?.at ?? {}), ...Object.fromEntries(Object.keys(settings).map(key => [key, now])) };
        const hash = hashOf(parts);
        this.session.keep(member, { hash, parts, at });
        this.Hydrate(Sender, settings, at);
        if (hash !== msg.hash)
            this.Want(member);
        else {
            this.session.askedAt.delete(member);
            this.session.settle(member);
        }
        this.Refresh(Sender);
    }

    /** A player's change reached us in the original form, but we do not hold the rest of their settings: that is every change after the first,
     *  so it might have been missed (we joined their room before our mod loaded, or blocked them for a while). Ask for all of it, once, from
     *  them alone. */
    private AskForAll(Sender: OtherCharacter, msg: LSCGMessageModel) {
        const member = Sender.MemberNumber as number;
        const whole = msg.settings != null && Object.hasOwn(msg.settings, "Version");
        if (whole) {
            this.session.missedFrom.delete(member);
            this.session.askedForAll.delete(member);
            return;
        }
        if (msg.proto !== undefined) return this.Want(member);
        if (this.session.askedForAll.has(member)) return;
        this.session.askedForAll.add(member);
        const now = Date.now();
        this.session.owe(member, now);
        this.AskAgain(member, now);
        this.WatchOwed();
    }

    /** Settings in the original form: the whole object, or only the parts that changed. */
    Sync(Sender: OtherCharacter | null, msg: LSCGMessageModel) {
        if (!Sender)
            return;
        const member = Sender.MemberNumber as number;
        const heldAll = !!Sender.LSCG && Object.hasOwn(Sender.LSCG, "Version") && !this.session.missedFrom.has(member);
        // Our copy of them is kept by hash, which this form cannot keep up
        this.session.drop(member);
        if (msg.proto === undefined && !this.session.legacy.has(member)) {
            // From before hello and psync: all that reaches them is the original form, and they have none of ours yet. If we lack theirs,
            // ours asks for it. (Their join, which asks us, is answered below.)
            this.session.legacy.add(member);
            if (!msg.reply) {
                const lack = !heldAll && !(msg.settings != null && Object.hasOwn(msg.settings, "Version"));
                this.SendPublicPacket(lack, "sync", member);
                if (lack) {
                    this.session.askedForAll.add(member);
                    this.session.owe(member, Date.now());
                    this.session.asked(member, Date.now());
                    this.WatchOwed();
                }
            }
        }
        const incoming = (msg.settings ?? {}) as unknown as Record<string, unknown>;
        this.Hydrate(Sender, incoming, {});
        if (Object.hasOwn(incoming, "Version")) this.session.settle(member);
        if (!heldAll) this.AskForAll(Sender, msg);
        this.Refresh(Sender);
        // Everyone else already has our settings, so the answer goes to whoever asked, not to the room
        if (msg.reply) {
            this.SendPublicPacket(false, msg.type, Sender.MemberNumber);
        }
    }

    // Commands that act on the Player. A hand-built packet can claim any of them, so each is held to the
    // same item permissions as the real interaction would have been.
    static readonly InteractionCommands: LSCGCommandName[] = [
        "grab", "collar-tighten", "collar-loosen", "collar-stats", "mask-tighten", "mask-loosen", "photo", "spell", "pair", "spell-teach",
        "swap-ask", "set-suggestions", "splat",
    ];

    // Broadcasts carry no target, so only the commands that are genuinely room-wide may arrive that way.
    static readonly BroadcastCommands: LSCGCommandName[] = ["craft-share", "h5-execute", "ghost-update"];

    // The vanilla activity a grab type comes from, so the Player's own BC activity preferences apply to it.
    static readonly GrabActivities: Partial<Record<string, string>> = {
        ear: "Pinch", arm: "Grope", neck: "Choke", collar: "CollarGrab",
        hair: "Pull", nose: "Pull", nipples: "Pull", mouth: "HandGag", eyes: "HandGag",
    };

    InteractionPermitted(senderNumber: number, msg: LSCGMessageModel): boolean {
        const name = msg.command?.name;
        if (!name || !CoreModule.InteractionCommands.includes(name))
            return true;
        if (!isAllowedMember(getCharacter(senderNumber) ?? undefined))
            return false;
        if (name == "grab" && Player.ArousalSettings?.Activity) {
            const activity = CoreModule.GrabActivities[msg.command?.args?.find(a => a.name == "type")?.value as string];
            if (activity && PreferenceGetActivityFactor(Player, activity as ActivityName, true) == 0)
                return false;
        }
        return true;
    }

    Command(senderNumber: number, msg: LSCGMessageModel) {
        if (!msg.command || msg.target != Player.MemberNumber)
            return;
        const Sender = getCharacter(senderNumber) as OtherCharacter;
        if (!this.InteractionPermitted(senderNumber, msg)) {
            // The grabber's side already holds us: a silent drop would leave them holding nothing
            if (msg.command.name == "grab" && !!Sender?.MemberNumber)
                getModule<LeashingModule>("LeashingModule")?.RefuseGrab(Sender, msg.command.args.find(a => a.name == "type")?.value as GrabType);
            return;
        }
        // Every command here comes from another player, who could send anything: each handler checks the sender may do it
        switch (msg.command!.name) {
            case "grab":
                getModule<LeashingModule>("LeashingModule")?.IncomingGrab(Sender, msg.command.args.find(a => a.name == "type")?.value as GrabType);
                break;
            case "release":
                getModule<LeashingModule>("LeashingModule")?.IncomingRelease(senderNumber, msg.command.args.find(a => a.name === "type")?.value as GrabType, msg.command.args.find(a => a.name === "isSource")?.value as boolean | undefined, msg.command.args.find(a => a.name === "slot")?.value as string | undefined, msg.command.args.find(a => a.name === "pairedSlot")?.value as string | undefined);
                break;
            case "escape":
                getModule<LeashingModule>("LeashingModule")?.IncomingEscape(Sender, msg.target);
                break;
            case "remote":
                if (Sender) this.IncomingRemote(Sender, msg);
                break;
            case "collar-tighten":
                if (Sender) getModule<CollarModule>("CollarModule")?.TightenButtonPress(Sender);
                break;
            case "collar-loosen":
                if (Sender) getModule<CollarModule>("CollarModule")?.LoosenButtonPress(Sender);
                break;
            case "collar-stats":
                if (Sender) getModule<CollarModule>("CollarModule")?.StatsButtonPress(Sender);
                break;
            case "mask-tighten":
            case "mask-loosen":
                if (Sender) getModule<CollarModule>("CollarModule")?.AdjustMask(Sender, msg.command.name == "mask-tighten");
                break;
            case "photo":
                if (Sender) DrawFlashScreen("#FFFFFF", 500, 1500);
                // A photo the room wasn't told of: this is the only word they get.
                if (Sender && msg.command.args.find(a => a.name === "silent")?.value === true)
                    LSCG_SendLocal(`${CharacterNickname(Sender)} quietly took a photo of you.`);
                break;
            case "spell":
            case "pair":
                getModule<MagicModule>("MagicModule")?.IncomingSpellCommand(Sender, msg);
                break;
            case "spell-teach":
                getModule<MagicModule>("MagicModule")?.IncomingSpellTeachCommand(Sender, msg);
                break;
            case "unpair":
                getModule<StateModule>("StateModule")?.IncomingUnpair(senderNumber, msg);
                break;
            case "pairing-update":
                getModule<StateModule>("StateModule")?.PairingUpdate(senderNumber, msg);
                break;
            case "get-spell":
                getModule<MagicModule>("MagicModule")?.HandleItemSpellRequest(senderNumber, msg);
                break;
            case "photo-access":
                getModule<PhotoArtModule>("PhotoArtModule")?.IncomingAccessRequest(senderNumber);
                break;
            case "photo-access-response":
                getModule<PhotoArtModule>("PhotoArtModule")?.IncomingAccessAnswer(senderNumber, msg);
                break;
            case "get-spell-response":
                getModule<MagicModule>("MagicModule")?.IncomingGetItemSpellResponse(senderNumber, msg);
                break;
        }
        this.CommandListeners.filter(com => com.command == msg.command!.name).forEach(command => command.func(senderNumber, msg));
        dispatchExtensionCommand(senderNumber, msg);
        emit("command.received", { sender: senderNumber, name: msg.command.name });
    }

    /** Settings sent from the remote screens: each module only from someone those screens would let in, and only the
     *  settings they show. */
    IncomingRemote(Sender: OtherCharacter, msg: LSCGMessageModel) {
        const apply = (allowed: boolean, target: object, changes: () => Record<string, unknown>) => {
            if (!allowed) return false;
            const changed = changes();
            Object.assign(target, changed);
            return Object.keys(changed).length > 0;
        };
        const hypnoChanged = apply(canRemoteHypno(Player, Sender), Player.LSCG.HypnoModule, () => remoteHypnoChanges(Player, Sender, msg.settings?.HypnoModule));
        if (hypnoChanged)
            getModule<HypnoModule>("HypnoModule")?.initializeTriggerWord();
        const collarChanged = apply(canRemoteCollar(Player, Sender), Player.LSCG.CollarModule, () => remoteCollarChanges(Player, msg.settings?.CollarModule));
        const magicChanged = apply(canRemoteMagic(Player, Sender), Player.LSCG.MagicModule, () => remoteMagicChanges(Player, msg.settings?.MagicModule));
        if (!hypnoChanged && !collarChanged && !magicChanged)
            return;
        settingsSave(true);
        LSCG_SendLocal(`${CharacterNickname(Sender)} has accessed your remote settings!`);
    }

    Broadcast(senderNumber: number, msg: LSCGMessageModel) {
        if (!msg.command || !CoreModule.BroadcastCommands.includes(msg.command.name))
            return;
        this.CommandListeners.filter(com => com.command == msg.command!.name).forEach(command => command.func(senderNumber, msg));
    }

    CommandListeners: CommandListener[] = [];
    RegisterCommandListener(listener: CommandListener) {
        if (this.CommandListeners.indexOf(listener) == -1)
            this.CommandListeners.push(listener);
    }

    RemoveCommandListenerById(id: string) {
        if (id)
            this.CommandListeners = this.CommandListeners.filter(c => c.id != id);
    }

    RemoveCommandListener(listener: CommandListener) {
        if (this.CommandListeners.indexOf(listener) > -1)
            this.CommandListeners.splice(this.CommandListeners.indexOf(listener), 1);
        if (listener.id)
            this.CommandListeners = this.CommandListeners.filter(c => c.id != listener.id);
    }
}

export interface CommandListener {
    id: string;
    command: LSCGCommandName;
    func: (sender: number, msg: LSCGMessageModel) => void;
}