import type { RemoteAccessLevel } from "utils";
import type { BreathStatus } from "Modules/breath";
import { BaseSettingsModel, ModuleStats } from "./base";

export interface CollarSettingsModel extends CollarPublicSettingsModel {        
    stats: CollarModuleStats;
    /** Low on air: darting eyes, struggling emotes, stuttering speech and a swaying screen. */
    breathErratic: boolean;
    /** Pass out when the collar is tightened all the way, and for how long. Only the wearer's own client acts on these. */
    knockout: boolean;
    knockoutMinutes: number;
    /** Whether the collar's now-and-then emotes go to the room, or only to the wearer. */
    publicReminders: boolean;
}

export interface CollarModuleStats extends ModuleStats {
    collarPassoutCount: number;
    handPassoutCount: number;
    gagPassoutCount: number;
    chainPassoutCount: number;
    maskPassoutCount: number;
}

export interface CollarPublicSettingsModel extends BaseSettingsModel {
    /** Opts into breathplay as a whole: choking by hand, gag or chain, and the control collar. */
    breathplayEnabled: boolean;
    chokeLevel: number;
    /** How far a worn gas mask or breathing hose is closed, 0-4. */
    maskChokeLevel: number;
    allowedMembers: string;
    remoteAccess: boolean;
    /** Who may get in: the owner always, and otherwise anyone within this level (see utils REMOTE_ACCESS_LEVELS). */
    remoteLevel: RemoteAccessLevel;
    /** Take who may get in, and when, from the General > Remote Access defaults instead of this section's own settings. */
    useGlobalRemote: boolean;
    /** Members let in whatever the level says (member numbers, comma separated). */
    remoteMemberIds: string;
    remoteAccessRequiredTrance: boolean;
    limitRemoteAccessToHypnotizer: boolean;
    lockable: boolean;
    locked: boolean;
    immersive: boolean;
    anyCollar: boolean;
    limitToCrafted: boolean;
    collar: CollarModel;
    tightTrigger: string;
    looseTrigger: string;
    allowSelfTightening: boolean;
    allowSelfLoosening: boolean;
    allowButtons: boolean;
    /** Seconds a full breath lasts with no air. */
    breathHoldSeconds: number;
    /** Seconds to get a full breath back from empty. */
    breathRecoverySeconds: number;
    /** Whether others see this wearer's breath bar. */
    showBreathBar: boolean;
    /** Built at sync time, never stored. */
    breath?: BreathStatus;
    /** When `breath` arrived, so others can carry it forward. */
    breathReceivedAt?: number;
}

export interface CollarModel {
    name: string;
    creator: number;
}