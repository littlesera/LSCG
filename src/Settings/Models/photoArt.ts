import type { BaseSettingsModel } from "./base";

/** Who may send a photo of you outside the game (to an outside service or person). */
export type PhotoAllowance = "Nobody" | "Lovers" | "Whitelist" | "Public";

export type PhotoBackend = "manual" | "openai" | "gemini" | "openrouter" | "pixai" | "novelai" | "custom" | "comfyui";

export interface PhotoArtPublicSettingsModel extends BaseSettingsModel {
    /** Not sent by older versions: treat that as "Nobody". */
    allowance?: PhotoAllowance;
}

/** API keys, endpoints and workflows are not here: they stay in this browser (see PhotoArt/localConfig). */
export interface PhotoArtSettingsModel extends PhotoArtPublicSettingsModel {
    backend: PhotoBackend;
    /** Nothing of Photolab's setup goes with the account: all of it stays in the browser, and no locked copy is kept. */
    keepLocal?: boolean;
    /** Other backends each photo is offered to as well, beside `backend`. Not sent by older versions: treat that as none. */
    alsoSend?: PhotoBackend[];
    promptTemplate: string;
    /** Photos are taken quietly: nothing is said in the room, and only the one photographed is told. Off if not sent. */
    quiet?: boolean;
    confirm: boolean;
    /** Manual hand-off's prompt options, used while no prompt of your own is written. */
    handOffStyle: string;
    keepDesign: boolean;
    keepBackground: boolean;
    creative: boolean;
    /** Whether what's in the photo is added to a prompt the player wrote. */
    addDetails: boolean;
    /** Whether crafted item names and descriptions go in the prompt. */
    craftText: boolean;
    /** Whether a ChatGPT hand-off link carries the prompt. */
    fillChat: boolean;
    /** Whether the last photos are kept in this browser, to be there again after logging back in. */
    keepPhotos: boolean;
}
