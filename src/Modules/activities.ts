import { BaseModule } from "base";
import { ModuleCategory, Subscreen } from "Settings/setting_definitions";
import { emit, hasListeners } from "api/events";
import { OnActivity, OnAction, SendAction, removeAllHooksByModule, hookFunction, ICONS, getCharacter, LSCG_SendLocal, GetTargetCharacter, GetActivityName, GetMetadata, GetActivityEntryFromContent, IsActivityAllowed, replace_template, sendLSCGMessage, isAllowedMember } from "../utils";
import { Consent, Core, getModule } from "modules";
import { CollarModule } from "./collar";
import type { InjectorModule } from "./injector";
import { ActivitySettingsModel } from "Settings/Models/activities";
import { GuiActivities } from "Settings/activities";
import { GrabType, LeashingModule } from "./leashing";
import { AnchorLabel, AnchorZones, Anchors, DefaultZone, IsLineSource, ZoneOf } from "./leashing-anchors";
import { HypnoModule } from "./hypno";
import { StateModule } from "./states";
import { ItemUseModule } from "./item-use";
import { SplatterModule } from "./splatter";
import { extensionActivities, extensionPrerequisites } from "api/activities";
import { CommandListener } from "./core";

/** Kisses that can be true love's, on the mouth zone. GaggedKiss is from a gagged kisser, GagKiss is on the sleeper's gag.
 *  The friendly peck on the cheek (PoliteKiss) doesn't count. */
const LOVERS_KISSES = ["Kiss", "FrenchKiss", "GaggedKiss", "GagKiss"];

export interface ActivityTarget {
    Name: LSCGAssetGroupItemName;
    SelfAllowed?: boolean | false;
    SelfOnly?: boolean | false;
    TargetLabel?: string | undefined;
    TargetSelfLabel?: string | undefined;
    TargetAction: string;
    TargetSelfAction?: string | undefined;
}

export interface CustomPrerequisite {
    Name: LSCGActivityPrerequisite;
    Func(acting: Character, acted: Character, group: AssetGroup): boolean;
}

export interface CustomReaction {
    Func(sender: Character | null): void;
}

export interface CustomAction {
    /**
     * @param target
     * @returns false means skip processing the sent message hook, true or undefined means pass it down
     */
    Func(target: Character | null, data: ServerChatRoomMessage, meta: IChatRoomMessageMetadata | undefined): boolean | void;
}

export interface CustomPreparse {
    Func(args: any[]): void;
}

export interface ActivityBundleBase {
    CustomPrereqs?: CustomPrerequisite[];
    CustomReaction?: CustomReaction;
    CustomAction?: CustomAction;
    CustomPreparse?: CustomPreparse;
    CustomImage?: string;
}

export interface ActivityPatch extends ActivityBundleBase {
    ActivityName: string;
    RemovedTargets?: string[];
    AddedTargets?: ActivityTarget[];
    RemovedPrerequisites?: string[];
    AddedPrerequisites?: string[];
}

export interface ActivityBundle extends ActivityBundleBase {
    Activity: LSCGActivity;
    Targets?: ActivityTarget[];
}

/** The leash activities are offered on every zone that can hold a line or an anchor (see leashing-anchors.ts) */
function leashTargets(selfAllowed: boolean, TargetLabel: string, TargetAction: string, TargetSelfAction?: string): ActivityTarget[] {
    return AnchorZones.map(Name => ({ Name, SelfAllowed: selfAllowed, TargetLabel, TargetAction, TargetSelfAction }) as ActivityTarget);
}

export class ActivityModule extends BaseModule {
    get settings(): ActivitySettingsModel {
		return super.settings as ActivitySettingsModel;
	}

    get settingsScreen(): Subscreen | null {
        return GuiActivities;
    }

    get defaultSettings() {
		return <ActivitySettingsModel>{
            enabled: true,
            wakeOnSplash: true,
            wakeOnLoversKiss: false,
            wakeOnShock: true,
            activities: [
                {
                    name: "Pet",
                    group: "ItemNose",
                    awakener: true,
                    hypno: false,
                    sleep: false,
                    hypnoRequiredRepeats: 2,
                    hypnoThreshold: 50,
                    orgasm: false,
                    orgasmThreshold: 75,
                },
            ],
            stats: {},
        };
    }

    collarModule: CollarModule = getModule<CollarModule>("CollarModule");

    /** Ways of being woken besides the awakener activities configured per zone. */
    private HookWakers(): void {
        OnActivity(1, ModuleCategory.Activities, (data, sender) => {
            const [, group, activity] = /Chat(?:Other|Self)-(\S+)-(\S+)/.exec(data.Content) ?? [];
            if (!sender || sender.IsPlayer() || GetTargetCharacter(data) !== Player.MemberNumber)
                return;
            if (activity === "LSCG_SplashFace" && this.settings.wakeOnSplash && isAllowedMember(sender))
                this.WakeUp();
            else if (activity === "ShockItem" && this.settings.wakeOnShock && isAllowedMember(sender))
                this.WakeUp();
            else if (group === "ItemMouth" && LOVERS_KISSES.includes(activity) && this.settings.wakeOnLoversKiss &&
                Player.IsLoverOfMemberNumber(sender.MemberNumber!))
                this.WakeUp();
        });

        // A shock item going off, whether someone presses the button or it fires by itself
        OnAction(1, ModuleCategory.Activities, (data, sender, msg) => {
            if (!/^TriggerShock\d$/.test(msg) || !this.settings.wakeOnShock || GetTargetCharacter(data) !== Player.MemberNumber)
                return;
            if (sender?.IsPlayer() || isAllowedMember(sender ?? undefined))
                this.WakeUp();
        });
    }

    private WakeUp(): void {
        if (Player.LSCG.GlobalModule?.enabled)
            getModule<StateModule>("StateModule")?.SleepState.Recover(true);
    }

    load(): void {
        this.HookWakers();

        hookFunction("ServerSend", 100, (args, next) => {
            const data = args[1] as ServerChatRoomMessage;
            if (args[0] !== "ChatRoomChat" || data?.Type !== "Activity")
                return next(args);

            const actName = GetActivityName(data) ?? "";
            const isPatched = this.CheckForPatchedActivity(actName, data.Content);
            if (!actName.startsWith("LSCG_") && !isPatched) {
                return next(args);
            }
            const preParse = this.CustomPreparseCallbacks.get(actName);
            if (preParse) preParse(args);

            const target = GetTargetCharacter(data);
            const targetChar = getCharacter(target!);
            const { metadata, substitutions } = ChatRoomMessageRunExtractors(data, Player);
            let msg = ActivityDictionaryText(data.Content);
            msg = CommonStringSubstitute(msg, substitutions ?? []);
            data.Dictionary?.push({
                Tag: `${TEXT_NOT_FOUND_PREFIX} "ActivityDictionary.csv": ${data.Content}`,
                Text: msg,
            });

            // If action name has a custom action, run it as part of the chain
            const customAction = this.CustomActionCallbacks.get(actName);
            if (!customAction)
                return next(args);

            const ret = customAction(targetChar, data, metadata);
            // On a false return here, we skip calling down through the hook
            if (ret === false)
                return undefined;
            return next(args);
        }, ModuleCategory.Activities);

        // Low priority: only runs for activities the hook above actually let through.
        hookFunction("ServerSend", -100, (args, next) => {
            const data = args[1] as ServerChatRoomMessage;
            if (args[0] === "ChatRoomChat" && data?.Type === "Activity" && hasListeners("activity.sent")) {
                const meta = GetMetadata(data);
                const name = meta?.ActivityName ?? "";
                emit("activity.sent", {
                    name,
                    group: meta?.GroupName,
                    target: meta?.TargetMemberNumber,
                    isLSCG: name.startsWith("LSCG_") || this.PatchedActivities.indexOf(name) > -1,
                });
            }
            return next(args);
        }, ModuleCategory.Activities);

        hookFunction("ActivityCheckPrerequisite", 100, (args, next) => {
            const prereqName = <string>args[0];
            if (this.CustomPrerequisiteFuncs.has(prereqName)) {
                const acting = args[1];
                const acted = args[2];
                const targetGrp = args[3];
                const customPrereqFunc = this.CustomPrerequisiteFuncs.get(prereqName);
                if (!customPrereqFunc)
                    return next(args);
                else {
                    try {
                        return customPrereqFunc(acting, acted, targetGrp);
                    }
                    catch (error) {
                        console.warn(`Custom Prereq ${prereqName} failed: ${error}`);
                    }
                }
            }
            return next(args);
        }, ModuleCategory.Activities);

        OnActivity(1, ModuleCategory.Activities, (data, sender, msg, metadata) => {
            if (hasListeners("activity.received")) {
                const meta = GetMetadata(data);
                const name = meta?.ActivityName ?? "";
                if (!!name && meta?.TargetMemberNumber === Player.MemberNumber)
                    emit("activity.received", {
                        name,
                        group: meta?.GroupName,
                        source: sender?.MemberNumber,
                        isLSCG: name.startsWith("LSCG_") || this.PatchedActivities.indexOf(name) > -1,
                    });
            }
            const target = GetTargetCharacter(data);
            const activityName = GetActivityName(data);
            if (!this.Enabled)
                return;
            if (target == Player.MemberNumber && !!activityName && this.CustomIncomingActivityReactions.has(activityName)) {
                const reactionFunc = this.CustomIncomingActivityReactions.get(activityName);
                if (reactionFunc)
                    reactionFunc(sender);
            } else if (target == Player.MemberNumber) {
                const activityEntry = GetActivityEntryFromContent(data.Content);
                if (!activityEntry || !sender || !IsActivityAllowed(activityEntry, sender))
                    return;
                if (activityEntry?.orgasm && (Player.ArousalSettings?.Progress ?? 0) >= activityEntry?.orgasmThreshold) {
                    if (Player.IsEdged()) {
                        SendAction("%NAME% moans and trembles in frustration as %PRONOUN% is held right at the edge...");
                        ActivitySetArousal(Player, 99);
                    }
                    else {
                        if (Player.ArousalSettings) Player.ArousalSettings.Progress = 100;
                        ActivityOrgasmPrepare(Player);
                    }
                }
                if (activityEntry?.sleep && !getModule<StateModule>("StateModule")?.SleepState.Active) {
                    getModule<HypnoModule>("HypnoModule")?.DelayedTrigger(activityEntry, sender?.MemberNumber, true);
                }
            }
        });

        this.ProbeIconPath();
        hookFunction("ElementButton.CreateForActivity", 0, (args, next) => {
            const activity: ItemActivity = args[1];
            if (activity.Activity.Name.includes("LSCG")) {
                args[4] ??= {};
                // An item in use has BC's own preview of it, which a custom image would cover
                if (!activity.Item)
                    args[4].image = this.ResolveImage(this.CustomImages.get(activity.Activity.Name));
                args[4].icons = [
                    ...(args[4].icons ?? []),
                    { name: "lscg", tooltipText: "LSCG activity", iconSrc: ICONS.BOUND_GIRL },
                ];
            }
            return next(args);
        });

        hookFunction("CharacterItemsForActivity", 1, (args, next) => {
			const C = args[0];
			const itemType = args[1];
			const results = next(args);

			if (itemType == "RubItem") {
				const item = InventoryGet(C, "Pussy");
                const canUsePenis = C.HasPenis() && InventoryPrerequisiteMessage(C, "AccessVulva") === "";
				if (item && canUsePenis) results.push(item);
			}

			return results;
		}, ModuleCategory.Activities);

        hookFunction("PreferenceGetActivityFactor", 0, (args, next) => {
            const [C, Type, Self] = args as [Character, ActivityName, boolean];
            const activity = AssetGetActivity(C.AssetFamily, Type);
            if (activity?.Name.startsWith("LSCG_")) {
                return 2;
            }
            return next(args);
        }, ModuleCategory.Activities);

        this.AddCommandListeners();
        this.InitTongueGrabHooks();
        this.RegisterActivities();

        // Extensions may have registered before this module loaded, or may register later.
        this.SyncExtensionActivities();
        this.ListenForExtensions();
    }

    run(): void {
        this.collarModule = getModule<CollarModule>("CollarModule");
    }

    AddCommandListeners() {
        // Core().RegisterCommandListener(<CommandListener>{
        //     id: "force_ask_listener",
        //     command: "force-ask",
        //     func: (sender: number, msg: LSCGMessageModel) => {
        //         let c = getCharacter(sender);
        //         if (!c)
        //             return;
        //     }
        // })


        Consent().RegisterFlow({
            id: "high-five",
            prompt: (sender) => ({
                text: `${CharacterNickname(sender)} would like to high five you.`,
                accept: "Slap it!",
                refuse: "Ignore",
            }),
            canAccept: () => Player.CanInteract() && !Player.Effect.includes("MergedFingers"),
            unableLabel: "Can't...",
            onAccepted: (sender) => {
                SendAction("%NAME% raises %POSSESSIVE% hand and executes a perfect high five with %OPP_NAME%!", sender);
                this.ExecuteHighFive(sender);
            },
            onRefused: (sender, _, answer, timedOut) => {
                if (answer == "unable")
                    SendAction("%NAME% shrugs towards %OPP_NAME% apologetically, unable to high five.", sender);
                else if (!timedOut)
                    SendAction(`${CharacterNickname(Player)} ignores ${CharacterNickname(sender)}.`);
            },
            // Someone who physically can't high five isn't asked to be grabbed for it
            forcePrompt: (target, answer) => answer == "unable" ? undefined : {
                text: `${CharacterNickname(target)} refuses to high five you. Grab them?`,
                force: "Grab!",
                backOff: "Nah",
            },
            forceLocally: (target) => {
                SendAction("%NAME% grabs %OPP_NAME% by the wrist.", target);
                this.leashingModule.DoGrab(target, "arm");
            },
        });

        Core().RegisterCommandListener(<CommandListener>{
            id: "h5_exec_listener",
            command: "h5-execute",
            func: (sender: number, msg: LSCGMessageModel) => {
                const c = getCharacter(sender);
                if (!c)
                    return;

                const targetNum = msg?.command?.args?.find(a => a.name == "target")?.value ?? -1;

                if (!AudioShouldSilenceSound(c.IsPlayer() || targetNum == Player.MemberNumber))
                    AudioPlaySoundEffect("SpankSkin");
            },
        });
    }

    RegisterActivities(): void{
        // Throw a held drink in someone's face
        this.AddActivity({
            Activity: {
                Name: "SplashFace",
                MaxProgress: 30,
                MaxProgressSelf: 30,
                Prerequisite: ["UseHands", "Needs-PourableItem"],
            },
            Targets: (["ItemMouth", "ItemHead"] as const).map(zone => ({
                Name: zone,
                SelfAllowed: true,
                TargetLabel: "Splash in Face",
                TargetAction: "SourceCharacter splashes PronounPossessive ActivityAsset in TargetCharacter's face.",
                TargetSelfAction: "SourceCharacter splashes PronounPossessive ActivityAsset in PronounPossessive own face.",
            })),
            CustomAction: {
                // The whole glass goes. Only a filled glass has an empty version; mugs and potion bottles stay as they are.
                Func: () => {
                    getModule<InjectorModule>("InjectorModule")?.ConsumeSip(true, false);
                    return true;
                },
            },
        });

        // Bap
        this.AddActivity({
            Activity: {
                Name: "Bap",
                MaxProgress: 70,
                MaxProgressSelf: 70,
                Prerequisite: ["UseArms"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemHead",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter baps TargetCharacter.",
                },
            ],
            CustomImage: "Icons/Activity/Slap.png",
        });

        // Ruffle Hair
        this.AddActivity({
            Activity: {
                Name: "RuffleHair",
                MaxProgress: 20,
                MaxProgressSelf: 20,
                Prerequisite: ["UseHands", "ZoneAccessible"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemHead",
                    SelfAllowed: true,
                    TargetLabel: "Ruffle Hair",
                    TargetAction: "SourceCharacter ruffles TargetCharacter's hair.",
                    TargetSelfAction: "SourceCharacter ruffles PronounPossessive own hair.",
                },
            ],
            CustomImage: "Icons/Activity/Pet.png",
        });

        // Headbutt
        this.AddActivity({
            Activity: {
                Name: "Headbutt",
                MaxProgress: 70,
                MaxProgressSelf: 70,
                Prerequisite: ["CanHeadbutt"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemArms",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter headbutts TargetCharacter.",
                },
            ],
            CustomPrereqs: [{
                Name: "CanHeadbutt",
                Func: (acting, acted, group) => !acting.IsFixedHead(),
            }],
            CustomImage: "Icons/Activity/Nod.png",
        });

        // Nuzzle
        this.AddActivity({
            Activity: {
                Name: "Nuzzle",
                MaxProgress: 70,
                MaxProgressSelf: 70,
                Prerequisite: ["ZoneAccessible"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemHead",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles against the side of TargetCharacter's head.",
                },<ActivityTarget>{
                    Name: "ItemNeck",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles into TargetCharacter's neck.",
                },<ActivityTarget>{
                    Name: "ItemArms",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles into TargetCharacter's arms.",
                },<ActivityTarget>{
                    Name: "ItemHands",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles underneath TargetCharacter's hand.",
                },<ActivityTarget>{
                    Name: "ItemBreast",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles into TargetCharacter's breasts.",
                },<ActivityTarget>{
                    Name: "ItemTorso",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles snugly into TargetCharacter.",
                },<ActivityTarget>{
                    Name: "ItemPelvis",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles snugly into TargetCharacter.",
                },<ActivityTarget>{
                    Name: "ItemLegs",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles against TargetCharacter's thigh.",
                },<ActivityTarget>{
                    Name: "ItemFeet",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles along TargetCharacter's leg.",
                },<ActivityTarget>{
                    Name: "ItemBoots",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter nuzzles under TargetCharacter's feet.",
                },
            ],
            CustomImage: "Icons/Activity/Kiss.png",
        });

        // Hug
        this.AddActivity({
            Activity: {
                Name: "Hug",
                MaxProgress: 70,
                MaxProgressSelf: 70,
                Prerequisite: ["UseArms"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemArms",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter wraps PronounPossessive arms around TargetCharacter in a big warm hug.",
                    TargetSelfAction: "SourceCharacter wraps TargetCharacter in a therapeutic self-hug.",
                },
            ],
            CustomImage: ICONS.HUG,
        });

        // Tackle
        this.AddActivity({
            Activity: {
                Name: "Tackle",
                MaxProgress: 50,
                MaxProgressSelf: 50,
                Prerequisite: ["UseArms"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemArms",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter full body tackles TargetCharacter!",
                },
            ],
            CustomImage: "Icons/Activity/Grope.png",
        });

        // Flop
        this.AddActivity({
            Activity: {
                Name: "Flop",
                MaxProgress: 50,
                MaxProgressSelf: 50,
                Prerequisite: ["UseLegs"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemArms",
                    SelfAllowed: false,
                    TargetAction: "SourceCharacter flops on top of TargetCharacter.",
                },
            ],
            CustomImage: "Icons/Activity/Cuddle.png",
        });

        // KissEyes
        this.AddActivity({
            Activity: {
                Name: "KissEyes",
                MaxProgress: 75,
                MaxProgressSelf: 50,
                Prerequisite: ["ZoneAccessible"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemHead",
                    SelfAllowed: false,
                    TargetLabel: "Kiss Eyes",
                    TargetAction: "SourceCharacter gently kisses over TargetCharacter's eyes.",
                },
            ],
            CustomImage: "Icons/Activity/Kiss.png",
        });

        // RubPussy
        this.AddActivity({
            Activity: {
                Name: "RubPussy",
                MaxProgress: 100,
                MaxProgressSelf: 100,
                Prerequisite: ["ZoneAccessible", "ZoneNaked", "HasVagina"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemPenis",
                    SelfAllowed: false,
                    TargetLabel: "Rub Pussy",
                    TargetAction: "SourceCharacter grinds PronounPossessive pussy against TargetCharacter's penis.",
                },
            ],
            CustomImage: "Icons/Activity/MasturbateHand.png",
        });

        // SlapPenis: with the penis, a held item, or a dildo gag (see SlapItems). A slap lands over chastity or a plug too, so no zone checks
        this.AddActivity({
            Activity:  {
                Name: "SlapPenis",
                MaxProgress: 100,
                MaxProgressSelf: 100,
                Prerequisite: ["CanSlapWithItem", "Needs-SlapItem"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemHead",
                    TargetLabel: "Slap Face",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's face.",
                }, <ActivityTarget>{
                    Name: "ItemMouth",
                    TargetLabel: "Slap Mouth",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's mouth.",
                }, <ActivityTarget>{
                    Name: "ItemVulva",
                    TargetLabel: "Slap against Pussy",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's pussy.",
                }, <ActivityTarget>{
                    Name: "ItemBreast",
                    TargetLabel: "Slap Breast",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's breast.",
                }, <ActivityTarget>{
                    Name: "ItemLegs",
                    TargetLabel: "Slap Thigh",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's thigh.",
                }, <ActivityTarget>{
                    Name: "ItemFeet",
                    TargetLabel: "Slap Calf",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's calf.",
                }, <ActivityTarget>{
                    Name: "ItemBoots",
                    TargetLabel: "Slap Feet",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's feet.",
                }, <ActivityTarget>{
                    Name: "ItemButt",
                    TargetLabel: "Slap Butt",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's butt.",
                }, <ActivityTarget>{
                    Name: "ItemNeck",
                    TargetLabel: "Slap Neck",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's neck.",
                }, <ActivityTarget>{
                    Name: "ItemArms",
                    TargetLabel: "Slap Arms",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's arm.",
                }, <ActivityTarget>{
                    Name: "ItemHands",
                    TargetLabel: "Slap Hand",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's hand.",
                }, <ActivityTarget>{
                    Name: "ItemPenis",
                    TargetLabel: "Slap Penis",
                    TargetAction: "SourceCharacter slaps PronounPossessive ActivityAsset against TargetCharacter's penis.",
                },
            ],
            CustomPrereqs: [{
                Name: "CanSlapWithItem",
                Func: (acting) => (getModule<ItemUseModule>("ItemUseModule")?.SlapItems(acting).length ?? 0) > 0,
            }],
            CustomImage: "Icons/Activity/PenetrateSlow.png",
        });

        // NibbleTail
        this.PatchActivity({
            ActivityName: "Nibble",
            AddedTargets: [{
                Name: "ItemButt",
                SelfAllowed: true,
                TargetLabel: "Nibble Tail",
                TargetAction: "SourceCharacter nibbles on TargetCharacter's tail.",
                TargetSelfAction: "SourceCharacter nibbles on PronounPossessive own tail.",
            },{
                Name: "ItemHead",
                SelfAllowed: false,
                TargetLabel: "Nibble Halo",
                TargetAction: "SourceCharacter nibbles on TargetCharacter's halo.",
            },{
                Name: "ItemHood",
                SelfAllowed: true,
                TargetLabel: "Nibble Wing",
                TargetAction: "SourceCharacter nibbles on TargetCharacter's wing.",
                TargetSelfAction: "SourceCharacter nibbles on PronounPossessive own wing.",
            }],
            RemovedPrerequisites: ["ZoneNaked", "ZoneAccessible"],
            AddedPrerequisites: ["CanCustomNibble"],
            CustomPrereqs: [{
                    Name: "CanCustomNibble",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemButt")
                            return !!InventoryGet(acted, "TailStraps");
                        else if (group.Name == "ItemHood")
                            return !!InventoryGet(acted, "Wings");
                        else if (group.Name == "ItemHead")
                            return (InventoryGet(acted, "HairAccessory1")?.Asset.Name == "Halo" || InventoryGet(acted, "HairAccessory3")?.Asset.Name == "Halo");
                        else if (group.Name === "ItemVulva")
                            return (InventoryPrerequisiteMessage(acted, "AccessCrotch") === "") && !acted.IsVulvaChaste();
                        else if (group.Name === "ItemVulvaPiercings")
                            return (InventoryPrerequisiteMessage(acted, "AccessCrotch") === "") && !acted.IsVulvaChaste();
                        else if (group.Name === "ItemBoots")
                            return InventoryPrerequisiteMessage(acted, "NakedFeet") === "";
                        else if (group.Name === "ItemHands")
				            return InventoryPrerequisiteMessage(acted, "NakedHands") === "";
                        else
                            return true;
                    },
                }, {
                    Name: "CustomNibbleAccessible",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemButt")
                            return true;
                        else
                            return ActivityGetAllMirrorGroups(acted.AssetFamily, group.Name).some((g) => g.IsItem() ? !InventoryGroupIsBlocked(acted, g.Name, true) : true);
                    },
                }, {
                    Name: "HasWings",
                    Func: (acting, acted, group) => group.Name == "ItemHood" ? !!InventoryGet(acted, "Wings") : true,
                }, {
                    Name: "HasHalo",
                    Func: (acting, acted, group) => group.Name == "ItemHead" ? (InventoryGet(acted, "HairAccessory1")?.Asset.Name == "Halo" || InventoryGet(acted, "HairAccessory3")?.Asset.Name == "Halo") : true,
                }],
        });

        // FuckWithPussy
        this.AddActivity({
            Activity: {
                Name: "FuckWithPussy",
                MaxProgress: 100,
                MaxProgressSelf: 100,
                Prerequisite: ["ZoneAccessible", "ZoneNaked", "HasVagina"],
            },
            Targets: [
                {
                    Name: "ItemVulva",
                    SelfAllowed: false,
                    TargetLabel: "Grind with Pussy",
                    TargetAction: "SourceCharacter grinds PronounPossessive pussy against TargetCharacter's.",
                }, {
                    Name: "ItemPenis",
                    SelfAllowed: false,
                    TargetLabel: "Ride with Pussy",
                    TargetAction: "SourceCharacter fucks TargetCharacter's penis with PronounPossessive pussy, grinding up and down.",
                }, {
                    Name: "ItemHead",
                    SelfAllowed: false,
                    TargetLabel: "Sit on Face",
                    TargetAction: "SourceCharacter grinds PronounPossessive pussy against TargetCharacter's face.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "CanGrindWithPussy",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemVulva" && acted.HasPenis()) {
                            return !acting.IsVulvaFull();
                        }
                        else {
                            return acted.Pose?.indexOf("Kneel") > -1 ||
                                acted.Pose?.indexOf("KneelingSpread") > -1 ||
                                acted.Pose?.indexOf("Hogtied") > -1 ||
                                acted.Pose?.indexOf("KneelingSpread") > -1 ||
                                acted.Pose?.indexOf("Hogtied") > -1 ||
                                acted.Pose?.indexOf("AllFours") > -1;
                        }
                    },
                },
            ],
            CustomImage: ICONS.PUSSY,
        });

        // FuckWithAss
        this.AddActivity({
            Activity: {
                Name: "FuckWithAss",
                MaxProgress: 100,
                MaxProgressSelf: 100,
                Prerequisite: ["ZoneAccessible", "ZoneNaked", "TargetHasPenis"],
            },
            Targets: [
                {
                    Name: "ItemVulva",
                    SelfAllowed: false,
                    TargetLabel: "Grind with Ass",
                    TargetAction: "SourceCharacter grinds PronounPossessive ass against TargetCharacter's vulva.",
                },{
                    Name: "ItemPenis",
                    SelfAllowed: false,
                    TargetLabel: "Ride with Ass",
                    TargetAction: "SourceCharacter fucks TargetCharacter's penis with PronounPossessive ass.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "SourceAssEmpty",
                    Func: (acting, acted, group) => InventoryPrerequisiteMessage(acting, "AccessButt") === "" &&
                        !(acting.IsPlugged() || acting.IsButtChaste() &&
                        !InventoryGroupIsBlocked(acting, "ItemButt", true)),
                },
            ],
            CustomImage: ICONS.ASS,
        });

        // Eat
        this.AddActivity({
            Activity: {
                Name: "Eat",
                MaxProgress: 50,
                MaxProgressSelf: 50,
                Prerequisite: ["ZoneAccessible", "UseMouth", "TargetNeeds-EdibleItem"],
            },
            Targets: [
                {
                    Name: "ItemHands",
                    SelfAllowed: true,
                    TargetLabel: "Eat",
                    TargetAction: "SourceCharacter takes a big bite out of TargetCharacter's ActivityAsset.",
                    TargetSelfAction: "SourceCharacter takes a big bite out of PronounPossessive ActivityAsset.",
                },
            ],
        });

        // GrabTongue
        this.AddActivity({
            Activity: {
                Name: "GrabTongue",
                MaxProgress: 75,
                MaxProgressSelf: 30,
                Prerequisite: ["ZoneAccessible", "UseHands", "TargetCanUseTongue"],
            },
            Targets: [
                {
                    Name: "ItemMouth",
                    SelfAllowed: false,
                    TargetLabel: "Grab Tongue",
                    TargetAction: "SourceCharacter reaches in and grabs hold of TargetCharacter's tongue with PronounPossessive fingers.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetTongueIsNotGrabbed",
                    Func: (acting, acted, group) => {
                        return !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "tongue");
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoGrab(target, "tongue");
                },
            },
            CustomImage: "Icons/Activity/Pinch.png",
        });

        // ReleaseTongue
        this.AddActivity({
            Activity: {
                Name: "ReleaseTongue",
                MaxProgress: 20,
                MaxProgressSelf: 20,
                Prerequisite: ["ZoneAccessible", "UseHands"],
            },
            Targets: [
                {
                    Name: "ItemMouth",
                    SelfAllowed: false,
                    TargetLabel: "Release Tongue",
                    TargetAction: "SourceCharacter lets go of TargetCharacter's tongue.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetTongueIsGrabbed",
                    Func: (acting, acted, group) => {
                        return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "tongue");
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoRelease(target, "tongue");
                },
            },
            CustomImage: "Icons/Activity/Pinch.png",
        });

        // HoldHand
        this.AddActivity({
            Activity: {
                Name: "HoldHand",
                MaxProgress: 75,
                Prerequisite: ["ZoneAccessible", "TargetZoneAccessible", "UseHands"],
            },
            Targets: [
                {
                    Name: "ItemHands",
                    SelfAllowed: false,
                    TargetLabel: "Hold Hands",
                    TargetAction: "SourceCharacter takes TargetCharacter's hand.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetIsHandUnleashed",
                    Func: (acting, acted, group) => {
                        return !this.isHandLeashed(acted) && InventoryGet(acted, "ItemHands") == null && this.leashingModule.usingHandsCount < 2;
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoGrab(target, "hand");
                },
            },
            CustomImage: ICONS.HOLD_HANDS,
        });

        // ReleaseHand
        this.AddActivity({
            Activity: {
                Name: "ReleaseHand",
                MaxProgress: 20,
                Prerequisite: ["ZoneAccessible", "UseHands"],
            },
            Targets: [
                {
                    Name: "ItemHands",
                    SelfAllowed: false,
                    TargetLabel: "Release Hand",
                    TargetAction: "SourceCharacter lets go of TargetCharacter's hand.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetIsHandLeashed",
                    Func: (acting, acted, group) => {
                        return this.isHandLeashed(acted);
                    },
                },
            ],
            CustomAction: <CustomAction>{
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoRelease(target, "hand");
                },
            },
            CustomImage: ICONS.HOLD_HANDS,
        });

        // Patch Pinch
        this.PatchActivity(<ActivityPatch>{
            ActivityName: "Pinch",
            RemovedPrerequisites: ["ZoneAccessible"],
            AddedTargets: [
                {
                    Name: "ItemButt",
                    SelfAllowed: true,
                    TargetLabel: "Pinch Butt",
                    TargetAction: "SourceCharacter pinches TargetCharacter's butt.",
                    TargetSelfAction: "SourceCharacter pinches PronounPossessive own butt.",
                }, {
                    Name: "ItemMouth",
                    SelfAllowed: true,
                    TargetLabel: "Pinch Cheek",
                    TargetAction: "SourceCharacter pinches TargetCharacter's cheek.",
                    TargetSelfAction: "SourceCharacter pinches PronounPossessive own cheek.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetCanBePinched",
                    Func: (acting, acted, group) => {
                        const zoneAccessible = ActivityGetAllMirrorGroups(acted.AssetFamily, group.Name).some((g) => g.IsItem() ? !InventoryGroupIsBlocked(acted, g.Name, true) : true);
                        if (group.Name == "ItemEars")
                            return zoneAccessible && !this.isPlayerPinching(acted.MemberNumber ?? 0) && this.leashingModule.usingHandsCount < 2;
                        else if (group.Name == "ItemButt")
                            return true;
                        else
                            return zoneAccessible;
                    },
                },
            ],
            CustomAction: {
                Func: (target, data, meta) => {
                    if (!target || !meta?.GroupName) return;
                    if (meta.GroupName === "ItemEars")
                        this.leashingModule.DoGrab(target, "ear");
                },
            },
        });

        // Patch PenetrateFast
        this.PatchActivity(<ActivityPatch>{
            ActivityName: "PenetrateFast",
            AddedTargets: [{
                    Name: "ItemMouth",
                    SelfAllowed: true,
                    TargetLabel: "Fast Penetration",
                    TargetSelfLabel: "Fast Penetration",
                    TargetSelfAction: "SourceCharacter roughly penetrates PronounPossessive own mouth with PronounPossessive ActivityAsset.",
                },
            ],
            // On our own mouth it takes a held item and a free hand. Which items it offers is cut down in ItemUseModule
            CustomPrereqs: [{
                Name: "CanSelfPenetrateMouth",
                Func: (acting, acted, group) =>
                    group?.Name !== "ItemMouth" || acting.MemberNumber !== acted.MemberNumber ||
                    (acting.CanInteract() && !acting.Effect.includes("MergedFingers") &&
                        (getModule<ItemUseModule>("ItemUseModule")?.getItemsForActivityNeed(acting, "HeldPenetrateItem", []).length ?? 0) > 0),
            }],
        });

        // Patch PenetrateSlow
        this.PatchActivity(<ActivityPatch>{
            ActivityName: "PenetrateSlow",
            AddedTargets: [{
                    Name: "ItemMouth",
                    SelfAllowed: true,
                    TargetLabel: "Slow Penetration",
                    TargetSelfLabel: "Slow Penetration",
                    TargetSelfAction: "SourceCharacter slowly penetrates PronounPossessive own mouth with PronounPossessive ActivityAsset.",
                },
            ],
            // On our own mouth it takes a held item and a free hand. Which items it offers is cut down in ItemUseModule
            CustomPrereqs: [{
                Name: "CanSelfPenetrateMouth",
                Func: (acting, acted, group) =>
                    group?.Name !== "ItemMouth" || acting.MemberNumber !== acted.MemberNumber ||
                    (acting.CanInteract() && !acting.Effect.includes("MergedFingers") &&
                        (getModule<ItemUseModule>("ItemUseModule")?.getItemsForActivityNeed(acting, "HeldPenetrateItem", []).length ?? 0) > 0),
            }],
        });

        // Suck / SuckPenetrateItem / DeepThroat: BC's UseMouth needs CanTalk(), which any gag fails, even one that
        // leaves the mouth open (ring gag etc.). Accept an open mouth too; a blocked mouth still fails.
        ["Suck", "SuckPenetrateItem", "DeepThroat"].forEach(activityName => this.PatchActivity(<ActivityPatch>{
            ActivityName: activityName,
            RemovedPrerequisites: ["UseMouth"],
            AddedPrerequisites: ["UseMouthOrOpenGag"],
            CustomPrereqs: [{
                Name: "UseMouthOrOpenGag",
                Func: (acting) => !acting.IsMouthBlocked() && (acting.CanTalk() || acting.IsMouthOpen()),
            }],
        }));

        // ReleaseEar
        this.AddActivity({
            Activity: {
                Name: "ReleaseEar",
                MaxProgress: 30,
                Prerequisite: ["ZoneAccessible", "UseHands"],
            },
            Targets: [
                {
                    Name: "ItemEars",
                    SelfAllowed: true,
                    TargetLabel: "Release Ear",
                    TargetAction: "SourceCharacter releases TargetCharacter's ear.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetIsEarPinched",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemEars")
                            return this.isPlayerPinching(acted.MemberNumber ?? 0);
                        return false;
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoRelease(target, "ear");
                },
            },
            CustomImage: "Icons/Activity/Pinch.png",
        });

        // Patch Grab Arm
        this.PatchActivity(<ActivityPatch>{
            ActivityName: "Grope",
            CustomPrereqs: [
                {
                    Name: "TargetIsArmAvailable",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemArms")
                            return !this.isPlayerGrabbing(acted.MemberNumber ?? 0);
                        return true;
                    },
                },
            ],
            CustomAction: {
                Func: (target, data, meta) => {
                    if (!target || !meta?.GroupName) return;
                    if (meta?.GroupName === "ItemArms")
                        this.leashingModule.DoGrab(target, "arm");
                },
            },
        });

        // Grab Tail
        this.AddActivity({
            Activity: {
                Name: "Grab",
                MaxProgress: 30,
                Prerequisite: ["UseHands"],
            },
            Targets: [
                {
                    Name: "ItemHood",
                    SelfAllowed: false,
                    TargetLabel: "Grab Horn",
                    TargetAction: "SourceCharacter grabs TargetCharacter's horn.",
                },{
                    Name: "ItemButt",
                    SelfAllowed: false,
                    TargetLabel: "Grab Tail",
                    TargetAction: "SourceCharacter grabs TargetCharacter's tail.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetHornAvailable",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemHood") {
                            const accSlots = [
                                InventoryGet(acted, "HairAccessory1"),
                                InventoryGet(acted, "HairAccessory2"),
                                InventoryGet(acted, "HairAccessory3"),
                            ];
                            return accSlots.some(item => (item?.Asset.Name ?? "").toLocaleLowerCase().indexOf("horn") > -1) && !this.leashingModule.ContainsLeashing(acted.MemberNumber ?? -1, "horn");
                        }
                        return true;
                    },
                },{
                    Name: "TargetTailAvailable",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemButt")
                            return (InventoryGet(acted, "TailStraps")?.Asset.Name ?? "").toLocaleLowerCase().indexOf("tail") > -1 && !this.leashingModule.ContainsLeashing(acted.MemberNumber ?? -1, "tail");
                        return true;
                    },
                },
            ],
            CustomAction: {
                Func: (target, data, meta) => {
                    if (!target || !meta?.GroupName) return;
                    if (meta.GroupName === "ItemHood")
                        this.leashingModule.DoGrab(target, "horn");
                    else if (meta.GroupName === "ItemButt")
                        this.leashingModule.DoGrab(target, "tail");
                },
            },
            CustomImage: "Icons/Activity/Grope.png",
        });

        this.PatchActivity(<ActivityPatch>{
            ActivityName: "Pull",
            CustomPrereqs: [
                {
                    Name: "TargetIsBeingPulled",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemHead")
                            return !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "hair");
                        else if (group.Name == "ItemNose")
                            return !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "nose");
                        else if (group.Name == "ItemNipples")
                            return !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "nipples");
                        return false;
                    },
                },
            ],
            CustomAction: {
                Func: (target, data, meta) => {
                    if (!target || !meta?.GroupName || target.IsPlayer()) return;
                    if (meta.GroupName === "ItemHead")
                        this.leashingModule.DoGrab(target, "hair");
                    else if (meta.GroupName === "ItemNose")
                        this.leashingModule.DoGrab(target, "nose");
                    else if (meta.GroupName === "ItemNipples")
                        this.leashingModule.DoGrab(target, "nipples");
                },
            },
        });

        // Release Arm/Horn/Tail
        this.AddActivity({
            Activity: {
                Name: "Release",
                MaxProgress: 30,
                Prerequisite: [],
            },
            Targets: [
                {
                    Name: "ItemArms",
                    SelfAllowed: false,
                    TargetLabel: "Release Arm",
                    TargetAction: "SourceCharacter releases TargetCharacter's arm.",
                },{
                    Name: "ItemHood",
                    SelfAllowed: false,
                    TargetLabel: "Release Horn",
                    TargetAction: "SourceCharacter releases TargetCharacter's horn.",
                },{
                    Name: "ItemButt",
                    SelfAllowed: false,
                    TargetLabel: "Release Tail",
                    TargetAction: "SourceCharacter releases TargetCharacter's tail.",
                },{
                    Name: "ItemHead",
                    SelfAllowed: false,
                    TargetLabel: "Release Hair",
                    TargetAction: "SourceCharacter lets go of TargetCharacter's hair.",
                },{
                    Name: "ItemNose",
                    SelfAllowed: false,
                    TargetLabel: "Release Nose",
                    TargetAction: "SourceCharacter releases TargetCharacter's nose.",
                },{
                    Name: "ItemNipples",
                    SelfAllowed: false,
                    TargetLabel: "Release Nipples",
                    TargetAction: "SourceCharacter releases TargetCharacter's nipples.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetIsGrabbed",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemArms")
                            return this.isPlayerGrabbing(acted.MemberNumber ?? 0);
                        else if (group.Name == "ItemHood")
                            return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "horn");
                        else if (group.Name == "ItemButt")
                            return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "tail");
                        else if (group.Name == "ItemHead")
                            return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "hair");
                        else if (group.Name == "ItemNose")
                            return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "nose");
                        else if (group.Name == "ItemNipples")
                            return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "nipples");
                        return false;
                    },
                },
            ],
            CustomAction: {
                Func: (target, data, meta) => {
                    if (!target || !meta?.GroupName) return;

                    const locationToAreaMap: Partial<Record<AssetGroupName, GrabType>> = {
                        "ItemArms": "arm",
                        "ItemHood": "horn",
                        "ItemButt": "tail",
                        "ItemHead": "hair",
                        "ItemNose": "nose",
                        "ItemNipples": "nipples",
                    };
                    const area = locationToAreaMap[meta.GroupName];
                    if (!area) return;
                    this.leashingModule.DoRelease(target, area);
                },
            },
            CustomImage: "Icons/Activity/Slap.png",
        });

        // PatchChoke Neck
        this.PatchActivity(<ActivityPatch>{
            ActivityName: "Choke",
            CustomAction: {
                Func: (target, data, meta) => {
                    if (!target || meta?.GroupName !== "ItemNeck") return;
                    this.leashingModule.DoGrab(target, "neck");
                },
            },
        });

        // ReleaseNeck
        this.AddActivity({
            Activity: {
                Name: "ReleaseNeck",
                MaxProgress: 30,
                Prerequisite: ["ZoneAccessible", "UseHands"],
            },
            Targets: [
                {
                    Name: "ItemNeck",
                    SelfAllowed: true,
                    TargetLabel: "Release Neck",
                    TargetAction: "SourceCharacter releases TargetCharacter's neck.",
                    TargetSelfAction: "SourceCharacter releases PronounPossessive own neck.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetIsNeckChoked",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemNeck")
                            return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "neck");
                        return false;
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoRelease(target, "neck");
                },
            },
            CustomImage: "Icons/Activity/Choke.png",
        });

        // Patch Collar Grab
        this.PatchActivity(<ActivityPatch>{
            ActivityName: "CollarGrab",
            CustomPrereqs: [{
                Name: "TargetNotAlreadyCollarGrabbed",
                Func: (acting, acted, group) => {
                    return !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "collar");
                },
            }],
            CustomAction: <CustomAction>{
                Func: (target) => {
                    if (!!target && !!target.MemberNumber) {
                        this.leashingModule.DoGrab(target, "collar");
                        // Move next to player...?
                        const MoveTargetPos = ChatRoomCharacter.findIndex(c => c.MemberNumber === target.MemberNumber);
                        if (MoveTargetPos >= 0) {
                            const Pos = ChatRoomCharacter.findIndex(c => c.MemberNumber === Player.MemberNumber);
                            if (Pos < MoveTargetPos) {
                                for (let i = 0; i < (MoveTargetPos - Pos) - 1; i++) {
                                    ServerSend("ChatRoomAdmin", {
                                        MemberNumber: target.MemberNumber,
                                        Action: "MoveLeft",
                                        Publish: i === 0,
                                    });
                                }
                            } else {
                                for (let i = 0; i < (Pos - MoveTargetPos) - 1; i++) {
                                    ServerSend("ChatRoomAdmin", {
                                        MemberNumber: target.MemberNumber,
                                        Action: "MoveRight",
                                        Publish: i === 0,
                                    });
                                }
                            }
                        }
                    }
                },
            },
        });

        // ReleaseNeck
        this.AddActivity({
            Activity: {
                Name: "ReleaseCollar",
                MaxProgress: 30,
                Prerequisite: ["ZoneAccessible", "UseHands"],
            },
            Targets: [
                {
                    Name: "ItemNeck",
                    SelfAllowed: true,
                    TargetLabel: "Release Collar",
                    TargetAction: "SourceCharacter releases TargetCharacter's collar.",
                    TargetSelfAction: "SourceCharacter releases PronounPossessive own collar.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetIsCollarGrabbed",
                    Func: (acting, acted, group) => {
                        return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "collar");
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoRelease(target, "collar");
                },
            },
            CustomImage: "Icons/Activity/Slap.png",
        });

        // HoldLeash
        this.AddActivity({
            Activity: {
                Name: "HoldLeash",
                MaxProgress: 30,
                Prerequisite: ["ZoneAccessible"],
            },
            Targets: leashTargets(false, "Hold Leash", "SourceCharacter picks up TargetCharacter's leash."),
            CustomPrereqs: [
                {
                    Name: "CanHoldLeash",
                    Func: (_acting, acted, group) => this.leashingModule.CanHoldLeash(acted, group),
                },
            ],
            CustomAction: {
                // The game's own leash message stands in for ours
                Func: (target, _data, meta) => {
                    if (target)
                        this.leashingModule.HoldLeash(target, meta?.GroupName);
                    return false;
                },
            },
            CustomImage: ICONS.LEASH_HANDLE,
        });

        // LetGoOfLeash
        this.AddActivity({
            Activity: {
                Name: "LetGoOfLeash",
                MaxProgress: 30,
                Prerequisite: ["ZoneAccessible"],
            },
            Targets: leashTargets(false, "Let Go Of Leash", "SourceCharacter lets go of TargetCharacter's leash."),
            CustomPrereqs: [
                {
                    Name: "CanLetGoOfLeash",
                    Func: (_acting, acted, group) => this.leashingModule.CanLetGoOfLeash(acted, group),
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.LetGoOfLeash(target);
                    return false;
                },
            },
            CustomImage: ICONS.LEASH_HANDLE,
        });

        // ClaspLeash
        this.AddActivity({
            Activity: {
                Name: "ClaspLeash",
                MaxProgress: 30,
                Prerequisite: ["ZoneAccessible", "UseHands"],
            },
            Targets: leashTargets(true, "Clasp Leash", "SourceCharacter clasps the leash in PronounPossessive hand to TargetCharacter's leash.", "SourceCharacter clasps the leash in PronounPossessive hand to PronounPossessive own leash."),
            CustomPrereqs: [
                {
                    Name: "CanClaspLeash",
                    Func: (_acting, acted, group) => {
                        const held = this.leashingModule.HeldLeash(acted);
                        return held !== null && this.leashingModule.CanClaspAt(held, acted, ZoneOf(group.Name));
                    },
                },
            ],
            CustomAction: {
                // Says what it went on, in place of the activity's own line
                Func: (target, _data, meta) => {
                    const held = target ? this.leashingModule.HeldLeash(target) : null;
                    if (!target || held === null)
                        return false;
                    const zone = ZoneOf(meta?.GroupName ?? DefaultZone);
                    const shared = this.leashingModule.ClaspLeash(held, target, zone);
                    // A leash on the neck is just "the leash", but on a ring or such it's still that item that took it
                    const onto = shared ? "collar" : zone === DefaultZone && Anchors(target, zone).some(IsLineSource) ? "leash" : AnchorLabel(target, zone);
                    const whose = target.IsPlayer() ? "%POSSESSIVE% own" : "%OPP_NAME_POSSESSIVE%";
                    SendAction(`%NAME% clasps the leash in %POSSESSIVE% hand to ${whose} ${onto}.`, target);
                    return false;
                },
            },
            CustomImage: ICONS.LEASH,
        });

        // UnclaspLeash
        this.AddActivity({
            Activity: {
                Name: "UnclaspLeash",
                MaxProgress: 30,
                Prerequisite: ["ZoneAccessible", "UseHands"],
            },
            Targets: leashTargets(true, "Unclasp Leash", "SourceCharacter unclasps TargetCharacter's leash.", "SourceCharacter unclasps PronounPossessive own leash."),
            CustomPrereqs: [
                {
                    Name: "TargetHasClaspedLeash",
                    Func: (_acting, acted, group) => this.leashingModule.ClaspsOn(acted.MemberNumber ?? -1, ZoneOf(group.Name)).length > 0,
                },
            ],
            CustomAction: {
                Func: (target, _data, meta) => {
                    const at = target?.MemberNumber ?? -1;
                    const me = Player.MemberNumber ?? -1;
                    const zone = ZoneOf(meta?.GroupName ?? DefaultZone);
                    const partners = this.leashingModule.ClaspsOn(at, zone);
                    // On a partner, only our own clasp with them. On ourselves, or anyone else, all of theirs
                    const undo = at !== me && partners.includes(me) ? [me] : partners;
                    for (const other of undo)
                        this.leashingModule.UnclaspLeash(at, other, zone);
                },
            },
            CustomImage: ICONS.LEASH,
        });

        // Patch HandGag
        this.PatchActivity(<ActivityPatch>{
            ActivityName: "HandGag",
            AddedTargets: [
                <ActivityTarget>{
                    Name: "ItemHead",
                    SelfAllowed: true,
                    TargetLabel: "Clamp Hand over Eyes",
                    TargetAction: "SourceCharacter clamps PronounPossessive hand over TargetCharacter's eyes.",
                    TargetSelfAction: "SourceCharacter clamps PronounPossessive hand over PronounPossessive own eyes.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetNotAlreadyHandGagged",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemMouth")
                            return !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "mouth");
                        else if (group.Name == "ItemHead")
                            return !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "eyes");
                        return true;
                    },
                },
            ],
            CustomAction: {
                Func: (target, data, meta) => {
                    if (!target || !meta?.GroupName) return;

                    if (meta.GroupName == "ItemMouth")
                        this.leashingModule.DoGrab(target, "mouth");
                    if (meta.GroupName == "ItemHead")
                        this.leashingModule.DoGrab(target, "eyes");
                },
            },
        });

        // ReleaseMouth
        this.AddActivity({
            Activity: {
                Name: "ReleaseMouth",
                MaxProgress: 30,
                Prerequisite: ["ZoneAccessible", "UseHands"],
            },
            Targets: [
                {
                    Name: "ItemMouth",
                    SelfAllowed: true,
                    TargetLabel: "Release Mouth",
                    TargetAction: "SourceCharacter releases TargetCharacter's mouth.",
                    TargetSelfAction: "SourceCharacter releases PronounPossessive own mouth.",
                }, {
                    Name: "ItemHead",
                    SelfAllowed: true,
                    TargetLabel: "Release Eyes",
                    TargetAction: "SourceCharacter removes their hand from TargetCharacter's eyes.",
                    TargetSelfAction: "SourceCharacter pulls their hand away from PronounPossessive eyes.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetIsHandGagged",
                    Func: (acting, acted, group) => {
                        if (group.Name == "ItemMouth")
                            return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "mouth");
                        if (group.Name == "ItemHead")
                            return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "eyes");
                        return false;
                    },
                },
            ],
            CustomAction: {
                Func: (target, data, meta) => {
                    if (!target || !meta?.GroupName) return;
                    if (meta?.GroupName === "ItemMouth")
                        this.leashingModule.DoRelease(target, "mouth");
                    if (meta?.GroupName === "ItemHead")
                        this.leashingModule.DoRelease(target, "eyes");
                },
            },
            CustomImage: "Icons/Activity/HandGag.png",
        });

        // GrabTongueWithFoot
        this.AddActivity({
            Activity: {
                Name: "GrabTongueWithFoot",
                MaxProgress: 75,
                MaxProgressSelf: 30,
                Prerequisite: ["ZoneAccessible", "UseFeet", "TargetCanUseTongue"],
            },
            Targets: [
                {
                    Name: "ItemMouth",
                    SelfAllowed: false,
                    TargetLabel: "Stuff with Foot",
                    TargetAction: "SourceCharacter shoves PronounPossessive foot into TargetCharacter's mouth, playing with and grabbing their tongue with PronounPossessive toes.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetCanToeTongueGrab",
                    Func: (acting, acted, group) => {
                        return InventoryPrerequisiteMessage(acting, "NakedFeet") === "" && !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "mouth-with-foot");
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoGrab(target, "mouth-with-foot");
                },
            },
            CustomImage: "Icons/Activity/MassageFeet.png",
        });

        // ReleaseFootGrabbedTongue
        this.AddActivity({
            Activity: {
                Name: "ReleaseFootGrabbedTongue",
                MaxProgress: 20,
                MaxProgressSelf: 20,
                Prerequisite: ["ZoneAccessible", "UseFeet"],
            },
            Targets: [
                {
                    Name: "ItemMouth",
                    SelfAllowed: false,
                    TargetLabel: "Remove Foot",
                    TargetAction: "SourceCharacter removes PronounPossessive foot from TargetCharacter's mouth.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "TargetTongueIsToeGrabbed",
                    Func: (acting, acted, group) => {
                        return this.leashingModule.ContainsLeashing(acted.MemberNumber!, "mouth-with-foot");
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoRelease(target, "mouth-with-foot");
                },
            },
            CustomImage: "Icons/Activity/MassageFeet.png",
        });

        // Tug Crotch Rope
        this.AddActivity({
            Activity: {
                Name: "Tug",
                MaxProgress: 99,
                MaxProgressSelf: 99,
                Prerequisite: ["UseHands", "ZoneAccessible", "ZoneNaked"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemPelvis",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter tugs on TargetCharacter's crotch rope.",
                    TargetSelfAction: "SourceCharacter tugs lewdly on PronounPossessive own crotch rope.",
                },
            ],
            CustomPrereqs: [
                <CustomPrerequisite>{
                    Name: "HasCrotchRope",
                    Func: (acting, acted, group) => {
                        return acted.HasEffect("CrotchRope");
                    },
                },
            ],
            CustomImage: "Assets/Female3DCG/ItemPelvis/HempRope_Normal_typed1.png",
        });

        // Flick
        this.AddActivity({
            Activity: {
                Name: "Flick",
                MaxProgress: 50,
                MaxProgressSelf: 50,
                Prerequisite: ["UseHands", "ZoneAccessible"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemEars",
                    TargetLabel: "Flick Ear",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's ear.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own ear.",
                }, <ActivityTarget>{
                    Name: "ItemNose",
                    TargetLabel: "Flick Nose",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's nose.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own nose.",
                }, <ActivityTarget>{
                    Name: "ItemNipples",
                    TargetLabel: "Flick Nipple",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's nipple.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own nipple.",
                }, <ActivityTarget>{
                    Name: "ItemButt",
                    TargetLabel: "Flick Butt",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's butt.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own butt.",
                }, <ActivityTarget>{
                    Name: "ItemBoots",
                    TargetLabel: "Flick Foot",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks the bottom of TargetCharacter's feet.",
                    TargetSelfAction: "SourceCharacter flicks the bottom of PronounPossessive feet.",
                }, <ActivityTarget>{
                    Name: "ItemHead",
                    TargetLabel: "Flick Forehead",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's forehead.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own forehead.",
                }, <ActivityTarget>{
                    Name: "ItemNeck",
                    TargetLabel: "Flick Neck",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's neck.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own neck.",
                }, <ActivityTarget>{
                    Name: "ItemLegs",
                    TargetLabel: "Flick Thigh",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's thigh.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own thigh.",
                }, <ActivityTarget>{
                    Name: "ItemFeet",
                    TargetLabel: "Flick Leg",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's leg.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own leg.",
                }, <ActivityTarget>{
                    Name: "ItemVulvaPiercings",
                    TargetLabel: "Flick Clitoris",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's clitoris.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own clitoris.",
                }, <ActivityTarget>{
                    Name: "ItemGlans",
                    TargetLabel: "Flick Balls",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's balls.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own balls.",
                }, <ActivityTarget>{
                    Name: "ItemVulva",
                    TargetLabel: "Flick Pussy",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's pussy.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own pussy.",
                }, <ActivityTarget>{
                    Name: "ItemPenis",
                    TargetLabel: "Flick Penis",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter flicks TargetCharacter's penis.",
                    TargetSelfAction: "SourceCharacter flicks PronounPossessive own penis.",
                },
            ],
            CustomPrereqs: [{
                Name: "CanCustomFlick",
                Func: (acting, acted, group) => {
                    if (group.Name === "ItemBoots")
                        return InventoryPrerequisiteMessage(acted, "NakedFeet") === "";
                    else if (group.Name === "ItemVulvaPiercings")
                        return (InventoryPrerequisiteMessage(acted, "AccessCrotch") === "") && !acted.IsVulvaChaste();
                    else if (group.Name === "ItemVulva")
                            return (InventoryPrerequisiteMessage(acted, "AccessCrotch") === "") && !acted.IsVulvaChaste();
                    else
                        return true;
                },
            }],
            CustomImage: "Icons/Activity/Pinch.png",
        });

        // TickleToes: like vanilla's "Tickle Sole" on the feet, but for the toes. Shoes cover the toes, so they have to be off
        this.AddActivity({
            Activity: {
                Name: "TickleToes",
                MaxProgress: 50,
                MaxProgressSelf: 50,
                Prerequisite: ["UseHands", "ZoneAccessible"],
            },
            Targets: [
                <ActivityTarget>{
                    Name: "ItemBoots",
                    TargetLabel: "Tickle Toes",
                    SelfAllowed: true,
                    TargetAction: "SourceCharacter tickles TargetCharacter's toes.",
                    TargetSelfAction: "SourceCharacter tickles PronounPossessive own toes.",
                },
            ],
            CustomPrereqs: [{
                Name: "CanTickleToes",
                Func: (acting, acted, group) => !InventoryGet(acted, "Shoes"),
            }],
            CustomImage: "Icons/Activity/MassageFeet.png",
        });

        // Chomp
        this.AddActivity({
            Activity: {
                Name: "Chomp",
                MaxProgress: 60,
                MaxProgressSelf: 60,
                Prerequisite: ["ZoneAccessible", "UseMouth"],
            },
            Targets: [
                {
                    Name: "ItemArms",
                    SelfAllowed: false,
                    TargetLabel: "Chomp on Arm",
                    TargetAction: "SourceCharacter chomps down on TargetCharacter's arm and doesn't let go.",
                }, {
                    Name: "ItemFeet",
                    SelfAllowed: false,
                    TargetLabel: "Chomp on Leg",
                    TargetAction: "SourceCharacter chomps down on TargetCharacter's leg and doesn't let go.",
                }, {
                    Name: "ItemButt",
                    SelfAllowed: false,
                    TargetLabel: "Chomp on Butt",
                    TargetAction: "SourceCharacter chomps down on TargetCharacter's butt and doesn't let go.",
                }, {
                    Name: "ItemNeck",
                    SelfAllowed: false,
                    TargetLabel: "Chomp on Neck",
                    TargetAction: "SourceCharacter chomps down on TargetCharacter's neck and doesn't let go.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "CanChomp",
                    Func: (acting, acted, group) => {
                        return !this.leashingModule.ContainsLeashing(acted.MemberNumber!, "chomp");
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoGrab(target, "chomp");
                },
            },
            CustomImage: "Icons/Activity/Bite.png",
        });

        // ReleaseChomp
        this.AddActivity({
            Activity: {
                Name: "ReleaseChomp",
                MaxProgress: 20,
                MaxProgressSelf: 20,
                Prerequisite: [],
            },
            Targets: [
                {
                    Name: "ItemArms",
                    SelfAllowed: false,
                    TargetLabel: "Release Chomp",
                    TargetAction: "SourceCharacter releases PronounPossessive chomp on TargetCharacter.",
                }, {
                    Name: "ItemFeet",
                    SelfAllowed: false,
                    TargetLabel: "Release Chomp",
                    TargetAction: "SourceCharacter releases PronounPossessive chomp on TargetCharacter.",
                }, {
                    Name: "ItemButt",
                    SelfAllowed: false,
                    TargetLabel: "Release Chomp",
                    TargetAction: "SourceCharacter releases PronounPossessive chomp on TargetCharacter.",
                }, {
                    Name: "ItemNeck",
                    SelfAllowed: false,
                    TargetLabel: "Release Chomp",
                    TargetAction: "SourceCharacter releases PronounPossessive chomp on TargetCharacter.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "IsChomping",
                    Func: (acting, acted, group) => {
                        return getModule<LeashingModule>("LeashingModule")?.Pairings.find(p => p.IsSource && p.Type == "chomp")?.PairedMember == acted.MemberNumber;
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        this.leashingModule.DoRelease(target, "chomp");
                },
            },
            CustomImage: "Icons/Activity/Kiss.png",
        });

        // SwallowLoad
        this.AddActivity({
            Activity: {
                Name: "SwallowLoad",
                MaxProgress: 75,
                MaxProgressSelf: 30,
                Prerequisite: ["ZoneAccessible", "TargetCanUseTongue"],
            },
            Targets: [
                {
                    Name: "ItemMouth",
                    SelfAllowed: true,
                    SelfOnly: true,
                    TargetLabel: "Swallow",
                    TargetAction: "SourceCharacter gulps and swallows.",
                },
            ],
            CustomPrereqs: [
                {
                    Name: "SourceCanSwallowSplatter",
                    Func: (acting, acted, group): boolean => {
                        if (acting.MemberNumber != acted.MemberNumber)
                            return false;
                        return true;
                    },
                },
            ],
            CustomAction: {
                Func: (target) => {
                    if (target)
                        getModule<SplatterModule>("SplatterModule")?.ClearSplatInMouth(Player);
                },
            },
            CustomImage: "Icons/Activity/Kiss.png",
        });

        this.PatchActivity(<ActivityPatch>{
            ActivityName: "Lick",
            AddedTargets: [
                <ActivityTarget>{
                    Name: "ItemHead",
                    SelfAllowed: false,
                    TargetLabel: "Lick Forehead",
                    TargetAction: "SourceCharacter licks TargetCharacter's forehead.",
                },
            ],
            CustomAction: {
                Func: (target, data, meta) => {
                    const splatter = getModule<SplatterModule>("SplatterModule");
                    if (splatter) {
                        switch (meta?.GroupName) {
                            case "ItemMouth":
                                splatter.AddSplatInMouth(Player, target, "mouth");
                                break;
                            case "ItemHead":
                                splatter.AddSplatInMouth(Player, target, "forehead");
                                break;
                            case "ItemBreast":
                                splatter.AddSplatInMouth(Player, target, "chest");
                                break;
                            case "ItemNipples":
                            case "ItemNipplesPiercings":
                                splatter.AddSplatInMouth(Player, target, "nipples");
                                break;
                            case "ItemPelvis":
                                splatter.AddSplatInMouth(Player, target, "tummy");
                                break;
                            case "ItemVulva":
                            case "ItemVulvaPiercings":
                                splatter.AddSplatInMouth(Player, target, "crotch");
                                break;
                            case "ItemButt":
                                splatter.AddSplatInMouth(Player, target, "ass");
                                break;
                            default:
                                break;
                        }
                    }
                },
            },
        });

        // High Five!
		this.AddActivity(<ActivityBundle>{
			Activity: <Activity>{
				Name: "HighFive" as ActivityName,
				MaxProgress: 50,
				MaxProgressSelf: 50,
				Prerequisite: ["UseHands"],
			},
			Targets: [
				<ActivityTarget>{
					Name: "ItemHands",
					TargetLabel: "High Five!",
					TargetAction: "SourceCharacter holds PronounPossessive hand up towards TargetCharacter expectantly...",
                    TargetSelfAction: "SourceCharacter holds PronounPossessive hand in the air, slapping it with the other.",
					SelfAllowed: true,
				},
			],
            CustomPrereqs: [
                {
                    Name: "CanHighFive",
                    Func: (acting, acted, group): boolean => {
                        return (acted.CanInteract() && !acted.Effect.includes("MergedFingers"));
                    },
                },
            ],
			CustomAction: {
				Func: (target) => {
					if (!target)
						return false;
                    if (target.IsPlayer()) {
                        this.ExecuteHighFive(null);
                        return true;
                    } else if (this.isPlayerGrabbing(target.MemberNumber ?? -1)) {
                        SendAction("%NAME% holds %OPP_NAME_POSSESSIVE_DIRECT% arm up and slaps it in a forced high five!", target);
                        this.ExecuteHighFive(target);
                        return false;
                    } else {
                        Consent().Offer("high-five", target);
                        return true;
                    }
				},
			},
			CustomImage: "Icons/Activity/Spank.png",
		});

        // Erect Penis Detection...
        this.PatchActivitiesForErectionCheck();
    }

    get customGagged(): boolean {
        return this.leashingModule.IsCustomGagged;
    };
    prevMouth: ExpressionName | null = null;

    unload(): void {
        this.StopListeningForExtensions();
        this._appliedExtActivities.forEach(name => this.RemoveActivity(name));
        this._appliedExtActivities.clear();
        this._appliedExtPrereqs.forEach(id => this.CustomPrerequisiteFuncs.delete(id));
        this._appliedExtPrereqs.clear();
        removeAllHooksByModule(ModuleCategory.Activities);
    }

    get leashingModule(): LeashingModule {
        return getModule<LeashingModule>("LeashingModule");
    }

    CustomPrerequisiteFuncs: Map<string, (acting: Character, acted: Character, group: AssetGroup) => boolean> = new Map<string, (acting: Character, acted: Character, group: AssetGroup) => boolean>();
    CustomIncomingActivityReactions: Map<string, (sender: Character | null) => void> = new Map<string, (sender: Character | null) => void>();
    CustomActionCallbacks: Map<string, CustomAction["Func"]> = new Map<string, CustomAction["Func"]>();
    CustomPreparseCallbacks: Map<string, (args: any[]) => void> = new Map<string, (args: any[]) => void>();
    CustomImages: Map<string, string> = new Map<string, string>;

    // Newer BC moved activity icons to Icons/Activity; fall back to the old path until the new one is confirmed to exist.
    private newIconPathExists = false;
    private ProbeIconPath() {
        fetch("Icons/Activity/Slap.png", { method: "HEAD" })
            .then(r => this.newIconPathExists = r.ok && !!r.headers.get("content-type")?.startsWith("image/"))
            .catch(() => { });
    }
    private ResolveImage(img?: string): string | undefined {
        if (!img) return img;
        if (this.newIconPathExists) return img.replace(/^Assets\/Female3DCG\/Activity\//, "Icons/Activity/");
        return img.replace(/^Icons\/Activity\//, "Assets/Female3DCG/Activity/");
    }
    PatchedActivities: string[] = [];

    AddCustomPrereq(prereq: CustomPrerequisite) {
        if (!this.CustomPrerequisiteFuncs.get(prereq.Name))
            this.CustomPrerequisiteFuncs.set(prereq.Name, prereq.Func);
    }

    RegisterCustomFuncs(bundle: ActivityBundleBase, activity: LSCGActivity) {
        bundle.CustomPrereqs?.forEach(prereq => {
            if (activity!.Prerequisite.indexOf(prereq.Name) == -1)
                activity!.Prerequisite.push(prereq.Name);
            this.AddCustomPrereq(prereq);
        });

        if (!!bundle.CustomReaction && !this.CustomIncomingActivityReactions.get(activity.Name))
            this.CustomIncomingActivityReactions.set(activity.Name, bundle.CustomReaction.Func);

        if (!!bundle.CustomImage && !this.CustomImages.get(activity.Name))
            this.CustomImages.set(activity.Name, bundle.CustomImage);

        if (!!bundle.CustomAction && !this.CustomActionCallbacks.get(activity.Name))
            this.CustomActionCallbacks.set(activity.Name, bundle.CustomAction.Func);

        if (!!bundle.CustomPreparse && !this.CustomPreparseCallbacks.get(activity.Name))
            this.CustomPreparseCallbacks.set(activity.Name, bundle.CustomPreparse.Func);
    }

    CheckForPatchedActivity(activityName: string, activityMsg: string): boolean {
        return this.PatchedActivities.indexOf(activityName) > -1 && !!ActivityDictionaryText(activityMsg);
    }

    PatchActivity(patch: ActivityPatch) {
        const activity = ActivityFemale3DCG.find(a => a.Name == patch.ActivityName) as LSCGActivity;
        if (!activity)
            return;

        if (patch.AddedTargets) {
            patch.AddedTargets.forEach(tgt => {
                this.AddTargetToActivity(activity, tgt);
            });
        }

        if (patch.RemovedTargets) {
            patch.RemovedTargets.forEach(tgt => {
                if (Array.isArray(activity.Target))
                    activity.Target = activity.Target.filter(t => t != tgt);
                if (Array.isArray(activity.TargetSelf))
                    activity.TargetSelf = activity.TargetSelf.filter(t => t != tgt);
            });
        }

        if (patch.RemovedPrerequisites) {
            patch.RemovedPrerequisites.forEach(prereq => {
                activity.Prerequisite = activity!.Prerequisite.filter(p => p != prereq);
            });
        }

        if (patch.AddedPrerequisites) {
            patch.AddedPrerequisites.forEach(prereq => {
                if (activity!.Prerequisite.indexOf(prereq as LSCGActivityPrerequisite) == -1)
                    activity!.Prerequisite.push(prereq as LSCGActivityPrerequisite);
            });
        }

        this.RegisterCustomFuncs(patch, activity!);

        this.PatchedActivities.push(patch.ActivityName);
    }

    /**
     * Registers a standalone activity dictionary entry, e.g. an alternate chat line
     * that a CustomPreparse can swap into data.Content.
     */
    RegisterActivityText(key: string, text: string) {
        ActivityDictionaryLoad().cache[key] = text;
    }

    AddTargetToActivity(activity: LSCGActivity, tgt: ActivityTarget) {
        const textCachePush = (key: string, value: string) => this.RegisterActivityText(key, value);
        tgt.TargetLabel = tgt.TargetLabel ?? activity.Name.substring(5);

        if (tgt.SelfAllowed) {
            if (!activity.TargetSelf)
                activity.TargetSelf = [];
            if (typeof activity.TargetSelf != "boolean" && (activity.TargetSelf).indexOf(tgt.Name) == -1) {
                activity.TargetSelf.push(tgt.Name);
            }
        }

        if (!tgt.SelfOnly) {
            if (!activity.Target)
                activity.Target = [];

            if (activity.Target.indexOf(tgt.Name) == -1) {
                activity.Target.push(tgt.Name);
            }
        }

        if (tgt.TargetLabel) {
            textCachePush(
                "Label-ChatOther-" + tgt.Name + "-" + activity.Name,
                tgt.TargetLabel,
            );
        }

        if (tgt.TargetAction) {
            textCachePush(
                "ChatOther-" + tgt.Name + "-" + activity.Name,
                tgt.TargetAction,
            );
        }

        if (tgt.SelfAllowed) {
            textCachePush(
                "Label-ChatSelf-" + tgt.Name + "-" + activity.Name,
                tgt.TargetSelfLabel ?? tgt.TargetLabel,
            );

            textCachePush(
                "ChatSelf-" + tgt.Name + "-" + activity.Name,
                tgt.TargetSelfAction ?? tgt.TargetAction,
            );
        }
    }

    AddActivity(bundle: ActivityBundle) {
        if (!bundle.Targets || bundle.Targets.length <= 0)
            return;

        const activity = bundle.Activity;
        activity.Target = activity.Target ?? [];
        activity.Prerequisite = activity.Prerequisite ?? [];
        activity.Name = "LSCG_" + activity.Name as ActivityName;

        this.RegisterCustomFuncs(bundle, bundle.Activity);

        ActivityDictionary?.push([
            "Activity"+activity.Name,
            bundle.Targets[0].TargetLabel ?? activity.Name.substring(5),
        ]);

        bundle.Targets.forEach(tgt => {
            this.AddTargetToActivity(activity, tgt);
        });

        ActivityFemale3DCG.push(activity as Activity);
        ActivityFemale3DCGOrdering.push(activity.Name);
    }

    /** Extension registry id -> the activity's name in BC, for what is currently applied. */
    private _appliedExtActivities = new Map<string, string>();
    private _appliedExtPrereqs = new Set<string>();
    private _unhookExtensions: (() => void)[] = [];

    /** Keeps BC's activity list in step as extensions register and unregister after load. */
    ListenForExtensions() {
        this.StopListeningForExtensions();
        this._unhookExtensions = [
            extensionActivities.onChange(() => this.SyncExtensionActivities()),
            extensionPrerequisites.onChange(() => this.SyncExtensionActivities()),
        ];
    }

    StopListeningForExtensions() {
        this._unhookExtensions.forEach(unhook => unhook());
        this._unhookExtensions = [];
    }

    /** Makes BC's activity list match what extensions have registered: adds new activities and prerequisites, removes gone ones. */
    SyncExtensionActivities() {
        const prereqs = extensionPrerequisites.all();
        const livePrereqs = new Set(prereqs.map(p => p.id));
        for (const id of [...this._appliedExtPrereqs]) {
            if (livePrereqs.has(id)) continue;
            this.CustomPrerequisiteFuncs.delete(id);
            this._appliedExtPrereqs.delete(id);
        }
        // Before activities, so an activity's own prerequisites exist as soon as it can be offered.
        for (const p of prereqs) {
            if (this._appliedExtPrereqs.has(p.id)) continue;
            this.CustomPrerequisiteFuncs.set(p.id, p.check);
            this._appliedExtPrereqs.add(p.id);
        }

        const live = extensionActivities.all();
        const liveIds = new Set(live.map(a => a.id));
        for (const [id, name] of [...this._appliedExtActivities]) {
            if (liveIds.has(id)) continue;
            this.RemoveActivity(name);
            this._appliedExtActivities.delete(id);
        }
        for (const a of live) {
            if (this._appliedExtActivities.has(a.id)) continue;
            const bundle = a.build();
            // A typo'd group would leave the activity silently unreachable; say so while it's easy to spot.
            for (const target of bundle.Targets ?? []) {
                const known = (AssetGroup ?? []) as AssetGroup[];
                if (known.length > 0 && !known.some(g => g.Name === target.Name && g.Category === "Item"))
                    console.warn(`LSCG: extension activity "${a.id}" targets "${target.Name}", which isn't a BC item group, so it can't be offered there.`);
            }
            this.AddActivity(bundle);
            this._appliedExtActivities.set(a.id, bundle.Activity.Name);
        }
    }

    /** Undoes AddActivity: the activity, its menu text, and every callback registered for it. */
    RemoveActivity(name: string) {
        const activity = ActivityFemale3DCG.find(a => (a.Name as string) === name);
        if (activity) {
            const groups = new Set<string>([
                ...(Array.isArray(activity.Target) ? activity.Target : []),
                ...(Array.isArray(activity.TargetSelf) ? activity.TargetSelf : []),
            ]);
            const cache = ActivityDictionaryLoad().cache as Record<string, string>;
            for (const group of groups)
                for (const prefix of ["Label-ChatOther-", "ChatOther-", "Label-ChatSelf-", "ChatSelf-"])
                    delete cache[`${prefix}${group}-${name}`];
            ActivityFemale3DCG.splice(ActivityFemale3DCG.indexOf(activity), 1);
        }

        const ordering = ActivityFemale3DCGOrdering.indexOf(name as ActivityName);
        if (ordering > -1)
            ActivityFemale3DCGOrdering.splice(ordering, 1);

        if (ActivityDictionary) {
            for (let i = ActivityDictionary.length - 1; i >= 0; i--)
                if (ActivityDictionary[i][0] === "Activity" + name)
                    ActivityDictionary.splice(i, 1);
        }

        this.CustomIncomingActivityReactions.delete(name);
        this.CustomImages.delete(name);
        this.CustomActionCallbacks.delete(name);
        this.CustomPreparseCallbacks.delete(name);
    }

    InitTongueGrabHooks(): void {
        this.PatchActivity(<ActivityPatch>{
            ActivityName: "Bite",
            CustomPrereqs: [
                <CustomPrerequisite>{
                    Name: "CheckTongueGrabbing",
                    Func: (acting, acted, group) => {
                        if (this.customGagged && group?.Name == "ItemHands")
                            return this.leashingModule.IsLeashedByType(acted.MemberNumber!, "tongue") || this.leashingModule.IsLeashedByType(acted.MemberNumber!, "mouth");
                        else return true;
                    },
                },
            ],
        });
    }

    isCustomLeashedBy(sourceMember: number) {
        return this.leashingModule.IsLeashedBy(sourceMember);
    }

    isPlayerHoldingHandsWith(holdingMemberNumber: number) {
        return this.leashingModule.ContainsLeashing(holdingMemberNumber, "hand");
    }

    isPlayerPinchedBy(member: number) {
        return this.leashingModule.IsLeashedByType(member, "ear");
    }

    isPlayerPinching(member: number) {
        return this.leashingModule.ContainsLeashing(member, "ear");
    }

    isPlayerGrabbing(member: number) {
        return this.leashingModule.ContainsLeashing(member, "arm");
    }

    isHandLeashed(C: Character | null) {
        return getModule<LeashingModule>("LeashingModule")?.Pairings.some(p => p.Type == "hand" && (!C || p.PairedMember == C.MemberNumber));
    }

    PatchActivitiesForErectionCheck() {
        new Map(
            [
                ["Sit", ["ItemLegs"]],
                ["RestHead", ["ItemLegs"]],
                ["Rub", ["ItemTorso"]],
                ["Caress", ["ItemVulva", "ItemVulvaPiercings"]],
                ["Kiss", ["ItemVulva", "ItemVulvaPiercings"]],
                ["Slap", ["ItemVulva", "ItemVulvaPiercings"]],
                ["Scratch", ["ItemVulva", "ItemVulvaPiercings"]],
                ["Kick", ["ItemVulva", "ItemVulvaPiercings"]],
            ],
        ).forEach((locations, activityName, map) => {
            this.PatchActivity(<ActivityPatch>{
                ActivityName: activityName,
                CustomAction: {
                    Func: (target, data, meta) => this.CheckForErectionCustomAction(target, meta?.GroupName, locations ?? ["ItemPenis"]),
                },
            });
        });
    }

    CheckForErectionCustomAction(target: Character | null, location: AssetGroupName | undefined, allowedLocations: string[]): any {
        if (Player.LSCG.GlobalModule.erectionDetection) {
            if (!!target && !!location && allowedLocations.some(loc => loc == location))
                this.CheckForErection(target);
        }
    }

    CheckForErection(target: Character) {
        const isChastity = target.IsVulvaChaste();
        const isClothed = InventoryPrerequisiteMessage(target, "AccessCrotch") === "RemoveClothesForItem";
        if (target.HasPenis() &&
        isClothed &&
        (WardrobeGetExpression(target)?.Pussy ?? "") == "Hard") {
            if (!isChastity) {
                LSCG_SendLocal(`You can feel ${CharacterNickname(target)}'s erect penis through their clothes.`);
            } else {
                LSCG_SendLocal(`You can feel something hard under ${CharacterNickname(target)}'s clothes.`);
            }
        }
    }

    ExecuteHighFive(target: Character | null) {
        if (target)
            sendLSCGMessage(<LSCGMessageModel>{
                reply: false,
                type: "broadcast",
                command: {
                    name: "h5-execute",
                    args: [
                        {
                            name: "target",
                            value: target.MemberNumber,
                        },
                    ],
                },
            });
    }
}