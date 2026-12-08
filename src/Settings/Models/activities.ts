import { BaseSettingsModel, ModuleStats } from "./base";

export interface ActivitySettingsModel extends ActivityPublicSettingsModel {
    activities: ActivityEntryModel[];
    /** A drink splashed in the face wakes you. */
    wakeOnSplash: boolean;
    /** A kiss on the lips from a lover wakes you. */
    wakeOnLoversKiss: boolean;
    /** An electric shock wakes you. */
    wakeOnShock: boolean;
    stats: ActivityModuleStats;
}

export interface ActivityModuleStats extends ModuleStats {
    
}

export interface ActivityPublicSettingsModel extends BaseSettingsModel {
    
}

export interface ActivityEntryModel {
    name: string;
    group: string;
    hypno: boolean;
    sleep: boolean;
    hypnoThreshold: number;
    hypnoRequiredRepeats: number;
    orgasm: boolean;
    orgasmThreshold: number;
    awakener: boolean;
    allowedMemberIds: number[];
}