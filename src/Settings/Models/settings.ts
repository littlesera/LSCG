import { BaseSettingsModel, GlobalPublicSettingsModel, GlobalSettingsModel, LeashingPublicSettingsModel, LipstickSettingsModel, MapSettingsModel, MiscPublicSettingsModel, MiscSettingsModel, OpacityPublicSettingsModel, OpacitySettingsModel, OutfitSettings, SplatterSettingsModel } from "./base";
import { CollarModel, CollarPublicSettingsModel, CollarSettingsModel } from "./collar";
import { HypnoPublicSettingsModel, HypnoSettingsModel } from "./hypno";
import { InjectorPublicSettingsModel, InjectorSettingsModel } from "./injector";
import { ActivitySettingsModel } from "./activities";
import { StatePublicSettingsModel, StateSettingsModel } from "./states";
import { MagicPublicSettingsModel, MagicSettingsModel } from "./magic";
import { CursedItemSettingsModel } from "./cursed-item";
import { SpeechAnalysisPublicSettingsModel, SpeechAnalysisSettingsModel, defaultSpeechPublicSettings } from "./speech-analysis";
import type { ExtensionStorageEntry } from "api/storage";
import type { PhotoArtPublicSettingsModel, PhotoArtSettingsModel } from "./photoArt";
import type { GuideState } from "changelog/updateState";

export interface SettingsModel {
    Version: string;
    RethrowExceptions: boolean;
    OutfitCollectionModule: OutfitSettings;
    CollarModule: CollarSettingsModel;
    HypnoModule: HypnoSettingsModel;
    BoopsModule: BaseSettingsModel;
    LipstickModule: LipstickSettingsModel;
    GlobalModule: GlobalSettingsModel;
    MiscModule: MiscSettingsModel;
    InjectorModule: InjectorSettingsModel;
    ActivityModule: ActivitySettingsModel;
    StateModule: StateSettingsModel;
    MagicModule: MagicSettingsModel;
    CursedItemModule: CursedItemSettingsModel;
    OpacityModule: OpacitySettingsModel;
    LeashingModule: BaseSettingsModel;
    ChaoticItemModule: BaseSettingsModel;
    SplatterModule: SplatterSettingsModel;
    MapModule: MapSettingsModel;
    SpeechAnalysisModule: SpeechAnalysisSettingsModel;
    PhotoArtModule: PhotoArtSettingsModel;
    /** Data extensions saved, by extension id (see api/storage). Part of exports; only the public part is shared. */
    Extensions?: Record<string, ExtensionStorageEntry>;
    /** What the player has been told about updates. Never shared with others. */
    Guide?: GuideState;
}

export interface IPublicSettingsModel extends BaseSettingsModel {
    Version: string;
    /** Public data extensions share with the room, by extension id. Built at sync time, never stored. */
    ExtensionData?: Record<string, unknown>;
    CollarModule: CollarPublicSettingsModel;
    HypnoModule: HypnoPublicSettingsModel;
    BoopsModule: BaseSettingsModel;
    LipstickModule: LipstickSettingsModel;
    GlobalModule: GlobalPublicSettingsModel;
    MiscModule: MiscPublicSettingsModel;
    InjectorModule: InjectorPublicSettingsModel;
    StateModule: StatePublicSettingsModel;
    MagicModule: MagicPublicSettingsModel;
    CursedItemModule: CursedItemSettingsModel;
    OpacityModule: OpacityPublicSettingsModel;
    LeashingModule: LeashingPublicSettingsModel;
    ChaoticItemModule: BaseSettingsModel;
    SplatterModule: SplatterSettingsModel;
    SpeechAnalysisModule: SpeechAnalysisPublicSettingsModel;
    PhotoArtModule: PhotoArtPublicSettingsModel;
}

export class PublicSettingsModel implements IPublicSettingsModel {
    enabled: boolean = false;
    Version: string = LSCG_VERSION;
    ExtensionData: Record<string, unknown> = {};
    CollarModule: CollarPublicSettingsModel = <CollarPublicSettingsModel>{
        enabled: false,
        breathplayEnabled: false,
        chokeLevel: 0,
        maskChokeLevel: 0,
        allowedMembers: "",
        remoteAccess: false,
        remoteLevel: "Owner",
        remoteMemberIds: "",
        useGlobalRemote: true,
        remoteAccessRequiredTrance: false,
        limitRemoteAccessToHypnotizer: false,
        lockable: false,
        locked: false,
        immersive: false,
        limitToCrafted: false,
        collar: <CollarModel>{creator: -1, name:""},
        tightTrigger: "",
        looseTrigger: "",
        allowSelfTightening: false,
        allowSelfLoosening: false,
        allowButtons: false,
        anyCollar: false,
        knockout: false,
        knockoutMinutes: 2,
        breathHoldSeconds: 60,
        breathRecoverySeconds: 30,
        showBreathBar: true,
        publicReminders: false,
        breath: undefined,
    };
    HypnoModule: HypnoPublicSettingsModel = <HypnoPublicSettingsModel>{
        enabled: false,
        activatedAt: 0,
        recoveredAt: 0,
        cycleTime: 30,
        enableCycle: true,
        overrideMemberIds: "",
        randomTrigger: false,
        overrideWords: "",
        awakeners: "",
        allowLocked: false,
        remoteAccess: false,
        remoteLevel: "Owner",
        remoteMemberIds: "",
        useGlobalRemote: true,
        remoteAccessRequiredTrance: true,
        limitRemoteAccessToHypnotizer: false,
        allowRemoteModificationOfMemberOverride: false,
        cooldownTime: 0,
        enableArousal: false,
        immersive: false,
        triggerTime: 5,
        locked: false,
        hypnotized: false,
        hypnotizedBy: 0,
        speakTriggers: "",
        silenceTriggers: "",
        allowSuggestions: false,
        limitSuggestionMod: false,
        suggestionRequireHypnotizer: true,
        allowSuggestionRemoval: true,
        blockedInstructions: [],
        alwaysSubmit: false,
        alwaysSubmitMemberIds: "",
    };
    BoopsModule: BaseSettingsModel = <BaseSettingsModel>{enabled: false};
    LeashingModule: LeashingPublicSettingsModel = <LeashingPublicSettingsModel>{enabled: false, clasps: []};
    LipstickModule: LipstickSettingsModel = <LipstickSettingsModel>{
        enabled: false,
        dry: false,
    };
    GlobalModule: GlobalPublicSettingsModel = <GlobalPublicSettingsModel>{
        enabled: false,
        sharePublicCrafting: false,
        outfitCopy: "Public",
        remoteLevel: "Owner",
        remoteMemberIds: "",
    };
    // Shared so others only offer to close a mask whose wearer opted in
    MiscModule: MiscPublicSettingsModel = <MiscPublicSettingsModel>{enabled: false, maskChokeEnabled: false};
    InjectorModule: InjectorPublicSettingsModel = <InjectorPublicSettingsModel>{
        enabled: false, 
        sedativeLevel: 0,
        sedativeMax: 5,
        mindControlLevel: 0,
        mindControlMax: 5,
        hornyLevel: 0,
        hornyLevelMax: 5,
        suggestibleLevel: 0,
        suggestibleMax: 5,
        drugLevelMultiplier: 100,
        drugLevels: [],
        asleep: false,
        brainwashed: false,
    };
    StateModule: StatePublicSettingsModel = <StatePublicSettingsModel>{
        enabled: true,
        immersive: false,
        states: [],
    };
    MagicModule: MagicPublicSettingsModel = <MagicPublicSettingsModel>{
        enabled: false,
        enableWildMagic: false,
        forceWildMagic: false,
        trueWildMagic: false,
        blockedSpellEffects: [],
        bypassForSelfEffects: [],
        knownEffects: [],
        lockable: false,
        locked: false,
        remoteAccess: false,
        remoteAccessRequiredTrance: false,
        limitRemoteAccessToHypnotizer: false,
        remoteLevel: "Owner",
        remoteMemberIds: "",
        useGlobalRemote: true,
        neverDefend: false,
        noDefenseMemberIds: "",
        limitedDuration: true,
        maxDuration: 0,
        allowOutfitToChangeNeckItems: false,
        allowChangeGenitals: true,
        requireWhitelist: false,
        blockXRay: true,
        projectionTintColor: "#00CED1",
        hideCorporeal: false,
    };
    OpacityModule: OpacityPublicSettingsModel = <OpacityPublicSettingsModel>{
        enabled: true,
        preventExternalMod: false,
    };
    CursedItemModule: CursedItemSettingsModel = <CursedItemSettingsModel>{
        enabled: false,
        Allowed: "Public",
        Vulnerable: false,
        CursedItems: [],
        SuppressEmote: false,
        AlwaysExhaust: false,
        BlockExistingGroups: false,
    };
    ChaoticItemModule: BaseSettingsModel = <BaseSettingsModel>{enabled: false};
    SpeechAnalysisModule: SpeechAnalysisPublicSettingsModel = defaultSpeechPublicSettings();
    // Only these keys are shared with the room; backend, prompt and the rest stay private.
    PhotoArtModule: PhotoArtPublicSettingsModel = <PhotoArtPublicSettingsModel>{enabled: false, allowance: "Nobody", friends: undefined, allowMembers: undefined, blockMembers: undefined, self: undefined};
    SplatterModule: SplatterSettingsModel = <SplatterSettingsModel>{
        enabled: false,
        giver: false,
        taker: false,
        colorOverride: null,
        opacityOverride: null,
        uncontrollableWhenBound: true,
        autoSplat: true,
        blacklist: [],
        whitelist: [],
        requireLover: false,
        minArousal: 90,
    };
}