import type { PhotoZone } from "PhotoArt/framing";
import type { BaseSettingsModel } from "./base";
import type { RemoteAccessLevel } from "utils";

/** Who may send a photo of you outside the game (to an outside service or person): the remote access levels, less "Friends"
 *  (another's friend list isn't synced, and it's the photographer's client that checks), and "Nobody", which lets in only
 *  the members you allow. Older versions knew only Nobody, Lovers, Whitelist and Public, which keep their meaning. */
export type PhotoAllowance = "Nobody" | Exclude<RemoteAccessLevel, "Friends">;

export type PhotoBackend = "manual" | "openai" | "gemini" | "openrouter" | "pixai" | "novelai" | "custom" | "comfyui";

/** A bust size to say instead of the game's: "unsaid" says none, "flat" a flat chest; empty goes by the game. */
export type SelfBust = "" | "unsaid" | "flat" | "Small" | "Normal" | "Large" | "XLarge";
/** How the body is drawn: feminine, masculine or neither; empty goes by pronouns and the game's body. */
export type SelfLook = "" | "female" | "male" | "neutral";
/** Whether crafted item names and descriptions go into a photo of you: empty leaves it to the photographer. */
export type SelfCraft = "" | "always" | "never";

/** What a character says of themselves for any photo of them, whoever takes it ("My character"). It's shared with the room, so a
 *  photographer's client reads it, and that client checks and cleans every field before use (see selfOf in PhotoArt/describe). */
export interface SelfPortrait {
    /** Nothing from the game's appearance is named: no items, hair, eyes or skin. The reference shows them. */
    hideItems?: boolean;
    description?: string;
    /** In place of the demeanour worked out from their reputation. */
    demeanour?: string;
    bust?: SelfBust;
    look?: SelfLook;
    /** Things never to draw on them, comma separated. */
    avoid?: string;
    craft?: SelfCraft;
}

/** How long each of those may be. A longer one is cut short. */
export const SELF_LIMITS = { description: 500, demeanour: 120, avoid: 200 } as const;

export interface PhotoArtPublicSettingsModel extends BaseSettingsModel {
    /** Not sent by older versions: treat that as "Nobody". */
    allowance?: PhotoAllowance;
    /** Friends may send photos of you too, besides those `allowance` lets in, which is then "Whitelist". Only your own game can
     *  check your friend list, so a photographer's game asks it. Older versions don't know this, and enforce "Whitelist" alone:
     *  "Friends" itself is never stored there, as they'd read it as everyone. */
    friends?: boolean;
    /** Member numbers, comma separated, who may send photos of you whatever the level says. Not sent by older versions. */
    allowMembers?: string;
    /** Member numbers, comma separated, who may never send photos of you, your owner included. Not sent by older versions. */
    blockMembers?: string;
    /** Not sent by older versions, or not set: the game's appearance and the photographer's settings decide everything. */
    self?: SelfPortrait;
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
    /** Whether items moved, scaled, turned or faded in the game are left out of the prompt. Not sent by older versions: treat that as on. */
    skipAdjusted?: boolean;
    /** Whether a ChatGPT hand-off link carries the prompt. */
    fillChat: boolean;
    /** Whether the last photos are kept in this browser, to be there again after logging back in. */
    keepPhotos: boolean;
    /** The parts ticked for the last photo suite, and the backend it went to. Not set until one has been sent. */
    suiteZones?: PhotoZone[];
    suiteBackend?: PhotoBackend;
}
