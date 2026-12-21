import type { RemoteAccessLevel } from "utils";
import { HypnoSuggestion } from "Modules/hypno";
import { extensionInstructions } from "api/hypno";
import { BaseSettingsModel, ModuleStats } from "./base";

export const SUGGESTION_LIMIT: number = 100;

export enum LSCGHypnoInstruction {
    none = "None",
    orgasm = "Orgasm",
    denial = "Denial",
    insatiable = "Insatiable",
    activity = "Perform Activity",
    strip = "Strip",
    pose = "Assume Pose",
    follow = "Follow",
    say = "Speak Phrase",
    maid = "Serve",
    forget = "Forget"
}

export interface HypnoModuleStats extends ModuleStats {
    hypnotizedCount: number;
}

export interface HypnoInfluence {
    memberId: number;
    memberName: string;
    influence: number;
    lastInfluenced: number;
}

export interface HypnoSettingsModel extends HypnoPublicSettingsModel {
    trigger: string;
    hypnoEyeColor: string | undefined;
    hypnoEyeType: number | undefined;
    enableArousal: boolean;
    /** Whether the trigger is picked at random from common words, rather than set by the player. */
    randomTrigger: boolean;
    enableSpirals: boolean;
    /** Draw a slowly turning purple spiral over the screen while hypnotized. */
    enableSpiralOverlay: boolean;
    /** Seconds for the spiral overlay to make one full turn. */
    spiralTurnSeconds: number;
    /** Play binaural beats while hypnotized (headphones needed). Off unless the player turns it on. */
    enableBinaural: boolean;
    /** How loud the beats get, in percent. The ceiling for anything an extension asks for. */
    binauralVolume: number;
    /** Which beat plan to play (a key of BINAURAL_BEATS.PRESETS). */
    binauralPreset: string;
    enableSnapWakeup: boolean;
    stats: HypnoModuleStats;
    triggerCycled: boolean;
    triggerRevealed: boolean;
    influence: HypnoInfluence[];
    suggestions: HypnoSuggestion[];
}

export interface HypnoPublicSettingsModel extends BaseSettingsModel {
    triggerTime: number;
    cooldownTime: number;
    enableCycle: boolean;
    cycleTime: number;
    awakeners: string;
    overrideWords: string;
    overrideMemberIds: string;
    remoteAccess: boolean;
    /** Who may get in: the owner always, and otherwise anyone within this level (see utils REMOTE_ACCESS_LEVELS). */
    remoteLevel: RemoteAccessLevel;
    /** Take who may get in, and when, from the General > Remote Access defaults instead of this section's own settings. */
    useGlobalRemote: boolean;
    /** Members let in whatever the level says (member numbers, comma separated). */
    remoteMemberIds: string;
    remoteAccessRequiredTrance: boolean;
    limitRemoteAccessToHypnotizer: boolean;
    allowRemoteModificationOfMemberOverride: boolean;
    allowLocked: boolean;
    locked: boolean;
    speakTriggers: string;
    silenceTriggers: string;

    // Suggestion Settings
    allowSuggestions: boolean;
    limitSuggestionMod: boolean;
    suggestionRequireHypnotizer: boolean;
    allowSuggestionRemoval: boolean;
    /** Instruction types the player refuses: LSCG's own (by name) and extensions' (by namespaced id). */
    blockedInstructions: string[];
    alwaysSubmit: boolean;
    alwaysSubmitMemberIds: string;
}

export function InstructionDescription(instruction: string): string {
    switch (instruction) {
        case LSCGHypnoInstruction.activity:
            return "Compel the subject to perform an activity.";
        case LSCGHypnoInstruction.follow:
            return "Compel the subject to follow someone. (Requires LSCG leashing enabled on both)";
        case LSCGHypnoInstruction.maid:
            return "Compel the subject to serve drinks.";
        case LSCGHypnoInstruction.orgasm:
            return "Induce overwhelming pleasure in the subject.";
        case LSCGHypnoInstruction.pose:
            return "Compel the subject to assume a pose.";
        case LSCGHypnoInstruction.say:
            return "Compel the subject to speak a phrase.";
        case LSCGHypnoInstruction.strip:
            return "Make the subjects clothing uncomfortable.";
        case LSCGHypnoInstruction.denial:
            return "Prevent the subject from achieving orgasm.";
        case LSCGHypnoInstruction.insatiable:
            return "Infuse the subject with an endless arousal.";
        case LSCGHypnoInstruction.forget:
            return "Remove a previous instruction from the subject.";
        case LSCGHypnoInstruction.none:
            return "None";
        default:
            // An extension's instruction describes itself.
            return extensionInstructions.get(instruction)?.description ?? "";
    }
}