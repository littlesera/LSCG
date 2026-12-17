import { DEFAULT_REMOTE_LEVEL, REMOTE_TRANCE_DEFAULTS } from "./remoteAccess";
import { BaseModule } from "base";
import { CollarSettingsModel } from "Settings/Models/collar";
import { ModuleCategory, Subscreen } from "Settings/setting_definitions";
import { settingsSave, SendAction, OnChat, getRandomInt, hookFunction, removeAllHooksByModule, OnAction, getCharacter, hookBCXCurse, isPhraseInString, GetTargetCharacter, GetMetadata, GetDelimitedList, sendLSCGCommand, ICONS, LSCG_SendLocal, GetItemName, mouseTooltip, replace_template } from "../utils";
import { GuiCollar } from "Settings/collar";
import { ActivityModule } from "./activities";
import { getModule } from "modules";
import { InjectorModule } from "./injector";
import { LeashingModule } from "./leashing";
import { emit } from "api/events";
import { releaseNeckGrasp } from "./Magic/effects/grasp";
import type { LSCGPassoutReason } from "api/types";
import { advanceBreath, BREATH_ERRATIC, BREATH_HOLD_SECONDS, BREATH_MAX, BREATH_RECOVERY_SECONDS, BreathFlow, BreathStatus, breathBlur, breathBlush, breathDarkness, breathFlow, breathHoldSeconds, breathlessStutter, breathStage, breathWobble, deeperBlush, estimateBreath } from "./breath";
import { drawMeterBar } from "Dom/meterBar";
import { galleryLinks } from "PhotoArt/gallery";
import { setWaveEffect } from "Dom/screenEffects";
import { BREATH_BAR } from "constants/ui-dimensions";

enum PassoutReason {
    COLLAR,
    HAND,
    PLUGS,
    CHAIN,
    MASK
}

/** The longest gap one update counts, so a sleeping tab doesn't empty or refill breath in one jump. */
const BREATH_MAX_STEP_MS = 60000;
const BREATH_TICK_MS = 1000;
const ERRATIC_EYES_MS = 8000;
const ERRATIC_EMOTE_MS = 20000;
/** How strong the sway gets with no air at all. */
/** Just long enough after a face change for the rest of it to be made, so the whole face goes to the room as one. */
const FACE_SYNC_MS = 50;
/** The least time between those pushes: each one is the whole appearance, so they mustn't add up. */
const FACE_SYNC_GAP_MS = 5000;
const ERRATIC_EYES: ExpressionName[] = ["Dazed", "Surprised", "Scared", "Lewd", "Sad"];
const ERRATIC_EMOTES = [
    "%NAME%'s eyes dart around, unable to settle on anything.",
    "%NAME% sways unsteadily, head swimming.",
    "%NAME% trembles all over, fighting for air.",
    "%NAME% squirms frantically, chest heaving.",
    "%NAME% blinks hard, struggling to keep track of what's happening.",
];

/** What has to stay true for a gag to keep blocking the airway. */
interface PlugLatch {
    gagLevel: number;
    nose: boolean;
}

const PASSOUT_REASON_NAMES: Record<PassoutReason, LSCGPassoutReason> = {
    [PassoutReason.COLLAR]: "collar",
    [PassoutReason.HAND]: "hand",
    [PassoutReason.PLUGS]: "plugs",
    [PassoutReason.CHAIN]: "chain",
    [PassoutReason.MASK]: "mask",
};

/** Items that sit over the airway with an intake someone can close, by slot. */
const AIR_MASKS: Partial<Record<AssetGroupName, string[]>> = {
    ItemMouth: ["GasMaskGag", "LatexRespirator"],
    ItemMouth2: ["GasMaskGag", "LatexRespirator"],
    ItemMouth3: ["GasMaskGag", "LatexRespirator"],
    ItemHead: ["Snorkel", "CybertechMask"],
    ItemHood: ["GasMask", "GP9GasMask", "OldGasMask", "CybertechMask"],
};
const MASK_ZONES = ["ItemMouth", "ItemHead", "ItemHood"] as const;

/** A craft that says it's breathable never cuts off air. */
function isBreathableCraft(item: Item): boolean {
    if (!item.Craft)
        return false;
    return isPhraseInString(item.Craft.Name + " | " + CraftingDescription.Decode(item.Craft.Description), "breathable");
}

export class CollarModule extends BaseModule {
    activities: ActivityModule | undefined;

    get settings(): CollarSettingsModel {
		return super.settings as CollarSettingsModel;
	}

    get Enabled(): boolean {
		return super.Enabled && this.wearingCorrectCollar;
	}

    get breathplayEnabled(): boolean {
        return !!this.settings.breathplayEnabled;
    }

    /** Breathplay is on, whether or not there is a control collar. */
    private get breathplayActive(): boolean {
        return !!Player.LSCG.GlobalModule?.enabled && this.breathplayEnabled;
    }

    get handChokeEnabled(): boolean {
        return this.breathplayActive && !!Player.LSCG.MiscModule?.handChokeEnabled;
    }

    get gagChokeEnabled(): boolean {
        return this.breathplayActive && !!Player.LSCG.MiscModule?.gagChokeEnabled;
    }

    get chokeChainEnabled(): boolean {
        return this.breathplayActive && !!Player.LSCG.MiscModule?.chokeChainEnabled;
    }

    get maskChokeEnabled(): boolean {
        return this.breathplayActive && !!Player.LSCG.MiscModule?.maskChokeEnabled;
    }

    init(): void {
        super.init();
        // Breathplay had no switch of its own before, so whoever already uses any part of it keeps it on
        const s = this.settings;
        if (s.breathplayEnabled === undefined) {
            const misc = Player.LSCG.MiscModule;
            s.breathplayEnabled = !!(s.enabled || misc?.handChokeEnabled || misc?.gagChokeEnabled || misc?.chokeChainEnabled);
        }
    }

    WearingCorrectCollar(C: OtherCharacter | PlayerCharacter) {
        const collar = InventoryGet(C, "ItemNeck");
        const collarSettings = C.LSCG?.CollarModule;
        if (!collar || !collarSettings || !collarSettings.enabled || collarSettings.breathplayEnabled === false)
            return false;

        if (!collarSettings || !collarSettings.collar.name || collarSettings.anyCollar)
            return true;

        // If configured collar is not crafted, let any inherited collar work.
        if (!collarSettings.collar.creator) {
            return collar?.Asset.Name == collarSettings.collar.name;
        } else {
            const collarName = collar?.Craft?.Name ?? (collar?.Asset.Name ?? "");
            const collarCreator = collar?.Craft?.MemberNumber ?? -1;
            return collarName == collarSettings.collar.name && collarCreator == collarSettings.collar.creator;
        }
    }

    get wearingCorrectCollar(): boolean {
        return this.WearingCorrectCollar(Player);
    }

    get settingsScreen(): Subscreen | null {
        return GuiCollar;
    }

    get defaultSettings() {
		return <CollarSettingsModel>{
            enabled: false,
            allowedMembers: Player.Ownership?.MemberNumber.toString() ?? "",
            chokeLevel: 0,
            maskChokeLevel: 0,
            tightTrigger: "tighten",
            looseTrigger: "loosen",
            limitToCrafted: false,
            remoteAccess: false,
            remoteLevel: DEFAULT_REMOTE_LEVEL,
            remoteMemberIds: "",
            useGlobalRemote: true,
            remoteAccessRequiredTrance: REMOTE_TRANCE_DEFAULTS.CollarModule.trance,
            limitRemoteAccessToHypnotizer: REMOTE_TRANCE_DEFAULTS.CollarModule.hypnotizerOnly,
            allowSelfLoosening: false,
            allowSelfTightening: false,
            allowButtons: true,
            anyCollar: false,
            collar: {},
            immersive: false,
            lockable: false,
            locked: false,
            knockout: false,
            knockoutMinutes: 2,
            breathHoldSeconds: BREATH_HOLD_SECONDS.DEFAULT,
            breathRecoverySeconds: BREATH_RECOVERY_SECONDS.DEFAULT,
            showBreathBar: true,
            publicReminders: false,
            breathErratic: false,
            stats: {
                collarPassoutCount: 0,
                gagPassoutCount: 0,
                handPassoutCount: 0,
                chainPassoutCount: 0,
                maskPassoutCount: 0,
            },
        };
    }

    safeword(): void {
        // The gag and nose plug are still on: don't start again until something about them changes
        if (this.isPluggedUp)
            this.plugSuppressed = true;
        this.handChokeModifier = 0;
        this.handChokeMagic = false;
        this.chainChokeModifier = 0;
        this.isPluggedUp = false;
        this.resetMask();
        this.cancelKnockoutWake();
        this.ResetChoke();
        this.ResetBreath();
    }

    get commands(): ICommand[] {
        return [{
			Tag: "collar",
			Description: " [tight/loose/stat] : Use to self-tighten, self-loosen, or read out information about your collar if allowed. Must be unrestrained to use.",
			Action: (args, msg, parsed) => {
				if (!this.wearingCorrectCollar) {
					LSCG_SendLocal("You are not wearing a properly configured collar.");
					return;
				}
				if (!this.Enabled)
					return;

				if (parsed.length == 1) {
					switch (parsed[0].toLocaleLowerCase()) {
						case "tight":
						case "tighten":
							this.TightenButtonPress(Player);
							break;
						case "loose":
						case "loosen":
							this.LoosenButtonPress(Player);
							break;
						case "stat":
						case "stats":
							this.StatsButtonPress(Player);
							break;
					}
				} else if (parsed.length == 0) {
					LSCG_SendLocal("<b>/lscg collar</b> [tight/loose/stat] : Use to self-tighten, self-loosen, or read out information about your collar if allowed. Must be unrestrained to use.\"");
				}
			},
		}];
    }

    load(): void {
        OnChat(1, ModuleCategory.Collar, (data, sender, msg, metadata) => {
            if (!this.Enabled)
                return;
            this.CheckForTriggers(msg, sender);
        });

        OnAction(6, ModuleCategory.Collar, (data, sender, msg, meta) => {
            const target = GetTargetCharacter(data);
            if (target != Player.MemberNumber)
                return;

            if (msg == "ActionSwap" || msg == "ActionRemove") {
                this.CheckMaskRemoved();
                if (GetMetadata(data)?.GroupName == "ItemNeck") {
                    this.ReleaseCollar();
                } else if (GetMetadata(data)?.GroupName == "ItemNeckRestraints") {
                    this.CheckChainSuffocate(msg, sender);
                }
            }
        });

        hookFunction("InventoryRemove", 1, (args, next) => {
            const C: Character = args[0];
            const GroupNames: readonly AssetGroupName[] = typeof args[1] === "string" ? [args[1]] : args[1];
            if (GroupNames.includes("ItemNeck") && C.IsPlayer())
                this.ReleaseCollar();
            return next(args);
        }, ModuleCategory.Collar);

        hookFunction("ChatRoomDoHoldLeash", 1, (args, next) => {
            if (this.chokeChainEnabled) {
                const chainItem = InventoryGet(Player, "ItemNeckRestraints");
                if (!!chainItem && chainItem.Asset.Name == "ChokeChain") {
                    const sender = args[0];
                    this.ChainChoke(sender, 1, GetItemName(chainItem));
                }
            }
            return next(args);
        }, ModuleCategory.Misc);

        hookFunction("ChatRoomDoStopHoldLeash", 1, (args, next) => {
            if (this.chokeChainEnabled) {
                const chainItem = InventoryGet(Player, "ItemNeckRestraints");
                if (!!chainItem && chainItem.Asset.Name == "ChokeChain") {
                    const sender = getCharacter(ChatRoomLeashPlayer ?? 0);
                    this.ChainChoke(sender, -1, GetItemName(chainItem));
                }
            }
            return next(args);
        }, ModuleCategory.Misc);

        // Detect if choking member is bound
        OnAction(6, ModuleCategory.Misc, (data, sender, msg, metadata) => {
            const meta = GetMetadata(data);
            const target = meta?.TargetMemberNumber;
            const targetMember = meta?.TargetCharacter;
            const groupName = meta?.GroupName;
            if (!!targetMember && target == this.handChokingMember && msg == "ActionUse") {
                if (groupName == "ItemHands" || groupName == "ItemArms") {
                    this.ReleaseHandChoke(targetMember);
                }
            }
            return;
        });

        let lastCheckedForGags = 0;
        hookFunction("TimerProcess", 1, (args, next) => {
            const now = CommonTime();
            // Check gags every 10 seconds for any missed change..
            if (lastCheckedForGags + 10000 < now) {
                lastCheckedForGags = now;
                this.CheckGagSuffocate("TimerProcess", null);
                this.CheckChainSuffocate("TimerProcess", null);
                this.CheckMaskRemoved();
                if (!this.wearingCorrectCollar && this.settings.chokeLevel > 0) {
                    this.ReleaseCollar();
                }
            }
            return next(args);
        }, ModuleCategory.Collar);

        // Check for Neck choker tighten/loosen
        OnAction(1, ModuleCategory.Misc, (data, sender, msg, metadata) => {
            if (!this.chokeChainEnabled)
                return;

            const messagesToCheck = [
                "ActionLoosenLot",
                "ActionLoosenLittle",
                "ActionTightenLot",
                "ActionTightenLittle",
            ];

            const itemNames = [
                "ChokeChain",
            ];

            const target = GetTargetCharacter(data);
            const targetItem = GetMetadata(data)?.Assets?.PrevAsset;

            if (target == Player.MemberNumber &&
                (!targetItem || itemNames.indexOf(targetItem.Name) > -1) &&
                messagesToCheck.some(x => msg.startsWith(x))) {
                // Do chain choke adjust
                let modifier = 0;
                switch (msg) {
                    case "ActionLoosenLot":
                        modifier = -3;
                        break;
                    case "ActionLoosenLittle":
                        modifier = -1;
                        break;
                    case "ActionTightenLot":
                        modifier = 3;
                        break;
                    case "ActionTightenLittle":
                        modifier = 1;
                        break;
                }
                const chainItem = InventoryGet(Player, "ItemNeckRestraints");
                let itemName = targetItem?.Description;
                if (chainItem)
                    itemName = GetItemName(chainItem);
                this.ChainChoke(sender, modifier, itemName);
            }
            return;
        });

        // Check for heavy gag + nose plugs
        OnAction(100, ModuleCategory.Misc, (data, sender, msg, metadata) => {
            if (!this.gagChokeEnabled)
                return;

            const airwaySlots = ["ItemMouth", "ItemMouth2", "ItemMouth3", "ItemNose"];
            const messagesToCheck = [
                "ActionUse",
                "ActionSwap",
                "ActionRemove",
                "DildoPlugGagMouthSet",
                "PlugGagMouthSet",
                "PumpGagpumpsTo",
                "PumpGagdeflatesTo",
                "ItemMouthFuturisticHarnessBallGagSet",
                "ItemMouthFuturisticPanelGagSet",
                "ItemMouthPonyGagSet",
            ];

            const target = GetTargetCharacter(data);
            const targetGroup = GetMetadata(data)?.GroupName;

            if (target == Player.MemberNumber &&
                messagesToCheck.some(x => msg.startsWith(x))) {
                if (!targetGroup || airwaySlots.indexOf(targetGroup) > -1) {
                    this.CheckGagSuffocate(msg, sender);
                }
            }
            return;
        });

        hookBCXCurse((evt) => {
            if (evt.group == "ItemNose")
                setTimeout(() => {
                    this.CheckGagSuffocate("CurseUpdate", Player);
                }, 2000);
        });

        // event on room join
        hookFunction("ChatRoomSync", 4, (args, next) => {
            const ret = next(args);
            if (this.breathplayActive) {
                this.ReleaseHandChoke(null, false);
                this.CheckGagSuffocate("ChatRoomSync", Player);
            }
            if (this.Enabled)
                this.ActivateChokeEvent();
            return ret;
        }, ModuleCategory.Collar);

        hookFunction("ServerSend", 4, (args, next) => {
            // if (!this.Enabled && !Player.LSCG.MiscModule.handChokeEnabled)
            //     return next(args);
            const data = args[1] as ServerChatRoomMessage;
            // Prevent speech at choke level 4
            if (args[0] == "ChatRoomChat" && data?.Type == "Chat" && !data?.Content?.startsWith("(")){
                if (this.silenced) {
                    SendAction(this.gagSpeechlessLines[getRandomInt(this.gagSpeechlessLines.length)]);
                    return null;
                }
                // A message of nothing but picture links isn't speech, and garbled they'd lead nowhere.
                if (!galleryLinks(data.Content).only) {
                    if (this.totalChokeLevel > 1)
                        data.Content = SpeechGarbleByGagLevel((this.totalChokeLevel - 1)**2, data.Content);
                    if (this.erratic)
                        data.Content = breathlessStutter(data.Content);
                }
                return next(args);
            }
            else
                return next(args);
        }, ModuleCategory.Collar);

        hookFunction("Player.CanWalk", 2, (args, next) => {
            if (this.handChokeModifier > 0) return false;
            return next(args);
        }, ModuleCategory.Collar);

        hookFunction("Player.HasTints", 5, (args, next) => {
            if (breathDarkness(this.breath) > 0 && Player.ImmersionSettings?.AllowTints) return true;
            return next(args);
        }, ModuleCategory.Collar);

        hookFunction("Player.GetTints", 5, (args, next) => {
            // if (!this.Enabled)
            //     return next(args);
            const darkness = breathDarkness(this.breath);
            if (!darkness || !Player.ImmersionSettings?.AllowTints)
                return next(args);
            return [...(next(args) ?? []), {r: 0, g: 0, b: 0, a: darkness}];
        }, ModuleCategory.Collar);

        hookFunction("Player.GetBlurLevel", 5, (args, next) => {
            // if (!this.Enabled)
            //     return next(args);
            const blur = breathBlur(this.breath);
            if (!blur || !Player.GraphicsSettings?.AllowBlur)
                return next(args);
            return Math.max(blur, next(args) ?? 0);
        }, ModuleCategory.Collar);

        hookFunction("DrawArousalMeter", 1, (args, next) => {
            const [C, X, Y, Zoom] = args as [Character, number, number, number];
            const level = this.VisibleBreath(C);
            const hovered = level !== undefined && level < BREATH_MAX &&
                drawMeterBar(X + BREATH_BAR.X_OFFSET * Zoom, Y + BREATH_BAR.Y_OFFSET * Zoom, Zoom, level / BREATH_MAX, BREATH_BAR.COLOR);
            const ret = next(args);
            if (hovered)
                mouseTooltip(`Breath: ${Math.round(level! / BREATH_MAX * 100)}%`);
            return ret;
        }, ModuleCategory.Collar);

        this.eventInterval = setInterval(() => this.ChokeEvent(), this.chokeEventTimer);

        if (this.settings.chokeLevel == undefined) {
            this.settings.chokeLevel = 0;
            settingsSave();
        }

        if (this.settings.chokeLevel > 2) {
            this.setCollarRelease();
        }
        if (this.maskLevel > 2)
            this.setMaskRelease();
        // Still choked from before a relog or reload
        if (this.totalChokeLevel > 1)
            this.refreshBreath();
    }

    run(): void {
        this.activities = getModule<ActivityModule>("ActivityModule");
        this.AddMaskActivities();

        this.activities.AddActivity({
            Activity: {
                Name: "CollarTighten",
                MaxProgress: 90,
                MaxProgressSelf: 90,
                Prerequisite: ["UseHands", "ZoneAccessible"],
            },
            Targets: [
                {
                    Name: "ItemNeck",
                    SelfAllowed: true,
                    TargetLabel: "Tighten Collar",
                    TargetAction: "",
                    TargetSelfAction: "",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "IsWearingChokeCollar",
                    Func: (acting, acted, group) => {
                        if (!((<any>acted).LSCG?.CollarModule.allowButtons ?? false))
                            return false;
                        return this.WearingCorrectCollar(acted.IsPlayer() ? acted as PlayerCharacter : acted as OtherCharacter);
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target?.IsPlayer())
                        this.TightenButtonPress(Player);
                    else if (target)
                        sendLSCGCommand(target, "collar-tighten");
                    return false;
                },
            },
            CustomImage: ICONS.COLLAR,
        });

        this.activities.AddActivity({
            Activity: {
                Name: "CollarLoosen",
                MaxProgress: 90,
                MaxProgressSelf: 90,
                Prerequisite: ["UseHands", "ZoneAccessible", "IsWearingChokeCollar"],
            },
            Targets: [
                {
                    Name: "ItemNeck",
                    SelfAllowed: true,
                    TargetLabel: "Loosen Collar",
                    TargetAction: "",
                    TargetSelfAction: "",
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target?.IsPlayer())
                        this.LoosenButtonPress(Player);
                    else if (target)
                        sendLSCGCommand(target, "collar-loosen");
                    return false;
                },
            },
            CustomImage: ICONS.COLLAR,
        });

        this.activities.AddActivity({
            Activity: {
                Name: "CollarStats",
                MaxProgress: 10,
                MaxProgressSelf: 10,
                Prerequisite: ["UseHands", "ZoneAccessible", "IsWearingChokeCollar"],
            },
            Targets: [
                {
                    Name: "ItemNeck",
                    SelfAllowed: true,
                    TargetLabel: "Collar Stats",
                    TargetAction: "",
                    TargetSelfAction: "",
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target?.IsPlayer())
                        this.StatsButtonPress(Player);
                    else if (target)
                        sendLSCGCommand(target, "collar-stats");
                    return false;
                },
            },
            CustomImage: ICONS.COLLAR,
        });
    }

    private AddMaskActivities(): void {
        for (const [name, label, tighten] of [["MaskRestrict", "Restrict Air", true], ["MaskOpen", "Open Air", false]] as const) {
            this.activities!.AddActivity({
                Activity: {
                    Name: name,
                    MaxProgress: 60,
                    MaxProgressSelf: 60,
                    // Not ZoneAccessible: a mask over the face is the very thing being reached for
                    Prerequisite: ["UseHands"],
                },
                Targets: MASK_ZONES.map(zone => ({
                    Name: zone,
                    SelfAllowed: true,
                    TargetLabel: label,
                    TargetAction: "",
                    TargetSelfAction: "",
                })),
                CustomPrereqs: [{
                    Name: `CanLSCG${name}`,
                    Func: (acting, acted) => this.CanOfferMask(acted, tighten),
                }],
                CustomAction: {
                    Func: (target) => {
                        if (target?.IsPlayer())
                            this.AdjustMask(Player, tighten);
                        else if (target)
                            sendLSCGCommand(target, tighten ? "mask-tighten" : "mask-loosen");
                        return false;
                    },
                },
                CustomImage: ICONS.COLLAR,
            });
        }
    }

    unload(): void {
        removeAllHooksByModule(ModuleCategory.Collar);
        clearInterval(this.eventInterval);
        clearTimeout(this.collarReleaseTimeout);
        clearTimeout(this.maskReleaseTimeout);
        this.cancelKnockoutWake();
        this.ResetBreath();
    }

    // Choke Collar Code
    get allowedChokeMembers(): number[] {
        const stringList = GetDelimitedList(this.settings.allowedMembers);
        const memberList = stringList.filter(str => !!str && (+str === +str)).map(str => parseInt(str)).filter(id => id != Player.MemberNumber);
        if (this.settings.limitToCrafted && this.settings.collar.creator >= 0)
            memberList.push(this.settings.collar.creator);
        return memberList;
    }

    /** Choked so hard that nothing said in the room gets out. */
    get silenced(): boolean {
        return this.totalChokeLevel >= 4;
    }

    get totalChokeLevel(): number {
        if (this.isPluggedUp)
            return 4;
        else
            return Math.min(this.settings.chokeLevel + this.handChokeModifier + this.chainChokeModifier + this.maskLevel, 4);
    }

    collarReleaseTimeout: number = 0;
    chokeTimer: number = 120000;
    chokeEventTimer: number = 60010;
    eventInterval: number = 0;
    handChokeModifier: number = 0;
    handChokingMember: number = 0;
    /** The hand choke is a spell's spectral hand, not a player's: the messages say so and nothing is released from the caster's side. */
    handChokeMagic: boolean = false;
    chainChokeModifier: number = 0;
    isPluggedUp: boolean = false;
    plugLatch: PlugLatch = { gagLevel: 8, nose: true };
    /** Safeworded or passed out while gagged: leave the gag be until it stops blocking. */
    plugSuppressed: boolean = false;

    /** Air left, 0-100, as of `breathUpdatedAt`. */
    breath: number = BREATH_MAX;
    private breathUpdatedAt = 0;
    private flow: BreathFlow = { target: BREATH_MAX, ratePerSec: 0 };
    private publishedChoke = 0;
    private breathInterval = 0;
    private fainting = false;
    /** Set while the airway is fully blocked and they haven't passed out yet. */
    private passout: { reason: PassoutReason, by: Character | null, stage: number } | null = null;
    /** The face colour breathing trouble is showing, and the one to give back afterwards. */
    private blushShown: ExpressionName | null = null;
    private blushBefore: ExpressionName | null = null;

    /** Passed out and not yet got enough air back to be doing anything. */
    private blackedOut = false;
    private erraticEyesAt = 0;
    private erraticEmoteAt = 0;
    private faceSync = 0;
    private faceSharedAt = 0;

    /** Expression changes go to the room a part at a time, and others weren't always seeing ours, so push the whole look too. */
    private setFace(group: Parameters<typeof CharacterSetFacialExpression>[1], expression: ExpressionName | null, seconds?: number): void {
        if (seconds === undefined)
            CharacterSetFacialExpression(Player, group, expression);
        else
            CharacterSetFacialExpression(Player, group, expression, seconds);
        this.shareFace();
    }

    /** One push soon after a change; changes close behind it wait their turn and go together. */
    private shareFace(): void {
        this.faceSync ||= window.setTimeout(() => {
            this.faceSync = 0;
            this.faceSharedAt = Date.now();
            if (ServerPlayerIsInChatRoom())
                ChatRoomCharacterUpdate(Player);
        }, Math.max(FACE_SYNC_MS, this.faceSharedAt + FACE_SYNC_GAP_MS - Date.now()));
    }

    /** An emote only the wearer sees: there are too many while short of air to put them all in the room's chat. */
    private mutter(msg: string, by: Character | null = null): void {
        if (ServerPlayerIsInChatRoom())
            LSCG_SendLocal(replace_template(msg, by));
    }

    /** A tight collar's now-and-then emote, in the room's chat only if the wearer wants it there. */
    private remind(msg: string): void {
        if (this.settings.publicReminders)
            SendAction(msg);
        else
            this.mutter(msg);
    }

    /** Awake and opted into showing that they're short of air. */
    private get showsDistress(): boolean {
        return this.breathplayActive && !!this.settings.breathErratic && !this.blackedOut &&
            !getModule<InjectorModule>("InjectorModule")?.asleep;
    }

    get erratic(): boolean {
        return this.breath < BREATH_ERRATIC && this.showsDistress;
    }

    private actErratically(now: number): void {
        if (this.breath >= BREATH_ERRATIC)
            this.blackedOut = false;
        // The sway is a kind of blur, so it follows BC's blur preference. It sets in before the rest does
        setWaveEffect(this.showsDistress && Player.GraphicsSettings?.AllowBlur ? breathWobble(this.breath) : 0, "breath");
        if (!this.erratic)
            return;
        if (now - this.erraticEyesAt >= ERRATIC_EYES_MS) {
            this.erraticEyesAt = now;
            // Not setFace: these keep changing, so they aren't worth a full push each
            CharacterSetFacialExpression(Player, "Eyes", ERRATIC_EYES[getRandomInt(ERRATIC_EYES.length)], ERRATIC_EYES_MS / 1000);
        }
        if (now - this.erraticEmoteAt >= ERRATIC_EMOTE_MS) {
            this.erraticEmoteAt = now;
            this.mutter(ERRATIC_EMOTES[getRandomInt(ERRATIC_EMOTES.length)]);
        }
    }

    get isPassingOut(): boolean {
        return !!this.passout;
    }

    /** Brings breath up to date, then works out where it is headed. Call after anything changes the choke. */
    refreshBreath(now: number = Date.now()): void {
        // Passing out releases several things in turn; it refreshes once they are all done
        if (this.fainting)
            return;
        if (this.breathUpdatedAt)
            this.breath = advanceBreath(this.breath, this.flow, Math.min(now - this.breathUpdatedAt, BREATH_MAX_STEP_MS));
        this.breathUpdatedAt = now;

        const choke = this.totalChokeLevel;
        const flow = breathFlow(choke, this.breath, this.settings);
        const changed = flow.target !== this.flow.target || flow.ratePerSec !== this.flow.ratePerSec || choke !== this.publishedChoke;
        this.flow = flow;
        this.publishedChoke = choke;

        if (choke < 4)
            this.passout = null;
        else {
            this.passout ??= { reason: this.blockingReason, by: null, stage: 0 };
            this.advancePassout();
            if (!this.passout)
                return; // they passed out, which refreshed everything already
        }
        this.applyBreathFace();
        this.actErratically(now);
        if (changed)
            settingsSave(true);

        if (choke <= 1 && this.breath >= BREATH_MAX)
            this.stopBreathTick();
        else if (!this.breathInterval)
            this.breathInterval = setInterval(() => this.refreshBreath(), BREATH_TICK_MS);
    }

    private stopBreathTick(): void {
        clearInterval(this.breathInterval);
        this.breathInterval = 0;
        this.breathUpdatedAt = 0;
    }

    /** Straight back to a full breath. */
    ResetBreath(): void {
        this.stopBreathTick();
        this.breath = BREATH_MAX;
        this.flow = { target: BREATH_MAX, ratePerSec: 0 };
        this.passout = null;
        this.publishedChoke = 0;
        this.blackedOut = false;
        this.erraticEmoteAt = 0;
        this.erraticEyesAt = 0;
        setWaveEffect(0, "breath");
        if (this.blushShown) {
            this.blushShown = null;
            this.setFace("Blush", this.blushBefore);
        }
        settingsSave(true);
    }

    private applyBreathFace(): void {
        const wanted = breathBlush(this.breath, this.totalChokeLevel);
        if (wanted === this.blushShown)
            return;
        if (!this.blushShown)
            this.blushBefore = WardrobeGetExpression(Player)?.Blush ?? null;
        this.blushShown = wanted;
        // Steps on the way back down aren't worth a full push each: only the face they end on is
        if (wanted && this.flow.target > this.breath)
            CharacterSetFacialExpression(Player, "Blush", deeperBlush(wanted, this.blushBefore));
        else
            this.setFace("Blush", deeperBlush(wanted, this.blushBefore));
    }

    private get blockingReason(): PassoutReason {
        if (this.settings.chokeLevel > 0) return PassoutReason.COLLAR;
        if (this.chainChokeModifier > 0) return PassoutReason.CHAIN;
        if (this.isPluggedUp) return PassoutReason.PLUGS;
        if (this.maskLevel > 0) return PassoutReason.MASK;
        return PassoutReason.HAND;
    }

    /** Plays whichever passout stage the remaining air has newly reached. */
    private advancePassout(): void {
        const passout = this.passout!;
        const stage = breathStage(this.breath);
        if (stage <= passout.stage)
            return;
        passout.stage = stage;
        if (stage === 1)
            this.Passout1(passout.reason, passout.by);
        else if (stage === 2)
            this.Passout2(passout.reason, passout.by);
        else
            this.Passout3(passout.reason, passout.by);
    }

    /** What goes out with the public settings, so others can draw the bar. */
    PublicBreath(): BreathStatus {
        const level = this.breathUpdatedAt ? advanceBreath(this.breath, this.flow, Date.now() - this.breathUpdatedAt) : this.breath;
        return { level, ...this.flow, choke: this.totalChokeLevel };
    }

    /** The breath to draw for a character, if there is any to show. */
    VisibleBreath(C: Character): number | undefined {
        if (!Player.LSCG?.GlobalModule?.enabled)
            return undefined;
        if (C.IsPlayer())
            return this.breath;
        const published = (getCharacter(C.MemberNumber!) as OtherCharacter | null)?.LSCG?.CollarModule;
        if (!published || published.showBreathBar === false)
            return undefined;
        return estimateBreath(published.breath, published.breathReceivedAt);
    }

    gagSpeechlessLines = [
        "%NAME%'s mouth moves silently.",
        "%NAME%'s mouth moves without a sound.",
        "%NAME%'s whimpers inaudibly, unable to breathe.",
        "%NAME% groans and convulses.",
        "%NAME% shudders as %POSSESSIVE% lungs burn.",
    ];

    CheckChainSuffocate(msg: string, sender: Character | null) {
        if (this.chainChokeModifier > 0) {
            const chainItem = InventoryGet(Player, "ItemNeckRestraints");
            if (!chainItem || chainItem.Asset.Name != "ChokeChain") {
                this.ChainChoke(sender, -4, chainItem ? GetItemName(chainItem) : "choke chain");
            }
        }
    }

    CheckGagSuffocate(msg: string, sender: Character | null) {
        if (!this.gagChokeEnabled) {
            if (this.isPluggedUp) {
                this.isPluggedUp = false;
                this.refreshBreath();
            }
            return;
        }

        let chokeThreshold = 8;
        const gaspThreshold = 5;

        // slightly lower threshold for pump and pony gag to choke at max level...
        if (msg.indexOf("PumpGag") > -1 || msg.indexOf("ItemMouthPonyGag") > -1) {
            chokeThreshold = 7;
        }

        const gagLevel = SpeechGetTotalGagLevel(Player, true);
        const latched = this.isPluggedUp ? this.plugLatch : null;
        let block: PlugLatch | null = null;
        if (msg.indexOf("PumpGagpumpsTo") > -1 && gagLevel >= 7) // a full pump gag chokes by itself
            block = { gagLevel: 7, nose: false };
        else if (latched && gagLevel >= latched.gagLevel && (!latched.nose || this.IsNosePlugged))
            block = latched; // later checks don't know a pump gag started it, so hold on to what did
        else if (gagLevel >= chokeThreshold && this.IsNosePlugged)
            block = { gagLevel: chokeThreshold, nose: true };

        if (block) {
            if (this.plugSuppressed)
                return;
            this.plugLatch = block;
            if (this.isPluggedUp)
                return;
            if (msg.indexOf("PumpInflate") > -1)
                SendAction("%NAME%'s eyes widen as %POSSESSIVE% gag inflates to completely fill %POSSESSIVE% throat.");
            this.isPluggedUp = true;
            if (this.isPassingOut)
                this.refreshBreath();
            else
                this.StartPassout(PassoutReason.PLUGS, sender);
            return;
        }

        this.plugSuppressed = false;
        if (this.isPluggedUp) {
            const wasPassingOut = this.isPassingOut;
            this.isPluggedUp = false;
            if (wasPassingOut && this.totalChokeLevel < 4)
                this.ResetPlugs();
            else {
                if (gagLevel >= gaspThreshold && this.IsNosePlugged)
                    SendAction("%NAME% splutters and gasps for air around %POSSESSIVE% gag.");
                this.refreshBreath();
            }
        }
    }

    get IsNosePlugged(): boolean {
        const item = InventoryGet(Player, "ItemNose");
        if (!item)
            return false;

        const nosePlugItems = [
            "NosePlugs",
            "NoseClip",
            "DuctTape",
            "GlueNose",
        ];

        return nosePlugItems.indexOf(item.Asset.Name) >= 0 && !isBreathableCraft(item);
    }

    // Gas masks and breathing hoses

    get maskLevel(): number {
        return this.settings.maskChokeLevel || 0;
    }

    private maskReleaseTimeout = 0;

    /** The mask, snorkel or respirator over someone's airway, if any. */
    AirMask(C: Character): Item | null {
        for (const [group, names] of Object.entries(AIR_MASKS)) {
            const item = InventoryGet(C, group as AssetGroupName);
            if (item && names.includes(item.Asset.Name) && !isBreathableCraft(item))
                return item;
        }
        return null;
    }

    /** Whether to offer closing (or opening) `C`'s mask. */
    private CanOfferMask(C: Character, tighten: boolean): boolean {
        const lscg = (C.IsPlayer() ? Player : C as OtherCharacter).LSCG;
        if (!lscg?.CollarModule?.breathplayEnabled || !lscg.MiscModule?.maskChokeEnabled || !this.AirMask(C))
            return false;
        const level = lscg.CollarModule.maskChokeLevel || 0;
        return tighten ? level < 4 : level > 0;
    }

    /** Someone, possibly the wearer, reaches for the mask's intake. */
    AdjustMask(sender: Character, tighten: boolean): void {
        if (!this.maskChokeEnabled || !this.AirMask(Player))
            return;
        if (!sender.IsPlayer() && !ServerChatRoomGetAllowItem(sender, Player))
            return;
        if (!sender.CanInteract()) {
            const whose = sender.IsPlayer() ? CharacterPronoun(sender, "Possessive", false) : `${CharacterNickname(Player)}'s`;
            SendAction(`${CharacterNickname(sender)} struggles in ${CharacterPronoun(sender, "Possessive", false)} bindings, unable to reach ${whose} mask.`);
            return;
        }
        if (tighten)
            this.IncreaseMaskChoke(sender);
        else
            this.DecreaseMaskChoke(sender);
    }

    private IncreaseMaskChoke(by: Character): void {
        const mask = this.AirMask(Player);
        if (!mask || this.maskLevel >= 4)
            return;
        this.settings.maskChokeLevel = this.maskLevel + 1;
        const name = GetItemName(mask);
        this.setFace("Eyebrows", "Soft");
        switch (this.totalChokeLevel) {
            case 1:
                SendAction(`%NAME%'s eyes flutter as %OPP_NAME_OR_SELF_PRONOUN% narrows the air intake of %POSSESSIVE% ${name}.`, by);
                this.setFace("Eyes", "Sad");
                break;
            case 2:
                SendAction(`%NAME% draws hard for air as %OPP_NAME_OR_SELF_PRONOUN% restricts %POSSESSIVE% ${name} further.`, by);
                this.setFace("Eyes", "Surprised");
                break;
            case 3:
                SendAction(`%NAME%'s ${name} wheezes, barely letting any air through to %POSSESSIVE% lungs.`);
                this.setFace("Eyes", "Scared");
                break;
            case 4:
                this.StartPassout(PassoutReason.MASK, by);
                break;
        }
        if (this.maskLevel == 3)
            this.setMaskRelease();
        this.refreshBreath();
        settingsSave(true);
    }

    /** `by` is nobody when the mask eases off by itself. */
    private DecreaseMaskChoke(by: Character | null): void {
        if (this.maskLevel <= 0)
            return;
        this.settings.maskChokeLevel = this.maskLevel - 1;
        const mask = this.AirMask(Player);
        const name = mask ? GetItemName(mask) : "mask";
        if (this.maskLevel < 3)
            clearTimeout(this.maskReleaseTimeout);
        else
            this.setMaskRelease();
        if (!by)
            SendAction(`%NAME%'s ${name} hisses and eases off a little.`);
        else if (this.maskLevel == 0)
            SendAction(`%NAME% takes a deep breath as %OPP_NAME_OR_SELF_PRONOUN% opens %POSSESSIVE% ${name} fully.`, by);
        else
            SendAction(`%NAME% sucks in air as %OPP_NAME_OR_SELF_PRONOUN% opens %POSSESSIVE% ${name} a little.`, by);
        this.refreshBreath();
        settingsSave(true);
    }

    /** Like the collar, an almost or fully closed mask eases off by itself after a while. */
    private setMaskRelease(): void {
        clearTimeout(this.maskReleaseTimeout);
        this.maskReleaseTimeout = setTimeout(() => this.DecreaseMaskChoke(null), this.chokeTimer);
    }

    private resetMask(): void {
        clearTimeout(this.maskReleaseTimeout);
        this.settings.maskChokeLevel = 0;
    }

    /** Taking the mask off, or opting out, opens the airway. */
    CheckMaskRemoved(): void {
        if (this.maskLevel <= 0 || (this.maskChokeEnabled && this.AirMask(Player)))
            return;
        this.resetMask();
        SendAction("%NAME% gulps thankfully as the threat to %POSSESSIVE% airway is removed.");
        this.refreshBreath();
        settingsSave(true);
    }

    /** A very tight collar eases off by itself after a while. */
    private setCollarRelease(): void {
        clearTimeout(this.collarReleaseTimeout);
        this.collarReleaseTimeout = setTimeout(() => this.DecreaseCollarChoke(), this.chokeTimer);
    }

    ChainChoke(chokingMember: Character | undefined | null, modifier: number, itemName: string = "choke chain") {
        if (!this.chokeChainEnabled || !chokingMember || (this.chainChokeModifier <= 0 && modifier <= 0) || (this.chainChokeModifier >= 4 && modifier >= 0))
            return;
        const origChokeMod = this.chainChokeModifier;
        this.chainChokeModifier = Math.max(Math.min(this.chainChokeModifier + modifier, 4), 0);

        this.setFace("Eyebrows", "Soft", 15);
        if (modifier > 0) {
            const chainItem = InventoryGet(Player, "ItemNeckRestraints");
            switch (this.totalChokeLevel) {
                case 1:
                    SendAction(`%NAME%'s eyes flutter as %OPP_NAME_OR_SELF_PRONOUN% tightens %POSSESSIVE% ${itemName}.`, chokingMember);
                    this.setFace("Eyes", "Sad", 15);
                    break;
                case 2:
                    SendAction(`%NAME% gasps for air as %OPP_NAME_OR_SELF_PRONOUN% tightens %POSSESSIVE% ${itemName}.`, chokingMember);
                    this.setFace("Eyes", "Surprised", 15);
                    break;
                case 3:
                    SendAction(`%NAME%'s face runs flush, choking as %OPP_NAME_OR_SELF_PRONOUN% pulls %POSSESSIVE% ${itemName} tight, barely allowing any air to %POSSESSIVE% lungs.`, chokingMember);
                    this.setFace("Eyes", "Scared", 15);
                    break;
                case 4:
                    this.StartPassout(PassoutReason.CHAIN, chokingMember);
                    break;
                default:
                    break;
            }
            if (!!chainItem?.Property?.Effect && chainItem?.Property?.Effect?.indexOf("IsLeashed") < 0) {
                chainItem?.Property?.Effect?.push("IsLeashed");
                ChatRoomCharacterUpdate(Player);
            }
        } else if (this.chainChokeModifier < origChokeMod) {
            switch (this.totalChokeLevel) {
                case 0:
                    SendAction(`%NAME%'s takes a deep breath as %OPP_NAME_OR_SELF_PRONOUN% loosens %POSSESSIVE% ${itemName}.`, chokingMember);
                    this.setFace("Eyes", "Sad");
                    const chainItem = InventoryGet(Player, "ItemNeckRestraints");
                    if (!!chainItem?.Property?.Effect && chainItem?.Property?.Effect?.indexOf("IsLeashed") >= 0 && !ChatRoomLeashPlayer) {
                        chainItem?.Property?.Effect?.splice(chainItem?.Property?.Effect.indexOf("IsLeashed"), 1);
                        ChatRoomCharacterUpdate(Player);
                    }
                    break;
                case 1:
                    SendAction(`%NAME%'s gulps in air as %OPP_NAME_OR_SELF_PRONOUN% loosens %POSSESSIVE% ${itemName}.`, chokingMember);
                    this.setFace("Eyes", "Sad");
                    break;
                case 2:
                    SendAction(`%NAME% struggles for air as %OPP_NAME_OR_SELF_PRONOUN% loosens %POSSESSIVE% ${itemName}.`, chokingMember);
                    this.setFace("Eyes", "Surprised");
                    break;
                case 3:
                    SendAction(`%NAME%'s whimpers as %OPP_NAME_OR_SELF_PRONOUN% releases %POSSESSIVE% ${itemName} just enough to allowing a whisper of air into %POSSESSIVE% lungs.`, chokingMember);
                    this.setFace("Eyes", "Scared");
                    break;
                default:
                    break;
            }
        }
        this.refreshBreath();
    }

    /** Two steps: the first only places a hand on the neck, the second cuts off the air. */
    HandChoke(chokingMember: Character | undefined | null, magical: boolean = false) {
        if (this.handChokeModifier >= 4 || !this.handChokeEnabled || !chokingMember)
            return;

        this.handChokeMagic = magical;
        this.handChokingMember = chokingMember.MemberNumber ?? 0;
        this.handChokeModifier = this.handChokeModifier > 0 ? 4 : 1;

        this.setFace("Eyebrows", "Soft");
        switch (this.totalChokeLevel) {
            case 1:
                if (magical) SendAction("%NAME%'s eyes flutter as a spectral hand wraps around %POSSESSIVE% neck.");
                else SendAction("%NAME%'s eyes flutter as %OPP_NAME_OR_SELF_PRONOUN% wraps %OPP_POSSESSIVE% hand around %POSSESSIVE% neck.", chokingMember);
                this.setFace("Eyes", "Sad");
                break;
            case 2:
                if (magical) SendAction("%NAME% gasps for air as the spectral hand tightens its grip on %POSSESSIVE% neck.");
                else SendAction("%NAME% gasps for air as %OPP_NAME_OR_SELF_PRONOUN% tightens %OPP_POSSESSIVE% grip on %POSSESSIVE% neck.", chokingMember);
                this.setFace("Eyes", "Surprised");
                break;
            case 3:
                if (magical) SendAction("%NAME%'s face runs flush, choking as the spectral hand presses firmly against %POSSESSIVE% neck, barely allowing any air to %POSSESSIVE% lungs.");
                else SendAction("%NAME%'s face runs flush, choking as %OPP_NAME_OR_SELF_PRONOUN% presses firmly against %POSSESSIVE% neck, barely allowing any air to %POSSESSIVE% lungs.", chokingMember);
                this.setFace("Eyes", "Scared");
                break;
            case 4:
                this.StartPassout(PassoutReason.HAND, chokingMember);
                break;
            default:
                break;
        }
        this.refreshBreath();
    }

    ReleaseHandChoke(chokingMember: Character | null, showEmote: boolean = true) {
        if (this.handChokeModifier > 0) {
            this.handChokeMagic = false;
            if (!!chokingMember && showEmote)
                SendAction("%NAME% gasps in relief as %OPP_NAME% releases %OPP_POSSESSIVE% pressure on %POSSESSIVE% neck.", chokingMember);
            this.handChokeModifier = 0;
            this.refreshBreath();
            // If collar still tight, wait 2 seconds and ping an event as a "helpful" reminder
            if (this.settings.chokeLevel > 0 && showEmote)
                setTimeout(() => this.ChokeEvent(), 2000);
        }
    }

    /** Eases a hand choke back to resting on the neck, never letting go entirely, and stops a passout it was causing.
     *  Returns whether it did. */
    LoosenHandChoke(): boolean {
        if (this.handChokeModifier <= 1)
            return false;
        this.handChokeModifier = 1;
        this.refreshBreath();
        return true;
    }

    ForceReleasePlugs() {
        InventoryRemove(Player, "ItemNose");
        this.isPluggedUp = false;
        ChatRoomCharacterUpdate(Player);
        this.refreshBreath();
    }

    AllowedMember(member: Character | null, isTighten: boolean): boolean {
        if (!member)
            return false;
        // If self-triggered, check appropriate settings
        if (member.IsPlayer()) {
            if (isTighten && this.settings.allowSelfTightening)
                return true;
            else if (!isTighten && this.settings.allowSelfLoosening)
                return true;
            else
                return false;
        }
        if (this.allowedChokeMembers.length > 0)
            return this.allowedChokeMembers.indexOf(member.MemberNumber ?? 0) >= 0;
        else
            return ServerChatRoomGetAllowItem(member, Player);
    }

    CheckForTriggers(msg: string, sender: Character | null): void {
        // Skip on invalid sender, OOC, or invalid triggers.
        if (!this.settings.tightTrigger || !this.settings.looseTrigger)
            return;

        const tightTriggers = GetDelimitedList(this.settings.tightTrigger);
        const looseTriggers = GetDelimitedList(this.settings.looseTrigger);

        if (tightTriggers.some(trig => isPhraseInString(msg, trig)) && this.AllowedMember(sender, true))
            this.IncreaseCollarChoke();
        else if (looseTriggers.some(trig => isPhraseInString(msg, trig)) && this.AllowedMember(sender, false))
            this.DecreaseCollarChoke();
    }

    IncreaseCollarChoke() {
        if (isNaN(this.settings.chokeLevel))
            this.settings.chokeLevel = 0;
        if (this.settings.chokeLevel == 4)
            return;
        const previousLevel = this.settings.chokeLevel;
        this.settings.chokeLevel = Math.min(this.settings.chokeLevel + 1, 4);
        emit("collar.choke", { level: this.settings.chokeLevel, previousLevel });
        if (!AudioShouldSilenceSound(true))
            AudioPlaySoundEffect("HydraulicLock");
        this.IncreaseArousal();

        this.setFace("Eyebrows", "Soft");
        switch (this.totalChokeLevel) {
            case 1:
                clearTimeout(this.collarReleaseTimeout);
                SendAction("%NAME%'s eyes flutter as %POSSESSIVE% collar starts to tighten around %POSSESSIVE% neck with a quiet hiss.");
                this.setFace("Eyes", "Sad");
                break;
            case 2:
                clearTimeout(this.collarReleaseTimeout);
                SendAction("%NAME% gasps for air as %POSSESSIVE% collar presses in around %POSSESSIVE% neck with a hiss.");
                this.setFace("Eyes", "Surprised");
                break;
            case 3:
                this.setCollarRelease();
                SendAction("%NAME%'s face runs flush, choking as %POSSESSIVE% collar hisses, barely allowing any air to %POSSESSIVE% lungs.");
                this.setFace("Eyes", "Scared");
                break;
            case 4:
                this.StartPassout();
                break;
            default:
                break;
        }

        this.refreshBreath();
        settingsSave(true);
    }

    DecreaseCollarChoke() {
        if (this.settings.chokeLevel <= 0) {
            this.settings.chokeLevel = 0;
            return;
        }

        if (!AudioShouldSilenceSound(true))
            AudioPlaySoundEffect("Deflation");
        this.settings.chokeLevel--;
        emit("collar.choke", { level: this.settings.chokeLevel, previousLevel: this.settings.chokeLevel + 1 });
        if (this.settings.chokeLevel > 0)
            this.setCollarRelease();

        switch (this.totalChokeLevel) {
            case 3:
                this.setCollarRelease();
                SendAction("%NAME% chokes and gasps desperately as %POSSESSIVE% collar slowly releases some pressure.");
                this.setFace("Eyes", "Lewd");
                break;
            case 2:
                clearTimeout(this.collarReleaseTimeout);
                SendAction("%NAME%'s collar opens a little as %PRONOUN% lets out a moan, gulping for air.");
                this.setFace("Eyes", "Sad");
                break;
            case 1:
                clearTimeout(this.collarReleaseTimeout);
                SendAction("%NAME% whimpers thankfully as %POSSESSIVE% collar reduces most of its pressure around %POSSESSIVE% neck.");
                this.setFace("Eyes", null);
                break;
            case 0:
                clearTimeout(this.collarReleaseTimeout);
                SendAction("%NAME% takes a deep breath as %POSSESSIVE% collar releases its grip with a hiss.");
                break;
            default:
                break;
        }

        this.refreshBreath();
        settingsSave(true);
    }

    ReleaseCollar() {
        if (this.settings.chokeLevel > 0)
            SendAction("%NAME% gulps thankfully as the threat to %POSSESSIVE% airway is removed.");
        this.ResetChoke();
    }

    ResetChoke() {
        this.settings.chokeLevel = 0;
        clearTimeout(this.collarReleaseTimeout);
        this.refreshBreath();
        settingsSave(true);
    }

    plugReleaseEmotes = [
        "%NAME% gasps and gulps for air.",
        "%NAME%'s lungs expand hungrily as %PRONOUN% gasps in air.",
        "%NAME% groans as air is allowed back into %POSSESSIVE% lungs.",
        "%NAME% gasps for air with a whimper.",
    ];

    ResetPlugs() {
        this.setFace("Eyes", this.eyesAtTimeOfPassout);
        SendAction(this.plugReleaseEmotes[getRandomInt(this.plugReleaseEmotes.length)]);
        this.refreshBreath();
    }

    eyesAtTimeOfPassout: ExpressionName | null = null;

    /** The airway just closed. The stages that follow come from the air running out (see advancePassout). */
    StartPassout(reason: PassoutReason = PassoutReason.COLLAR, chokingMember: Character | null = null) {
        const stage = this.passout?.stage ?? 0;
        this.passout = { reason, by: chokingMember, stage };
        emit("collar.passout", { reason: PASSOUT_REASON_NAMES[reason], by: chokingMember?.MemberNumber });
        if (!stage)
            this.eyesAtTimeOfPassout = WardrobeGetExpression(Player)?.Eyes ?? null;
        const seconds = this.stageSeconds(.5);
        this.setFace("Eyebrows", "Soft", seconds);
        this.setFace("Eyes", "Lewd", seconds);

        if (reason == PassoutReason.COLLAR)
            SendAction("%NAME%'s eyes start to roll back, gasping and choking as %POSSESSIVE% collar presses in tightly and completely with a menacing hiss.");
        else if (reason == PassoutReason.HAND && this.handChokeMagic)
            SendAction("%NAME%'s eyes start to roll back with a groan as the spectral hand completely closes %POSSESSIVE% airway.");
        else if (reason == PassoutReason.HAND)
            SendAction("%NAME%'s eyes start to roll back with a groan as %OPP_NAME% completely closes %POSSESSIVE% airway with %OPP_POSSESSIVE% hand.", chokingMember);
        else
            SendAction("%NAME%'s eyes flutter with a groan, unable to get any air to %POSSESSIVE% lungs.");
        this.refreshBreath();
    }

    /** Roughly how long the passout stage covering this share of a full breath lasts. */
    private stageSeconds(share: number): number {
        return breathHoldSeconds(this.settings) * share;
    }

    Passout1(reason: PassoutReason = PassoutReason.COLLAR, chokingMember: Character | null = null) {
        this.IncreaseArousal();
        const seconds = this.stageSeconds(.3);
        this.setFace("Eyebrows", "Soft", seconds);
        this.setFace("Eyes", "Lewd", seconds);
        this.setFace("Mouth", "HalfOpen", seconds);

        if (reason == PassoutReason.COLLAR)
            this.mutter("%NAME% chokes and spasms, %POSSESSIVE% collar holding tight.");
        else if (reason == PassoutReason.HAND && this.handChokeMagic)
            this.mutter("%NAME% chokes and spasms, the spectral hand gripping %POSSESSIVE% throat relentlessly.");
        else if (reason == PassoutReason.HAND)
            this.mutter("%NAME% chokes and spasms, %OPP_NAME% gripping %POSSESSIVE% throat relentlessly.", chokingMember);
        else if (reason == PassoutReason.PLUGS)
            this.mutter("%NAME% chokes and spasms, struggling in %POSSESSIVE% gag.");
        else
            this.mutter("%NAME% chokes and spasms, struggling to breath.");
    }

    Passout2(reason: PassoutReason = PassoutReason.COLLAR, chokingMember: Character | null = null) {
        this.IncreaseArousal();
        const seconds = this.stageSeconds(.2);
        this.setFace("Eyebrows", "Soft", seconds);
        this.setFace("Eyes", "VeryLewd", seconds);
        this.setFace("Mouth", "HalfOpen", seconds);

        if (reason == PassoutReason.COLLAR) {
            this.mutter("%NAME% convulses weakly with a moan, %POSSESSIVE% eyes rolling back as the collar hisses impossibly tighter.");
            if (!AudioShouldSilenceSound(true))
                AudioPlaySoundEffect("HydraulicLock");
        }
        else if (reason == PassoutReason.HAND && this.handChokeMagic)
            this.mutter("%NAME% convulses weakly with a moan, %POSSESSIVE% eyes rolling back as the spectral hand clenches around %POSSESSIVE% throat even tighter.");
        else if (reason == PassoutReason.HAND)
            this.mutter("%NAME% convulses weakly with a moan, %POSSESSIVE% eyes rolling back as %OPP_NAME% clenches around %POSSESSIVE% throat even tighter.", chokingMember);
        else
            this.mutter("%NAME% convulses weakly with a moan, %POSSESSIVE% eyes rolling back as %POSSESSIVE% lungs scream for air.");
    }

    Passout3(reason: PassoutReason = PassoutReason.COLLAR, chokingMember: Character | null = null) {
        this.IncreaseArousal();
        this.passout = null;
        this.fainting = true;
        this.blackedOut = true;

        if (reason == PassoutReason.COLLAR) {
            SendAction("As %NAME% collapses unconscious, %POSSESSIVE% collar releases all of its pressure with a long hiss.");
            if (!AudioShouldSilenceSound(true))
                AudioPlaySoundEffect("Deflation");
            this.ResetChoke();
            this.settings.stats.collarPassoutCount++;
        }
        else if (reason == PassoutReason.HAND && this.handChokeMagic) {
            // The hand is the spell's: it lets go, but the caster isn't someone holding on, so there is no leash to escape
            SendAction("As %NAME% collapses unconscious, the spectral hand lets go of %POSSESSIVE% neck.");
            this.ReleaseHandChoke(null, false);
            releaseNeckGrasp();
            this.settings.stats.handPassoutCount++;
        }
        else if (reason == PassoutReason.HAND) {
            SendAction("As %NAME% collapses unconscious, %OPP_NAME% releases %POSSESSIVE% neck.", chokingMember);
            if (chokingMember)
                getModule<LeashingModule>("LeashingModule").DoEscape(chokingMember);
            else
                this.ReleaseHandChoke(chokingMember);
            this.settings.stats.handPassoutCount++;
        }
        else if (reason == PassoutReason.PLUGS) {
            const noseItem = InventoryGet(Player, "ItemNose");
            let name = "nose plug";
            if (noseItem) {
                name = GetItemName(noseItem);
            }
            SendAction(`As %NAME% slumps into unconsciousness, %POSSESSIVE% ${name} releases.`);
            this.ForceReleasePlugs();
            this.plugSuppressed = true;
            this.settings.stats.gagPassoutCount++;
        }
        else if (reason == PassoutReason.CHAIN)
        {
            const chainItem = InventoryGet(Player, "ItemNeckRestraints");
            let name = "choke chain";
            if (chainItem) {
                name = GetItemName(chainItem);
            }
            SendAction(`As %NAME% slumps into unconsciousness, %POSSESSIVE% ${name} loosens.`);
            let charRefresh = false;
            if (chainItem) {
                chainItem.Difficulty = chainItem?.Difficulty ?? 10 - 10;
                charRefresh = true;
            }
            if (!!chainItem?.Property?.Effect && chainItem?.Property?.Effect?.indexOf("IsLeashed") >= 0 && !ChatRoomLeashPlayer) {
                chainItem?.Property?.Effect?.splice(chainItem?.Property?.Effect.indexOf("IsLeashed"), 1);
                charRefresh = true;
            }
            if (charRefresh) ChatRoomCharacterUpdate(Player);
            this.chainChokeModifier = 0;
            this.settings.stats.chainPassoutCount++;
        }
        else if (reason == PassoutReason.MASK) {
            const mask = this.AirMask(Player);
            SendAction(`As %NAME% slumps into unconsciousness, %POSSESSIVE% ${mask ? GetItemName(mask) : "mask"} opens.`);
            this.resetMask();
            // Stats saved before masks existed have no count to add to
            this.settings.stats.maskPassoutCount = (this.settings.stats.maskPassoutCount || 0) + 1;
        }

        // Nobody is left unconscious with something else still cutting off their air
        if (this.totalChokeLevel >= 4)
            this.releaseAirway();
        this.fainting = false;

        if (this.settings.knockout)
            this.Knockout();
        this.refreshBreath();
        settingsSave();
    }

    private releaseAirway(): void {
        this.handChokeModifier = 0;
        this.chainChokeModifier = 0;
        this.resetMask();
        if (this.isPluggedUp) {
            this.isPluggedUp = false;
            this.plugSuppressed = true;
        }
        if (this.settings.chokeLevel > 0)
            this.ResetChoke();
    }

    Knockout() {
        const injector = getModule<InjectorModule>("InjectorModule");
        const sleepTime = 60000 * (this.settings.knockoutMinutes ?? 2);
        // Asleep for some other reason: that sleep keeps its own length, and isn't ours to end
        if (injector.asleep && !this.knockoutTimeout)
            return;
        this.cancelKnockoutWake();
        // 0 minutes: no timer at all, they sleep until woken
        if (sleepTime <= 0) {
            injector.Sleep(false);
            return;
        }
        injector.Sleep(false, sleepTime + 1000); // Pass 1 extra second of duration just in case a relog occurs before the knockout timer recovers
        this.knockoutTimeout = setTimeout(() => {
            this.knockoutTimeout = 0;
            if (injector.sedativeLevel <= 0)
                injector.Wake();
        }, sleepTime); // Sleep for 2 minutes after passout
    }

    private knockoutTimeout = 0;

    private cancelKnockoutWake(): void {
        clearTimeout(this.knockoutTimeout);
        this.knockoutTimeout = 0;
    }

    ChokeEvent() {
        if (!this.Enabled)
            return;
        // only activate 1/4 times triggered unless at high level
        if (this.settings.chokeLevel > 2)
            this.ActivateChokeEvent();
        else if (this.settings.chokeLevel == 2 && getRandomInt(8) == 0)
            this.ActivateChokeEvent();
        else if (this.settings.chokeLevel == 1 && getRandomInt(15) == 0)
            this.ActivateChokeEvent();
    }

    ActivateChokeEvent() {
        const ChokeEvents = {
            low: [
                "%NAME% coughs as %POSSESSIVE% collar pushes against %POSSESSIVE% throat.",
                "%NAME% gulps as %PRONOUN% feels the tight collar around %POSSESSIVE% neck.",
                "%NAME% shifts nervously in %POSSESSIVE% tight collar.",
                "%NAME% trembles, very conscious of the tight collar around %POSSESSIVE% neck.",
                "%NAME% huffs uncomfortably in %POSSESSIVE% tight collar.",
            ],
            mid: [
                "%NAME% whimpers pleadingly as %PRONOUN% struggles to take a full breath.",
                "%NAME% chokes against %POSSESSIVE% collar, moaning softly.",
                "%NAME%'s eyes flutter weakly as %POSSESSIVE% collar presses into %POSSESSIVE% neck.",
                "%NAME% tries to focus on breathing, each inhale an effort in %POSSESSIVE% collar.",
            ],
            high: [
                "%NAME% splutters and chokes, struggling to breathe.",
                "%NAME% grunts and moans, straining to breathe.",
                "%NAME%'s eyes have trouble focusing, as %PRONOUN% chokes and gets lightheaded.",
            ],
        };
        switch (this.settings.chokeLevel) {
            case 1:
                this.remind(ChokeEvents.low[getRandomInt(ChokeEvents.low.length)]);
                break;
            case 2:
                this.remind(ChokeEvents.mid[getRandomInt(ChokeEvents.mid.length)]);
                break;
            case 3:
                this.remind(ChokeEvents.high[getRandomInt(ChokeEvents.high.length)]);
                break;
            default:
                break;
        }
    }

    IncreaseArousal() {
        ActivitySetArousal(Player, Math.min(99, (Player.ArousalSettings?.Progress ?? 0) + 10));
    }

    _collarPressButton(sender: Character, allowed: (c: Character) => boolean, action: () => void) {
        if (!this.settings.allowButtons) {
            LSCG_SendLocal("Collar buttons disabled.");
            return;
        }
        const playerName = CharacterNickname(Player);
        const name = CharacterNickname(sender);
        const possessive = CharacterPronoun(sender, "Possessive", false);
        const isSelf = sender.IsPlayer();
        if (sender.IsRestrained())
            sender.IsPlayer() ?
                SendAction(`${name} struggles in ${possessive} bindings, unable to reach ${possessive} collar's controls.`) :
                SendAction(`${name} struggles in ${possessive} bindings, unable to reach ${playerName}'s collar controls.`);
        else {
            isSelf ? SendAction(`${name} presses a button on ${possessive} collar.`) : SendAction(`${name} presses a button on ${playerName}'s collar.`);
            setTimeout(() => {
                if (!allowed(sender))
                    SendAction(`${playerName}'s collar beeps and a computerized voice says "Access Denied."`);
                else
                    action();
            }, 1500);
        }
    }

    TightenButtonPress(sender: Character) {
        this._collarPressButton(sender, c => this.AllowedMember(c, true), () => this.IncreaseCollarChoke());
    }

    LoosenButtonPress(sender: Character) {
        this._collarPressButton(sender, c => this.AllowedMember(c, false), () => this.DecreaseCollarChoke());
    }

    StatsButtonPress(sender: Character) {
        this._collarPressButton(sender, c => c.IsPlayer() || this.AllowedMember(c, false), () => {
            const tightenTrigger = GetDelimitedList(this.settings.tightTrigger);
            const loosenTrigger = GetDelimitedList(this.settings.looseTrigger);
            const chokeCount = this.settings.stats.collarPassoutCount;
            let remoteAccess = "ENABLED";
            if (!this.settings.remoteAccess)
                remoteAccess = "DISABLED";
            else if (this.settings.limitToCrafted || this.allowedChokeMembers.length > 0)
                remoteAccess = "LIMITED";
            SendAction(`%NAME%'s collar chimes and a computerized voice reads out:\nCurrent Level: ${this.settings.chokeLevel}...\nCorrective Cycles: ${chokeCount}...\nTighten Trigger: '${tightenTrigger}'...\nLoosen Trigger: '${loosenTrigger}'...\nRemote Access: ${remoteAccess}...`);
        });
    }
}
