interface PlayerCharacter extends OnlineCharacter {
    LSCG: import("Settings/Models/settings").SettingsModel;
}

interface OtherCharacter extends OnlineCharacter {
    LSCG: import("Settings/Models/settings").IPublicSettingsModel;
}

interface PlayerOnlineSettings {
	LSCG: import("Settings/Models/settings").SettingsModel | string;
}

interface ExtensionSettings {
    LSCG: string;
    LSCG_Outfits: string;
}

interface LSCGChatRoomMessageMetadata extends Omit<IChatRoomMessageMetadata, "ActivityName"> {
    ActivityName?: LSCGActivityName;
}

interface LSCGMessageDictionaryEntry {
    message: LSCGMessageModel;
}

type LSCGMessageModelType = "init" | "sync" | "hello" | "psync" | "want" | "command" | "broadcast";

/** A command sent by an extension: "<extension id>.<name>". Built-in command names never contain a ".". */
type LSCGExtensionCommandName = `${string}.${string}`;

type LSCGCommandName = "debug"
    | "grab"
    | "release"
    | "remote"
    | "escape"
    | "collar-tighten"
    | "collar-loosen"
    | "collar-stats"
    | "mask-tighten"
    | "mask-loosen"
    | "photo"
    | "photo-access"
    | "photo-access-response"
    | "spell"
    | "spell-teach"
    | "pair"
    | "unpair"
    | "pairing-update"
    | "get-spell"
    | "get-spell-response"
    | "get-suggestions"
    | "get-suggestions-response"
    | "set-suggestions"
    | "add-leashing"
    | "remove-leashing"
    | "craft-share"
    | "splat"
    | "swap-ask"
    | "swap-respond"
    | "cursed-item-request"
    | "cursed-item-response"
    | "h5-execute"
    | "ghost-update"
    | "consent-offer"
    | "consent-answer"
    | "consent-force"
    | "consent-force-result"
    | "speech-settings-set"
    | "speech-settings-get"
    | "speech-settings-response";

type LSCGState = "none" | "hypnotized" | "asleep" | "horny" | "choking" | "held" | "blind" | "deaf" | "frozen" | "gagged" | "redressed" | "arousal-paired" | "orgasm-siphoned" | "leashed" | "resized" | "buffed" | "polymorphed" | "x-ray-vision" | "denied" | "protected" | "cursed-item" | "astral-projection" | "spell-effects";

type LSCGImmersiveOption = "true" | "false" | "whenImmersive";

interface LSCGMessageModel {
    IsLSCG: boolean;
    type: LSCGMessageModelType;
    version: string;
    settings: import("Settings/Models/settings").IPublicSettingsModel | null,
    /** The form of the packet: set by clients that send hello, psync and want, and not by the ones before them. */
    proto?: number,
    /** A hash of the sender's whole public settings (see Modules/publicSync.ts). */
    hash?: string,
    /** The sender's public settings, whole or only the parts that changed, compressed. */
    packed?: string,
    target: number | null,
    reply: boolean,
    command?: {
        name: LSCGCommandName | LSCGExtensionCommandName,
        args: {name: string, value: any}[]
    }
}

interface ItemProperties {
    LSCGOpacity?: number;
    LSCGLeadLined?: boolean;
    SipCount?: number;
    SipLimit?: number;
}

type LSCGEffectName = EffectName
    | "ForceKneel"
;

type LSCGAssetGroupBodyName = AssetGroupBodyName
    | "FaceMarkings"
;

type LSCGAssetGroupItemName = AssetGroupItemName
    | "ItemGlans"
    | "ItemPenis"
;

type LSCGAssetGroupName = LSCGAssetGroupBodyName | LSCGAssetGroupItemName;

type LSCGActivityName = ActivityName
    | LSCGSpecialItems
    | "Bap"
    | "Chew"
    | "Chomp"
    | "ClaspLeash"
    | "CollarTighten"
    | "CollarLoosen"
    | "CollarStats"
    | "MaskRestrict"
    | "MaskOpen"
    | "SplashFace"
    | "Eat"
    | "Flop"
    | "FuckWithAss"
    | "FuckWithPussy"
    | "FunnelPour"
    | "Flick"
    | "GagGiveItem"
    | "GagTakeItem"
    | "GagToNecklace"
    | "Grab"
    | "GrabTongue"
    | "GrabTongueWithFoot"
    | "Headbutt"
    | "HoldHand"
    | "HoldLeash"
    | "Hug"
    | "KissEyes"
    | "LetGoOfLeash"
    | "NecklaceToGag"
    | "NetGun"
    | "Nuzzle"
    | "Release"
    | "ReleaseChomp"
    | "ReleaseCollar"
    | "ReleaseEar"
    | "ReleaseFootGrabbedTongue"
    | "ReleaseHand"
    | "ReleaseMouth"
    | "RuffleHair"
    | "ReleaseNeck"
    | "ReleaseTongue"
    | "RopeCoil"
    | "RubPussy"
    | "SlapPenis"
    | "Splat"
    | "SuckHandheld"
    | "SwallowLoad"
    | "Tackle"
    | "Throat"
    | "ThroatHandheld"
    | "TickleToes"
    | "Tug"
    | "UnclaspLeash"
    | "LSCG_FunnelPour"
    | "LSCG_Splat"
;

type LSCGSpecialItems =
    | "CameraItem"
    | "ChewableItem"
    | "EdibleItem"
    | "FellatioItem"
    | "HeldPenetrateItem"
    | "SlapItem"
    | "MagicItem"
    | "PlushItem"
    | "PourableItem"
    | "AnyItem"
;

type LSCGActivityPrerequisite = ActivityPrerequisite
    | "CanChomp"
    | "CanClaspLeash"
    | "CanCustomFlick"
    | "CanLSCGMaskRestrict"
    | "CanLSCGMaskOpen"
    | "CanCustomNibble"
    | "CanGrindWithPussy"
    | "CanGive"
    | "CanHeadbutt"
    | "CanHoldLeash"
    | "CanSelfPenetrateMouth"
    | "CanSlapWithItem"
    | "CanPhotoSuite"
    | "CanLetGoOfLeash"
    | "CanPourIntoFunnel"
    | "CanSquirt"
    | "CanSteal"
    | "CanSwap"
    | "CanTickleToes"
    | "CustomNibbleAccessible"
    | "CheckTongueGrabbing"
    | "DevicesSlotIsFree"
    | "HasCoiledRope"
    | "HasCrotchRope"
    | "HasHalo"
    | "HasNetgun"
    | "HasPenis"
    | "HasShark"
    | "HasWings"
    | "HoldingGag"
    | "IsChomping"
    | "IsWearingChokeCollar"
    | "InjectorIsNotNetgun"
    | `Needs-${LSCGSpecialItems}`
    | `TargetNeeds-${LSCGSpecialItems}`
    | "SourceAssEmpty"
    | "SourceCanSwallowSplatter"
    | "SourceCanLickSplatter"
    | "TargetCanBePinched"
    | "TargetCanToeTongueGrab"
    | "TargetIsArmAvailable"
    | "TargetIsBeingPulled"
    | "TargetIsCollarGrabbed"
    | "TargetIsEarPinched"
    | "TargetIsGagged"
    | "TargetIsGaggedWithNecklace"
    | "TargetIsGrabbed"
    | "TargetIsHandGagged"
    | "TargetIsHandLeashed"
    | "TargetIsHandUnleashed"
    | "TargetIsNeckChoked"
    | "TargetIsWearingGagNecklace"
    | "TargetHasClaspedLeash"
    | "TargetHasPenis"
    | "TargetHornAvailable"
    | "TargetNotAlreadyCollarGrabbed"
    | "TargetNotAlreadyHandGagged"
    | "TargetTailAvailable"
    | "TargetTongueIsNotGrabbed"
    | "TargetTongueIsGrabbed"
    | "TargetTongueIsToeGrabbed"
    | "UseLegs"
    | "UseMouthOrOpenGag"
    | "CanHighFive"
;

interface LSCGActivity extends Omit<Activity, "ActivityID" | "Name" | "Prerequisite" | "Target" | "TargetSelf"> {
    Name: LSCGActivityName;
    Prerequisite: LSCGActivityPrerequisite[];
    Target?: LSCGAssetGroupItemName[];
    TargetSelf?: LSCGAssetGroupItemName[] | true;
}

type LSCGMiniGames = ModuleScreens["MiniGame"] | "LSCG_SleepyMiniGame" | "LSCG_SuggestionMiniGame" | "LSCG_MiniGame"

declare function MiniGameStart(GameType: LSCGMiniGames, Difficulty: number | string, ReturnFunction: string): void;